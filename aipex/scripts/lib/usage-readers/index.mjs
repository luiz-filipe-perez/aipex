// Registry of pure usage-reader parsers (Spec 027 §3.3).
import { parseMapPlanLimits } from './map-plan-limits.mjs';

export const USAGE_PARSERS = Object.freeze({
  mapPlanLimits: parseMapPlanLimits,
});

export function getUsageParser(id) {
  return Object.hasOwn(USAGE_PARSERS, id) ? USAGE_PARSERS[id] : null;
}
