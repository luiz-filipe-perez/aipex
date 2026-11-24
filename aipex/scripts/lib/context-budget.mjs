// SessionStart budget (Spec 014 §4.2, §5): 1,200 characters, never a silent slice.
export const MAX_CTX = 1200;

/** Estimated tokens, labelled as an estimate wherever shown (014 §2). */
export const estTokens = (chars) => Math.ceil(chars / 4);

/**
 * Returns the text unchanged when it fits; otherwise one explicit line built by `overLine`
 * from {actual, limit, excess}, and the same numbers in `over` for the stderr diagnostic.
 */
export function fitContext(text, overLine, max = MAX_CTX) {
  if (text.length <= max) return { text, over: null };
  const over = { actual: text.length, limit: max, excess: text.length - max };
  return { text: overLine(over), over };
}
