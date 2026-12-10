import { msgObj } from './common-i18n.mjs';
// Spec 032 en/pt/es messages for `aipex package`. {vars} that are not given become empty, never a literal placeholder.
const M = {
  PKG_USAGE: ['usage: aipex package gemini|cursor|copilot|codex|all [--feature-codex] [--check] [--source <dir>] [--out <dir>] [--post-fork] [--upstream <file>] [--aipe-skills a,b] [--deny a,b] [--smoke] [--json] [--lang en|es|pt]', 'uso: aipex package gemini|cursor|copilot|codex|all [--feature-codex] [--check] [--source <pasta>] [--out <pasta>] [--post-fork] [--upstream <arquivo>] [--aipe-skills a,b] [--deny a,b] [--smoke] [--json] [--lang en|es|pt]'],
  PKG_FEATURE_OFF: ['Channel {channel} is a feature that is off by default. Turn it on with --feature-codex or AIPEX_FEATURE_CODEX_PACKAGE=1.', 'O canal {channel} é um recurso desligado por padrão. Ligue com --feature-codex ou AIPEX_FEATURE_CODEX_PACKAGE=1.'],
  PKG_SOURCE_MISSING: ['The source root {file} has no .claude-plugin/plugin.json or package.json.', 'A raiz das fontes {file} não tem .claude-plugin/plugin.json nem package.json.'],
  PKG_ADAPTER_MISSING: ['Channel {channel} is not packaged yet: it has no adapter record (Spec 031 must create it first).', 'O canal {channel} ainda não é empacotado: não tem registro de adaptador (a Spec 031 precisa criá-lo antes).'],
  PKG_VERSION: ['Version mismatch in {field}: {detail}.', 'Versão diferente em {field}: {detail}.'],
  PKG_UPSTREAM: ['UPSTREAM.md is required after the fork and must carry a "tested against AIPe x.y.z" line: {detail}.', 'UPSTREAM.md é obrigatório depois do fork e precisa ter a linha "tested against AIPe x.y.z": {detail}.'],
  PKG_MANIFEST: ['Manifest problem in {file}: {detail}.', 'Problema no manifesto {file}: {detail}.'],
  PKG_FRONTMATTER: ['Front matter of {file} is not allowed for this channel: {detail}.', 'O cabeçalho de {file} não é aceito neste canal: {detail}.'],
  PKG_MISSING_FILE: ['The manifest names {file}, which is not in the package.', 'O manifesto cita {file}, que não está no pacote.'],
  PKG_PATH_ESCAPE: ['{file} points outside the package.', '{file} aponta para fora do pacote.'],
  PKG_SIZE: ['The package is {detail}, over the 2 MB limit.', 'O pacote tem {detail}, acima do limite de 2 MB.'],
  PKG_BINARY: ['{file} is a binary file; a package carries only text.', '{file} é binário; o pacote leva só texto.'],
  PKG_ICON: ['{file} is not an acceptable PNG image: {detail}.', '{file} não é uma imagem PNG aceitável: {detail}.'],
  PKG_CONTEXT_BUDGET: ['{file} is over its context budget: {detail}.', '{file} passa do orçamento de contexto: {detail}.'],
  PKG_COLLISION: ['Skill name {detail} collides with an AIPe skill ({file}).', 'O nome de skill {detail} colide com uma skill do AIPe ({file}).'],
  PKG_PRIVACY: ['Privacy search hit in {file}: {detail}.', 'A busca de privacidade achou algo em {file}: {detail}.'],
  PKG_SOURCE_FILE: ['Source file {file} is unreadable: {detail}.', 'Arquivo-fonte {file} ilegível: {detail}.'],
  PKG_BUILT: ['Built {detail}.', 'Gerado {detail}.'],
  PKG_BUILT_REPLACED: ['Built {detail} (the previous <out>/<channel> folder was deleted and replaced).', 'Gerado {detail} (a pasta <out>/<canal> anterior foi apagada e substituída).'],
  PKG_SYMLINK_DROPPED: ['{file} is a symlink in a source folder and was left out of the package.', '{file} é um link simbólico numa pasta-fonte e ficou fora do pacote.'],
  PKG_CHECKED: ['Checked {detail}: built from the source in a scratch folder and checked (structure, links, sizes, privacy); nothing was written to dist/. No problem.', 'Conferido {detail}: montado a partir da fonte numa pasta temporária e verificado (estrutura, links, tamanhos, privacidade); nada foi escrito em dist/. Sem problemas.'],
};

const ES = {
  PKG_USAGE: 'uso: aipex package gemini|cursor|copilot|codex|all [--feature-codex] [--check] [--source <carpeta>] [--out <carpeta>] [--post-fork] [--upstream <archivo>] [--aipe-skills a,b] [--deny a,b] [--smoke] [--json] [--lang en|es|pt]',
  PKG_FEATURE_OFF: 'El canal {channel} es una función apagada por defecto. Actívala con --feature-codex o AIPEX_FEATURE_CODEX_PACKAGE=1.',
  PKG_SOURCE_MISSING: 'La raíz de las fuentes {file} no tiene .claude-plugin/plugin.json ni package.json.',
  PKG_ADAPTER_MISSING: 'El canal {channel} aún no se empaqueta: no tiene registro de adaptador (la Spec 031 debe crearlo antes).',
  PKG_VERSION: 'Versión distinta en {field}: {detail}.',
  PKG_UPSTREAM: 'UPSTREAM.md es obligatorio después del fork y debe llevar la línea "tested against AIPe x.y.z": {detail}.',
  PKG_MANIFEST: 'Problema en el manifiesto {file}: {detail}.',
  PKG_FRONTMATTER: 'El encabezado de {file} no se acepta en este canal: {detail}.',
  PKG_MISSING_FILE: 'El manifiesto cita {file}, que no está en el paquete.',
  PKG_PATH_ESCAPE: '{file} apunta fuera del paquete.',
  PKG_SIZE: 'El paquete pesa {detail}, por encima del límite de 2 MB.',
  PKG_BINARY: '{file} es binario; un paquete lleva solo texto.',
  PKG_ICON: '{file} no es una imagen PNG aceptable: {detail}.',
  PKG_CONTEXT_BUDGET: '{file} supera su presupuesto de contexto: {detail}.',
  PKG_COLLISION: 'El nombre de skill {detail} choca con una skill de AIPe ({file}).',
  PKG_PRIVACY: 'La búsqueda de privacidad encontró algo en {file}: {detail}.',
  PKG_SOURCE_FILE: 'El archivo fuente {file} es ilegible: {detail}.',
  PKG_BUILT: 'Generado {detail}.',
  PKG_BUILT_REPLACED: 'Generado {detail} (la carpeta <out>/<canal> anterior se eliminó y se reemplazó).',
  PKG_SYMLINK_DROPPED: '{file} es un enlace simbólico en una carpeta fuente y quedó fuera del paquete.',
  PKG_CHECKED: 'Revisado {detail}: armado desde la fuente en una carpeta temporal y verificado (estructura, enlaces, tamaños, privacidad); no se escribió nada en dist/. Sin problemas.',
};
for (const k of Object.keys(M)) M[k] = [M[k][0], M[k][1], ES[k] ?? M[k][0]];
export const PACKAGE_CODES = Object.freeze(Object.keys(M));

export function packageMessage(code, vars = {}) {
  const m = M[code];
  if (!m) return { message_en: code, message_pt: code, message_es: code };
  const fill = (s) => s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return msgObj(m, fill);
}
