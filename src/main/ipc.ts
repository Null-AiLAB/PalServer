// IPC wiring: exposes main-process managers to the renderer and forwards events.
// Adapted from bedrock-server-manager/src/main/ipc.ts (MIT, (c) 2026 yuzum).

import { ipcMain, shell, app, type BrowserWindow } from 'electron';
import os from 'node:os';
import fs from 'node:fs';
import type { AppSettings, PalOptions } from '../shared/types';
import { serverManager } from './server-manager';
import { decodeSecret, playitManager } from './playit-manager';
import { PalworldConfig, readRawConfig, writeRawConfig } from './palworld-config';
import { readSettings, writeSettings } from './settings';
import { defaultConfigFile, isInstalled, serverDir } from './paths';
import { checkForUpdates, downloadUpdate, quitAndInstall } from './updater';
import * as rest from './rest-api';
import { sampleMetrics } from './metrics';
import { listBackups, createBackup, restoreBackup, openBackupsFolder } from './backup-manager';
import { getSchedule, setSchedule } from './scheduler';
import { appendLog, openLogsFolder } from './logger';
import type { ScheduleEntry } from '../shared/types';

type GetWindow = () => BrowserWindow | null;

/** Adapters that are never the "same house" LAN (Docker, WSL, VPNs, VMs...). */
const VIRTUAL_IF = /vethernet|docker|wsl|hyper-v|virtualbox|vmware|vpn|tailscale|zerotier|hamachi|radmin|loopback|wireguard|proton/i;

function isPrivate(ip: string): boolean {
  return /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

/** Best guess at the address friends on the same Wi-Fi/LAN should use. */
function lanAddress(): string {
  const cands: { ip: string; score: number }[] = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const ni of ifs[name] ?? []) {
      if (ni.family !== 'IPv4' || ni.internal) continue;
      let score = 0;
      if (isPrivate(ni.address)) score += 2;
      if (ni.address.startsWith('192.168.')) score += 1;
      if (VIRTUAL_IF.test(name)) score -= 5;
      if (ni.address.startsWith('169.254.')) score -= 5;
      cands.push({ ip: ni.address, score });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  return cands[0]?.ip ?? '127.0.0.1';
}

export function registerIpc(getWindow: GetWindow): void {
  const send = (channel: string, payload: unknown) => {
    getWindow()?.webContents.send(channel, payload);
  };

  // Push an updated roster to the renderer (best effort).
  const pushPlayers = () => {
    const s = readSettings();
    if (s.restApiEnabled === false || !s.adminPassword) return;
    if (serverManager.getStatus() !== 'running') return;
    rest
      .players()
      .then((list) => send('player:list', list))
      .catch(() => {
        /* ignore */
      });
  };

  serverManager.on('log', (l) => {
    send('server:log', l);
    appendLog(l);
  });
  serverManager.on('status', (s) => {
    send('server:status', s);
    const st = readSettings();
    if (st.playitAutoStart && st.playitSecret) {
      if (s === 'starting') void playitManager.enable();
      else if (s === 'stopped' || s === 'not-installed' || s === 'error') playitManager.disable();
    }
    // Roster: fetch once shortly after the server is up; clear it when it stops.
    if (s === 'running') {
      setTimeout(pushPlayers, 5000);
    } else if (s === 'stopped' || s === 'not-installed' || s === 'error') {
      send('player:list', []);
    }
  });
  // Refresh the roster only when a join/leave was detected in the server log.
  serverManager.on('players-changed', pushPlayers);
  playitManager.on('status', (s) => send('playit:status', s));

  // Server-reported metrics (fps/players/etc) are fetched in the background and
  // cached, so the 2s metrics tick never waits on a REST round-trip (keeps the
  // UI light and avoids header flicker).
  let restMetricsBusy = false;
  let lastServerMetrics: {
    serverFps?: number;
    players?: number;
    maxPlayers?: number;
    days?: number;
  } = {};

  setInterval(() => {
    void sampleMetrics().then((m) => {
      const running = serverManager.getStatus() === 'running';
      if (!running) {
        lastServerMetrics = {};
        send('system:metrics', m);
        return;
      }
      const s = readSettings();
      if (s.restApiEnabled !== false && s.adminPassword && !restMetricsBusy) {
        restMetricsBusy = true;
        rest
          .metrics()
          .then((rm) => {
            lastServerMetrics = {
              serverFps: rm.serverfps,
              players: rm.currentplayernum,
              maxPlayers: rm.maxplayernum,
              days: rm.days,
            };
          })
          .catch(() => {
            /* keep last known values */
          })
          .finally(() => {
            restMetricsBusy = false;
          });
      }
      send('system:metrics', { ...m, ...lastServerMetrics });
    });
  }, 2000);

  // lifecycle
  ipcMain.handle('server:status', () => serverManager.getStatus());
  ipcMain.handle('server:start', () => serverManager.start());
  ipcMain.handle('server:stop', () => serverManager.stop());
  ipcMain.handle('server:restart', () => serverManager.restart());
  ipcMain.handle('server:announce', (_e, message: string) => serverManager.announce(message));
  ipcMain.handle('server:kick', (_e, userId: string) => serverManager.kickPlayer(userId));
  ipcMain.handle('server:ban', (_e, userId: string) => serverManager.banPlayer(userId));
  ipcMain.handle('server:unban', (_e, userId: string) => serverManager.unbanPlayer(userId));
  ipcMain.handle('server:save', () => serverManager.saveWorld());

  // install / update
  ipcMain.handle('setup:installOrUpdate', () => serverManager.installOrUpdate());
  ipcMain.handle('setup:getInstallState', () => ({ installed: isInstalled() }));
  ipcMain.handle('setup:uninstall', () => serverManager.uninstall());
  ipcMain.handle('server:deleteWorld', () => serverManager.deleteWorldData());

  // config (PalWorldSettings.ini)
  // Show every key the installed server knows about: keys that a server update
  // added to DefaultPalWorldSettings.ini are missing from an older
  // PalWorldSettings.ini and would otherwise be invisible in the settings tab.
  ipcMain.handle('config:get', () => {
    const active = PalworldConfig.load().toObject();
    try {
      if (fs.existsSync(defaultConfigFile())) {
        const defaults = PalworldConfig.fromText(fs.readFileSync(defaultConfigFile(), 'utf-8')).toObject();
        for (const [k, v] of Object.entries(defaults)) if (!(k in active)) active[k] = v;
      }
    } catch {
      /* show what we have */
    }
    return active;
  });
  ipcMain.handle('config:set', (_e, patch: PalOptions) => {
    try {
      const cfg = PalworldConfig.load();
      cfg.apply(patch);
      cfg.save();
      // values that were rejected (out of range etc.) come back as a message
      return cfg.warnings.length ? { ok: true, error: cfg.warnings.join('\n') } : { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  // app settings
  // playitSecret is stored encrypted; the renderer gets the plain value back for
  // its input field, and may only change it through playit:setSecret.
  const forRenderer = (s: AppSettings): AppSettings => ({ ...s, playitSecret: decodeSecret(s.playitSecret) });
  ipcMain.handle('settings:get', () => forRenderer(readSettings()));
  ipcMain.handle('settings:set', (_e, patch: Partial<AppSettings>) => {
    const { playitSecret: _ignored, ...safe } = patch;
    return forRenderer(writeSettings(safe));
  });

  // raw ini editing
  ipcMain.handle('config:getRaw', () => readRawConfig());
  ipcMain.handle('config:setRaw', (_e, text: string) => {
    try {
      writeRawConfig(text);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  // backups
  ipcMain.handle('backup:list', () => listBackups());
  ipcMain.handle('backup:create', () => createBackup());
  ipcMain.handle('backup:restore', (_e, id: string) => restoreBackup(id));
  ipcMain.handle('backup:openFolder', () => openBackupsFolder());

  // players via REST API
  ipcMain.handle('player:show', async () => {
    const s = readSettings();
    if (s.restApiEnabled === false || !s.adminPassword) return [];
    try {
      return await rest.players();
    } catch {
      return [];
    }
  });

  // playit.gg
  ipcMain.handle('playit:status', () => playitManager.getStatus());
  ipcMain.handle('playit:enable', () => playitManager.enable());
  ipcMain.handle('playit:disable', () => playitManager.disable());
  ipcMain.handle('playit:setSecret', (_e, secret: string) => playitManager.setSecret(secret));
  ipcMain.handle('playit:setAddress', (_e, address: string) => playitManager.setAddress(address));

  // scheduler
  ipcMain.handle('schedule:get', () => getSchedule());
  ipcMain.handle('schedule:set', (_e, entries: ScheduleEntry[]) => setSchedule(entries));

  // logs
  ipcMain.handle('log:openFolder', () => openLogsFolder());

  // open the server files folder
  ipcMain.handle('system:openServerFolder', () => {
    const dir = serverDir();
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });

  // misc
  ipcMain.handle('system:lanAddress', () => lanAddress());
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) return;
    return shell.openExternal(url);
  });

  // in-app updates
  ipcMain.handle('app:getVersion', () => app.getVersion());
  ipcMain.handle('update:check', () => checkForUpdates());
  ipcMain.handle('update:download', () => downloadUpdate());
  ipcMain.handle('update:install', async () => {
    // save + stop the server before the installer replaces the app
    await serverManager.shutdownForQuit();
    playitManager.forceStop();
    quitAndInstall();
  });
}
