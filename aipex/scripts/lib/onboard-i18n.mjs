// Spec 010 §4.2 questions and Spec 012 §7.2 style messages for onboarding, en and pt. Short, plain words.
// Prompts never carry a default for how an account is paid (Spec 010 §4.2, 012 A33).
const M = {
  // questions
  QUICK_INTRO: ['Quick setup: one question per assistant account.', 'Configuração rápida: uma pergunta por conta de assistente.'],
  NO_HARNESS: ['No assistant was found on this machine. Nothing to set up.', 'Nenhum assistente foi encontrado nesta máquina. Nada a configurar.'],
  Q_BILLING: ['How is "{label}" paid? (assistant: {harness})', 'Como você paga a conta "{label}"? (assistente: {harness})'],
  Q_BILLING_HINT: ['No option is pre-selected. Type its number.', 'Nenhuma opção vem marcada. Digite o número dela.'],
  O_SUB_OTHER: ['Subscription, another plan or not sure which', 'Assinatura (outro plano, ou não sei qual)'],
  O_COMPANY: ['Company API', 'Pago por uso, pela empresa'],
  O_PERSONAL: ['Your own API', 'Pago por uso, por você'],
  O_FREE: ['Free tier', 'Plano gratuito'],
  O_LOCAL: ['A model on this machine', 'Um modelo nesta máquina'],
  O_UNKNOWN: ["I don't know", 'Não sei'],
  Q_KEEPS: ['Enter keeps: {value}', 'Enter mantém: {value}'],
  Q_POOL: ['Are these credits shared with a team? (y/N)', 'Esses créditos são compartilhados com uma equipe? (s/N)'],
  Q_CEILING: ['A ceiling you must not pass? Type amount/day or amount/month, or Enter for none.', 'Há um limite de gasto que não pode passar? Digite o valor por dia ou por mês, como 50/mês. Enter para nenhum.'],
  Q_APPROVER: ['Who approves the most expensive model?', 'Quem aprova o modelo mais caro?'],
  Q_APPROVER_LABEL: ['Name of that person (a label only):', 'Nome dessa pessoa (só um rótulo):'],
  Q_HARNESSES: ['Which assistants may I use? Numbers separated by commas, or Enter for all.', 'Quais assistentes posso usar? Números separados por vírgula, ou Enter para todos.'],
  Q_LEAD: ['Which one leads, coordinating the others?', 'Qual lidera, coordenando os outros?'],
  Q_LEAD_ONE: ['Which assistant leads? Type its number, or Enter for {harness}.', 'Qual assistente lidera? Digite o número, ou Enter para {harness}.'],
  Q_LEAD_MANY: ['In which order? Numbers separated by commas.', 'Em que ordem? Números separados por vírgula.'],
  Q_PRESET: ['What matters most?', 'O que mais importa?'],
  Q_PERM: ['How free am I to decide alone? Enter keeps the preset.', 'Quanta liberdade tenho para decidir sozinho? Enter mantém o padrão do perfil.'],
  Q_CAPS: ['How many tasks at once? A number, or Enter for the preset.', 'Quantas tarefas ao mesmo tempo? Um número, ou Enter para o padrão do perfil.'],
  Q_NEVER: ['Forbidden models? Rung ids or harness:class, separated by commas, or Enter for none.', 'Algum modelo proibido? Digite o nome do modelo, como modelo-x, ou assistente:nível, como h-a:frontier. Separe por vírgula. Enter para nenhum.'],
  Q_MIX: ['A mix rule? Type "assistant bucket=percent bucket=percent" (sum 100), or Enter for none.', 'Alguma regra de mistura? Exemplo: h-a mid=70 strong=30 (o assistente, depois cada grupo com a sua porcentagem; a soma é 100). Enter para nenhuma.'],
  Q_CONFIRM: ['Save these answers? (y/N)', 'Salvar estas respostas? (s/N)'],
  KEY_YOU: ['You', 'Você'],
  KEY_OTHER: ['Another person', 'Outra pessoa'],
  KEY_NOBODY: ['Nobody', 'Ninguém'],
  LEAD_ONE: ['One, on its strongest model', 'Um só, no modelo mais forte'],
  LEAD_MANY: ['Several (multimodel leadership)', 'Vários, em ordem de preferência'],
  PRESET_Q: ['Quality', 'Qualidade'],
  PRESET_B: ['Balance', 'Equilíbrio'],
  PRESET_E: ['Economy', 'Economia'],
  PERM_0: ['Always ask', 'Sempre perguntar'],
  PERM_1: ['Ask the expensive', 'Perguntar antes do que é caro'],
  PERM_2: ['Decide and tell', 'Decidir e avisar'],
  PERM_3: ['Decide within limits', 'Decidir dentro dos limites'],
  // summary and results
  SUMMARY_LEAD: ['Leads: {harness}, strongest model', 'Lidera: {harness}, modelo mais forte'],
  DIFF_TITLE: ['Changes', 'Mudanças'],
  DIFF_NONE: ['Nothing to change.', 'Nada a mudar.'],
  KEPT: ['kept (your edit)', 'mantido (sua edição)'],
  SAVED: ['Saved as change {id}.', 'Salvo como mudança {id}.'],
  DRY: ['[dry run] Nothing was written.', '[simulação] Nada foi gravado.'],
  TOKEN_SENT: ['A single-use token was written to your terminal. Run the same command without --dry-run, with AIPEX_HUMAN_APPROVAL=<token>.', 'Um token de uso único foi escrito no seu terminal. Rode o mesmo comando sem --dry-run, com AIPEX_HUMAN_APPROVAL=<token>.'],
  // errors
  USAGE: ['usage: aipex init [--full] [--only <section>] [--edit] [--answers <file>] [--dry-run] [--harness <h>] [--json] [--lang en|pt]', 'uso: aipex init [--full] [--only <seção>] [--edit] [--answers <arquivo>] [--dry-run] [--harness <h>] [--json] [--lang en|pt]'],
  NO_TERMINAL: ['This needs a person at a terminal, or --answers with an approval token.', 'Isto precisa de uma pessoa num terminal, ou --answers com um token de aprovação.'],
  NO_ANSWER: ['No answer was given, so nothing was written.', 'Nenhuma resposta foi dada, então nada foi gravado.'],
  NOT_CONFIRMED: ['Not confirmed, so nothing was written.', 'Não confirmado, então nada foi gravado.'],
  APPROVAL_REQUIRED: ['These answers need a human yes. Run with --dry-run at a terminal to get a token.', 'Estas respostas precisam do sim de uma pessoa. Rode com --dry-run num terminal para receber um token.'],
  APPROVAL_INVALID: ['The approval token is not valid for this answers file.', 'O token de aprovação não vale para este arquivo de respostas.'],
  ANSWERS_FILE: ['The answers file is missing or is not valid JSON.', 'O arquivo de respostas não existe ou não é um JSON válido.'],
  ANSWER_SCHEMA: ['The answers file must say "schema": "aipex/answers/1".', 'O arquivo de respostas precisa dizer "schema": "aipex/answers/1".'],
  ANSWER_BILLING_MISSING: ['Account `{key}` has no `billing`. There is no default: say how it is paid.', 'A conta `{key}` não tem `billing`. Não há padrão: diga como ela é paga.'],
  ANSWER_BILLING_INVALID: ['`{key}` is not one of the billing options.', '`{key}` não é uma das opções de cobrança.'],
  ANSWER_PLAN_UNKNOWN: ['`{key}` is not a plan offered for this assistant.', '`{key}` não é um plano oferecido para este assistente.'],
  ANSWER_PLAN_BILLING: ['`{key}`: only a subscription has a plan.', '`{key}`: só assinatura tem plano.'],
  ANSWER_POOL_BILLING: ['`{key}`: only company API credits can be shared.', '`{key}`: só créditos de API da empresa podem ser compartilhados.'],
  ANSWER_HARNESS_UNKNOWN: ['`{key}` names an assistant the catalog does not know.', '`{key}` cita um assistente que o catálogo não conhece.'],
  ANSWER_RANGE: ['`{key}` is outside its allowed range.', '`{key}` está fora da faixa permitida.'],
  ANSWER_TYPE: ['`{key}` has the wrong type of value.', '`{key}` tem um tipo de valor errado.'],
  ANSWER_MIX_SUM: ['The mix of `{key}` does not add up to 100.', 'A mistura de `{key}` não soma 100.'],
  SECTION_UNKNOWN: ['Unknown or not yet supported section `{key}`.', 'Seção `{key}` desconhecida ou ainda não suportada.'],
  CONFIG_INVALID: ['The configuration does not validate after this change, so the old files were put back.', 'A configuração não passou na checagem depois desta mudança, então os arquivos antigos voltaram.'],
  CONFIG_CONCURRENT: ['A configuration file changed while you answered. Nothing was written; run again.', 'Um arquivo de configuração mudou enquanto você respondia. Nada foi gravado; rode de novo.'],
  ACCOUNT_USAGE: ['usage: aipex account add [--id <id> | --harness <h> [--identifier <x>] [--label <l>]] [--dry-run] [--json] [--lang en|pt]', 'uso: aipex account add [--id <id> | --harness <h> [--identifier <x>] [--label <l>]] [--dry-run] [--json] [--lang en|pt]'],
  ACCOUNT_AMBIGUOUS: ['Two accounts have this id. Nothing was changed; fix accounts.json by hand.', 'Duas contas têm este id. Nada foi mudado; corrija o accounts.json à mão.'],
  ACCOUNT_UNKNOWN: ['No account or assistant matches this id. Use --harness to add one.', 'Nenhuma conta ou assistente tem esse id. Use --harness para adicionar uma.'],
};

/** `{ message_en, message_pt }` for an id; `{key}` and other `{vars}` are filled in. Unknown ids fall back to the id. */
export function onboardMessages(id, vars = {}) {
  const [en, pt] = M[id] || [id, id];
  const fill = (s) => s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return { message_en: fill(en), message_pt: fill(pt) };
}
export const onboardText = (id, lang, vars) => onboardMessages(id, vars)[`message_${lang === 'pt' ? 'pt' : 'en'}`];
export const ONBOARD_IDS = Object.keys(M);
