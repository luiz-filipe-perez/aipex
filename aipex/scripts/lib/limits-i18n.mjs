import { withEs, msgObj } from './common-i18n.mjs';
// Messages for Spec 017 codes and the limits findings of `aipex doctor` (Spec 012 §7.2), en and pt. Never prints a value.
const M = {
  NOT_CONFIGURED: ['This usage source is turned off in limits.sources.', 'Esta fonte de uso está desligada em limits.sources.'],
  SOURCE_ABSENT: ['No usage reading exists for this account, or the usage command is not installed.', 'Não há leitura de uso para esta conta, ou o comando de uso não está instalado.'],
  SOURCE_ERROR: ['The usage command failed or took longer than 5 seconds.', 'O comando de uso falhou ou levou mais de 5 segundos.'],
  PARSE_ERROR: ['The usage source answered something AIPEx cannot read.', 'A fonte de uso respondeu algo que o AIPEx não consegue ler.'],
  NO_READING: ['The source exists but has no meter for this harness.', 'A fonte existe, mas não tem medidor para este harness.'],
  ACCOUNT_UNMAPPED: ['A usage reading names an account you have not declared, so it is not used.', 'Uma leitura de uso cita uma conta que você não declarou, então não é usada.'],
  EXPIRED: ['The window already reset after this reading.', 'A janela já reiniciou depois desta leitura.'],
  STALE: ['The reading is older than its allowed age.', 'A leitura é mais antiga que o prazo permitido.'],
  NO_CAP: ['No cap is known for this window, so it cannot trigger a brake.', 'Não há teto conhecido para esta janela, então ela não aciona freio.'],
  LEDGER_BLIND_SPOT: ['The ledger only sees work AIPEx routed.', 'O registro só vê o trabalho que o AIPEx roteou.'],
  BILLING_UNKNOWN: ['I do not know how this account is paid.', 'Não sei como esta conta é cobrada.'],
  CAPACITY_UNKNOWN: ['This subscription has no declared plan size; brakes use one base plan.', 'Esta assinatura não tem tamanho de plano declarado; os freios usam um plano base.'],
  LIMITS_NONE_YET: ['No usage reading yet for this account; expected right after setup. To give one: aipex limits set.', 'Ainda não há leitura de uso desta conta; é esperado logo depois do setup. Para informar: aipex limits set.'],
  LIMITS_STALE: ['Every enabled usage source is stale or missing for this account.', 'Toda fonte de uso ligada está velha ou ausente para esta conta.'],
  CATALOG_GAP: ['A class some kind uses has no rung with a model on an enabled harness; routes of that class exit 13.', 'Uma classe usada por algum tipo não tem degrau com modelo num assistente habilitado; rotas dessa classe saem com 13.'],
  PRICE_INVERSION_AHEAD: ['Two models of one class swap cost order on {date}.', 'Dois modelos de uma classe trocam a ordem de custo em {date}.'],
  LEGACY_PATH_PRESENT: ['The old folder {path} is still there after the migration. AIPEx never reads it. To remove it, run: {command}', 'A pasta antiga {path} ainda existe depois da migração. O AIPEx não lê essa pasta. Para apagar, rode: {command}'],
  STRAY_USER_ROLES: ['{path} is not part of the layout and no script reads it. Move what you need or delete the folder yourself.', '{path} não faz parte do layout e nenhum script lê essa pasta. Mova o que precisar ou apague a pasta você mesmo.'],
  RUNTIME_OLD: ['{count} old runtime version(s) can be removed. Run: aipex runtime gc', '{count} versão(ões) antiga(s) do runtime podem ser removidas. Rode: aipex runtime gc'],
  USE_IT: ['use-it: {label} ({harness}): {tokens} tokens before {window} reset ({date})', 'use-it: {label} ({harness}): {tokens} tokens antes do reset de {window} ({date})'],
  HARDLIMIT_NO_CURRENCY: ['The hardLimit of this account has no currency, so it is not enforced. Set hardLimit.currency.', 'O hardLimit desta conta não tem moeda e por isso não é aplicado. Defina hardLimit.currency.'],
  READER_NETWORK_NOTE: ['Note: the usage reader for {harness} may use the network.', 'Nota: o leitor de uso de {harness} pode usar a rede.'],
  SESSION_NO_TERMINAL: ['{count} live Agentistics session(s) of AIPEx projects have no terminal. Run: aipex agentistics terminals --fix', '{count} sessão(ões) viva(s) do Agentistics em projetos AIPEx sem terminal. Rode: aipex agentistics terminals --fix'],
  NO_SPEND_CEILING: ['This pay-per-use account has no hardLimit spend ceiling declared.', 'Esta conta paga por uso não tem teto de gasto (hardLimit) declarado.'],
  READER_PARTIAL: ['Some usage windows could not be read and were omitted.', 'Algumas janelas de uso não puderam ser lidas e foram omitidas.'],
  LIMITS_READER_ABSENT: ['The usage reader for {harness} is not installed on this machine.', 'O leitor de uso para {harness} não está instalado nesta máquina.'],
  LIMITS_READER_FORMAT: ['The usage reader for {harness} failed to parse output (verified with {version} on {date}); the output format may have changed.', 'O leitor de uso para {harness} falhou ao ler a saída (verificado com {version} em {date}); o formato pode ter mudado.'],
};


const ES = {
  NOT_CONFIGURED: 'Esta fuente de uso está desactivada en limits.sources.',
  SOURCE_ABSENT: 'No hay lectura de uso para esta cuenta, o el comando de uso no está instalado.',
  SOURCE_ERROR: 'El comando de uso falló o tardó más de 5 segundos.',
  PARSE_ERROR: 'La fuente de uso respondió algo que AIPEx no puede leer.',
  NO_READING: 'La fuente existe, pero no tiene medidor para este harness.',
  ACCOUNT_UNMAPPED: 'Una lectura de uso cita una cuenta que no declaraste, así que no se usa.',
  EXPIRED: 'La ventana ya se reinició después de esta lectura.',
  STALE: 'La lectura es más antigua que el plazo permitido.',
  NO_CAP: 'No se conoce un tope para esta ventana, así que no puede activar un freno.',
  LEDGER_BLIND_SPOT: 'El registro solo ve el trabajo que AIPEx enrutó.',
  BILLING_UNKNOWN: 'No sé cómo se paga esta cuenta.',
  CAPACITY_UNKNOWN: 'Esta suscripción no tiene tamaño de plan declarado; los frenos usan un plan base.',
  LIMITS_NONE_YET: 'Todavía no hay lectura de uso de esta cuenta; es lo esperado justo después de configurar. Para informarla: aipex limits set.',
  LIMITS_STALE: 'Toda fuente de uso activada está desactualizada o ausente para esta cuenta.',
  CATALOG_GAP: 'Una clase que usa algún tipo no tiene peldaño con modelo en un harness habilitado; las rutas de esa clase salen con 13.',
  PRICE_INVERSION_AHEAD: 'Dos modelos de una clase cambian el orden de costo el {date}.',
  LEGACY_PATH_PRESENT: 'La carpeta antigua {path} sigue ahí después de la migración. AIPEx nunca la lee. Para eliminarla, ejecuta: {command}',
  STRAY_USER_ROLES: '{path} no forma parte de la estructura y ningún script la lee. Mueve lo que necesites o elimina la carpeta tú mismo.',
  RUNTIME_OLD: 'Se pueden eliminar {count} versión(es) antigua(s) del runtime. Ejecuta: aipex runtime gc',
  USE_IT: 'use-it: {label} ({harness}): {tokens} tokens antes del reinicio de {window} ({date})',
  HARDLIMIT_NO_CURRENCY: 'El hardLimit de esta cuenta no tiene moneda, así que no se aplica. Define hardLimit.currency.',
  READER_NETWORK_NOTE: 'Nota: el lector de uso de {harness} puede usar la red.',
  SESSION_NO_TERMINAL: '{count} sesión(es) viva(s) de Agentistics en proyectos AIPEx sin terminal. Ejecuta: aipex agentistics terminals --fix',
  NO_SPEND_CEILING: 'Esta cuenta de pago por uso no tiene un tope de gasto (hardLimit) declarado.',
  READER_PARTIAL: 'Algunas ventanas de uso no se pudieron leer y se omitieron.',
  LIMITS_READER_ABSENT: 'El lector de uso de {harness} no está instalado en esta máquina.',
  LIMITS_READER_FORMAT: 'El lector de uso de {harness} no pudo leer la salida (verificado con {version} el {date}); el formato puede haber cambiado.',
};
const T = withEs(M, ES);
export const LIMITS_CODES = Object.keys(M);

/** `{ message_en, message_pt }` for a code; `{date}`, `{path}`, `{command}`, `{count}`, `{harness}` and `{version}` are filled from `vars`. */
export function limitsMessage(code, vars = {}) {
  const tuple = T[code] || [code, code, code];
  const fill = (s) => s.replace(/\{(date|path|command|count|harness|version|label|tokens|window)\}/g, (_, k) => vars[k] ?? '');
  return msgObj(tuple, fill);
}
