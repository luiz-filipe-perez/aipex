// Spec 012 §7.1: policy.schema.json and config.schema.json, generated from the one key table (config-core KEYS and
// config-keys KEY_DOCS), so `x-layers` and `x-risk` cannot drift from what the CLI enforces. `node scripts/gen-schemas.mjs` writes them.
import { KEY_PATTERNS, keyRow } from './config-core.mjs';
import { KEY_DOCS } from './config-keys.mjs';

const RISK = { spend: 'raises-spend', permission: 'raises-permissiveness', neutral: 'neutral' };
const TYPES = { enum: 'string', int: 'integer', num: 'number', bool: 'boolean', arr: 'array', str: 'string', brakes: 'array' };

function leaf(pattern) {
  const spec = keyRow(pattern);
  const [risk, en, pt] = KEY_DOCS[pattern];
  const node = { type: TYPES[spec.t], description_en: en, description_pt: pt, 'x-layers': spec.layers, 'x-risk': RISK[risk] };
  if (spec.t === 'enum') node.enum = spec.values;
  if (spec.min !== undefined) node.minimum = spec.min;
  if (spec.max !== undefined) node.maximum = spec.max;
  if (spec.union) node['x-union'] = true;
  if (spec.t === 'arr' || spec.t === 'brakes') node.items = spec.t === 'brakes' ? { type: 'object' } : spec.values ? { enum: spec.values } : { type: 'string' };
  return node;
}

function add(tree, segs, node) {
  const [k, ...rest] = segs;
  const slot = k === '*' ? 'additionalProperties' : 'properties';
  if (!rest.length) { if (slot === 'properties') tree.properties[k] = node; else tree.additionalProperties = node; return; }
  const child = slot === 'properties' ? (tree.properties[k] ||= { type: 'object', properties: {} }) : (tree.additionalProperties = tree.additionalProperties && tree.additionalProperties.type === 'object' ? tree.additionalProperties : { type: 'object', properties: {} });
  if (!child.properties) child.properties = {};
  add(child, rest, node);
}

function build(name, title, patterns, strip) {
  const tree = { properties: {} };
  for (const p of patterns) add(tree, (strip ? p.split('.').slice(1) : p.split('.')), leaf(p));
  const group = (n) => { // every object gets the annotations of its children (the strictest layer set is the intersection)
    if (n.properties || n.additionalProperties) {
      const kids = [...Object.values(n.properties || {}), ...(n.additionalProperties ? [n.additionalProperties] : [])];
      kids.forEach(group);
      n['x-layers'] ||= ['user', 'workspace', 'session'].filter((l) => kids.every((c) => c['x-layers'].includes(l)));
      n['x-risk'] ||= kids.some((c) => c['x-risk'] === 'raises-permissiveness') ? 'raises-permissiveness' : kids.some((c) => c['x-risk'] === 'raises-spend') ? 'raises-spend' : 'neutral';
      n.type ||= 'object';
    }
  };
  group(tree);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema', title: `aipex/${name}/1`,
    description_en: `${title}. Generated from the key table; \`x-layers\` is where a key may be written, \`x-risk\` what a change of it risks (Spec 012 §7.1).`,
    description_pt: `${title}. Gerado da tabela de chaves; \`x-layers\` é onde uma chave pode ser gravada, \`x-risk\` o que uma mudança nela arrisca (Spec 012 §7.1).`,
    'x-layers': ['user', 'workspace'], 'x-risk': 'neutral', type: 'object',
    required: ['schema'], properties: { schema: { const: `aipex/${name}/1`, 'x-layers': ['user', 'workspace'], 'x-risk': 'neutral' }, version: { type: 'integer', 'x-layers': ['user', 'workspace'], 'x-risk': 'neutral' }, ...tree.properties },
  };
}

const u = (type, en, pt, extra = {}, risk = 'fact') => ({ ...(type ? { type } : {}), description_en: en, description_pt: pt, 'x-layers': ['user'], 'x-risk': risk, ...extra });

function userDoc(name, title, en, pt, props, required = ['schema']) {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: `aipex/${name}/1`,
    description_en: en,
    description_pt: pt,
    'x-layers': ['user'],
    'x-risk': 'neutral',
    type: 'object',
    required,
    properties: {
      schema: { const: `aipex/${name}/1`, 'x-layers': ['user'], 'x-risk': 'neutral' },
      version: { type: 'integer', 'x-layers': ['user'], 'x-risk': 'neutral' },
      ...props,
    },
  };
}

function buildAccountsSchema() {
  return userDoc(
    'accounts',
    'Accounts file (accounts.json)',
    'User accounts and approvers file (Spec 012 §7.1, Spec 016 §3.3). User layer only; never inferred.',
    'Arquivo de contas e aprovadores do usuário (Spec 012 §7.1, Spec 016 §3.3). Só na camada de usuário; nunca inferido.',
    {
      accounts: u('array', 'Configured harness accounts.', 'Contas de harness configuradas.', {
        items: u('object', 'One account entry.', 'Uma entrada de conta.', {
          required: ['harness'],
          additionalProperties: false,
          properties: {
            id: u('string', 'Account hash identifier.', 'Identificador hash da conta.'),
            identifier: u(['string', 'null'], 'Optional login identifier.', 'Identificador de login opcional.'),
            harness: u('string', 'Harness name.', 'Nome do harness.'),
            label: u('string', 'Human-readable account label.', 'Rótulo legível da conta.'),
            billing: u('string', 'Billing mode answered by the human.', 'Modo de cobrança respondido pela pessoa.', { enum: ['subscription', 'api-company', 'api-personal', 'free', 'local', 'unknown'] }),
            plan: u(['string', 'null'], 'Subscription plan id, or null.', 'Id do plano de assinatura, ou null.'),
            pool: u('boolean', 'Whether company API credits are shared with a team.', 'Se os créditos de API da empresa são compartilhados com o time.'),
            windows: u('array', 'Active quota windows for this account.', 'Janelas de cota ativas para esta conta.', { items: { type: 'string' } }),
            hardLimit: u(['object', 'null'], 'Optional spend or credit hard limit.', 'Limite rígido opcional de gasto ou crédito.', {
              properties: {
                per: u('string', 'Limit period or unit.', 'Período ou unidade do limite.', { enum: ['day', 'month', 'credit'] }),
                amount: u('number', 'Maximum amount.', 'Valor máximo.'),
                currency: u('string', 'Currency code.', 'Código da moeda.'),
                alertPct: u('array', 'Alert threshold percentages.', 'Percentuais de alerta.', { items: { type: 'integer' } }),
              },
            }),
            approver: u(['string', 'null'], 'Approver key in approvers, or null.', 'Chave do aprovador em approvers, ou null.'),
            answeredAt: u(['string', 'null'], 'ISO timestamp when the human answered.', 'Timestamp ISO de quando a pessoa respondeu.'),
            answeredBy: u(['string', 'null'], 'Who answered (human).', 'Quem respondeu (human).'),
            payer: u(['string', 'null'], 'Optional payer label.', 'Rótulo opcional do pagador.'),
          },
        }),
      }),
      approvers: u('object', 'Named approvers referenced by accounts.', 'Aprovadores nomeados referenciados pelas contas.', {
        additionalProperties: u(null, 'Approver entry ("self" or { label }).', 'Entrada de aprovador ("self" ou { label }).', {
          oneOf: [
            { const: 'self' },
            { type: 'object', required: ['label'], properties: { label: u('string', 'Approver label.', 'Rótulo do aprovador.') } },
          ],
        }),
      }),
    },
  );
}

function buildCatalogSchema() {
  return userDoc(
    'catalog',
    'Model catalog file (catalog.json)',
    'Model and harness catalog (Spec 010 §3.4, Spec 012 §7.1). Facts only.',
    'Catálogo de modelos e harnesses (Spec 010 §3.4, Spec 012 §7.1). Apenas fatos.',
    {
      updated: u('string', 'ISO date of last catalog update.', 'Data ISO da última atualização do catálogo.', {}, 'neutral'),
      note: u('string', 'Explanatory note.', 'Nota explicativa.', {}, 'neutral'),
      harnesses: u('object', 'Harness launch declarations keyed by harness name.', 'Declarações de execução por nome de harness.', {
        additionalProperties: u('object', 'One harness entry.', 'Uma entrada de harness.', {
          required: ['launch'],
          properties: {
            launch: u('object', 'Argv template for launching the harness.', 'Modelo de argv para iniciar o harness.', {
              required: ['command', 'model', 'effort'],
              properties: {
                command: u('array', 'Base command argv.', 'Comando base em argv.', { items: { type: 'string' } }),
                model: u('array', 'Model flag template.', 'Modelo de flag de modelo.', { items: { type: 'string' } }),
                effort: u('object', 'How effort is passed.', 'Como o esforço é passado.', {
                  required: ['how'],
                  properties: {
                    how: u('string', 'Effort passing mechanism.', 'Mecanismo de envio do esforço.', { enum: ['arg', 'suffix', 'frontmatter', 'none'] }),
                    arg: u('array', 'Arg template for effort.', 'Modelo de argumento para esforço.', { items: { type: 'string' } }),
                    format: u('string', 'Suffix format string.', 'Formato de sufixo.'),
                    map: u('object', 'Effort name mapping.', 'Mapeamento de nomes de esforço.', { additionalProperties: u('string', 'Mapped effort name.', 'Nome de esforço mapeado.') }),
                  },
                }),
                readOnly: u('array', 'Read-only flag template.', 'Modelo de flag somente leitura.', { items: { type: 'string' } }),
                budget: u('object', 'Optional budget declaration.', 'Declaração opcional de orçamento.'),
              },
            }),
            preToolHook: u('boolean', 'Whether the harness supports pre-tool hooks.', 'Se o harness suporta hooks pré-ferramenta.'),
          },
        }),
      }),
      rungs: u('array', 'Model rungs available for routing.', 'Degraus de modelo disponíveis para roteamento.', {
        items: u('object', 'One model rung.', 'Um degrau de modelo.', {
          required: ['id', 'harness'],
          properties: {
            id: u('string', 'Unique rung identifier.', 'Identificador único do degrau.'),
            harness: u('string', 'Harness name.', 'Nome do harness.'),
            model: u(['string', 'null'], 'Model identifier, or null when unknown/unpassed.', 'Identificador do modelo, ou null quando desconhecido/não passado.'),
            verified: u('boolean', 'False when not yet verified against the live CLI.', 'False quando ainda não verificado na CLI ao vivo.'),
            family: u('string', 'Model family across harnesses.', 'Família do modelo entre harnesses.'),
            class: u(['string', 'null'], 'Task class tier, or null if unclassified.', 'Classe do modelo, ou null se não classificado.'),
            capability: u('integer', 'Capability score (1-10).', 'Pontuação de capacidade (1-10).', { minimum: 1, maximum: 10 }),
            efforts: u('array', 'Accepted effort levels.', 'Níveis de esforço aceitos.', { items: { type: 'string' } }),
            bucket: u('string', 'Mix bucket name.', 'Nome do balde de mistura.'),
            costIndex: u('number', 'Fallback relative cost index.', 'Índice relativo de custo de reserva.'),
            price: u('array', 'Dated pricing rows.', 'Linhas de preço datadas.', {
              items: u('object', 'One price row.', 'Uma linha de preço.', {
                required: ['from', 'in', 'out', 'unit'],
                properties: {
                  from: u('string', 'Effective start date.', 'Data inicial de vigência.'),
                  until: u('string', 'Optional end date.', 'Data final opcional.'),
                  in: u('number', 'Input token price.', 'Preço de token de entrada.'),
                  out: u('number', 'Output token price.', 'Preço de token de saída.'),
                  unit: u('string', 'Price unit.', 'Unidade de preço.'),
                  source: u('string', 'Pricing source.', 'Fonte do preço.'),
                  checkedAt: u(['string', 'null'], 'Date last checked.', 'Data da última checagem.'),
                },
              }),
            }),
            agents: u('object', 'Optional effort-to-role agent map.', 'Mapa opcional de esforço para agente de papel.', { additionalProperties: u('string', 'Agent name.', 'Nome do agente.') }),
            retired: u('boolean', 'True when kept for history only and never routed.', 'True quando mantido só para histórico e nunca roteado.'),
            gate: u(['string', 'null'], 'Optional gate override on the rung.', 'Gate opcional no degrau.'),
          },
        }),
      }),
    },
  );
}

function buildPlansSchema() {
  return userDoc(
    'plans',
    'Plans catalog file (plans.json)',
    'Subscription plan facts shown at onboarding (Spec 010 §4.1, Spec 012 §7.1).',
    'Fatos de planos de assinatura mostrados no onboarding (Spec 010 §4.1, Spec 012 §7.1).',
    {
      updated: u('string', 'ISO date of last plans update.', 'Data ISO da última atualização de planos.', {}, 'neutral'),
      note: u('string', 'Explanatory note.', 'Nota explicativa.', {}, 'neutral'),
      harnesses: u('object', 'Plan offers keyed by harness name.', 'Ofertas de planos por nome de harness.', {
        additionalProperties: u('object', 'Plan offers for one harness.', 'Ofertas de planos para um harness.', {
          required: ['offers'],
          properties: {
            offers: u('array', 'Published plan offers.', 'Ofertas de planos publicadas.', {
              items: u('object', 'One plan offer.', 'Uma oferta de plano.', {
                required: ['id', 'billing'],
                properties: {
                  id: u('string', 'Plan identifier.', 'Identificador do plano.'),
                  label: u('string', 'Human-readable plan description.', 'Descrição legível do plano.'),
                  billing: u('string', 'Billing type (typically subscription).', 'Tipo de cobrança (tipicamente subscription).'),
                  windows: u('array', 'Quota windows included in the plan.', 'Janelas de cota incluídas no plano.', { items: { type: 'string' } }),
                  capacityUnits: u('number', 'Plan size in base plan units.', 'Tamanho do plano em unidades do plano base.'),
                  source: u('string', 'Published source reference.', 'Referência da fonte publicada.'),
                  checkedAt: u(['string', 'null'], 'Date last checked.', 'Data da última checagem.'),
                },
              }),
            }),
          },
        }),
      }),
    },
  );
}

export function buildSchemas() {
  const all = KEY_PATTERNS();
  return {
    'policy.schema.json': build('policy', 'Policy file (policy.json)', all.filter((k) => k.startsWith('policy.')), true),
    'config.schema.json': build('config', 'Configuration file (config.json)', all.filter((k) => !k.startsWith('policy.')), false),
    'accounts.schema.json': buildAccountsSchema(),
    'catalog.schema.json': buildCatalogSchema(),
    'plans.schema.json': buildPlansSchema(),
  };
}
