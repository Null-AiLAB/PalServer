// Filesystem locations for Palworld Server Manager.
// Adapted from bedrock-server-manager/src/main/paths.ts (MIT, (c) 2026 yuzum).

import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { readSettings } from './settings';

/** Root data folder inside the user's app data (persists across updates). */
export function dataDir(): string {
  return path.join(app.getPath('userData'), 'data');
}

/** Downloaded helper binaries (SteamCMD, playit). */
export function binDir(): string {
  return path.join(dataDir(), 'bin');
}

/** Default SteamCMD folder. */
export function defaultSteamCmdDir(): string {
  return path.join(binDir(), 'steamcmd');
}

/** Path to steamcmd.exe (Windows). */
export function steamCmdExe(): string {
  const dir = readSettings().steamCmdDir || defaultSteamCmdDir();
  return path.join(dir, process.platform === 'win32' ? 'steamcmd.exe' : 'steamcmd.sh');
}

/** Default install folder for the Palworld dedicated server. */
export function defaultServerDir(): string {
  return path.join(dataDir(), 'PalServer');
}

export function serverDir(): string {
  return readSettings().serverDir || defaultServerDir();
}

/** Path to the launcher shipped at the top of the server folder. */
export function palServerExe(): string {
  return path.join(serverDir(), process.platform === 'win32' ? 'PalServer.exe' : 'PalServer.sh');
}

/**
 * The real server binary. PalServer.exe is only a launcher that starts this in
 * a separate console and returns, so we run this directly to keep the real PID
 * (stop / crash detection / metrics). Current builds ship the "-Cmd" name; the
 * plain name is kept for older builds.
 */
export function shippingExeCandidates(): string[] {
  const bin = path.join(serverDir(), 'Pal', 'Binaries', 'Win64');
  return [
    path.join(bin, 'PalServer-Win64-Shipping-Cmd.exe'),
    path.join(bin, 'PalServer-Win64-Shipping.exe'),
  ];
}

export function shippingExe(): string | null {
  return shippingExeCandidates().find((p) => fs.existsSync(p)) ?? null;
}

/** Active config file (the one the server actually reads). */
export function configFile(): string {
  return path.join(serverDir(), 'Pal', 'Saved', 'Config', 'WindowsServer', 'PalWorldSettings.ini');
}

/** The default/template config shipped with the server. */
export function defaultConfigFile(): string {
  return path.join(serverDir(), 'DefaultPalWorldSettings.ini');
}

/** The save data folder (used for backups and world deletion). */
export function saveDir(): string {
  return path.join(serverDir(), 'Pal', 'Saved', 'SaveGames');
}

/**
 * WorldOption.sav files in the save folder. If one exists, Palworld reads most
 * world settings (including AdminPassword, usually empty there) from it and
 * ignores PalWorldSettings.ini.
 */
export function worldOptionFiles(): string[] {
  const root = path.join(saveDir(), '0');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(root, d.name, 'WorldOption.sav'))
    .filter((p) => fs.existsSync(p));
}

export function isInstalled(): boolean {
  return fs.existsSync(palServerExe());
}

export function ensureDirs(): void {
  for (const d of [dataDir(), binDir()]) {
    fs.mkdirSync(d, { recursive: true });
  }
}
