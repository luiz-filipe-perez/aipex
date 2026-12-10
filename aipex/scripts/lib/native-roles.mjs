// Spec 046 F3: installs and removes the native role and skill files of one harness. Every write and removal goes through the
// F2 ownership layer (`installOwnedFile` / `removeOwnedFile`); nothing here touches the filesystem on its own except reading
// the shipped sources. Running it again after the catalog changed rewrites only the files AIPEx owns and that still hold the
// bytes it wrote; a file the person wrote or edited is never replaced or removed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installOwnedFile, removeOwnedFile, folderUsers, ownsUnder, setFolderUsers, AdapterFileError } from './adapter-files.mjs';
import { ADAPTERS } from './harness-adapters.mjs';
import { loadCatalog, shippedCatalog } from './catalog.mjs';
import { planNative, neutralRoles, routeRole } from './role-render.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const NATIVE_HARNESSES = Object.freeze(['codex', 'gemini']);

const readDir = (dir, pick) => {
  const out = {};
  try { for (const n of fs.readdirSync(dir).sort()) { const r = pick(n); if (r) out[r.key] = fs.readFileSync(path.join(dir, r.file), 'utf8'); } } catch { /* no folder: nothing shipped */ }
  return out;
};
/** The shipped agent texts by id and skill texts by name, read from the module folder. */
export function shippedSources(root = ROOT) {
  return {
    agents: readDir(path.join(root, 'agents'), (n) => (n.endsWith('.md') ? { key: n.slice(0, -3), file: n } : null)),
    skills: readDir(path.join(root, 'skills'), (n) => (fs.existsSync(path.join(root, 'skills', n, 'SKILL.md')) ? { key: n, file: path.join(n, 'SKILL.md') } : null)),
  };
}

const LINES = {
  en: {
    wrote: (h, a, s) => `${h}: native roles written (${a} agent file(s), ${s} skill file(s)).`,
    removed: (h, n) => `${h}: native role files removed (${n}).`,
    kept: (h, n) => `${h}: ${n} shared skill file(s) kept because another harness still uses them.`,
    gap: (h, g) => `${h}: catalog gap: no model in the catalog for class ${g.class} (${g.role}); no native file is written and the Markdown fallback (aipex route) stays. Fill the catalog (aipex catalog).`,
    gate: (h, w) => `${h}: native ${w.what} files are off (unverified: ${w.missing.join(', ')}); the Markdown fallback with the catalog model (aipex route) stays.`,
    unverified: (h, n) => `${h}: ${n} model id(s) come from the catalog and were not checked against the live CLI (verified: false).`,
  },
  pt: {
    wrote: (h, a, s) => `${h}: papéis nativos gravados (${a} arquivo(s) de agente, ${s} de skill).`,
    removed: (h, n) => `${h}: arquivos nativos de papel removidos (${n}).`,
    kept: (h, n) => `${h}: ${n} arquivo(s) de skill compartilhados mantidos porque outro assistente ainda os usa.`,
    gap: (h, g) => `${h}: lacuna do catálogo: sem modelo no catálogo para a classe ${g.class} (${g.role}); nenhum arquivo nativo é gravado e o fallback em Markdown (aipex route) continua. Preencha o catálogo (aipex catalog).`,
    gate: (h, w) => `${h}: os arquivos nativos de ${w.what} estão desligados (não verificado: ${w.missing.join(', ')}); o fallback em Markdown com o modelo do catálogo (aipex route) continua.`,
    unverified: (h, n) => `${h}: ${n} id(s) de modelo vêm do catálogo e não foram conferidos na CLI real (verified: false).`,
  },
  es: {
    wrote: (h, a, s) => `${h}: roles nativos escritos (${a} archivo(s) de agente, ${s} de skill).`,
    removed: (h, n) => `${h}: archivos nativos de rol eliminados (${n}).`,
    kept: (h, n) => `${h}: ${n} archivo(s) de skill compartidos se conservan porque otro asistente aún los usa.`,
    gap: (h, g) => `${h}: laguna del catálogo: sin modelo en el catálogo para la clase ${g.class} (${g.role}); no se escribe ningún archivo nativo y el respaldo en Markdown (aipex route) continúa. Completa el catálogo (aipex catalog).`,
    gate: (h, w) => `${h}: los archivos nativos de ${w.what} están apagados (sin verificar: ${w.missing.join(', ')}); el respaldo en Markdown con el modelo del catálogo (aipex route) continúa.`,
    unverified: (h, n) => `${h}: ${n} id(s) de modelo vienen del catálogo y no se comprobaron en la CLI real (verified: false).`,
  },
};

const WHAT = { en: { agents: 'agent', skills: 'skill' }, pt: { agents: 'agente', skills: 'skill' }, es: { agents: 'agente', skills: 'skill' } };

/** The report of one plan as printable lines in one language (also what a doctor line can show). */
export function planLines(plan, lang = 'en') {
  const t = LINES[lang] || LINES.en;
  const out = [];
  for (const g of plan.gaps) out.push(t.gap(plan.harness, g));
  for (const w of ['agents', 'skills']) if (plan.gated[w]) out.push(t.gate(plan.harness, { what: WHAT[lang]?.[w] || WHAT.en[w], missing: plan.gated[w] }));
  if (plan.unverified.length) out.push(t.unverified(plan.harness, plan.unverified.length));
  return out;
}

// An unreadable user catalog never blocks the install: the shipped one still names explicit models.
const userCatalog = () => { const r = loadCatalog(); return r.ok ? r.catalog : shippedCatalog(); };

// The skills folder both native harnesses read. Who uses it is AIPEx's own record in the ownership manifest, never a guess from an
// instruction file the person (or another harness) also writes.
const SKILLS_GROUP = '.agents/skills';
const ownAgentsDir = (h) => { const p = ADAPTERS[h].native.agents?.path; return p ? p.split('/').slice(0, -1).join('/') : null; };
/** Native harnesses other than `except` that provably still use the shared skills: the record, or (no record: installed by an older AIPEx) a harness with agent files of its own in the manifest. */
function otherUsers(ws, except) {
  const rec = folderUsers(ws, SKILLS_GROUP);
  if (rec) return rec.filter((h) => !except.includes(h));
  return NATIVE_HARNESSES.filter((h) => !except.includes(h) && ownAgentsDir(h) && ownsUnder(ws, ownAgentsDir(h)));
}

const planFor = (harness, { catalog, root = ROOT, runtime }) => {
  const src = shippedSources(root);
  return planNative(harness, { adapter: ADAPTERS[harness], catalog: catalog || userCatalog(), agents: src.agents, skills: src.skills, root: runtime });
};

/**
 * Applies (or removes) the native files of one harness in the workspace. On removal the shared skills are kept while another native harness
 * (not in `alsoRemoving`, the other harnesses of the same command) is still recorded as using them. Returns what was written, removed and kept, and the report lines.
 */
export function applyNativeRoles(ws, harness, { uninstall = false, dry = false, lang = 'en', catalog, runtime, alsoRemoving = [], root } = {}) {
  if (!NATIVE_HARNESSES.includes(harness)) return { harness, written: [], removed: [], kept: [], lines: [], plan: null };
  const plan = planFor(harness, { catalog, runtime, root });
  const t = LINES[lang] || LINES.en;
  const written = []; const removed = []; const kept = [];
  const o = { dryRun: dry, uninstall };
  if (uninstall) {
    const skillsInUse = otherUsers(ws, [harness, ...alsoRemoving]).length > 0;
    for (const a of plan.agents) { if (removeOwnedFile(ws, a.rel, o).changed) removed.push(a.rel); }
    for (const s of plan.skills) {
      if (skillsInUse) { kept.push(s.rel); continue; }
      if (removeOwnedFile(ws, s.rel, o).changed) removed.push(s.rel);
    }
    setFolderUsers(ws, SKILLS_GROUP, (cur) => (cur || []).filter((h) => h !== harness), o);
  } else {
    // The record goes BEFORE the files: a crash in between leaves a user with no files yet (extra skills kept at worst), never files with no user.
    // First record in a workspace an older AIPEx set up: seed it with the harnesses already proven to be there.
    if (plan.skills.length) setFolderUsers(ws, SKILLS_GROUP, (cur) => [...(cur || otherUsers(ws, [harness])), harness], o);
    for (const a of plan.agents) { installOwnedFile(ws, a.rel, a.content, o); written.push(a.rel); }
    for (const s of plan.skills) { installOwnedFile(ws, s.rel, s.content, o); written.push(s.rel); }
    // A role that lost its model in the catalog since the last install must not keep a file with the old one.
    const live = new Set(plan.agents.map((a) => a.rel));
    const adapter = ADAPTERS[harness];
    if (adapter.native.agents) {
      for (const role of neutralRoles(shippedSources(root).agents, plan.catalog)) {
        const rel = adapter.native.agents.path.replace('<name>', role.id);
        if (!live.has(rel) && removeOwnedFile(ws, rel, o).changed) removed.push(rel);
      }
    }
  }
  const lines = [];
  if (uninstall) { if (removed.length) lines.push(t.removed(harness, removed.length)); if (kept.length) lines.push(t.kept(harness, kept.length)); }
  else {
    lines.push(t.wrote(harness, plan.agents.length, plan.skills.length));
    lines.push(...planLines(plan, lang));
  }
  return { harness, written, removed, kept, lines, plan };
}

export { AdapterFileError, routeRole };
