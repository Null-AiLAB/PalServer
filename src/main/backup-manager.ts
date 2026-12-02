// Backup/restore of the Palworld save folder (SaveGames).
// Adapted from bedrock-server-manager (MIT, (c) 2026 yuzum).
//
// v0.2 fixes vs v0.1:
//  - Backups taken while the server runs first ask it to Save, so the zip is a
//    consistent snapshot instead of whatever happened to be on disk.
//  - Restore is refused while the server runs (it would be overwritten on the
//    next autosave, or corrupt the world), takes a safety backup first, and
//    clears the folder before extracting (v0.1 overlaid files, leaving stale
//    player data from the newer save mixed into the older one).
//  - Backup ids from the renderer are validated (no "../").
//  - Old backups are pruned (settings.backupKeep, default 20) so scheduled
//    backups cannot fill the disk.

import { app, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { BackupInfo, StartResult } from '../shared/types';
import { saveDir } from './paths';
import { readSettings } from './settings';
import { serverManager } from './server-manager';
import * as rest from './rest-api';

function backupsDir(): string {
  const d = path.join(app.getPath('userData'), 'backups');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function stampLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function listBackups(): BackupInfo[] {
  const dir = backupsDir();
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { id: f, name: f.replace(/\.zip$/, ''), ts: st.mtimeMs, size: st.size };
    })
    .sort((a, b) => b.ts - a.ts);
}

function prune(): void {
  const keep = readSettings().backupKeep ?? 20;
  if (keep <= 0) return;
  for (const b of listBackups().filter((x) => !x.id.startsWith('before-restore-')).slice(keep)) {
    fs.rmSync(path.join(backupsDir(), b.id), { force: true });
  }
}

function zipSaveFolder(prefix: string): string {
  const src = saveDir();
  const zip = new AdmZip();
  zip.addLocalFolder(src);
  const file = path.join(backupsDir(), `${prefix}${stampLocal()}.zip`);
  zip.writeZip(file);
  return file;
}

export async function createBackup(): Promise<StartResult> {
  try {
    if (!fs.existsSync(saveDir())) return { ok: false, error: 'セーブデータが見つかりません。' };
    if (serverManager.isRunning()) {
      try {
        await rest.save();
      } catch (e) {
        return { ok: false, error: `保存命令に失敗したためバックアップを中止しました: ${(e as Error).message}` };
      }
    }
    zipSaveFolder('save-');
    prune();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function restoreBackup(id: string): Promise<StartResult> {
  try {
    if (serverManager.isRunning()) {
      return { ok: false, error: 'サーバー起動中は復元できません。先に停止してください。' };
    }
    if (path.basename(id) !== id || !id.endsWith('.zip')) {
      return { ok: false, error: '不正なバックアップ名です。' };
    }
    const file = path.join(backupsDir(), id);
    if (!fs.existsSync(file)) return { ok: false, error: 'バックアップが見つかりません。' };

    const dest = saveDir();
    if (fs.existsSync(dest)) {
      zipSaveFolder('before-restore-'); // safety net: the current state can be restored again
      fs.rmSync(dest, { recursive: true, force: true });
    }
    fs.mkdirSync(dest, { recursive: true });
    new AdmZip(file).extractAllTo(dest, true);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function openBackupsFolder(): void {
  void shell.openPath(backupsDir());
}
