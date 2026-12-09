import { LAYOUT_OLD_EN, LAYOUT_OLD_PT, LAYOUT_NEWER_EN, LAYOUT_NEWER_PT, LAYOUT_OLD_ES, LAYOUT_NEWER_ES, withEs, pick, msgObj } from './common-i18n.mjs';
// Spec 011 en/pt messages for `aipex spend` and `aipex spend report`.
const M = {
  USAGE: [
    'usage: aipex spend [--by front|day|week|account|harness|class] [--front unit|journey] [--since <date>] [--until <date>] [--json] [--lang en|es|pt]\n       aipex spend --week [--json] [--lang en|es|pt]\n       aipex spend report --period week|month [--lang en|es|pt] [--md|--json]',
    'uso: aipex spend [--by front|day|week|account|harness|class] [--front unit|journey] [--since <date>] [--until <date>] [--json] [--lang en|es|pt]\n       aipex spend --week [--json] [--lang en|es|pt]\n       aipex spend report --period week|month [--lang en|es|pt] [--md|--json]',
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

const ES = {
  LAYOUT_OLD: LAYOUT_OLD_ES, LAYOUT_NEWER: LAYOUT_NEWER_ES,
  USAGE: 'uso: aipex spend [--by front|day|week|account|harness|class] [--front unit|journey] [--since <date>] [--until <date>] [--json] [--lang en|es|pt]\n       aipex spend --week [--json] [--lang en|es|pt]\n       aipex spend report --period week|month [--lang en|es|pt] [--md|--json]',
  NO_WORKSPACE: 'No hay un workspace de AIPe aquí: no hay registro que leer.',
  EFFECTIVE_INVALID: 'La configuración no es válida; mira los errores.',
  CAT_JSON: 'El archivo de catálogo del usuario no es un JSON válido.',
  FRONT_FLAG_ONLY: '--front solo vale con --by front.',
  LEDGER_BLIND_SPOT: 'El registro solo ve el trabajo que AIPEx enrutó.',
  UNPRICED: 'Algunas líneas no tenían desglose de tokens ni precio fechado y quedaron sin precio.',
  NO_OUTCOME: 'No se registró ningún resultado enrutado en este período.',
  TITLE_SPEND: 'Gastos', TITLE_REPORT: 'Reporte de gastos', TOTAL: 'Total',
  PERIOD_WEEK: 'semana', PERIOD_MONTH: 'mes',
  LEVERAGE: 'Aprovechamiento de las suscripciones', IDLE: 'Capacidad ociosa antes del reinicio', CEILINGS: 'Topes de pago por uso (API)',
  TITLE_WEEK: 'Semana', REPORTED: 'informado', ESTIMATED: 'estimado',
  BY_CLASS: 'Por clase', BY_HARNESS: 'Por harness',
  SKIPPED: 'líneas ilegibles del registro omitidas', TOP_FRONTS: 'Frentes más grandes',
};
const T = withEs(M, ES);
export const SPEND_IDS = Object.keys(M);
export const spendMessage = (id) => msgObj(T[id] || [id, id, id]);
export const spendText = (id, lang = 'en') => pick(T[id] || [id, id, id], lang);
