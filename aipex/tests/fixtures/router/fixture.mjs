// Router fixtures: invented harnesses (h-a, h-b, h-c), models and accounts. Not a test file itself.
import { setup } from '../../config-fixture.mjs';
import { loadEffectiveConfig } from '../../../scripts/lib/config-core.mjs';

export const NOW = '2026-11-24T14:05:00Z';
const p = (inp, out, from = '2026-01-01', until) => ({ from, ...(until ? { until } : {}), in: inp, out, unit: 'usd/Mtok', source: 'fixture', checkedAt: '2026-11-20' });
const E3 = ['low', 'medium', 'high'];

export const CATALOG = {
  schema: 'aipex/catalog/1', version: 1, updated: '2026-11-24',
  harnesses: {
    'h-a': { launch: { command: ['h-a'], model: ['--model', '{model}'], effort: { how: 'arg', arg: ['--effort', '{effort}'] }, readOnly: ['--read-only'] }, preToolHook: true },
    'h-b': { launch: { command: ['h-b', 'exec'], model: ['-m', '{model}'], effort: { how: 'suffix', format: '{model}-{effort}', map: { max: 'xhigh' } } }, preToolHook: false },
    'h-c': { launch: { command: ['h-c'], model: ['-m', '{model}'], effort: { how: 'none' } }, preToolHook: false },
  },
  rungs: [
    { id: 'h-a-fast', harness: 'h-a', model: 'model-a-fast', family: 'fam-a', class: 'fast', capability: 2, efforts: E3, bucket: 'light', price: [p(0.5, 2)] },
    { id: 'h-a-mid', harness: 'h-a', model: 'model-a-mid', family: 'fam-a', class: 'standard', capability: 4, efforts: E3, bucket: 'mid', price: [p(2, 10)], agents: { medium: 'mirror-and-docs' } },
    { id: 'h-a-strong', harness: 'h-a', model: 'model-a-strong', family: 'fam-a', class: 'reasoning', capability: 6, efforts: E3, bucket: 'strong', price: [p(5, 25)] },
    { id: 'h-a-top', harness: 'h-a', model: 'model-a-top', family: 'fam-a', class: 'frontier', capability: 8, efforts: [...E3, 'max'], bucket: 'top', price: [p(15, 75)] },
    { id: 'h-b-fast', harness: 'h-b', model: 'model-b-fast', family: 'fam-b', class: 'fast', capability: 2, efforts: E3, bucket: 'light', price: [p(0.4, 1.6)] },
    { id: 'h-b-mid', harness: 'h-b', model: 'model-b-mid', family: 'fam-b', class: 'standard', capability: 4, efforts: E3, bucket: 'mid', price: [p(1.5, 6)] },
    { id: 'h-b-strong-1', harness: 'h-b', model: 'model-b-6', family: 'fam-b', class: 'reasoning', capability: 6, bucket: 'strong', efforts: E3,
      price: [p(2, 10, '2026-01-01', '2026-12-01'), p(4, 20, '2026-12-01')] },
    { id: 'h-b-strong-2', harness: 'h-b', model: 'model-b-7', family: 'fam-b', class: 'reasoning', capability: 7, bucket: 'strong', efforts: E3, price: [p(3, 15)] },
    { id: 'h-c-mid', harness: 'h-c', model: null, class: 'standard', capability: 4, efforts: E3, bucket: 'mid', costIndex: 5 },
    { id: 'h-c-strong', harness: 'h-c', model: 'model-c-1', family: 'fam-c', class: 'reasoning', capability: 5, efforts: E3, bucket: 'strong', costIndex: 3 },
  ],
};

export const acct = (harness, billing, extra = {}) => ({ harness, identifier: `${harness}-id`, label: `${harness} plan`, billing, answeredBy: 'human', ...extra });

/** A mutable effective object built by the real loader from temp layer files. */
export function effective({ accounts = [acct('h-a', 'subscription')], policy, approvers, plans } = {}) {
  const files = { 'user:accounts': { accounts, ...(approvers ? { approvers } : {}) } };
  if (policy) files['user:policy'] = policy;
  if (plans) files['user:plans'] = plans;
  const s = setup(files);
  const r = loadEffectiveConfig({ workspace: s.ws, env: { ...s.env, AIPEX_NOW: NOW } });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return JSON.parse(JSON.stringify(r.effective));
}

export const catalog = () => JSON.parse(JSON.stringify(CATALOG));
