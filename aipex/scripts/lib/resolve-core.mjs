// Deterministic specialist resolver. Reads .aipe/brain.yaml and .aipe/personas.yaml
// with a line-based reader for the exact subset the AIPe CLI emits (no YAML dependency).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pickLang } from './pair-i18n.mjs';
import { findWorkspace } from './common-workspace.mjs';
import { aipeDir, wsPath } from './paths.mjs';
import { term } from './config-i18n.mjs';

export const SCHEMA = 'aipe.specialist-resolution/v1';
export const ROLE_ALIASES = { dev: 'dev-fullstack', 'dev-fullstack': 'dev-fullstack', qa: 'qa', cortex: 'cortex' };
const TAG = 'resolve-specialist';

class RegistryError extends Error {}
class UsageError extends Error {}

let LANG = 'en';
// [en, pt] message table; entries are functions of their arguments.
const M = {
  emptyValue: [(n) => `line ${n}: empty value is not accepted`, (n) => `linha ${n}: valor vazio não é aceito`],
  badString: [(n, m) => `line ${n}: invalid YAML string (${m})`, (n, m) => `linha ${n}: string YAML inválida (${m})`],
  notString: [(n) => `line ${n}: value must be a string or null`, (n) => `linha ${n}: valor deve ser string ou null`],
  unterminated: [(n) => `line ${n}: unterminated YAML string`, (n) => `linha ${n}: string YAML não terminada`],
  unsupported: [
    (n) => `line ${n}: YAML construct outside the format emitted by AIPe`,
    (n) => `linha ${n}: construção YAML fora do formato gerado pelo AIPe`,
  ],
  cannotRead: [(p, e) => `cannot read ${p}: ${e}`, (p, e) => `não foi possível ler ${p}: ${e}`],
  dupField: [(n, k) => `line ${n}: duplicate field '${k}'`, (n, k) => `linha ${n}: campo duplicado '${k}'`],
  unexpected: [
    (n) => `line ${n}: unexpected structure inside 'personas'`,
    (n) => `linha ${n}: estrutura inesperada dentro de 'personas'`,
  ],
  noPersonasKey: [() => "top-level key 'personas' not found", () => "chave de topo 'personas' não encontrada"],
  noPersonas: [() => 'registry has no personas', () => 'registro não contém personas'],
  repoNoName: [() => 'brain.yaml has a repo without name', () => 'brain.yaml contém repo sem name'],
  repoDup: [(n) => `brain.yaml has duplicate repo '${n}'`, (n) => `brain.yaml contém repo duplicado '${n}'`],
  oneCoordinator: [
    () => 'brain.yaml must declare exactly one context.coordinator',
    () => 'brain.yaml deve declarar exatamente um context.coordinator',
  ],
  coordString: [
    () => 'brain.yaml context.coordinator must be a non-empty string',
    () => 'brain.yaml context.coordinator deve ser string não vazia',
  ],
  noRepos: [() => 'brain.yaml has no repos', () => 'brain.yaml não contém repos'],
  fieldString: [
    (n, f) => `line ${n}: field '${f}' must be a non-empty string`,
    (n, f) => `linha ${n}: campo '${f}' deve ser string não vazia`,
  ],
  repoEscapes: [
    (r, p) => `repo '${r}' escapes the workspace: ${p}`,
    (r, p) => `repo '${r}' escapa do workspace: ${p}`,
  ],
  repoMissing: [
    (r, p) => `repo '${r}' does not exist on disk: ${p}`,
    (r, p) => `repo '${r}' não existe no disco: ${p}`,
  ],
  pkgDup: [(r, p) => `brain.yaml has duplicate package '${r}/${p}'`, (r, p) => `brain.yaml contém package duplicado '${r}/${p}'`],
  pkgEscapes: [
    (r, p, v) => `package '${r}/${p}' escapes the repo: ${v}`,
    (r, p, v) => `package '${r}/${p}' escapa do repo: ${v}`,
  ],
  pkgSamePath: [
    (r, a, b, p) => `distinct packages share the same physical path in '${r}': '${a}' and '${b}' -> ${p}`,
    (r, a, b, p) => `packages distintos compartilham o mesmo path físico em '${r}': '${a}' e '${b}' -> ${p}`,
  ],
  pkgNotDir: [(r, p, x) => `package '${r}/${p}' is not a directory: ${x}`, (r, p, x) => `package '${r}/${p}' não é diretório: ${x}`],
  oneCoordinatorRec: [
    () => 'personas.yaml must contain exactly one coordinator',
    () => 'personas.yaml deve conter exatamente um coordinator',
  ],
  coordDiverges: [
    (a, b) => `coordinator differs from the brain: personas.yaml='${a}', brain.yaml='${b}'`,
    (a, b) => `coordinator diverge do brain: personas.yaml='${a}', brain.yaml='${b}'`,
  ],
  coordNull: [(n, f) => `coordinator '${n}' must have ${f}: null`, (n, f) => `coordinator '${n}' deve ter ${f}: null`],
  ambigName: [
    (n, a, b) => `ambiguous registry: persona '${n}' appears on lines ${a} and ${b}`,
    (n, a, b) => `registro ambíguo: persona '${n}' aparece nas linhas ${a} e ${b}`,
  ],
  unknownRole: [(n, r) => `line ${n}: unknown specialist role '${r}'`, (n, r) => `linha ${n}: role de especialista desconhecida '${r}'`],
  repoNotInBrain: [(n, r) => `line ${n}: repo '${r}' does not exist in brain.yaml`, (n, r) => `linha ${n}: repo '${r}' não existe em brain.yaml`],
  pkgFieldType: [(n) => `line ${n}: field 'package' must be a string or null`, (n) => `linha ${n}: campo 'package' deve ser string ou null`],
  ambigRoute: [
    (s, r, a, b) => `ambiguous registry: route '${s}' role '${r}' belongs to '${a}' and '${b}'`,
    (s, r, a, b) => `registro ambíguo: rota '${s}' role '${r}' pertence a '${a}' e '${b}'`,
  ],
  dupRegPath: [
    (a, b, p) => `duplicate persona path between '${a}' and '${b}': ${p}`,
    (a, b, p) => `path de persona duplicado entre '${a}' e '${b}': ${p}`,
  ],
  dupRealPath: [
    (a, b, p) => `duplicate real persona path between '${a}' and '${b}': ${p}`,
    (a, b, p) => `path real de persona duplicado entre '${a}' e '${b}': ${p}`,
  ],
  canonPkgMissing: [
    (r, p) => `canonical package '${r}/${p}' does not exist in brain.yaml`,
    (r, p) => `package canônico '${r}/${p}' não existe em brain.yaml`,
  ],
  noGroup: [(r, p) => `package '${r}/${p}' has no group in brain.yaml`, (r, p) => `package '${r}/${p}' não tem group em brain.yaml`],
  ambigAlias: [
    (r, a, l) => `ambiguous package alias '${r}/${a}' points to ${l}`,
    (r, a, l) => `alias de package ambíguo '${r}/${a}' aponta para ${l}`,
  ],
  personaEscapes: [
    (n, r, p) => `persona path '${n}' escapes repo '${r}': ${p}`,
    (n, r, p) => `path da persona '${n}' escapa do repo '${r}': ${p}`,
  ],
  slugMismatch: [
    (n, s, g) => `slug/path mismatch for '${n}': expected '${s}', got '${g}'`,
    (n, s, g) => `slug/path incoerente para '${n}': esperado '${s}', recebido '${g}'`,
  ],
  installedPath: [
    (n, e, g) => `installed path of '${n}' must be ${e}, got ${g}`,
    (n, e, g) => `path instalado de '${n}' deve ser ${e}, recebido ${g}`,
  ],
  skillSymlink: [
    (n, p) => `SKILL.md of persona '${n}' must not be a symlink: ${p}`,
    (n, p) => `SKILL.md da persona '${n}' não pode ser symlink: ${p}`,
  ],
  skillMissing: [(n, p) => `SKILL.md of persona '${n}' does not exist: ${p}`, (n, p) => `SKILL.md da persona '${n}' não existe: ${p}`],
  skillEscapesDir: [
    (n) => `SKILL.md of persona '${n}' escapes the persona directory`,
    (n) => `SKILL.md da persona '${n}' escapa do diretório da persona`,
  ],
  skillEscapesRepo: [
    (n, r) => `SKILL.md of persona '${n}' escapes repo '${r}'`,
    (n, r) => `SKILL.md da persona '${n}' escapa do repo '${r}'`,
  ],
  refRootEscapes: [
    () => 'canonical directory .aipe/personas escapes the workspace',
    () => 'diretório canônico .aipe/personas escapa do workspace',
  ],
  refDirEscapes: [
    (n) => `reference directory of '${n}' escapes .aipe/personas`,
    (n) => `diretório de referência de '${n}' escapa de .aipe/personas`,
  ],
  refSymlink: [
    (n, p) => `reference copy of persona '${n}' must not be a symlink: ${p}`,
    (n, p) => `cópia de referência da persona '${n}' não pode ser symlink: ${p}`,
  ],
  refMissing: [
    (n, p) => `reference copy of persona '${n}' does not exist: ${p}`,
    (n, p) => `cópia de referência da persona '${n}' não existe: ${p}`,
  ],
  refEscapes: [(n) => `reference copy of '${n}' escapes .aipe/personas`, (n) => `cópia de referência de '${n}' escapa de .aipe/personas`],
  refEscapesDir: [
    (n) => `reference copy of '${n}' escapes the persona directory`,
    (n) => `cópia de referência de '${n}' escapa do diretório da persona`,
  ],
  hashDiverge: [
    (n) => `installed SKILL.md and reference copy differ for '${n}'`,
    (n) => `SKILL.md instalado e cópia de referência divergem para '${n}'`,
  ],
  useOneMode: [
    () => 'use exactly one mode: --check, --persona <name>, or --repo <repo> [--package <pkg>] --role <dev|dev-fullstack|qa>',
    () => 'use exatamente um modo: --check, --persona <nome>, ou --repo <repo> [--package <pacote>] --role <dev|dev-fullstack|qa>',
  ],
  repoNeedsRole: [() => '--repo requires --role', () => '--repo exige --role'],
  roleWithPersona: [() => '--role cannot be used with --persona', () => '--role não pode ser usado com --persona'],
  pkgPersonaRepo: [() => '--package with --persona requires --repo', () => '--package com --persona exige --repo'],
  roleOnlyRepo: [() => '--role and --package can only be used with --repo', () => '--role e --package só podem ser usados com --repo'],
  missingValue: [(o) => `argument ${o}: expected a value`, (o) => `argumento ${o}: valor ausente`],
  unknownArg: [(o) => `unrecognized argument: ${o}`, (o) => `argumento não reconhecido: ${o}`],
  badRole: [(v) => `invalid --role '${v}' (choose dev, dev-fullstack, qa, cortex)`, (v) => `--role '${v}' inválido (use dev, dev-fullstack, qa, cortex)`],
  cortexNoPackage: [() => '--package cannot be used with --role cortex', () => '--package não pode ser usado com --role cortex'],
  cortexRepoNull: [(n) => `cortex persona '${n}' has no repo and no general slot`, (n) => `persona cortex '${n}' sem repo`],
  cortexDupScope: [(a, b, r) => `two ${term('term.cortex')} personas for ${r}: '${a}' and '${b}'`, (a, b, r) => `duas personas ${term('term.cortex', 'pt')} para ${r}: '${a}' e '${b}'`],
  cortexPkg: [(n) => `cortex persona '${n}' must not have a package`, (n) => `persona cortex '${n}' não pode ter package`],
  cortexWsEscapes: [(n, p) => `cortex persona path '${n}' escapes the workspace: ${p}`, (n, p) => `path da persona cortex '${n}' escapa do workspace: ${p}`],
  noWorkspace: [
    () => 'no .aipe/ directory found (set AIPEX_WORKSPACE or use --workspace)',
    () => 'nenhum diretório .aipe/ encontrado (defina AIPEX_WORKSPACE ou use --workspace)',
  ],
  scopeMismatch: [
    (n, s) => `persona '${n}' exists but does not serve repo/package='${s}'`,
    (n, s) => `persona '${n}' existe, mas não atende repo/package='${s}'`,
  ],
  personaNotFound: [(n) => `no persona named '${n}'`, (n) => `nenhuma persona chamada '${n}'`],
  noMatch: [
    (s, r) => `no match for repo/package='${s}' role='${r}'`,
    (s, r) => `nenhuma correspondência para repo/package='${s}' role='${r}'`,
  ],
  ambiguous: [
    (c) => `ambiguous selection; pass --package. Candidates: ${c}`,
    (c) => `seleção ambígua; informe --package. Candidatos: ${c}`,
  ],
  registryInvalid: [(e) => `invalid registry: ${e}`, (e) => `registro inválido: ${e}`],
};
// Spanish column (043): same keys and arguments as M.
const M_ES = {
  emptyValue: (n) => `línea ${n}: no se acepta un valor vacío`,
  badString: (n, m) => `línea ${n}: cadena YAML no válida (${m})`,
  notString: (n) => `línea ${n}: el valor debe ser una cadena o null`,
  unterminated: (n) => `línea ${n}: cadena YAML sin terminar`,
  unsupported: (n) => `línea ${n}: construcción YAML fuera del formato que genera AIPe`,
  cannotRead: (p, e) => `no se pudo leer ${p}: ${e}`,
  dupField: (n, k) => `línea ${n}: campo duplicado '${k}'`,
  unexpected: (n) => `línea ${n}: estructura inesperada dentro de 'personas'`,
  noPersonasKey: () => "no se encontró la clave de nivel superior 'personas'",
  noPersonas: () => 'el registro no contiene personas',
  repoNoName: () => 'brain.yaml contiene un repo sin name',
  repoDup: (n) => `brain.yaml contiene un repo duplicado '${n}'`,
  oneCoordinator: () => 'brain.yaml debe declarar exactamente un context.coordinator',
  coordString: () => 'brain.yaml context.coordinator debe ser una cadena no vacía',
  noRepos: () => 'brain.yaml no contiene repos',
  fieldString: (n, f) => `línea ${n}: el campo '${f}' debe ser una cadena no vacía`,
  repoEscapes: (r, p) => `el repo '${r}' se sale del workspace: ${p}`,
  repoMissing: (r, p) => `el repo '${r}' no existe en el disco: ${p}`,
  pkgDup: (r, p) => `brain.yaml contiene un package duplicado '${r}/${p}'`,
  pkgEscapes: (r, p, v) => `el package '${r}/${p}' se sale del repo: ${v}`,
  pkgSamePath: (r, a, b, p) => `packages distintos comparten la misma ruta física en '${r}': '${a}' y '${b}' -> ${p}`,
  pkgNotDir: (r, p, x) => `el package '${r}/${p}' no es un directorio: ${x}`,
  oneCoordinatorRec: () => 'personas.yaml debe contener exactamente un coordinator',
  coordDiverges: (a, b) => `el coordinator difiere del brain: personas.yaml='${a}', brain.yaml='${b}'`,
  coordNull: (n, f) => `el coordinator '${n}' debe tener ${f}: null`,
  ambigName: (n, a, b) => `registro ambiguo: la persona '${n}' aparece en las líneas ${a} y ${b}`,
  unknownRole: (n, r) => `línea ${n}: rol de especialista desconocido '${r}'`,
  repoNotInBrain: (n, r) => `línea ${n}: el repo '${r}' no existe en brain.yaml`,
  pkgFieldType: (n) => `línea ${n}: el campo 'package' debe ser una cadena o null`,
  ambigRoute: (s, r, a, b) => `registro ambiguo: la ruta '${s}' rol '${r}' pertenece a '${a}' y a '${b}'`,
  dupRegPath: (a, b, p) => `ruta de persona duplicada entre '${a}' y '${b}': ${p}`,
  dupRealPath: (a, b, p) => `ruta real de persona duplicada entre '${a}' y '${b}': ${p}`,
  canonPkgMissing: (r, p) => `el package canónico '${r}/${p}' no existe en brain.yaml`,
  noGroup: (r, p) => `el package '${r}/${p}' no tiene group en brain.yaml`,
  ambigAlias: (r, a, l) => `alias de package ambiguo '${r}/${a}' apunta a ${l}`,
  personaEscapes: (n, r, p) => `la ruta de la persona '${n}' se sale del repo '${r}': ${p}`,
  slugMismatch: (n, s, g) => `slug/ruta incoherente para '${n}': esperado '${s}', recibido '${g}'`,
  installedPath: (n, e, g) => `la ruta instalada de '${n}' debe ser ${e}, recibida ${g}`,
  skillSymlink: (n, p) => `el SKILL.md de la persona '${n}' no puede ser un symlink: ${p}`,
  skillMissing: (n, p) => `el SKILL.md de la persona '${n}' no existe: ${p}`,
  skillEscapesDir: (n) => `el SKILL.md de la persona '${n}' se sale del directorio de la persona`,
  skillEscapesRepo: (n, r) => `el SKILL.md de la persona '${n}' se sale del repo '${r}'`,
  refRootEscapes: () => 'el directorio canónico .aipe/personas se sale del workspace',
  refDirEscapes: (n) => `el directorio de referencia de '${n}' se sale de .aipe/personas`,
  refSymlink: (n, p) => `la copia de referencia de la persona '${n}' no puede ser un symlink: ${p}`,
  refMissing: (n, p) => `la copia de referencia de la persona '${n}' no existe: ${p}`,
  refEscapes: (n) => `la copia de referencia de '${n}' se sale de .aipe/personas`,
  refEscapesDir: (n) => `la copia de referencia de '${n}' se sale del directorio de la persona`,
  hashDiverge: (n) => `el SKILL.md instalado y la copia de referencia difieren para '${n}'`,
  useOneMode: () => 'usa exactamente un modo: --check, --persona <nombre>, o --repo <repo> [--package <paquete>] --role <dev|dev-fullstack|qa>',
  repoNeedsRole: () => '--repo exige --role',
  roleWithPersona: () => '--role no se puede usar con --persona',
  pkgPersonaRepo: () => '--package con --persona exige --repo',
  roleOnlyRepo: () => '--role y --package solo se pueden usar con --repo',
  missingValue: (o) => `argumento ${o}: falta el valor`,
  unknownArg: (o) => `argumento no reconocido: ${o}`,
  badRole: (v) => `--role '${v}' no válido (usa dev, dev-fullstack, qa, cortex)`,
  cortexNoPackage: () => '--package no se puede usar con --role cortex',
  cortexRepoNull: (n) => `la persona cortex '${n}' no tiene repo`,
  cortexDupScope: (a, b, r) => `dos personas ${term('term.cortex', 'es')} para ${r}: '${a}' y '${b}'`,
  cortexPkg: (n) => `la persona cortex '${n}' no puede tener package`,
  cortexWsEscapes: (n, p) => `la ruta de la persona cortex '${n}' se sale del workspace: ${p}`,
  noWorkspace: () => 'no se encontró ningún directorio .aipe/ (define AIPEX_WORKSPACE o usa --workspace)',
  scopeMismatch: (n, s) => `la persona '${n}' existe, pero no atiende repo/package='${s}'`,
  personaNotFound: (n) => `ninguna persona llamada '${n}'`,
  noMatch: (s, r) => `ninguna coincidencia para repo/package='${s}' role='${r}'`,
  ambiguous: (c) => `selección ambigua; indica --package. Candidatos: ${c}`,
  registryInvalid: (e) => `registro no válido: ${e}`,
};
const t = (key, ...a) => (LANG === 'es' && M_ES[key] ? M_ES[key] : M[key][LANG === 'pt' ? 1 : 0])(...a);

function parseScalar(raw, n) {
  let value = raw.trim();
  if (['null', 'Null', 'NULL', '~'].includes(value)) return null;
  if (!value) throw new RegistryError(t('emptyValue', n));
  if (value.startsWith('"')) {
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch (e) {
      throw new RegistryError(t('badString', n, e.message));
    }
    if (typeof parsed !== 'string') throw new RegistryError(t('notString', n));
    return parsed;
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) throw new RegistryError(t('unterminated', n));
    return value.slice(1, -1).replace(/''/g, "'");
  }
  // Inline comments only start after whitespace; a '#' inside the value stays.
  value = value.split(/\s+#/)[0].replace(/\s+$/, '');
  if (/[{}[\]&*]/.test(value)) throw new RegistryError(t('unsupported', n));
  return value;
}

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/);
  } catch (e) {
    throw new RegistryError(t('cannotRead', file, e.code || e.message));
  }
}

export function loadPersonas(registry) {
  const lines = readLines(registry);
  let inPersonas = false;
  let current = null;
  const records = [];
  const itemRe = /^ {2}- ([A-Za-z_][\w-]*):\s*(.*?)\s*$/;
  const fieldRe = /^ {4}([A-Za-z_][\w-]*):\s*(.*?)\s*$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const n = i + 1;
    if (!inPersonas) {
      if (line === 'personas:') inPersonas = true;
      continue;
    }
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (line && !/^\s/.test(line)) break;
    let m = itemRe.exec(line);
    if (m) {
      if (current) records.push(current);
      current = { _line: n, [m[1]]: parseScalar(m[2], n) };
      continue;
    }
    m = fieldRe.exec(line);
    if (m && current) {
      if (m[1] in current) throw new RegistryError(t('dupField', n, m[1]));
      current[m[1]] = parseScalar(m[2], n);
      continue;
    }
    throw new RegistryError(t('unexpected', n));
  }
  if (current) records.push(current);
  if (!inPersonas) throw new RegistryError(t('noPersonasKey'));
  if (!records.length) throw new RegistryError(t('noPersonas'));
  return records;
}

export function loadBrain(brainFile) {
  const lines = readLines(brainFile);
  const repos = new Map();
  let repo = null;
  let pkg = null;
  let inPackages = false;
  const coordinators = [];
  const finishPackage = () => {
    if (pkg && repo) repo.packages.push(pkg);
    pkg = null;
  };
  const finishRepo = () => {
    finishPackage();
    if (!repo) return;
    if (typeof repo.name !== 'string' || !repo.name) throw new RegistryError(t('repoNoName'));
    if (repos.has(repo.name)) throw new RegistryError(t('repoDup', repo.name));
    repos.set(repo.name, repo);
    repo = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const n = i + 1;
    let m = /^ {2}coordinator:\s*(.*?)\s*$/.exec(line);
    if (m) {
      coordinators.push(parseScalar(m[1], n));
      continue;
    }
    m = /^ {2}- name:\s*(.*?)\s*$/.exec(line);
    if (m) {
      finishRepo();
      repo = { name: parseScalar(m[1], n), path: null, packages: [], _line: n };
      inPackages = false;
      continue;
    }
    if (!repo) continue;
    if (line === '    packages:') {
      finishPackage();
      inPackages = true;
      continue;
    }
    if (!inPackages) {
      m = /^ {4}path:\s*(.*?)\s*$/.exec(line);
      if (m) repo.path = parseScalar(m[1], n);
      continue;
    }
    m = /^ {6}- name:\s*(.*?)\s*$/.exec(line);
    if (m) {
      finishPackage();
      pkg = { name: parseScalar(m[1], n), path: null, group: null, _line: n };
      continue;
    }
    if (!pkg) continue;
    m = /^ {8}(path|group):\s*(.*?)\s*$/.exec(line);
    if (m) pkg[m[1]] = parseScalar(m[2], n);
  }
  finishRepo();
  if (coordinators.length !== 1) throw new RegistryError(t('oneCoordinator'));
  const coordinator = coordinators[0];
  if (typeof coordinator !== 'string' || !coordinator.trim()) throw new RegistryError(t('coordString'));
  if (!repos.size) throw new RegistryError(t('noRepos'));
  return { coordinator, repos };
}

function nonEmpty(record, field) {
  const v = record[field];
  if (typeof v !== 'string' || !v.trim()) throw new RegistryError(t('fieldString', record._line ?? '?', field));
  return v;
}

// Like Python's Path.resolve(strict=False): follow symlinks for the existing prefix.
export function realResolve(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync.native(abs);
  } catch {
    const parent = path.dirname(abs);
    if (parent === abs) return abs;
    return path.join(realResolve(parent), path.basename(abs));
  }
}

function within(child, parent, message, allowEqual = false) {
  const rel = path.relative(parent, child);
  if (rel === '') {
    if (allowEqual) return;
    throw new RegistryError(message);
  }
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new RegistryError(message);
}

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const isSymlink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

function validateBrainPaths(repos, workspace) {
  for (const [repoName, repo] of repos) {
    const registered = nonEmpty(repo, 'path');
    const repoPath = realResolve(path.resolve(workspace, registered));
    within(repoPath, workspace, t('repoEscapes', repoName, registered));
    if (!isDir(repoPath)) throw new RegistryError(t('repoMissing', repoName, repoPath));
    repo._resolved = repoPath;
    const names = new Set();
    const paths = new Map();
    for (const pkg of repo.packages) {
      const pname = nonEmpty(pkg, 'name');
      if (names.has(pname)) throw new RegistryError(t('pkgDup', repoName, pname));
      names.add(pname);
      const pval = nonEmpty(pkg, 'path');
      nonEmpty(pkg, 'group');
      const ppath = realResolve(path.resolve(repoPath, pval));
      within(ppath, repoPath, t('pkgEscapes', repoName, pname, pval));
      if (paths.has(ppath)) throw new RegistryError(t('pkgSamePath', repoName, paths.get(ppath), pname, ppath));
      paths.set(ppath, pname);
      if (fs.existsSync(ppath) && !isDir(ppath)) throw new RegistryError(t('pkgNotDir', repoName, pname, ppath));
      pkg._resolved = ppath;
      pkg._exists = isDir(ppath);
    }
  }
}

export function personaSlug(name) {
  const ascii = name.normalize('NFKD').replace(/[^\x00-\x7f]/g, '');
  return ascii.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function checkedPaths(record, workspace, repos, cortex = false) {
  const personaDir = realResolve(path.resolve(workspace, record.path));
  const repoPath = record.repo === null ? workspace : repos.get(record.repo)._resolved;
  within(personaDir, repoPath, t('personaEscapes', record.name, record.repo, record.path));
  const slug = personaSlug(record.name);
  if (!slug || path.basename(personaDir) !== slug) {
    throw new RegistryError(t('slugMismatch', record.name, slug, path.basename(personaDir)));
  }
  const expected = realResolve(path.join(repoPath, '.claude', 'skills', slug));
  if (personaDir !== expected) throw new RegistryError(t('installedPath', record.name, expected, personaDir));
  const entry = path.join(personaDir, 'SKILL.md');
  if (isSymlink(entry)) throw new RegistryError(t('skillSymlink', record.name, entry));
  if (!isFile(entry)) throw new RegistryError(t('skillMissing', record.name, entry));
  const skillFile = realResolve(entry);
  within(skillFile, personaDir, t('skillEscapesDir', record.name));
  within(skillFile, repoPath, t('skillEscapesRepo', record.name, record.repo));
  const refRoot = realResolve(cortex ? wsPath(workspace, 'personas') : path.join(aipeDir(workspace), 'personas'));
  within(refRoot, workspace, t('refRootEscapes'));
  const refDir = realResolve(path.join(refRoot, record.repo === null ? '_general' : record.repo, slug));
  within(refDir, refRoot, t('refDirEscapes', record.name));
  const refEntry = path.join(refDir, 'SKILL.md');
  if (isSymlink(refEntry)) throw new RegistryError(t('refSymlink', record.name, refEntry));
  if (!isFile(refEntry)) throw new RegistryError(t('refMissing', record.name, refEntry));
  const refSkill = realResolve(refEntry);
  within(refSkill, refRoot, t('refEscapes', record.name));
  within(refSkill, refDir, t('refEscapesDir', record.name));
  const installed = fs.readFileSync(skillFile);
  const reference = fs.readFileSync(refSkill);
  if (!installed.equals(reference)) throw new RegistryError(t('hashDiverge', record.name));
  const digest = crypto.createHash('sha256').update(installed).digest('hex');
  return { personaDir, skillFile, refSkill, digest };
}

const normRegistered = (p) => path.posix.normalize(String(p).replace(/\\/g, '/')).replace(/^\.\//, '');

function validateRecords(records, repos, coordinatorName, workspace) {
  const specialists = [];
  const names = new Map();
  const routes = new Map();
  const coordinators = records.filter((r) => r.role === 'coordinator');
  if (coordinators.length !== 1) throw new RegistryError(t('oneCoordinatorRec'));
  const coord = coordinators[0];
  const coordName = nonEmpty(coord, 'name');
  if (coordName !== coordinatorName) throw new RegistryError(t('coordDiverges', coordName, coordinatorName));
  for (const f of ['repo', 'path', 'package']) {
    if (coord[f] != null) throw new RegistryError(t('coordNull', coordName, f));
  }
  for (const record of records) {
    const name = nonEmpty(record, 'name');
    const role = nonEmpty(record, 'role');
    const key = name.toLowerCase();
    if (names.has(key)) throw new RegistryError(t('ambigName', name, names.get(key)._line, record._line));
    names.set(key, record);
    if (role === 'coordinator') continue;
    if (role !== 'dev-fullstack' && role !== 'qa') throw new RegistryError(t('unknownRole', record._line, role));
    const repo = nonEmpty(record, 'repo');
    if (!repos.has(repo)) throw new RegistryError(t('repoNotInBrain', record._line, repo));
    const p = nonEmpty(record, 'path');
    const pkg = record.package ?? null;
    if (pkg !== null && (typeof pkg !== 'string' || !pkg.trim())) throw new RegistryError(t('pkgFieldType', record._line));
    const route = JSON.stringify([repo, pkg, role]);
    if (routes.has(route)) {
      const scope = pkg ? `${repo}/${pkg}` : repo;
      throw new RegistryError(t('ambigRoute', scope, role, routes.get(route).name, name));
    }
    routes.set(route, record);
    specialists.push({ ...record, name, role, repo, path: p, package: pkg });
  }
  const regPaths = new Map();
  const realPaths = new Map();
  for (const rec of specialists) {
    const c = checkedPaths(rec, workspace, repos);
    const norm = normRegistered(rec.path);
    if (regPaths.has(norm)) throw new RegistryError(t('dupRegPath', regPaths.get(norm), rec.name, rec.path));
    if (realPaths.has(c.personaDir)) throw new RegistryError(t('dupRealPath', realPaths.get(c.personaDir), rec.name, c.personaDir));
    regPaths.set(norm, rec.name);
    realPaths.set(c.personaDir, rec.name);
    rec._personaDir = c.personaDir;
    rec._skillFile = c.skillFile;
    rec._refSkill = c.refSkill;
    rec._sha = c.digest;
  }
  const aliases = new Map();
  for (const rec of specialists) {
    if (rec.package === null) {
      rec.package_group = null;
      continue;
    }
    const brainPkgs = repos.get(rec.repo).packages;
    const primary = brainPkgs.find((p) => p.name === rec.package);
    if (!primary) throw new RegistryError(t('canonPkgMissing', rec.repo, rec.package));
    const group = primary.group;
    if (typeof group !== 'string' || !group) throw new RegistryError(t('noGroup', rec.repo, rec.package));
    rec.package_group = group;
    const set = new Set([rec.package, group]);
    for (const p of brainPkgs) if (p.group === group && typeof p.name === 'string') set.add(p.name);
    for (const alias of set) {
      const k = JSON.stringify([rec.repo, alias]);
      if (!aliases.has(k)) aliases.set(k, new Set());
      aliases.get(k).add(rec.package);
    }
  }
  const resolvedAliases = new Map();
  for (const [k, set] of aliases) {
    if (set.size !== 1) {
      const [r, a] = JSON.parse(k);
      throw new RegistryError(t('ambigAlias', r, a, JSON.stringify([...set].sort())));
    }
    resolvedAliases.set(k, [...set][0]);
  }
  return { specialists, aliases: resolvedAliases };
}

// Cortex overlay (Spec 005 §2, 023 §3.9): optional, read only for --role cortex and --persona.
function loadCortex(workspace, repos, specialists, coordinatorName) {
  const file = wsPath(workspace, 'personasCortex');
  if (!fs.existsSync(file)) return [];
  const taken = new Map(specialists.map((r) => [r.name.toLowerCase(), r._line]));
  taken.set(coordinatorName.toLowerCase(), 0);
  const scopes = new Map();
  const out = [];
  const paths = new Set();
  for (const record of loadPersonas(file)) {
    const name = nonEmpty(record, 'name');
    const role = nonEmpty(record, 'role');
    if (role !== 'cortex') throw new RegistryError(t('unknownRole', record._line, role));
    const key = name.toLowerCase();
    if (taken.has(key)) throw new RegistryError(t('ambigName', name, taken.get(key), record._line));
    taken.set(key, record._line);
    const repo = record.repo ?? null;
    if (repo !== null && (typeof repo !== 'string' || !repo.trim())) throw new RegistryError(t('fieldString', record._line, 'repo'));
    if (repo !== null && !repos.has(repo)) throw new RegistryError(t('repoNotInBrain', record._line, repo));
    if (record.package != null) throw new RegistryError(t('cortexPkg', name));
    const scope = repo === null ? `the general ${term('term.cortex')}` : `repo '${repo}'`;
    if (scopes.has(repo)) throw new RegistryError(t('cortexDupScope', scopes.get(repo), name, scope));
    scopes.set(repo, name);
    const rec = { ...record, name, role, repo, path: nonEmpty(record, 'path'), package: null, package_group: null };
    const c = checkedPaths(rec, workspace, repos, true);
    if (paths.has(c.personaDir)) throw new RegistryError(t('dupRealPath', name, name, c.personaDir));
    paths.add(c.personaDir);
    Object.assign(rec, { _personaDir: c.personaDir, _skillFile: c.skillFile, _refSkill: c.refSkill, _sha: c.digest });
    out.push(rec);
  }
  return out;
}

function resolution(record, workspace, registry, brain, repos, requestedPackage, warnings = []) {
  const repoRecord = record.repo === null ? null : repos.get(record.repo);
  const selector = requestedPackage ?? record.package;
  const brainPkg = (repoRecord && repoRecord.packages.find((p) => p.name === selector)) ?? null;
  let regPkgPath = null;
  let pkgPath = null;
  let pkgExists = null;
  if (brainPkg) {
    regPkgPath = nonEmpty(brainPkg, 'path');
    pkgPath = String(brainPkg._resolved);
    pkgExists = brainPkg._exists;
  }
  const blocker = pkgExists === false ? 'PACKAGE_PATH_MISSING' : null;
  const slug = path.basename(record._personaDir);
  return {
    schema: SCHEMA,
    status: 'resolved',
    source: registry,
    brain_source: brain,
    workspace,
    persona: record.name,
    slug,
    role: record.role,
    repo: record.repo,
    package: selector,
    persona_package: record.package,
    requested_package: requestedPackage ?? null,
    package_selector: selector,
    package_group: record.package_group,
    registered_repo_path: repoRecord ? nonEmpty(repoRecord, 'path') : null,
    repo_path: repoRecord ? repoRecord._resolved : null,
    registered_package_path: regPkgPath,
    package_path: pkgPath,
    package_path_exists: pkgExists,
    dispatchable: blocker === null,
    dispatch_blocker: blocker,
    registered_path: record.path,
    persona_path: record._personaDir,
    skill_path: record._skillFile,
    reference_skill_path: record._refSkill,
    skill_sha256: record._sha,
    dispatch_repo: record.repo,
    dispatch_persona: slug,
    warnings,
  };
}

const emit = (payload) => {
  const sorted = {};
  for (const k of Object.keys(payload).sort()) sorted[k] = payload[k];
  return JSON.stringify(sorted) + '\n';
};

const VALUE_OPTS = new Set(['--workspace', '--registry', '--brain', '--repo', '--package', '--role', '--persona']);

export function parseArgs(argv) {
  const a = { check: false };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 0) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (arg === '--check') {
      a.check = true;
    } else if (VALUE_OPTS.has(arg)) {
      let v = inline;
      if (v === undefined) {
        v = argv[i + 1];
        if (v === undefined || (v.startsWith('--') && VALUE_OPTS.has(v))) throw new UsageError(t('missingValue', arg));
        i++;
      }
      a[arg.slice(2)] = v;
    } else {
      throw new UsageError(t('unknownArg', argv[i]));
    }
  }
  if (a.role !== undefined && !(a.role in ROLE_ALIASES)) throw new UsageError(t('badRole', a.role));
  return a;
}

/** Runs the resolver; returns {code, stdout, stderr}. Never touches process state. */
export function run(argv, { cwd = process.cwd(), env = process.env } = {}) {
  LANG = pickLang(env);
  const out = { code: 0, stdout: '', stderr: '' };
  const usage = (msg) => ({ code: 2, stdout: '', stderr: `${TAG}: ${msg}\n` });
  let args;
  try {
    args = parseArgs(argv);
    const cortexOnly = args.role === 'cortex' && args.repo === undefined && args.persona === undefined && !args.check;
    if (args.role === 'cortex' && args.package !== undefined) throw new UsageError(t('cortexNoPackage'));
    const modes = Number(args.check) + Number(args.persona !== undefined) + Number(args.repo !== undefined && args.persona === undefined) + Number(cortexOnly);
    if (modes !== 1) throw new UsageError(t('useOneMode'));
    if (args.repo !== undefined && args.persona === undefined && args.role === undefined) throw new UsageError(t('repoNeedsRole'));
    if (args.persona !== undefined && args.role !== undefined) throw new UsageError(t('roleWithPersona'));
    if (args.persona !== undefined && args.package !== undefined && args.repo === undefined) throw new UsageError(t('pkgPersonaRepo'));
    if (!cortexOnly && args.repo === undefined && args.persona === undefined && (args.role !== undefined || args.package !== undefined)) {
      throw new UsageError(t('roleOnlyRepo'));
    }
  } catch (e) {
    if (e instanceof UsageError) return usage(e.message);
    throw e;
  }

  const found = args.workspace ? path.resolve(cwd, args.workspace) : findWorkspace(env, cwd);
  if (!found) return { code: 3, stdout: '', stderr: `${TAG}: REGISTRY_INVALID: ${t('registryInvalid', t('noWorkspace'))}\n` };
  const workspace = realResolve(found);
  const registry = realResolve(args.registry ? path.resolve(cwd, args.registry) : path.join(aipeDir(workspace), 'personas.yaml'));
  const err = (s) => (out.stderr += `${TAG}: ${s}\n`);
  try {
    const brain = realResolve(args.brain ? path.resolve(cwd, args.brain) : path.join(aipeDir(workspace), 'brain.yaml'));
    const { coordinator, repos } = loadBrain(brain);
    validateBrainPaths(repos, workspace);
    const { specialists, aliases } = validateRecords(loadPersonas(registry), repos, coordinator, workspace);

    if (args.check) {
      const routes = new Set(specialists.map((r) => JSON.stringify([r.repo, r.package, r.role])));
      out.stdout = emit({
        schema: SCHEMA,
        source: registry,
        brain_source: brain,
        status: 'ok',
        coordinator,
        specialists: specialists.length,
        routes: routes.size,
        warnings: [],
      });
      return out;
    }

    const cortexAsked = args.role === 'cortex' || args.persona !== undefined;
    const cortex = cortexAsked ? loadCortex(workspace, repos, specialists, coordinator) : [];
    const warnings = [];
    let matches;
    let named = [];
    const aliasOf = (repo, pkg) => (repo === undefined ? undefined : aliases.get(JSON.stringify([repo, pkg])));
    if (args.persona !== undefined) {
      named = [...specialists, ...cortex].filter((r) => r.name.toLowerCase() === args.persona.toLowerCase());
      matches = named;
      if (args.repo !== undefined) matches = matches.filter((r) => r.repo === args.repo);
      if (args.package !== undefined) {
        const canon = aliasOf(args.repo, args.package);
        matches = matches.filter((r) => canon !== undefined && r.package === canon);
      }
    } else if (args.role === 'cortex') {
      matches = cortex.filter((r) => r.repo === (args.repo ?? null));
      if (!matches.length && args.repo !== undefined) {
        matches = cortex.filter((r) => r.repo === null);
        if (matches.length) warnings.push({ id: 'CORTEX_GENERAL_FALLBACK', message: `no ${term('term.cortex')} for repo '${args.repo}'; using the general ${term('term.cortex')}` });
      }
    } else {
      const role = ROLE_ALIASES[args.role];
      const canon = args.package !== undefined ? aliasOf(args.repo, args.package) : undefined;
      matches = specialists.filter(
        (r) => r.repo === args.repo && r.role === role && (args.package === undefined || (canon !== undefined && r.package === canon)),
      );
    }

    if (!matches.length) {
      if (args.persona !== undefined) {
        if (named.length) {
          const scope = args.repo && args.package ? `${args.repo}/${args.package}` : args.repo || '-';
          err(`SCOPE_MISMATCH: ${t('scopeMismatch', named[0].name, scope)}`);
        } else {
          err(`NOT_FOUND: ${t('personaNotFound', args.persona)}`);
        }
      } else {
        const scope = args.package ? `${args.repo}/${args.package}` : args.repo ?? 'general';
        err(`NOT_FOUND: ${t('noMatch', scope, ROLE_ALIASES[args.role])}`);
      }
      out.code = 4;
      return out;
    }
    if (matches.length > 1) {
      const c = matches.map((r) => `${r.name} (${r.repo}/${r.package || '-'}, ${r.role})`).sort().join(', ');
      err(`AMBIGUOUS: ${t('ambiguous', c)}`);
      out.code = 5;
      return out;
    }
    out.stdout = emit(resolution(matches[0], workspace, registry, brain, repos, args.package, warnings));
    return out;
  } catch (e) {
    if (!(e instanceof RegistryError)) throw e;
    return { code: 3, stdout: '', stderr: `${TAG}: REGISTRY_INVALID: ${t('registryInvalid', e.message)}\n` };
  }
}
