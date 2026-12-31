import { LAYOUT_OLD_EN, LAYOUT_OLD_PT, LAYOUT_NEWER_EN, LAYOUT_NEWER_PT, LAYOUT_OLD_ES, LAYOUT_NEWER_ES, withEs, pick, msgObj } from './common-i18n.mjs';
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
  CATALOG_STALE_SHIPPED: ['The catalog facts shipped with AIPEx are older than 30 days (updated {date}). A newer AIPEx release refreshes them.', 'Os dados do catálogo que vieram com o AIPEx têm mais de 30 dias (atualizado em {date}). Uma versão mais nova do AIPEx os atualiza.'],
  PLANS_STALE_SHIPPED: ['The plan facts shipped with AIPEx are older than 30 days (updated {date}). A newer AIPEx release refreshes them.', 'Os dados de planos que vieram com o AIPEx têm mais de 30 dias (atualizado em {date}). Uma versão mais nova do AIPEx os atualiza.'],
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

const ES = {
  LAYOUT_OLD: LAYOUT_OLD_ES, LAYOUT_NEWER: LAYOUT_NEWER_ES,
  VAL_ENUM: '`{key}` tiene un valor fuera de las opciones permitidas.',
  VAL_RANGE: '`{key}` está fuera del rango permitido.',
  HARDLIMIT_NO_CURRENCY: 'Falta `{key}`: sin moneda el hardLimit NO se aplica (no hay tope de gasto).',
  HARDLIMIT_CREDIT_NOT_ENFORCED: '`{key}` es crédito: solo dimensiona la capacidad, el enrutador no aplica tope de gasto para él (usa day o month).',
  VAL_TYPE: '`{key}` tiene un tipo de valor incorrecto.',
  VAL_JSON: '`{key}` no es un JSON válido; corrige o elimina el archivo.',
  VAL_ONEOF: '`{key}` trae `reserveUnits` y `atPct` a la vez; deja solo uno.',
  LAYER_FORBIDDEN: '`{key}` no puede estar en esta capa. Las cuentas y los aprobadores viven solo en tu carpeta de usuario.',
  EXEC_FORBIDDEN: 'Se encontró un comando en un archivo compartido (`{key}`). Los comandos solo valen en tu configuración de usuario.',
  MIX_SUM: 'Las metas de mezcla de `{key}` no suman 100.',
  UNKNOWN_KEY: '`{key}` no es una configuración.',
  SCHEMA_NEWER: '`{key}` lo escribió una versión más nueva de AIPEX. Actualiza antes de editar.',
  GATE_SYNTAX: '`{key}` tiene una puerta que no sigue `<harness o *>:<clase o franja>` ni es un id de peldaño.',
  POOL_BILLING: '`{key}`: solo los créditos de API de la empresa pueden compartirse.',
  ACCOUNT_DUPLICATE: '`{key}` repite el id de otra cuenta.',
  QA_SAME_MODEL: '`policy.qa.differentModel` no puede ser false: el QA siempre corre en otro modelo.',
  OVERRIDE_UNAPPROVED: 'La sobrescritura `{key}` aumenta gasto o permisividad sin el sí de una persona, así que no se armó nada.',
  BILLING_UNKNOWN: 'No sé cómo se paga `{key}`, así que no le envío trabajo. Dime cómo pagas.',
  BILLING_NOT_HUMAN: 'La facturación de `{key}` no vino de una persona, así que cuenta como desconocida.',
  CAPACITY_UNKNOWN: '`{key}` no tiene tamaño de plan declarado, así que sus frenos usan un plan base, la lectura más estricta.',
  WORKSPACE_LOOSENS: 'El proyecto pide un `{key}` más flojo que el tuyo; vale el tuyo.',
  BRAKE_ACTION_RENAMED: '`{key}` dice `stopNew`, ahora `minimum`: cerca del límite AIPEx desacelera en vez de parar. Se conservó tu valor.',
  LEADERSHIP_EMPTY: 'El liderazgo multimodelo no lista ningún harness, así que el liderazgo se queda en el modelo más fuerte.',
  UPSTREAM_ABSENT: 'No se encontró ninguna carpeta ni archivo de política upstream; las propuestas se generaron desde la configuración de AIPEx.',
  UPSTREAM_UNREADABLE: 'Un archivo o carpeta de política upstream no se puede leer o apunta fuera del workspace.',
  NO_STATE_DIR: 'Esta carpeta no tiene directorio de estado de AIPEx. Ejecuta `aipex` sin comando (eso instala) o `aipex migrate` primero.',
  CONFLICT_LAYERS: '`{key}` está definido en varias capas con valores distintos; gana `{winner}`.',
  CATALOG_STALE: 'Los datos del catálogo tienen más de 30 días (actualizado el {date}). Ejecuta: aipex catalog refresh',
  CATALOG_STALE_MODELS: '{count} modelo(s) nuevo(s) de la revisión {reviewId} aún no están en el catálogo. Ejecuta: aipex catalog apply {reviewId}',
  CATALOG_STALE_SHIPPED: 'Los datos del catálogo incluidos con AIPEx tienen más de 30 días (actualizado el {date}). Una versión más nueva de AIPEx los actualiza.',
  PLANS_STALE_SHIPPED: 'Los datos de planes incluidos con AIPEx tienen más de 30 días (actualizado el {date}). Una versión más nueva de AIPEx los actualiza.',
  PLANS_STALE: 'Los datos de planes tienen más de 30 días (actualizado el {date}).',
  OVERRIDE_EXPIRING: 'La sobrescritura temporal `{key}` vence en menos de 24 horas ({date}).',
  OVERRIDE_RAISING_ACTIVE: 'La sobrescritura temporal `{key}` está activa y eleva gasto o permisividad.',
  CLOCK_SKEW: 'El reloj del sistema retrocedió más de 5 minutos; se conservaron las sobrescrituras activas.',
  EXEC_IN_SHARED: 'Se encontró un comando en un archivo del proyecto (`{key}`). Los comandos solo valen en tu configuración de usuario.',
  SECRET_IN_CONFIG: 'Se encontró una cadena con forma de secreto en `{key}`. Quítala y usa una referencia del cofre.',
  ENV_BILLING_TRAP: 'La variable de entorno `{envVar}` está definida y puede poner `{harness}` ({account}) en pago por uso mientras la cuenta dice suscripción.',
  SCHEMA_OLD: '`{key}` usa una versión de schema antigua y necesita migración. Ejecuta: aipex config migrate',
  JOURNAL_BROKEN: 'El journal `{key}` está ilegible o contiene una entrada no válida para `aipex/journal/1`.',
};
const T = withEs(M, ES);

// Spec 023 §3.1: the one place the Cortex label lives (`term.cortex`); a rename changes these two strings.
const TERMS = { 'term.cortex': ['Cortex', 'Córtex'] };

/** The label of a term (`term.cortex`) in `lang` (`en` or `pt`). */
export const term = (id, lang = 'en') => pick(TERMS[id], lang);

const SYNC = {
  SY_WRITTEN: ['written', 'gravado', 'escrito'], SY_UNCHANGED: ['unchanged', 'inalterado', 'sin cambios'], SY_WOULD: ['would write', 'simularia', 'escribiría'],
  SY_ABSENT: ['upstream absent', 'upstream ausente', 'upstream ausente'], SY_NODIFF: ['no differences', 'sem diferenças', 'sin diferencias'],
  SY_CHANGED: ['{n} changed lines', '{n} linhas alteradas', '{n} líneas modificadas'],
};
/** Human text of `aipex sync-upstream` in `lang`; `{n}` is filled from `vars`. */
export const syncText = (id, lang, vars = {}) => pick(SYNC[id], lang).replace(/\{n\}/g, vars.n ?? '');

/** `{ message_en, message_pt }` for an id; unknown ids fall back to the id itself. */
export function messages(id, key = '', vars = {}) {
  const tuple = T[id] || [id, id, id];
  const fill = (s) => s.replace(/\{key\}/g, key).replace(/\{(winner|date|envVar|harness|account|count|reviewId)\}/g, (_, k) => vars[k] ?? '');
  return msgObj(tuple, fill);
}

export const MESSAGE_IDS = Object.keys(M);
