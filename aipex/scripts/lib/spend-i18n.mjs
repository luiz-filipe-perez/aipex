import { LAYOUT_OLD_EN, LAYOUT_OLD_PT, LAYOUT_NEWER_EN, LAYOUT_NEWER_PT } from './common-i18n.mjs';
// Spec 011 en/pt messages for `aipex spend` and `aipex spend report`.
const M = {
  USAGE: [
    'usage: aipex spend [--by front|day|week|account|harness|class] [--front unit|journey] [--since <date>] [--until <date>] [--json] [--lang en|pt]\n       aipex spend --week [--json] [--lang en|pt]\n       aipex spend report --period week|month [--lang en|pt] [--md|--json]',
    'uso: aipex spend [--by front|day|week|account|harness|class] [--front unit|journey] [--since <date>] [--until <date>] [--json] [--lang en|pt]\n       aipex spend --week [--json] [--lang en|pt]\n       aipex spend report --period week|month [--lang en|pt] [--md|--json]',
  ],
  NO_WORKSPACE: ['No AIPe workspace here: there is no ledger to read.', 'Nenhum workspace AIPe aqui: não há registro para ler.'],
  EFFECTIVE_INVALID: ['The configuration does not validate; see errors.', 'A configuração não valida; veja os erros.'],
  CAT_JSON: ['The user catalog file is not valid JSON.', 'O arquivo de catálogo do usuário não é um JSON válido.'],
  LAYOUT_OLD: [LAYOUT_OLD_EN, LAYOUT_OLD_PT],
  LAYOUT_NEWER: [LAYOUT_NEWER_EN, LAYOUT_NEWER_PT],
  FRONT_FLAG_ONLY: ['--front is valid only with --by front.', '--front só vale com --by front.'],
  LEDGER_BLIND_SPOT: ['The ledger only sees work AIPEx routed.', 'O registro só vê o trabalho que o AIPEx roteou.'],
  UNPRICED: ['Some lines had no token breakdown or dated price and were counted as unpriced.', 'Algumas linhas não tinham tokens ou preço datado e ficaram sem preço.'],
  NO_OUTCOME: ['No routed outcome was recorded in this range.', 'Nenhum resultado roteado foi registrado neste período.'],
  TITLE_SPEND: ['Spend', 'Gastos'],
  TITLE_REPORT: ['Spend report', 'Relatório de gastos'],
  TOTAL: ['Total', 'Total'],
  PERIOD_WEEK: ['week', 'semana'],
  PERIOD_MONTH: ['month', 'mês'],
  LEVERAGE: ['Subscription leverage', 'Alavancagem das assinaturas'],
  IDLE: ['Idle capacity before reset', 'Capacidade ociosa antes do reinício'],
  CEILINGS: ['Pay-per-use ceilings', 'Tetos por uso (API)'],
  TITLE_WEEK: ['Week', 'Semana'],
  REPORTED: ['reported', 'informado'],
  ESTIMATED: ['estimated', 'estimado'],
  BY_CLASS: ['By class', 'Por tipo'],
  BY_HARNESS: ['By harness', 'Por assistente'],
  SKIPPED: ['unreadable ledger lines skipped', 'linhas ilegíveis do registro ignoradas'],
  TOP_FRONTS: ['Largest fronts', 'Maiores frentes'],
};

export const spendMessage = (id) => ({ message_en: (M[id] || [id])[0], message_pt: (M[id] || [id, id])[1] });
export const spendText = (id, lang = 'en') => spendMessage(id)[lang === 'pt' ? 'message_pt' : 'message_en'];
