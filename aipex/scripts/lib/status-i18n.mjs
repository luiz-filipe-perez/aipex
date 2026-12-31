import { withEs, pick, msgObj } from './common-i18n.mjs';
// Spec 024 §3.3 message catalog for `aipex status`, en and pt. Every human sentence has an ST_* id.
const M = {
  ST_USAGE: [
    'usage: aipex status [--session ID] [--no-probe] [--strict] [--quiet] [--json] [--lang en|es|pt]',
    'uso: aipex status [--session ID] [--no-probe] [--strict] [--quiet] [--json] [--lang en|es|pt]',
  ],
  ST_LABEL_STATUS: ['Status', 'Estado'],
  ST_LABEL_ROLE: ['Role', 'Papel'],
  ST_LABEL_CONFIG: ['Config', 'Configuração'],
  ST_LABEL_LIMITS: ['Limits', 'Limites'],
  ST_LABEL_ROUTER: ['Router', 'Roteador'],
  ST_LABEL_CORTEX: ['Cortex', 'Córtex'],
  ST_LABEL_LEDGER: ['Ledger', 'Registro'],
  ST_LABEL_LAYOUT: ['Layout', 'Layout'],
  ST_LABEL_DOCTOR: ['Doctor', 'Diagnóstico'],
  ST_LABEL_AGENTISTICS: ['Agentistics', 'Agentistics'],
  ST_LABEL_VERSION: ['Version', 'Versão'],
  ST_LABEL_HOOKS: ['Hooks', 'Hooks'],
  ST_LABEL_INTEGRATION: ['Integration', 'Integração'],

  ST_CATALOG_FILL: ['set "model" on the empty rows of catalog.json in your AIPEx user folder, then run: aipex catalog validate', 'preencha "model" nas linhas vazias do catalog.json na sua pasta de usuário do AIPEx e rode: aipex catalog validate'],
  ST_NEXT: ['Next: {cmd}', 'Próximo passo: {cmd}'],
  ST_VERDICT_OK: ['ok', 'ok'],
  ST_VERDICT_ATTENTION: ['attention', 'atenção'],
  ST_VERDICT_BLOCKED: ['blocked', 'bloqueado'],
  ST_ABSENT: ['not set up', 'não configurado'],
  ST_ROUTER_NO_WORK: ['no routed work yet', 'nenhum trabalho roteado ainda'],
  ST_ROLE_UNDECLARED: ['none (no role declared yet)', 'nenhum (nenhum papel declarado ainda)'],
  ST_CORTEX_NONE_YET: ['no consults yet', 'nenhuma consulta ainda'],
  ST_LEDGER_NONE_YET: ['no tasks yet', 'nenhuma tarefa ainda'],
  ST_UNAVAILABLE: ['unavailable ({reason})', 'indisponível ({reason})'],

  ST_ROLE_NONE: ['none (no record for {session})', 'nenhum (sem registro para {session})'],
  ST_ROLE_LINE: ['{role}{where}{since}{task}', '{role}{where}{since}{task}'],
  ST_ROLE_WHERE_BOTH: [' of {product}/{front}', ' de {product}/{front}'],
  ST_ROLE_WHERE_FRONT: [' of {front}', ' de {front}'],
  ST_ROLE_SINCE: [', since {time}', ', desde {time}'],
  ST_ROLE_TASK: [', task {task}', ', tarefa {task}'],
  ST_CONFIG_LINE: ['{preset} preset, {profile} profile{overrides}', 'perfil {preset}, {profile}{overrides}'],
  ST_CONFIG_OVERRIDES: [', {n} temporary override(s) until {until}', ', {n} sobreposição(ões) temporária(s) até {until}'],

  ST_LIMITS_READING: ['{label} {pct}% left in {window}{units} {band}, {fresh}', '{label} {pct}% restantes em {window}{units} {band}, {fresh}'],
  ST_LIMITS_UNITS: [' ({rem} of {cap} units)', ' ({rem} de {cap} unidades)'],
  ST_LIMITS_NONE: ['{label} no reading, {band}, none (no reading{why})', '{label} sem leitura, {band}, nenhuma (sem leitura{why})'],
  ST_LIMITS_WHY_UNROUTED: ['; no routed work, Spec 016', '; sem trabalho roteado, Spec 016'],
  ST_LIMITS_MORE: ['+{n} more, see aipex limits', '+{n} mais, veja aipex limits'],
  ST_USE_IT: ['use-it: {label} ({harness}): {tokens} tokens before {window} reset ({date})', 'use-it: {label} ({harness}): {tokens} tokens antes do reset de {window} ({date})'],
  ST_FRESH: ['fresh {min} min', 'atual {min} min'],
  ST_STALE: ['stale {min} min', 'antigo {min} min'],

  ST_ROUTER_LINE: ['{fronts} live fronts, parallel {used} of {max}{brake}{mix}', '{fronts} frentes ativas, paralelo {used} de {max}{brake}{mix}'],
  ST_ROUTER_BRAKE: [', {code}{harness}', ', {code}{harness}'],
  ST_ROUTER_BRAKE_HARNESS: [' on {harness}', ' em {harness}'],
  ST_ROUTER_MIX_OK: [', mix on target', ', mistura na meta'],
  ST_ROUTER_MIX_OVER: [', mix over target ({list})', ', mistura acima da meta ({list})'],

  ST_CORTEX_LINE: ['{live} live of {cap}, {nudge}', '{live} ativo(s) de {cap}, {nudge}'],
  ST_LEDGER_LINE: ['{tasks} tasks, value {state} ({entries} entries: before {before}, after {after}){ready}', '{tasks} tarefas, valor {state} ({entries} entradas: antes {before}, depois {after}){ready}'],
  ST_LEDGER_ON: ['on', 'ligado'],
  ST_LEDGER_OFF: ['off', 'desligado'],
  ST_LEDGER_READY: ['; enough to compare: aipex value compare, aipex spend --week', '; já dá para comparar: aipex value compare, aipex spend --week'],
  ST_CORTEX_EMPTY: ['no consults, {nudge}', 'nenhuma consulta, {nudge}'],
  ST_CORTEX_NUDGE_NONE: ['nudge none', 'sem aviso'],
  ST_CORTEX_NUDGE_CODE: ['nudge {code}', 'aviso {code}'],

  ST_LAYOUT_CURRENT: ['current, no migration pending', 'atual, sem migração pendente'],
  ST_LAYOUT_PENDING: ['migration pending (ws {ws}, user {user})', 'migração pendente (ws {ws}, usuário {user})'],

  ST_LAYOUT_NEWER: ['written by a newer AIPEx, update AIPEx', 'escrito por um AIPEx mais novo, atualize o AIPEx'],
  ST_UPDATE_AIPEX: ['update AIPEx (do not run migrate)', 'atualize o AIPEx (não rode migrate)'],

  ST_DOCTOR_LINE: ['{errors} errors, {warns} warnings{ids}, run aipex doctor', '{errors} erros, {warns} avisos{ids}, rode aipex doctor'],
  ST_DOCTOR_CLEAN: ['0 errors, 0 warnings', '0 erros, 0 avisos'],

  ST_AG_ACTIVE: ['active (Mode: agentistics, S1={s1}, S2={s2}, live={live})', 'ativo (modo: agentistics, S1={s1}, S2={s2}, ativas={live})'],
  ST_AG_ABSENT: ['not detected (Mode: standalone)', 'não detectado (modo: standalone)'],
  ST_AG_UNAVAILABLE: ['unavailable ({reason}, Mode: standalone)', 'indisponível ({reason}, modo: standalone)'],

  ST_ROLE_UNREADABLE: ['Role record is invalid.', 'O registro de papel é inválido.'],
  ST_AGENTISTICS_UNAVAILABLE: ['agentistics.mode is "on" but no Agentistics signal was found; running without it', 'agentistics.mode está "on" mas nenhum sinal do Agentistics foi encontrado; rodando sem ele'],
};

const ES = {
  ST_USAGE: 'uso: aipex status [--session ID] [--no-probe] [--strict] [--quiet] [--json] [--lang en|es|pt]',
  ST_LABEL_STATUS: 'Estado', ST_LABEL_ROLE: 'Rol', ST_LABEL_CONFIG: 'Configuración', ST_LABEL_LIMITS: 'Límites', ST_LABEL_ROUTER: 'Enrutador',
  ST_LABEL_CORTEX: 'Cortex', ST_LABEL_LEDGER: 'Registro', ST_LABEL_LAYOUT: 'Estructura', ST_LABEL_VERSION: 'Versión', ST_LABEL_HOOKS: 'Hooks', ST_LABEL_INTEGRATION: 'Integración', ST_LABEL_DOCTOR: 'Diagnóstico', ST_LABEL_AGENTISTICS: 'Agentistics',
  ST_CATALOG_FILL: 'completa "model" en las filas vacías de catalog.json en tu carpeta de usuario de AIPEx y ejecuta: aipex catalog validate',
  ST_NEXT: 'Siguiente paso: {cmd}',
  ST_VERDICT_OK: 'ok', ST_VERDICT_ATTENTION: 'atención', ST_VERDICT_BLOCKED: 'bloqueado',
  ST_ROLE_UNDECLARED: 'ninguno (aún no hay rol declarado)', ST_CORTEX_NONE_YET: 'aún no hay consultas', ST_LEDGER_NONE_YET: 'aún no hay tareas',
  ST_ABSENT: 'sin configurar', ST_ROUTER_NO_WORK: 'aún no hay trabajo enrutado', ST_UNAVAILABLE: 'no disponible ({reason})',
  ST_ROLE_NONE: 'ninguno (sin registro para {session})',
  ST_ROLE_LINE: '{role}{where}{since}{task}',
  ST_ROLE_WHERE_BOTH: ' de {product}/{front}', ST_ROLE_WHERE_FRONT: ' de {front}',
  ST_ROLE_SINCE: ', desde {time}', ST_ROLE_TASK: ', tarea {task}',
  ST_CONFIG_LINE: 'perfil {preset}, {profile}{overrides}',
  ST_CONFIG_OVERRIDES: ', {n} sobrescritura(s) temporal(es) hasta {until}',
  ST_LIMITS_READING: '{label} {pct}% restante en {window}{units} {band}, {fresh}',
  ST_LIMITS_UNITS: ' ({rem} de {cap} unidades)',
  ST_LIMITS_NONE: '{label} sin lectura, {band}, ninguna (sin lectura{why})',
  ST_LIMITS_WHY_UNROUTED: '; sin trabajo enrutado, Spec 016',
  ST_LIMITS_MORE: '+{n} más, mira aipex limits',
  ST_USE_IT: 'use-it: {label} ({harness}): {tokens} tokens antes del reinicio de {window} ({date})',
  ST_FRESH: 'actual {min} min', ST_STALE: 'antigua {min} min',
  ST_ROUTER_LINE: '{fronts} frentes activos, paralelo {used} de {max}{brake}{mix}',
  ST_ROUTER_BRAKE: ', {code}{harness}', ST_ROUTER_BRAKE_HARNESS: ' en {harness}',
  ST_ROUTER_MIX_OK: ', mezcla en la meta', ST_ROUTER_MIX_OVER: ', mezcla por encima de la meta ({list})',
  ST_CORTEX_LINE: '{live} activo(s) de {cap}, {nudge}',
  ST_LEDGER_LINE: '{tasks} tareas, valor {state} ({entries} entradas: antes {before}, después {after}){ready}',
  ST_LEDGER_ON: 'activado', ST_LEDGER_OFF: 'desactivado',
  ST_LEDGER_READY: '; ya alcanza para comparar: aipex value compare, aipex spend --week',
  ST_CORTEX_EMPTY: 'ninguna consulta, {nudge}', ST_CORTEX_NUDGE_NONE: 'sin aviso', ST_CORTEX_NUDGE_CODE: 'aviso {code}',
  ST_LAYOUT_CURRENT: 'actual, sin migración pendiente', ST_LAYOUT_PENDING: 'migración pendiente (ws {ws}, usuario {user})',
  ST_LAYOUT_NEWER: 'escrito por un AIPEx más nuevo, actualiza AIPEx',
  ST_UPDATE_AIPEX: 'actualiza AIPEx (no ejecutes migrate)',
  ST_DOCTOR_LINE: '{errors} errores, {warns} avisos{ids}, ejecuta aipex doctor',
  ST_DOCTOR_CLEAN: '0 errores, 0 avisos',
  ST_AG_ACTIVE: 'activo (modo: agentistics, S1={s1}, S2={s2}, activas={live})',
  ST_AG_ABSENT: 'no detectado (modo: standalone)',
  ST_AG_UNAVAILABLE: 'no disponible ({reason}, modo: standalone)',
  ST_ROLE_UNREADABLE: 'El registro de rol no es válido.',
  ST_AGENTISTICS_UNAVAILABLE: 'agentistics.mode está en "on" pero no se encontró ninguna señal de Agentistics; sigo sin él',
};
const T = withEs(M, ES);

export function stMessages(id, vars = {}) {
  const tuple = T[id] || [id, id, id];
  const fill = (x) => x.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return msgObj(tuple, fill);
}
export const stText = (id, lang = 'en', vars = {}) => stMessages(id, vars)[`message_${lang}`] || stMessages(id, vars).message_en;
export const ST_IDS = Object.keys(M);
