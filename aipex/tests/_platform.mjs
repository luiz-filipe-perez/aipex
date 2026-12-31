// Shared by tests that depend on the platform. A skip always says why, and what a Windows user does not get.
import fs from 'node:fs';
import path from 'node:path';

export const WIN = process.platform === 'win32';
export const skipWin = (why) => (WIN ? why : false);

/** A minimal PATH that finds git: the POSIX string given, or on Windows the folders that hold git.exe plus System32. */
export const sysPath = (posix = '/usr/local/bin:/usr/bin:/bin') => (WIN
  ? [...String(process.env.PATH || '').split(';').filter((d) => d && fs.existsSync(path.join(d, 'git.exe'))), path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')].join(';')
  : posix);
