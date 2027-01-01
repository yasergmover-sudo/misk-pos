/* Local runtime configuration: where the app lives, where its data lives, which port it uses. */
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

/* fileURLToPath, not new URL(...).pathname: on Windows the pathname keeps a
   leading slash before the drive and keeps %20 for spaces, so the packaged app
   looked for schema.sql in \C:\Program%20Files\... and the server exited 1. */
export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 7317;

export function port() {
  const raw = process.env.MISK_PORT;
  if (!raw) return DEFAULT_PORT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`MISK_PORT must be a port number, got ${raw}`);
  }
  return value;
}

/* One data directory per user, per platform, the way desktop apps do it. */
export function dataDir() {
  if (process.env.MISK_DATA_DIR) return path.resolve(process.env.MISK_DATA_DIR);

  const home = os.homedir();

  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || process.env.APPDATA || path.join(home, 'AppData', 'Local');
    return path.join(base, 'Misk');
  }

  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Misk');
  }

  const base = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(base, 'misk');
}

export function dbFile(dir = dataDir()) {
  if (process.env.MISK_DB_PATH) return path.resolve(process.env.MISK_DB_PATH);
  return path.join(dir, 'misk.sqlite');
}

export function publicDir() {
  return path.join(APP_ROOT, 'public');
}
