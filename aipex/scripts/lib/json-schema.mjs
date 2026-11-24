// The built-in JSON Schema subset of Spec 012 §7.1: type (with null), enum, const, required, properties,
// additionalProperties, items, minimum, maximum, pattern, oneOf, local $ref. Returns a list of problems.
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (t, v) => t === typeOf(v) || (t === 'number' && typeOf(v) === 'integer');

export function validateSchema(schema, value, at = '$', root = schema) {
  if (schema.$ref) return validateSchema(schema.$ref.slice(2).split('/').reduce((o, k) => o[k], root), value, at, root);
  const out = [];
  if (schema.type && ![].concat(schema.type).some((t) => fits(t, value))) return [`${at}: expected ${[].concat(schema.type).join('|')}`];
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) out.push(`${at}: not in enum`);
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) out.push(`${at}: not ${JSON.stringify(schema.const)}`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${at}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${at}: above ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${at}: does not match ${schema.pattern}`);
  if (schema.oneOf && schema.oneOf.filter((s) => !validateSchema(s, value, at, root).length).length !== 1) out.push(`${at}: matches not exactly one oneOf branch`);
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => out.push(...validateSchema(schema.items, v, `${at}[${i}]`, root)));
  if (typeOf(value) === 'object') {
    for (const k of schema.required || []) if (!(k in value)) out.push(`${at}: missing ${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && k in schema.properties) out.push(...validateSchema(schema.properties[k], v, `${at}.${k}`, root));
      else if (schema.additionalProperties === false) out.push(`${at}: unexpected ${k}`);
      else if (typeof schema.additionalProperties === 'object') out.push(...validateSchema(schema.additionalProperties, v, `${at}.${k}`, root));
    }
  }
  return out;
}
