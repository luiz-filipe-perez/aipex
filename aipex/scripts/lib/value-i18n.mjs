// Messages for `aipex value` (Spec 028 §3.7, §5 V10), en and pt. Never contains "saved" or a percentage sign.
import { CONFIG_BUSY_TEXT } from './config-write.mjs';
const M = {
  CONFIG_BUSY: CONFIG_BUSY_TEXT,
  VL_OFF: ['Value ledger is off. Turn it on with: aipex value on', 'O registro de valor está desligado. Ligue com: aipex value on'],
  VL_APPROVAL_MISSING: ['Human approval is required to record this entry. Run --dry-run in a terminal first.', 'É necessária aprovação humana para gravar esta entrada. Rode --dry-run em um terminal primeiro.'],
  VL_FIELD_REQUIRED: ['Missing required metric `{field}`.', 'Métrica obrigatória ausente: `{field}`.'],
  VL_FULL: ['The value ledger reached 5,000 entries. Remove entries with `aipex value delete --id <id>` or `aipex value purge`.', 'O registro de valor atingiu 5.000 entradas. Remova entradas com `aipex value delete --id <id>` ou `aipex value purge`.'],
  VL_NOT_FOUND: ['No entry with id `{id}` was found.', 'Nenhuma entrada com id `{id}` foi encontrada.'],
  VL_PURGE_CONFIRM: ['Purge cancelled: type `purge` to delete the value ledger.', 'Limpeza cancelada: digite `purge` para apagar o registro de valor.'],
  VL_USAGE: ['Invalid arguments for `aipex value`.', 'Argumentos inválidos para `aipex value`.'],
  VL_NOT_RANDOMIZED: ['Groups are not randomized; tasks of one kind can differ in size.', 'Os grupos não são aleatórios; tarefas do mesmo tipo podem diferir em tamanho.'],
  VL_TYPED_BEFORE: ['`before` numbers are typed from memory unless marked `ledger`.', 'Números `before` são digitados de memória, salvo quando marcados como `ledger`.'],
  VL_NO_CAUSE: ['A median is not a saving. Cost is in `aipex spend`, not here.', 'Uma mediana não é uma prova de economia. O custo fica em `aipex spend`, não aqui.'],
  VL_ONE_PERSON: ['Entries come from one machine and one person.', 'As entradas vêm de uma máquina e de uma pessoa.'],
  VL_DERIVED_ONLY: ['Filtered to `ledger`-derived metrics only.', 'Filtrado apenas para métricas derivadas do registro (`ledger`).'],
  VL_INSUFFICIENT: ['insufficient sample ({n} of {min})', 'amostra insuficiente ({n} de {min})'],
  VL_DELETED: ['deleted {id}', 'apagado {id}'],
  VL_PURGED: ['purged', 'registro apagado'],
  VL_STATUS_LINE: ['value: {state}, entries={entries}, invalid={invalid}', 'valor: {state}, entradas={entries}, inválidas={invalid}'],
  VALUE_FILE_INVALID: ['More than 10 percent of lines in `state/value.jsonl` are unreadable.', 'Mais de 10 por cento das linhas em `state/value.jsonl` estão ilegíveis.'],
  VALUE_ON_NO_ENTRIES: ['Value ledger has been on for 30 or more days with no recorded entries.', 'O registro de valor está ligado há 30 ou mais dias sem nenhuma entrada gravada.'],
};

export const VALUE_MESSAGE_IDS = Object.freeze(Object.keys(M));

export function valueMessage(id, vars = {}) {
  const [en, pt] = M[id] || [id, id];
  const fill = (s) => s.replace(/\{(field|id|n|min|state|entries|invalid)\}/g, (_, k) => vars[k] ?? '');
  return { message_en: fill(en), message_pt: fill(pt) };
}

export function valueText(id, lang = 'en', vars = {}) {
  return valueMessage(id, vars)[`message_${lang === 'pt' ? 'pt' : 'en'}`];
}
