// Spec 026 §3.3, §3.5: pure renderer for `model-policy.proposed.yaml`, `execution-policy.proposed.yaml`,
// YAML subset serializer/parser, and unified line diff. No fs, no env, no clock.
import crypto from 'node:crypto';
import { KINDS } from './route-core.mjs';

export const MODEL_SCHEMA = 'aipex/upstream-model-policy/1';
export const EXEC_SCHEMA = 'aipex/upstream-execution-policy/1';

const cmpCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha256 = (s) => `sha256:${crypto.createHash('sha256').update(s, 'utf8').digest('hex')}`;

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort(cmpCode).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/** Deterministic YAML subset serializer (Spec 026 §3.3): LF, 2-space indent, sorted keys, double-quoted strings. */
export function toYamlSubset(val, indent = 0) {
  const pad = '  '.repeat(indent);
  if (val === null) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  if (typeof val === 'string') return JSON.stringify(val);
  if (Array.isArray(val)) {
    if (!val.length) return '[]';
    return val.map((item) => {
      if (isObj(item)) {
        const keys = Object.keys(item).sort(cmpCode);
        if (!keys.length) return `${pad}- {}`;
        const [first, ...rest] = keys;
        const head = renderEntry(first, item[first], indent + 1);
        const tail = rest.map((k) => `${'  '.repeat(indent + 1)}${renderEntry(k, item[k], indent + 1)}`).join('\n');
        return `${pad}- ${head}${tail ? `\n${tail}` : ''}`;
      }
      if (Array.isArray(item) && item.length) {
        return `${pad}-\n${toYamlSubset(item, indent + 1)}`;
      }
      return `${pad}- ${toYamlSubset(item, indent + 1)}`;
    }).join('\n');
  }
  const keys = Object.keys(val).sort(cmpCode);
  if (!keys.length) return '{}';
  return keys.map((k) => `${pad}${renderEntry(k, val[k], indent)}`).join('\n');
}

function renderEntry(key, v, indent) {
  const k = JSON.stringify(key);
  if (isObj(v)) {
    const keys = Object.keys(v);
    if (!keys.length) return `${k}: {}`;
    return `${k}:\n${toYamlSubset(v, indent + 1)}`;
  }
  if (Array.isArray(v)) {
    if (!v.length) return `${k}: []`;
    return `${k}:\n${toYamlSubset(v, indent + 1)}`;
  }
  return `${k}: ${toYamlSubset(v, indent)}`;
}

/** Small YAML subset parser for verifying U15 round-trip. */
export function parseYamlSubset(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
    .filter((l) => l.trim() !== '' && !l.trimStart().startsWith('#'));
  if (!lines.length) return {};
  const indentOf = (l) => l.length - l.trimStart().length;
  const parseScalar = (s) => {
    const t = s.trim();
    if (t === 'null') return null;
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === '[]') return [];
    if (t === '{}') return {};
    if (t.startsWith('"')) return JSON.parse(t);
    if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(t)) return Number(t);
    return t;
  };
  const isKeyVal = (trimmed) => {
    if (trimmed.startsWith('"')) {
      let i = 1;
      while (i < trimmed.length) {
        if (trimmed[i] === '\\') { i += 2; continue; }
        if (trimmed[i] === '"') break;
        i++;
      }
      return /^\s*:/.test(trimmed.slice(i + 1));
    }
    return /^[A-Za-z0-9_.-]+:/.test(trimmed);
  };
  const splitKeyVal = (trimmed) => {
    if (trimmed.startsWith('"')) {
      let i = 1;
      while (i < trimmed.length) {
        if (trimmed[i] === '\\') { i += 2; continue; }
        if (trimmed[i] === '"') break;
        i++;
      }
      const key = JSON.parse(trimmed.slice(0, i + 1));
      const rest = trimmed.slice(i + 1).replace(/^\s*:\s*/, '');
      return [key, rest];
    }
    const idx = trimmed.indexOf(':');
    return [trimmed.slice(0, idx).trim(), trimmed.slice(idx + 1).trim()];
  };

  let idx = 0;
  function parseBlock(minIndent) {
    const first = lines[idx];
    if (!first) return {};
    const curIndent = indentOf(first);
    if (first.trimStart().startsWith('- ') || first.trim() === '-') {
      const arr = [];
      while (idx < lines.length && indentOf(lines[idx]) === curIndent && (lines[idx].trimStart().startsWith('- ') || lines[idx].trim() === '-')) {
        const line = lines[idx].trimStart();
        const afterDash = line.slice(1).trim();
        idx++;
        if (!afterDash) {
          arr.push(idx < lines.length && indentOf(lines[idx]) > curIndent ? parseBlock(curIndent + 1) : null);
        } else if (isKeyVal(afterDash)) {
          const obj = {};
          const [k, v] = splitKeyVal(afterDash);
          obj[k] = v === '' && idx < lines.length && indentOf(lines[idx]) > curIndent ? parseBlock(curIndent + 2) : parseScalar(v);
          while (idx < lines.length && indentOf(lines[idx]) > curIndent) {
            const subIndent = indentOf(lines[idx]);
            if (lines[idx].trimStart().startsWith('- ')) break;
            const [sk, sv] = splitKeyVal(lines[idx].trimStart());
            idx++;
            obj[sk] = sv === '' && idx < lines.length && indentOf(lines[idx]) > subIndent ? parseBlock(subIndent + 1) : parseScalar(sv);
          }
          arr.push(obj);
        } else {
          arr.push(parseScalar(afterDash));
        }
      }
      return arr;
    }
    const obj = {};
    while (idx < lines.length && indentOf(lines[idx]) >= minIndent) {
      const ind = indentOf(lines[idx]);
      if (ind !== curIndent) break;
      if (lines[idx].trimStart().startsWith('- ')) break;
      const [k, v] = splitKeyVal(lines[idx].trimStart());
      idx++;
      obj[k] = v === '' && idx < lines.length && indentOf(lines[idx]) > curIndent ? parseBlock(curIndent + 1) : parseScalar(v);
    }
    return obj;
  }
  return parseBlock(0);
}

const DEFAULT_KINDS = {
  'hard-bug': { class: 'reasoning', effort: 'high' },
  design: { class: 'reasoning', effort: 'high' },
  merge: { class: 'standard', effort: 'medium' },
  'spec-impl': { class: 'standard', effort: 'medium' },
  polish: { class: 'standard', effort: 'low' },
  mechanical: { class: 'fast', effort: 'medium' },
  docs: { class: 'standard', effort: 'medium' },
  sweep: { class: 'fast', effort: 'low' },
  probe: { class: 'fast', effort: 'medium' },
  qa: { class: 'standard', effort: 'medium' },
  review: { class: 'standard', effort: 'medium' },
};

/** Pure renderer: `(proposalConfig, catalog) -> { inputs, model: { schema, hash, obj, yaml }, execution: { schema, hash, obj, yaml } }`. */
export function renderUpstreamProposals(proposalConfig, catalog) {
  const policy = (proposalConfig && proposalConfig.policy) || {};
  const kinds = {};
  for (const k of KINDS) {
    const base = DEFAULT_KINDS[k] || { class: 'standard', effort: 'medium' };
    const ov = (policy.kinds && policy.kinds[k]) || {};
    kinds[k] = { class: ov.class || base.class, effort: ov.effort || base.effort };
  }
  const prefer = {};
  for (const g of Object.keys((policy.harnesses && policy.harnesses.prefer) || {}).sort(cmpCode)) {
    prefer[g] = [...policy.harnesses.prefer[g]];
  }
  const mix = {};
  for (const h of Object.keys(policy.mix || {}).sort(cmpCode)) {
    const m = policy.mix[h] || {};
    mix[h] = {
      ...(m.targets ? { targets: m.targets } : {}),
      ...(m.tolerance !== undefined ? { tolerance: m.tolerance } : {}),
      ...(m.window !== undefined ? { window: m.window } : {}),
      ...(m.measure !== undefined ? { measure: m.measure } : {}),
    };
  }
  const modelObj = {
    profile: policy.profile,
    preset: proposalConfig.preset,
    kinds,
    harnesses: {
      prefer,
      disabled: [...((policy.harnesses && policy.harnesses.disabled) || [])].sort(cmpCode),
    },
    neverUse: [...(policy.neverUse || [])].sort(cmpCode),
    mix,
    rungs: [...((catalog && catalog.rungs) || [])]
      .filter((r) => !r.retired)
      .sort((a, b) => cmpCode(a.id, b.id))
      .map((r) => ({
        id: r.id,
        harness: r.harness,
        model: r.model ?? null,
        family: r.family ?? null,
        class: r.class ?? null,
        capability: r.capability ?? null,
        efforts: Array.isArray(r.efforts) ? [...r.efforts] : [],
        bucket: r.bucket ?? null,
      })),
  };

  const brakes = (policy.brakes || []).map((b) => ({
    ...(b.window !== undefined ? { window: b.window } : {}),
    ...(b.reserveUnits !== undefined ? { reserveUnits: b.reserveUnits } : {}),
    action: b.action,
    ...(b.maxFronts !== undefined ? { maxFronts: b.maxFronts } : {}),
    ...(b.pace !== undefined ? { pace: b.pace } : {}),
    ...(b.blocked !== undefined ? { blocked: b.blocked } : {}),
  }));
  const gates = policy.gates || {};
  const lead = policy.leadership || {};
  const execObj = {
    permissiveness: policy.permissiveness || {},
    caps: { parallel: (policy.caps && policy.caps.parallel) || {} },
    brakes,
    qa: policy.qa || {},
    escalation: policy.escalation || {},
    gates: {
      human: [...(gates.human || [])].sort(cmpCode),
      reason: [...(gates.reason || [])].sort(cmpCode),
      notify: [...(gates.notify || [])].sort(cmpCode),
    },
    leadership: {
      mode: lead.mode ?? 'strongest',
      harness: lead.harness ?? null,
      harnesses: [...(lead.harnesses || [])],
    },
  };

  const catHash = (catalog && catalog.hash) || null;
  const modelHash = sha256(canonical({ projection: modelObj, catalog: catHash, file: MODEL_SCHEMA }));
  const execHash = sha256(canonical({ projection: execObj, catalog: catHash, file: EXEC_SCHEMA }));
  const combinedInputs = sha256(canonical({ model: modelHash, execution: execHash }));

  const formatYaml = (schema, hash, obj) => [
    '# aipex sync-upstream: proposal, not applied. Generated; do not edit.',
    `# schema: ${schema}`,
    `# inputs: ${hash}`,
    toYamlSubset(obj),
    '',
  ].join('\n');

  return {
    inputs: combinedInputs,
    model: { schema: MODEL_SCHEMA, hash: modelHash, obj: modelObj, yaml: formatYaml(MODEL_SCHEMA, modelHash, modelObj) },
    execution: { schema: EXEC_SCHEMA, hash: execHash, obj: execObj, yaml: formatYaml(EXEC_SCHEMA, execHash, execObj) },
  };
}

/** Built-in unified line diff (3 lines of context, fixed headers, LF). `oldText === null` diffs against `/dev/null`. */
export function unifiedDiff(oldText, newText, fileName) {
  if (oldText === newText) return { diff: '', diffLines: 0 };
  const toLines = (s) => {
    if (s === null || s === '') return [];
    const arr = s.split('\n');
    if (arr.at(-1) === '') arr.pop();
    return arr;
  };
  const a = toLines(oldText);
  const b = toLines(newText);

  // Myers/LCS DP for line edits
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push({ t: ' ', line: a[i], ai: i + 1, bi: j + 1 }); i++; j++; }
    else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) { ops.push({ t: '+', line: b[j], ai: i + 1, bi: j + 1 }); j++; }
    else { ops.push({ t: '-', line: a[i], ai: i + 1, bi: j + 1 }); i++; }
  }
  const diffLines = ops.filter((o) => o.t !== ' ').length;
  if (!diffLines) return { diff: '', diffLines: 0 };

  const CTX = 3;
  const hunks = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].t === ' ') { k++; continue; }
    const start = Math.max(0, k - CTX);
    let end = k;
    while (end < ops.length) {
      if (ops[end].t !== ' ') { end++; continue; }
      let nextChange = end;
      while (nextChange < ops.length && ops[nextChange].t === ' ' && nextChange - end <= 2 * CTX) nextChange++;
      if (nextChange < ops.length && ops[nextChange].t !== ' ') end = nextChange;
      else { end = Math.min(ops.length, end + CTX); break; }
    }
    hunks.push(ops.slice(start, end));
    k = end;
  }

  const headerOld = oldText === null ? '/dev/null' : `upstream/${fileName}`;
  const out = [`--- ${headerOld}`, `+++ proposed/${fileName}`];
  for (const h of hunks) {
    const aStart = h[0].ai;
    const bStart = h[0].bi;
    const aLen = h.filter((o) => o.t !== '+').length;
    const bLen = h.filter((o) => o.t !== '-').length;
    out.push(`@@ -${aStart === 0 ? 0 : aLen === 0 ? aStart - 1 : aStart},${aLen} +${bStart === 0 ? 0 : bLen === 0 ? bStart - 1 : bStart},${bLen} @@`);
    for (const o of h) out.push(`${o.t}${o.line}`);
  }
  return { diff: out.join('\n') + '\n', diffLines };
}
