import { LAYOUT_OLD_EN, LAYOUT_OLD_PT, LAYOUT_NEWER_EN, LAYOUT_NEWER_PT } from './common-i18n.mjs';
// Spec 012 §7.2 message catalog for the configuration library, en and pt. Never prints a value.
const M = {
  LAYOUT_OLD: [LAYOUT_OLD_EN, LAYOUT_OLD_PT],
  LAYOUT_NEWER: [LAYOUT_NEWER_EN, LAYOUT_NEWER_PT],
  VAL_ENUM: ['`{key}` has a value that is not one of its allowed options.', '`{key}` tem um valor fora das opções permitidas.'],
  VAL_RANGE: ['`{key}` is outside its allowed range.', '`{key}` está fora da faixa permitida.'],
  HARDLIMIT_NO_CURRENCY: ['`{key}` is missing: without a currency the hardLimit is NOT enforced (no spend ceiling).', '`{key}` falta: sem moeda o hardLimit NÃO é aplicado (não há teto de gasto).'],
HARDLIMIT_CREDIT_NOT_ENFORCED: ['`{key}` is credit: it sizes capacity only, the router enforces no spend ceiling for it (use day or month).', '`{key}` é crédito: só dimensiona a capacidade, o roteador não aplica teto de gasto (use day ou month).'],
VAL_TYPE: ['`{key}` has the wrong type of value.', '`{key}` tem um tipo de valor errado.'],
  VAL_JSON: ['`{key}` is not valid JSON; fix or remove the file.', '`{key}` não é um JSON válido; corrija ou remova o arquivo.'],
  VAL_ONEOF: ['`{key}` gives both `reserveUnits` and `atPct`; keep one.', '`{key}` traz `reserveUnits` e `atPct` juntos; deixe um só.'],
  LAYER_FORBIDDEN: ['`{key}` cannot live in this layer. Accounts and approvers live only in your user folder.', '`{key}` não pode ficar nesta camada. Contas e aprovadores ficam só na sua pasta de usuário.'],
  EXEC_FORBIDDEN: ['A command was found in a shared file (`{key}`). Commands are only allowed in your user config.', 'Foi encontrado um comando em um arquivo compartilhado (`{key}`). Comandos só valem na sua configuração de usuário.'],
  MIX_SUM: ['Mix targets of `{key}` do not add up to 100.', 'As metas de mistura de `{key}` não somam 100.'],
  UNKNOWN_KEY: ['`{key}` is not a setting.', '`{key}` não é uma configuração.'],
  SCHEMA_NEWER: ['`{key}` was written by a newer AIPEX. Update before editing.', '`{key}` foi escrito por uma versão mais nova do AIPEX. Atualize antes de editar.'],
  GATE_SYNTAX: ['`{key}` holds a gate that does not read as `<harness or *>:<class or bucket>` or a rung id.', '`{key}` tem uma trava que não segue `<harness ou *>:<classe ou faixa>` nem um id de degrau.'],
  POOL_BILLING: ['`{key}`: only company API credits can be a shared pool.', '`{key}`: só créditos de API da empresa podem ser compartilhados.'],
  ACCOUNT_DUPLICATE: ['`{key}` repeats the id of another account.', '`{key}` repete o id de outra conta.'],
  QA_SAME_MODEL: ['`policy.qa.differentModel` cannot be false: QA always runs on another model.', '`policy.qa.differentModel` não pode ser false: o QA sempre roda em outro modelo.'],
  OVERRIDE_UNAPPROVED: ['Override `{key}` raises spend or permissiveness without a human yes, so nothing was built.', 'A sobreposição `{key}` aumenta gasto ou liberdade sem o sim de uma pessoa, então nada foi montado.'],
  BILLING_UNKNOWN: ['I do not know how `{key}` is paid, so I will not send it work. Tell me how you pay.', 'Não sei como `{key}` é cobrada, então não mando trabalho para ela. Diga como você paga.'],
  BILLING_NOT_HUMAN: ['The billing of `{key}` did not come from a person, so it counts as unknown.', 'A cobrança de `{key}` não veio de uma pessoa, então conta como desconhecida.'],
  CAPACITY_UNKNOWN: ['`{key}` has no declared plan size, so its brakes use one base plan, the strictest reading.', '`{key}` não tem tamanho de plano declarado, então os freios usam um plano base, a leitura mais estrita.'],
  WORKSPACE_LOOSENS: ['The project asks for a looser `{key}` than yours; yours wins.', 'O projeto pede `{key}` mais frouxo que a sua configuração; vale a sua.'],
  BRAKE_ACTION_RENAMED: ['`{key}` says `stopNew`, now `minimum`: near the limit AIPEx decelerates instead of stopping. Your value was kept.', '`{key}` diz `stopNew`, agora `minimum`: perto do limite o AIPEx desacelera em vez de parar. Seu valor foi mantido.'],
  LEADERSHIP_EMPTY: ['Multimodel leadership has no harness listed, so leadership stays on the strongest model.', 'A liderança multimodelo não lista nenhum harness, então a liderança fica no modelo mais forte.'],
  UPSTREAM_ABSENT: ['No upstream policy folder or file was found; proposals were generated from AIPEx configuration.', 'Nenhuma pasta ou arquivo de política upstream foi encontrado; as propostas foram geradas a partir da configuração do AIPEx.'],
  UPSTREAM_UNREADABLE: ['An upstream policy file or folder cannot be read or resolves outside the workspace.', 'Um arquivo ou pasta de política upstream não pode ser lido ou aponta para fora do workspace.'],
  NO_STATE_DIR: ['This folder has no AIPEx state directory. Run `aipex` with no command (that installs) or `aipex migrate` first.', 'Esta pasta não tem diretório de estado do AIPEx. Rode `aipex` sem comando (isso instala) ou `aipex migrate` primeiro.'],
  CONFLICT_LAYERS: ['`{key}` is set in multiple layers with different values; `{winner}` wins.', '`{key}` está definido em múltiplas camadas com valores diferentes; `{winner}` vence.'],
  CATALOG_STALE: ['Catalog facts are older than 30 days (updated {date}). Run: aipex catalog refresh', 'Os dados do catálogo têm mais de 30 dias (atualizado em {date}). Rode: aipex catalog refresh'],
  CATALOG_STALE_MODELS: ['{count} new model(s) in review {reviewId} are not in the catalog yet. Run: aipex catalog apply {reviewId}', '{count} modelo(s) novo(s) na revisão {reviewId} ainda não estão no catálogo. Rode: aipex catalog apply {reviewId}'],
  PLANS_STALE: ['Plan facts are older than 30 days (updated {date}).', 'Os dados de planos têm mais de 30 dias (atualizado em {date}).'],
  OVERRIDE_EXPIRING: ['Temporary override `{key}` expires within 24 hours ({date}).', 'A sobreposição temporária `{key}` termina em até 24 horas ({date}).'],
  OVERRIDE_RAISING_ACTIVE: ['Temporary override `{key}` is active and raises spend or permissiveness.', 'A sobreposição temporária `{key}` está ativa e eleva gasto ou permissividade.'],
  CLOCK_SKEW: ['The system clock moved backwards more than 5 minutes; active overrides were kept.', 'O relógio do sistema voltou mais de 5 minutos; sobreposições ativas foram mantidas.'],
  EXEC_IN_SHARED: ['A command was found in a workspace file (`{key}`). Commands are only allowed in your user config.', 'Foi encontrado um comando em um arquivo do projeto (`{key}`). Comandos só valem na sua configuração de usuário.'],
  SECRET_IN_CONFIG: ['A secret-shaped string was found in `{key}`. Remove it and use a vault reference instead.', 'Foi encontrada uma string com forma de segredo em `{key}`. Remova e use uma referência do cofre.'],
  ENV_BILLING_TRAP: ['Environment variable `{envVar}` is set and may switch `{harness}` ({account}) to pay-per-use while your account is marked subscription.', 'A variável de ambiente `{envVar}` está definida e pode colocar `{harness}` ({account}) em pagamento por uso enquanto a conta diz assinatura.'],
  SCHEMA_OLD: ['`{key}` uses an old schema version and needs migration. Run: aipex config migrate', '`{key}` usa uma versão de schema antiga e precisa de migração. Rode: aipex config migrate'],
  JOURNAL_BROKEN: ['Journal `{key}` is unreadable or contains an invalid entry for `aipex/journal/1`.', 'O journal `{key}` está ilegível ou contém uma entrada inválida para `aipex/journal/1`.'],
};

// Spec 023 §3.1: the one place the Cortex label lives (`term.cortex`); a rename changes these two strings.
const TERMS = { 'term.cortex': ['Cortex', 'Córtex'] };

/** The label of a term (`term.cortex`) in `lang` (`en` or `pt`). */
export const term = (id, lang = 'en') => TERMS[id][lang === 'pt' ? 1 : 0];

const SYNC = {
  SY_WRITTEN: ['written', 'gravado'], SY_UNCHANGED: ['unchanged', 'inalterado'], SY_WOULD: ['would write', 'simularia'],
  SY_ABSENT: ['upstream absent', 'upstream ausente'], SY_NODIFF: ['no differences', 'sem diferenças'],
  SY_CHANGED: ['{n} changed lines', '{n} linhas alteradas'],
};
/** Human text of `aipex sync-upstream` in `lang`; `{n}` is filled from `vars`. */
export const syncText = (id, lang, vars = {}) => SYNC[id][lang === 'pt' ? 1 : 0].replace(/\{n\}/g, vars.n ?? '');

/** `{ message_en, message_pt }` for an id; unknown ids fall back to the id itself. */
export function messages(id, key = '', vars = {}) {
  const [en, pt] = M[id] || [id, id];
  const fill = (s) => s.replace(/\{key\}/g, key).replace(/\{(winner|date|envVar|harness|account|count|reviewId)\}/g, (_, k) => vars[k] ?? '');
  return { message_en: fill(en), message_pt: fill(pt) };
}

export const MESSAGE_IDS = Object.keys(M);
