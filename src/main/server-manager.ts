// Palworld dedicated server lifecycle: install/update via SteamCMD, launch
// PalServer, and stop it gracefully over the REST API.
//
// This replaces bedrock-server-manager's downloader.ts + server-manager.ts.
// Key differences vs Bedrock:
//   - Install: SteamCMD `app_update 2394010`, not a direct ZIP download.
//   - Stop/commands: REST API, because PalServer does not read stdin commands
//     (RCON was deprecated by Pocketpair in 1.0 and is being removed).
//
// Adapted from bedrock-server-manager (MIT, Copyright (c) 2026 yuzum).

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import AdmZip from 'adm-zip';
import type { LogLine, LogSource, ServerStatus, StartResult } from '../shared/types';
import {
  configFile,
  defaultConfigFile,
  ensureDirs,
  isInstalled,
  saveDir,
  serverDir,
  shippingExe,
  shippingExeCandidates,
  steamCmdExe,
  defaultSteamCmdDir,
  worldOptionFiles,
} from './paths';
import { readSettings, writeSettings } from './settings';
import { PalworldConfig } from './palworld-config';
import * as rest from './rest-api';

const PALWORLD_APPID = '2394010';
const STEAMCMD_URL = 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip';

/** Extra time the server gets to finish saving and exit after /shutdown. */
const STOP_GRACE_MS = 60_000;
const READY_TIMEOUT_MS = 120_000;
const CRASH_WINDOW_MS = 10 * 60_000;
const CRASH_MAX_RESTARTS = 3;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** True if another process (e.g. a leftover PalServer) already holds the UDP game port. */
function udpPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    sock.once('error', (e: NodeJS.ErrnoException) => {
      sock.close();
      resolve(e.code === 'EADDRINUSE' || e.code === 'EACCES');
    });
    sock.bind(port, () => sock.close(() => resolve(false)));
  });
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    child.kill('SIGKILL');
  }
}

interface LaunchPlan {
  port: number;
  players: number;
}

export interface StopOptions {
  /** Seconds the server waits (players see the message) before shutting down. */
  waitSec?: number;
  message?: string;
}

let logCounter = 0;
function makeLog(text: string, source: LogSource): LogLine {
  const level = /error|failed|失敗/i.test(text) ? 'error' : /warn/i.test(text) ? 'warn' : 'info';
  return { id: ++logCounter, ts: Date.now(), level, source, text };
}

/**
 * PalServer prints its startup banner ("Game version is v… / Running Palworld
 * dedicated server on :PORT") as UTF-16, which reaches our UTF-8 stdout reader
 * mis-decoded into CJK "mojibake". Detect that one line by its (un-garbled)
 * ASCII tail and rebuild the original text: each mis-decoded code point is two
 * little-endian bytes of the real ASCII. Everything else passes through
 * untouched so legitimate non-ASCII (e.g. player names) is never mangled.
 */
function fixBannerMojibake(line: string): string {
  if (!/Palworld dedicated server on/i.test(line)) return line;
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7f]/.test(line)) return line; // pure ASCII: nothing to fix
  const bytes: number[] = [];
  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x7f) bytes.push(cp);
    else if (cp <= 0xffff) bytes.push(cp & 0xff, (cp >> 8) & 0xff);
    else return line; // unexpected wide char: leave as-is
  }
  const rebuilt = Buffer.from(bytes).toString('utf8');
  // Only accept a clean, printable reconstruction (allow tab/newline).
  // eslint-disable-next-line no-control-regex
  if (/[^\t\n\r\x20-\x7e]/.test(rebuilt)) return line;
  return rebuilt;
}

/**
 * PalServer logs a line for every REST request it serves (e.g. "REST accessed
 * endpoint /v1/api/metrics OK"). The app itself polls /metrics every 2s, probes
 * /info while starting and refreshes /players every 10s (ping/level), so those
 * lines flood the console with no value. Filter out just those background
 * endpoints; user actions (announce/kick/ban/save/shutdown) still show as
 * confirmation.
 */
function isRestPollingNoise(line: string): boolean {
  return /REST accessed endpoint \/v1\/api\/(metrics|info|players)\b/i.test(line);
}

class ServerManager extends EventEmitter {
  private child: ChildProcess | null = null;
  private status: ServerStatus = 'stopped';
  private intentionalStop = false;
  private startedAt: number | null = null;
  private playersRefreshTimer: NodeJS.Timeout | null = null;
  private stopPromise: Promise<StartResult> | null = null;
  private crashTimes: number[] = [];

  getStatus(): ServerStatus {
    if (!isInstalled() && this.status === 'stopped') return 'not-installed';
    return this.status;
  }
  getStartedAt(): number | null {
    return this.startedAt;
  }
  getPid(): number | null {
    return this.child?.pid ?? null;
  }
  isRunning(): boolean {
    return this.child !== null;
  }

  private setStatus(s: ServerStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.emit('status', s);
  }
  private log(text: string, source: LogSource = 'system'): void {
    this.emit('log', makeLog(text, source));
  }

  /**
   * Split a captured stdout/stderr chunk into lines, repairing the mis-encoded
   * startup banner (which also hides an embedded newline), and emit each line.
   */
  private logServerChunk(chunk: string, source: LogSource): void {
    for (const raw of chunk.split(/\r?\n/)) {
      if (!raw) continue;
      const fixed = fixBannerMojibake(raw);
      for (const line of fixed.split(/\r?\n/)) {
        if (!line) continue;
        if (isRestPollingNoise(line)) continue; // drop our own /metrics,/info probe spam
        this.log(line, source);
        this.maybeRefreshPlayers(line);
      }
    }
  }

  /**
   * When a connection-related line appears in the server log, debounce a single
   * roster refresh (emit 'players-changed'). This updates the player list only
   * when someone actually joins/leaves — no timer polling.
   */
  private maybeRefreshPlayers(line: string): void {
    if (
      !/Join succeeded|Join request|AddPlayer|RemovePlayer|player.*(join|left|connect|disconnect)|UNetConnection.*Close|Close.*UNetConnection/i.test(
        line,
      )
    ) {
      return;
    }
    if (this.playersRefreshTimer) return; // a refresh is already scheduled
    this.playersRefreshTimer = setTimeout(() => {
      this.playersRefreshTimer = null;
      this.emit('players-changed');
    }, 1500);
  }

  // ------------------------------------------------------------------
  // Install / update via SteamCMD
  // ------------------------------------------------------------------
  private async ensureSteamCmd(): Promise<void> {
    if (fs.existsSync(steamCmdExe())) return;
    ensureDirs();
    const dir = defaultSteamCmdDir();
    fs.mkdirSync(dir, { recursive: true });
    this.log('SteamCMD をダウンロードしています...');
    const res = await fetch(STEAMCMD_URL, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`SteamCMD のダウンロードに失敗 (HTTP ${res.status})`);
    const zipPath = path.join(dir, 'steamcmd.zip');
    const reader = res.body.getReader();
    const node = new Readable({
      async read() {
        const { done, value } = await reader.read();
        if (done) return this.push(null);
        this.push(Buffer.from(value));
      },
    });
    await pipeline(node, fs.createWriteStream(zipPath));
    new AdmZip(zipPath).extractAllTo(dir, true);
    fs.rmSync(zipPath, { force: true });
    this.log('SteamCMD の準備が完了しました。');
  }

  private runSteamCmd(target: string): Promise<{ code: number | null; output: string }> {
    return new Promise((resolve) => {
      const args = [
        '+force_install_dir', target,
        '+login', 'anonymous',
        '+app_update', PALWORLD_APPID, 'validate',
        '+quit',
      ];
      let output = '';
      const onData = (d: string) => {
        output += d;
        d.split(/\r?\n/).forEach((l) => l && this.log(l, 'steamcmd'));
      };
      const cmd = spawn(steamCmdExe(), args, { windowsHide: true });
      cmd.stdout?.setEncoding('utf-8');
      cmd.stderr?.setEncoding('utf-8');
      cmd.stdout?.on('data', onData);
      cmd.stderr?.on('data', onData);
      cmd.on('exit', (code) => resolve({ code, output }));
      cmd.on('error', (e) => resolve({ code: -1, output: `${output}\n${e.message}` }));
    });
  }

  /** Install or update the Palworld dedicated server. */
  async installOrUpdate(): Promise<StartResult> {
    if (this.child) return { ok: false, error: 'サーバー起動中は更新できません。先に停止してください。' };
    if (this.status === 'installing' || this.status === 'updating') {
      return { ok: false, error: 'すでに導入/更新中です。' };
    }
    try {
      await this.ensureSteamCmd();
    } catch (err) {
      this.log((err as Error).message);
      this.setStatus('error');
      return { ok: false, error: (err as Error).message };
    }

    const target = serverDir();
    fs.mkdirSync(target, { recursive: true });
    this.setStatus(isInstalled() ? 'updating' : 'installing');
    this.log(`SteamCMD で Palworld専用サーバー (App ${PALWORLD_APPID}) を導入/更新します...`);

    // SteamCMD often exits non-zero right after updating itself (first run),
    // so judge success by its output + the installed files, and retry once.
    const successRe = new RegExp(`Success! App '${PALWORLD_APPID}' (fully installed|already up to date)`, 'i');
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { code, output } = await this.runSteamCmd(target);
      if (isInstalled() && (code === 0 || successRe.test(output))) {
        this.seedConfig();
        if (!shippingExe()) {
          this.log(`注意: サーバー本体 (${path.basename(shippingExeCandidates()[0])}) が見つかりません。`);
        }
        this.setStatus('stopped');
        this.log('導入/更新が完了しました。');
        return { ok: true };
      }
      if (attempt === 1) {
        this.log(`SteamCMD が終了しました (code=${code})。SteamCMD 自体の更新直後によく起きるため再実行します...`);
      } else {
        this.setStatus(isInstalled() ? 'stopped' : 'error');
        const msg = `SteamCMD での導入/更新に失敗しました (code=${code})。空き容量とネット接続を確認してください。`;
        this.log(msg);
        return { ok: false, error: msg };
      }
    }
    return { ok: false, error: 'unreachable' };
  }

  /** Copy DefaultPalWorldSettings.ini -> active config on first install. */
  private seedConfig(): void {
    try {
      if (!fs.existsSync(configFile()) && fs.existsSync(defaultConfigFile())) {
        fs.mkdirSync(path.dirname(configFile()), { recursive: true });
        fs.copyFileSync(defaultConfigFile(), configFile());
        this.log('初期設定ファイルを作成しました。');
      }
    } catch {
      /* non-fatal */
    }
  }

  /**
   * Make sure the server can be controlled over REST: an AdminPassword exists
   * (generated if empty), and the ini has REST on with the same password.
   * Also returns the port / player cap to pass on the command line.
   */
  private prepareConfig(): LaunchPlan {
    const s = readSettings();
    const cfg = PalworldConfig.load();

    if (s.restApiEnabled !== false) {
      let pw = s.adminPassword ?? '';
      if (!pw) {
        // Prefer a password the user already put in the ini; otherwise generate one.
        pw = cfg.getString('AdminPassword') || crypto.randomBytes(12).toString('base64url');
        writeSettings({ adminPassword: pw });
        this.log('管理者パスワードが未設定だったため設定しました（「サーバー設定」で確認・変更できます）。');
      }
      cfg.setBool('RESTAPIEnabled', true);
      cfg.setNumber('RESTAPIPort', s.restApiPort ?? 8212);
      cfg.setString('AdminPassword', pw);
      cfg.save();
    }

    for (const f of worldOptionFiles()) {
      this.log(
        `注意: ${f} があります。このファイルがあると PalWorldSettings.ini の多くの設定（管理者パスワード含む）が無視され、` +
          'アプリから安全に停止できなくなります。設定が反映されない場合は、バックアップしてから削除してください。',
      );
    }

    // The listen port is the app's gamePort, NOT the ini's PublicPort: PublicPort
    // is only what a community server advertises (e.g. a playit.gg public port).
    const gp = Number(s.gamePort);
    return {
      port: Number.isInteger(gp) && gp >= 1 && gp <= 65535 ? gp : 8211,
      players: cfg.getNumber('ServerPlayerMaxNum', 32),
    };
  }

  // ------------------------------------------------------------------
  // Start / stop
  // ------------------------------------------------------------------
  async start(): Promise<StartResult> {
    if (this.child) return { ok: false, error: 'サーバーは既に起動しています。' };
    if (this.status === 'installing' || this.status === 'updating') {
      return { ok: false, error: '導入/更新中は起動できません。' };
    }
    if (!isInstalled()) {
      const msg = 'サーバーが未インストールです。先に「インストール」を実行してください。';
      this.log(msg);
      return { ok: false, error: msg };
    }

    // Run the real server binary directly. The PalServer.exe launcher starts it
    // in a separate console and exits right away, which would leave the real
    // server running but untracked (app shows "stopped", stop doesn't work).
    const exe = shippingExe();
    if (!exe) {
      const msg =
        `サーバー本体が見つかりません (${shippingExeCandidates().map((p) => path.basename(p)).join(' / ')})。` +
        '「更新」を実行してファイルを修復してください。';
      this.log(msg);
      this.setStatus('error');
      return { ok: false, error: msg };
    }

    let plan: LaunchPlan;
    try {
      plan = this.prepareConfig();
    } catch (e) {
      const msg = `設定ファイルの準備に失敗: ${(e as Error).message}`;
      this.log(msg);
      return { ok: false, error: msg };
    }

    if (await udpPortInUse(plan.port)) {
      const msg =
        `UDP ${plan.port} が使用中です。前回の PalServer が残っている可能性があります。` +
        `タスクマネージャーで ${path.basename(exe)} を終了してから起動してください。`;
      this.log(msg);
      this.setStatus('error');
      return { ok: false, error: msg };
    }

    const cwd = serverDir();
    const settings = readSettings();
    const userArgs = (settings.launchArgs ?? '').split(/\s+/).filter(Boolean);
    const has = (list: string[], flag: string) => list.some((a) => a.toLowerCase() === flag.toLowerCase());
    const hasValue = (list: string[], name: string) => list.some((a) => a.toLowerCase().startsWith(`-${name}=`));
    const extra = [...userArgs];
    // The listening port comes from -port= (PublicPort in the ini is only advertised).
    if (!hasValue(extra, 'port')) extra.push(`-port=${plan.port}`);
    if (!hasValue(extra, 'players')) extra.push(`-players=${plan.players}`);
    // The old "performance trio". Official docs (v1.0+): performance is expected
    // to be better WITHOUT these, so they are opt-in now.
    if (settings.legacyPerfFlags === true) {
      for (const f of ['-useperfthreads', '-NoAsyncLoadingThread', '-UseMultithreadForDS']) {
        if (!has(extra, f)) extra.push(f);
      }
    }
    // List the server on the in-game community browser.
    if (settings.publicLobby && !has(extra, '-publiclobby')) extra.push('-publiclobby');

    this.intentionalStop = false;
    this.setStatus('starting');
    this.log(`サーバーを起動します: ${exe} ${extra.join(' ')}`);

    let child: ChildProcess;
    try {
      child = spawn(exe, extra, {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      this.setStatus('error');
      return { ok: false, error: (err as Error).message };
    }
    this.child = child;

    child.stdout?.setEncoding('utf-8');
    child.stderr?.setEncoding('utf-8');
    child.stdout?.on('data', (d: string) => this.logServerChunk(d, 'stdout'));
    child.stderr?.on('data', (d: string) => this.logServerChunk(d, 'stderr'));
    child.on('error', (e) => {
      this.log(`プロセスエラー: ${e.message}`);
      if (this.child === child) this.setStatus('error');
    });
    child.on('exit', (code, signal) => this.onExit(child, code, signal));

    void this.waitUntilReady(child);
    return { ok: true };
  }

  /** Poll the REST API until the server answers, then mark it running. */
  private async waitUntilReady(child: ChildProcess): Promise<void> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    await sleep(3000);
    while (this.child === child && this.status === 'starting') {
      try {
        await rest.info(2500);
        this.startedAt = Date.now();
        this.setStatus('running');
        this.log('サーバーが起動しました。');
        return;
      } catch (e) {
        if (Date.now() > deadline) {
          this.startedAt = Date.now();
          this.setStatus('running');
          this.log(
            `サーバーは動いていますが REST API に応答がありません（${(e as Error).message}）。` +
              '停止・プレイヤー一覧が使えない可能性があります。',
          );
          return;
        }
      }
      await sleep(3000);
    }
  }

  private waitForExit(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => child.once('exit', () => resolve()));
  }

  /**
   * Save, ask the server to shut down, and resolve once the process has really
   * exited. Force-kills only this same process, and only if it doesn't exit in
   * time. (v0.2.1 armed a 10s kill timer that was never cleared, so a restart
   * killed the NEW server 10s later without saving.)
   */
  stop(opts: StopOptions = {}): Promise<StartResult> {
    const child = this.child;
    if (!child) return Promise.resolve({ ok: false, error: 'サーバーは起動していません。' });
    if (this.stopPromise) return this.stopPromise;

    const waitSec = Math.max(1, Math.floor(opts.waitSec ?? 1));
    const message = opts.message ?? 'サーバーを停止します';

    this.stopPromise = (async (): Promise<StartResult> => {
      this.intentionalStop = true;
      this.setStatus('stopping');
      const exited = this.waitForExit(child);
      const s = readSettings();

      let graceful = false;
      if (s.restApiEnabled !== false && s.adminPassword) {
        this.log('REST API 経由で安全に停止します...');
        try {
          await rest.save();
          await rest.shutdown(waitSec, message);
          graceful = true;
        } catch (e) {
          this.log(`安全な停止に失敗、強制停止を試みます: ${(e as Error).message}`);
          try {
            await rest.forceStop();
          } catch {
            /* fall through to kill */
          }
        }
      } else {
        this.log('REST API が使えないため、保存せずに停止します。');
      }

      const limit = graceful ? waitSec * 1000 + STOP_GRACE_MS : 10_000;
      const inTime = await Promise.race([exited.then(() => true), sleep(limit).then(() => false)]);
      if (!inTime && this.child === child) {
        this.log('時間内に停止しなかったため強制終了します。');
        killTree(child);
        await exited;
      }
      return { ok: true };
    })().finally(() => {
      this.stopPromise = null;
    });
    return this.stopPromise;
  }

  async restart(opts: StopOptions = {}): Promise<StartResult> {
    if (this.child) {
      const r = await this.stop(opts);
      if (!r.ok) return r;
      await sleep(1500); // let the OS release the UDP port
    }
    return this.start();
  }

  /** App is quitting (tray quit / update install): save and stop if running. */
  async shutdownForQuit(): Promise<void> {
    if (!this.child) return;
    await this.stop({ waitSec: 1 });
  }

  private restReady(): StartResult | null {
    const s = readSettings();
    if (s.restApiEnabled === false || !s.adminPassword) {
      return { ok: false, error: 'REST API が無効か AdminPassword が未設定です。設定を確認してください。' };
    }
    return null;
  }

  /** Broadcast a message to everyone in-game (REST /announce). */
  async announce(message: string): Promise<StartResult> {
    const msg = message.trim();
    if (!msg) return { ok: false, error: '空のメッセージです。' };
    const bad = this.restReady();
    if (bad) return bad;
    try {
      await rest.announce(msg);
      this.log(`[announce] ${msg}`, 'rcon');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /** Kick a player by their REST userId (REST /kick). */
  async kickPlayer(userId: string): Promise<StartResult> {
    const id = userId.trim();
    if (!id) return { ok: false, error: 'ユーザーIDが空です。' };
    const bad = this.restReady();
    if (bad) return bad;
    try {
      await rest.kick(id);
      this.log(`[kick] ${id}`, 'rcon');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /** Ban a player by their REST userId (REST /ban). */
  async banPlayer(userId: string): Promise<StartResult> {
    const id = userId.trim();
    if (!id) return { ok: false, error: 'ユーザーIDが空です。' };
    const bad = this.restReady();
    if (bad) return bad;
    try {
      await rest.ban(id);
      this.log(`[ban] ${id}`, 'rcon');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /** Lift a ban by REST userId (REST /unban). */
  async unbanPlayer(userId: string): Promise<StartResult> {
    const id = userId.trim();
    if (!id) return { ok: false, error: 'ユーザーIDが空です。' };
    const bad = this.restReady();
    if (bad) return bad;
    try {
      await rest.unban(id);
      this.log(`[unban] ${id}`, 'rcon');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /** Save the world now (REST /save). */
  async saveWorld(): Promise<StartResult> {
    const bad = this.restReady();
    if (bad) return bad;
    try {
      await rest.save();
      this.log('[save] ワールドを保存しました。', 'rcon');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  private onExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.child !== child) return; // stale process
    this.child = null;
    this.startedAt = null;
    this.log(`サーバープロセスが終了しました (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);

    const crashed = !this.intentionalStop;
    this.intentionalStop = false;
    if (!crashed) {
      this.setStatus('stopped');
      return;
    }

    this.setStatus('error');
    if (!readSettings().autoRestart) return;

    // Back off, and give up on a crash loop instead of restarting forever.
    const now = Date.now();
    this.crashTimes = this.crashTimes.filter((t) => now - t < CRASH_WINDOW_MS);
    this.crashTimes.push(now);
    if (this.crashTimes.length > CRASH_MAX_RESTARTS) {
      this.log(`10分間に${CRASH_MAX_RESTARTS}回以上落ちたため、自動再起動を止めました。ログを確認してください。`);
      return;
    }
    const delay = 5000 * this.crashTimes.length;
    this.log(`自動再起動が有効です。${delay / 1000}秒後に再起動します...`);
    setTimeout(() => {
      if (!this.child && this.status === 'error') void this.start();
    }, delay);
  }

  /** Last resort: kill without saving. */
  forceStop(): void {
    if (this.child) {
      this.intentionalStop = true;
      killTree(this.child);
    }
  }

  /** Delete the installed Palworld server files (frees disk space). */
  async uninstall(): Promise<StartResult> {
    if (this.child) {
      return { ok: false, error: '起動中はアンインストールできません。先に停止してください。' };
    }
    try {
      fs.rmSync(serverDir(), { recursive: true, force: true });
      this.startedAt = null;
      this.setStatus('not-installed');
      this.log('サーバーをアンインストールしました。');
      return { ok: true };
    } catch (e) {
      this.log(`アンインストールに失敗: ${(e as Error).message}`);
      return { ok: false, error: (e as Error).message };
    }
  }

  /** Delete just the world/save data (keeps the server install intact). */
  deleteWorldData(): StartResult {
    if (this.child) {
      return { ok: false, error: '起動中はワールドを削除できません。先に停止してください。' };
    }
    try {
      const dir = saveDir();
      if (!fs.existsSync(dir)) {
        this.log('削除対象のワールドデータが見つかりませんでした。');
        return { ok: true };
      }
      fs.rmSync(dir, { recursive: true, force: true });
      this.log('ワールドデータ（セーブ）を削除しました。次回の起動で新しいワールドが作成されます。');
      return { ok: true };
    } catch (e) {
      this.log(`ワールド削除に失敗: ${(e as Error).message}`);
      return { ok: false, error: (e as Error).message };
    }
  }
}

export const serverManager = new ServerManager();
