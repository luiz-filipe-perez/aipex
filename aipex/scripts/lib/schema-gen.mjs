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

export function buildSchemas() {
  const all = KEY_PATTERNS();
  return {
    'policy.schema.json': build('policy', 'Policy file (policy.json)', all.filter((k) => k.startsWith('policy.')), true),
    'config.schema.json': build('config', 'Configuration file (config.json)', all.filter((k) => !k.startsWith('policy.')), false),
  };
}
