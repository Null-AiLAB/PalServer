// Parser / serializer for Palworld's PalWorldSettings.ini.
//
// All gameplay/server settings live on a single line:
//
//   [/Script/Pal.PalGameWorldSettings]
//   OptionSettings=(Difficulty=None,ServerName="My Server",PublicPort=8211,...)
//
// Values you don't touch keep their exact original text (e.g. 1.000000) and
// only changed keys are re-rendered.
//
// v0.2 changes:
//  - Keys whose on-disk form is an unquoted token (enums like DeathPenalty=All,
//    tuples like CrossplayPlatforms=(Steam,Xbox)) stay unquoted even when the
//    key is missing from the file. Previously they were written as "All" /
//    "(Steam,Xbox)", which Palworld does not accept.
//  - Original line endings (CRLF) and BOM are preserved.
//  - Invalid numbers (NaN / empty field) are rejected instead of becoming 0.
//  - Writes are atomic (temp file + rename).

import fs from 'node:fs';
import path from 'node:path';
import type { PalOptionValue, PalOptions } from '../shared/types';
import { configFile, defaultConfigFile } from './paths';

interface Entry {
  key: string;
  raw: string; // exact token as it appears after "Key="
  quoted: boolean;
}

const OPTION_RE = /OptionSettings\s*=\s*\((.*)\)\s*$/m;
const SECTION = '[/Script/Pal.PalGameWorldSettings]';
const SKELETON = `${SECTION}\nOptionSettings=(Difficulty=None,PublicPort=8211)\n`;

/**
 * Keys that Palworld stores as bare tokens, not quoted strings.
 * Anything not listed here and not boolean/number is written quoted.
 */
const UNQUOTED_KEYS = new Set([
  'Difficulty',
  'RandomizerType',
  'DeathPenalty',
  'LogFormatType',
  'CrossplayPlatforms',
  'AllowConnectPlatform',
]);

/**
 * Hard limits for keys where an out-of-range value breaks the server.
 * (The renderer turns an emptied number field into 0; PublicPort=0 must never be written.)
 */
const NUMBER_RANGES: Record<string, [number, number]> = {
  PublicPort: [1, 65535],
  RCONPort: [1, 65535],
  RESTAPIPort: [1, 65535],
  ServerPlayerMaxNum: [1, 32],
  CoopPlayerMaxNum: [1, 32],
};

/** Split the inner CSV, respecting double-quoted strings and nested parens. */
function splitTopLevel(inner: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let inStr = false;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inStr) {
      cur += ch;
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; cur += ch; continue; }
    if (ch === '(') { depth++; cur += ch; continue; }
    if (ch === ')') { depth--; cur += ch; continue; }
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '') parts.push(cur);
  return parts;
}

function parseValue(raw: string): PalOptionValue {
  const v = raw.trim();
  if (v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1);
  if (/^-?\d+$/.test(v)) return parseInt(v, 10);
  if (/^-?\d*\.\d+(e[-+]?\d+)?$/i.test(v)) return parseFloat(v);
  if (v === 'True') return true;
  if (v === 'False') return false;
  return v; // enum / tuple token: None / All / (Steam,Xbox) ...
}

export class PalworldConfig {
  private lines: string[] = [];
  private eol = '\n';
  private optionLineIndex = -1;
  private entries: Entry[] = [];
  /** Problems found while applying a patch (shown to the user). */
  readonly warnings: string[] = [];

  /** Load the active config; if it does not exist, seed from the default template. */
  static load(): PalworldConfig {
    const cfg = new PalworldConfig();
    cfg.parse(readRawConfig());
    return cfg;
  }

  static fromText(text: string): PalworldConfig {
    const cfg = new PalworldConfig();
    cfg.parse(text);
    return cfg;
  }

  private parse(text: string): void {
    this.eol = text.includes('\r\n') ? '\r\n' : '\n';
    this.lines = text.split(/\r?\n/);
    this.optionLineIndex = this.lines.findIndex((l) => OPTION_RE.test(l));
    this.entries = [];
    if (this.optionLineIndex === -1) return;

    const m = this.lines[this.optionLineIndex].match(OPTION_RE);
    if (!m) return;
    for (const part of splitTopLevel(m[1])) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      const key = part.slice(0, eq).trim();
      const raw = part.slice(eq + 1).trim();
      this.entries.push({ key, raw, quoted: raw.startsWith('"') });
    }
  }

  has(key: string): boolean {
    return this.entries.some((e) => e.key === key);
  }

  get(key: string): PalOptionValue | undefined {
    const e = this.entries.find((x) => x.key === key);
    return e ? parseValue(e.raw) : undefined;
  }

  getString(key: string): string {
    const v = this.get(key);
    return v === undefined ? '' : String(v);
  }

  getNumber(key: string, fallback: number): number {
    const v = Number(this.get(key));
    return Number.isFinite(v) && v > 0 ? v : fallback;
  }

  toObject(): PalOptions {
    const out: PalOptions = {};
    for (const e of this.entries) out[e.key] = parseValue(e.raw);
    return out;
  }

  private setRaw(key: string, raw: string, quoted: boolean): void {
    const e = this.entries.find((x) => x.key === key);
    if (e) {
      e.raw = raw;
      e.quoted = quoted;
    } else {
      this.entries.push({ key, raw, quoted });
    }
  }

  setString(key: string, value: string): void {
    if (value.includes('"')) {
      this.warnings.push(`${key}: ダブルクォート(")は使えないため取り除きました。`);
    }
    this.setRaw(key, `"${value.replace(/"/g, '')}"`, true);
  }
  setNumber(key: string, value: number): void {
    const range = NUMBER_RANGES[key];
    if (!Number.isFinite(value) || (range && (value < range[0] || value > range[1]))) {
      this.warnings.push(
        `${key}: ${value} は範囲外のため変更しませんでした` + (range ? `（${range[0]}〜${range[1]}）。` : '。'),
      );
      return;
    }
    this.setRaw(key, String(value), false);
  }
  setBool(key: string, value: boolean): void {
    this.setRaw(key, value ? 'True' : 'False', false);
  }
  /** Enum-style / tuple token (unquoted), e.g. DeathPenalty=All, CrossplayPlatforms=(Steam,Xbox). */
  setEnum(key: string, token: string): void {
    const t = token.trim();
    if (!/^[A-Za-z0-9_]+$|^\([A-Za-z0-9_,\s]*\)$/.test(t)) {
      this.warnings.push(`${key}: "${t}" は使えない形式のため変更しませんでした。`);
      return;
    }
    this.setRaw(key, t.replace(/\s+/g, ''), false);
  }

  /** Apply a typed patch, inferring the on-disk form from the JS type, the known schema and prior quoting. */
  apply(patch: PalOptions): void {
    for (const [key, value] of Object.entries(patch)) {
      if (typeof value === 'boolean') this.setBool(key, value);
      else if (typeof value === 'number') this.setNumber(key, value);
      else {
        const prev = this.entries.find((e) => e.key === key);
        const unquoted = UNQUOTED_KEYS.has(key) || (prev !== undefined && !prev.quoted);
        if (unquoted) this.setEnum(key, value);
        else this.setString(key, value);
      }
    }
  }

  serialize(): string {
    const inner = this.entries.map((e) => `${e.key}=${e.raw}`).join(',');
    const optionLine = `OptionSettings=(${inner})`;
    const lines = [...this.lines];
    if (this.optionLineIndex >= 0) {
      lines[this.optionLineIndex] = optionLine;
    } else {
      // Keep the section header if present, otherwise add it.
      const sec = lines.findIndex((l) => l.trim().toLowerCase() === SECTION.toLowerCase());
      if (sec >= 0) lines.splice(sec + 1, 0, optionLine);
      else lines.unshift(SECTION, optionLine);
    }
    return lines.join(this.eol);
  }

  save(): void {
    writeRawConfig(this.serialize());
  }
}

/** Read the raw active config text (falls back to the default template). */
export function readRawConfig(): string {
  const active = configFile();
  if (fs.existsSync(active)) return fs.readFileSync(active, 'utf-8');
  if (fs.existsSync(defaultConfigFile())) return fs.readFileSync(defaultConfigFile(), 'utf-8');
  return SKELETON;
}

/** Overwrite the active config with raw text (atomic). */
export function writeRawConfig(text: string): void {
  const active = configFile();
  fs.mkdirSync(path.dirname(active), { recursive: true });
  const tmp = `${active}.tmp`;
  fs.writeFileSync(tmp, text, 'utf-8');
  fs.renameSync(tmp, active);
}
