// Spec 027 §3.2-§3.6: safe execution and file reading for usage readers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { inside } from '../paths.mjs';
import { getUsageParser } from './index.mjs';

const ENV_ALLOWLIST = ['PATH', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL', 'TMPDIR', 'SystemRoot', 'AIPEX_HOME'];
const MAX_CMD_BYTES = 1 << 20; // 1 MiB
const MAX_COUNTED_BYTES = 64 << 20; // 64 MiB
const DEFAULT_WINDOW_MS = 7 * 86400000;

const sha = (s) => `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
const iso = (ms) => new Date(ms).toISOString();
const homeOf = (env) => (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();

/** Allowlisted environment for spawned usage commands (Spec 027 §3.2, X6). */
export function cleanEnv(env = process.env) {
  const out = {};
  for (const k of ENV_ALLOWLIST) {
    if (env[k] !== undefined) out[k] = env[k];
  }
  return out;
}

function expandHome(pattern, env) {
  if (pattern === '~') return homeOf(env);
  if (pattern.startsWith('~/')) return path.join(homeOf(env), pattern.slice(2));
  return pattern;
}

function collectFiles(baseDir, cutoffMs) {
  const out = [];
  const baseReal = fs.realpathSync(baseDir);
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      const lst = fs.lstatSync(p);
      let real;
      try { real = fs.realpathSync(p); } catch { continue; }
      if (!inside(real, baseReal)) continue; // never follow a link that leaves the declared folder
      if (lst.isDirectory() || (lst.isSymbolicLink() && fs.statSync(real).isDirectory())) walk(real);
      else {
        const st = fs.statSync(real);
        if (st.isFile() && st.mtimeMs >= cutoffMs) out.push({ path: real, size: st.size });
      }
    }
  };
  walk(baseReal);
  return out;
}

/** Read-only single-pass file collector for `counted` readers (Spec 027 §3.2, X9). */
export function readCountedFiles(patterns, { env = process.env, now, longestWindowMs = DEFAULT_WINDOW_MS, maxBytes = MAX_COUNTED_BYTES } = {}) {
  const cutoffMs = now - longestWindowMs;
  let anyBase = false;
  const chunks = [];
  let total = 0;

  for (const pat of patterns) {
    const resolved = expandHome(pat, env);
    if (!fs.existsSync(resolved)) continue;
    anyBase = true;
    try {
      const lst = fs.lstatSync(resolved);
      if (lst.isFile()) {
        if (lst.mtimeMs < cutoffMs) continue;
        if (total + lst.size > maxBytes) return { failure: { code: 'SOURCE_ERROR' } };
        chunks.push(fs.readFileSync(resolved, 'utf8'));
        total += lst.size;
      } else if (lst.isDirectory()) {
        for (const f of collectFiles(resolved, cutoffMs)) {
          if (total + f.size > maxBytes) return { failure: { code: 'SOURCE_ERROR' } };
          chunks.push(fs.readFileSync(f.path, 'utf8'));
          total += f.size;
        }
      }
    } catch {
      return { failure: { code: 'SOURCE_ERROR' } };
    }
  }
  if (!anyBase) return { failure: { code: 'SOURCE_ABSENT' } };
  return { text: chunks.join('\n') };
}

/** Runs one harness reader (user command override or shipped adapter) and returns observation/failure entries. */
export function runUsageReader({ harness, adapter, userCmd = null, accounts = [], manualCaps = {}, limitsCfg = {}, env = process.env, now, timeoutMs = 5000 }) {
  const hasShipped = adapter && adapter.usage && adapter.usage !== 'none' && adapter.reader;
  if (!userCmd && !hasShipped) return { entries: [], usedNetwork: false };

  const failAll = (code) => ({
    entries: accounts.map((a) => ({ origin: 'cli', harness, accountRef: a.id, observedAt: iso(now), failure: { code } })),
    usedNetwork: false,
  });

  if (!userCmd && adapter.usage === 'reported' && adapter.reader.networkByCli === true) {
    const enabled = limitsCfg.readers && limitsCfg.readers[harness] && limitsCfg.readers[harness].enabled === true;
    if (!enabled) return failAll('NOT_CONFIGURED');
  }

  let text;
  let usedNetwork = false;
  const cmd = userCmd || (adapter?.usage === 'reported' ? adapter.reader.command : null);
  const parseId = (hasShipped && adapter.reader.parse) || 'mapPlanLimits';
  const parser = getUsageParser(parseId);
  if (!parser) return failAll('PARSE_ERROR');

  if (cmd) {
    usedNetwork = Boolean(!userCmd && hasShipped && adapter.reader.networkByCli === true);
    try {
      text = execFileSync(cmd[0], cmd.slice(1), {
        env: cleanEnv(env),
        cwd: os.tmpdir(),
        encoding: 'utf8',
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_CMD_BYTES,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        shell: false,
      });
    } catch (err) {
      return failAll(err && err.code === 'ENOENT' ? 'SOURCE_ABSENT' : 'SOURCE_ERROR');
    }
  } else {
    const read = readCountedFiles(adapter.reader.files, { env, now });
    if (read.failure) return failAll(read.failure.code);
    text = read.text;
  }

  const forOne = (acct) => parser(text, {
    now, account: { id: acct?.id ?? null, harness }, manualCaps,
    ownsIdentity: (identity) => typeof identity === 'string' && acct != null && sha(`${harness}:${identity}`) === acct.id,
  });
  // Several accounts of one harness: each reads its own entry of a list (QA-E N5).
  if (accounts.length > 1) {
    const entries = [];
    const unmapped = new Map();
    for (const a of accounts) {
      const p = forOne(a);
      if (p.failure) { entries.push({ origin: 'cli', harness, accountRef: a.id, observedAt: iso(now), failure: { code: p.failure.code } }); continue; }
      if (!p.identity) { entries.push({ origin: 'cli', harness, accountRef: a.id, observedAt: iso(now), failure: { code: 'ACCOUNT_UNMAPPED' } }); continue; }
      const ref = sha(`${harness}:${p.identity}`);
      if (ref !== a.id) {
        // Not this account's entry: an account the source did not list gets none; an identity
        // matching no registered account is reported once as ACCOUNT_UNMAPPED (017 A8).
        if (!accounts.some((x) => x.id === ref)) unmapped.set(ref, { origin: 'cli', harness, accountRef: ref, observedAt: iso(now), failure: { code: 'ACCOUNT_UNMAPPED' } });
        continue;
      }
      const at = p.updatedAt != null ? Math.min(p.updatedAt, now) : now;
      entries.push({
        origin: 'cli', harness, accountRef: a.id, observedAt: iso(at), windows: p.windows, blocked: p.blocked ?? null,
        confidence: !userCmd && adapter?.usage === 'counted' ? 'derived' : 'measured',
        ...(p.sourceStale ? { sourceStale: true } : {}), ...(p.caveats && p.caveats.length ? { caveats: p.caveats } : {}),
      });
    }
    entries.push(...unmapped.values());
    return { entries, usedNetwork };
  }
  const parsed = forOne(accounts[0]);
  if (parsed.failure) return failAll(parsed.failure.code);

  const observedAtMs = parsed.updatedAt != null ? Math.min(parsed.updatedAt, now) : now;
  const confidence = !userCmd && adapter?.usage === 'counted' ? 'derived' : 'measured';

  const makeObs = (accountRef) => ({
    origin: 'cli',
    harness,
    accountRef,
    observedAt: iso(observedAtMs),
    windows: parsed.windows,
    blocked: parsed.blocked ?? null,
    confidence,
    ...(parsed.sourceStale ? { sourceStale: true } : {}),
    ...(parsed.caveats && parsed.caveats.length ? { caveats: parsed.caveats } : {}),
  });

  if (parsed.identity) {
    const accountRef = sha(`${harness}:${parsed.identity}`);
    if (accounts.some((a) => a.id === accountRef)) return { entries: [makeObs(accountRef)], usedNetwork };
    return { entries: [{ origin: 'cli', harness, accountRef, observedAt: iso(now), failure: { code: 'ACCOUNT_UNMAPPED' } }], usedNetwork };
  }

  if (accounts.length === 1) return { entries: [makeObs(accounts[0].id)], usedNetwork };
  return { entries: accounts.map((a) => ({ origin: 'cli', harness, accountRef: a.id, observedAt: iso(now), failure: { code: 'ACCOUNT_UNMAPPED' } })), usedNetwork };
}
