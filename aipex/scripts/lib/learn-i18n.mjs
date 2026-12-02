import { LAYOUT_OLD_EN, LAYOUT_OLD_PT, LAYOUT_NEWER_EN, LAYOUT_NEWER_PT } from './common-i18n.mjs';
// Messages for `aipex learn` (Spec 030), en and pt. Ids, enums and counts only; no free text from the ledger is ever echoed.
const M = {
  LEARN_USAGE: ['Invalid arguments for `aipex learn`.', 'Argumentos inválidos para `aipex learn`.'],
  NO_WORKSPACE: ['No AIPe workspace here: the ledger lives in a workspace.', 'Nenhum workspace AIPe aqui: o registro vive em um workspace.'],
  EFFECTIVE_INVALID: ['The configuration does not validate; see errors.', 'A configuração não valida; veja os erros.'],
  LAYOUT_OLD: [LAYOUT_OLD_EN, LAYOUT_OLD_PT],
  LAYOUT_NEWER: [LAYOUT_NEWER_EN, LAYOUT_NEWER_PT],
  LEARN_GATE: ['Applying learned floors waits for real data (Spec 030 §8): no floor can be activated until that gate is recorded.',
    'Aplicar pisos aprendidos espera dados reais (Spec 030 §8): nenhum piso pode ser ativado até esse portão ser registrado.'],
  LEARN_OFF: ['Learning is off (policy.learning.enabled is false): this is a report only, nothing was written.',
    'O aprendizado está desligado (policy.learning.enabled é false): isto é só um relatório, nada foi gravado.'],
  LEARN_UNKNOWN_FLOOR: ['No proposed floor with this id.', 'Nenhum piso proposto com esse id.'],
  QUOTE_REQUIRED: ['--quote carries the person\'s own words.', '--quote traz as palavras da própria pessoa.'],
  LEARNED_UNREADABLE: ['learned.json is unreadable: routing behaves as if there were no learned floor.',
    'learned.json está ilegível: o roteamento age como se não houvesse piso aprendido.'],
  LEDGER_BLIND_SPOT: ['The ledger sees only this workspace\'s routed work; work done without `aipex route outcome` is invisible.',
    'O registro vê só o trabalho roteado deste workspace; trabalho sem `aipex route outcome` é invisível.'],
  INSUFFICIENT: ['insufficient sample ({n} units)', 'amostra insuficiente ({n} unidades)'],
  ACTIVATED: ['learned floor active: {kind} {from} -> {to} ({id})', 'piso aprendido ativo: {kind} {from} -> {to} ({id})'],
  WAITING: ['Learned floors: {waiting} waiting / {active} active', 'Pisos aprendidos: {waiting} esperando / {active} ativos'],
};
export const LEARN_MESSAGE_IDS = Object.freeze(Object.keys(M));
export function learnMessage(id, vars = {}) {
  const [en, pt] = M[id] || [id, id];
  const fill = (s) => s.replace(/\{(n|kind|from|to|id|waiting|active)\}/g, (_, k) => vars[k] ?? '');
  return { message_en: fill(en), message_pt: fill(pt) };
}
