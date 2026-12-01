// Managed blocks: text between two marker lines that AIPEx owns inside a user file.
export const MD_BEGIN = "<!-- aipex:begin -->";
export const MD_END = "<!-- aipex:end -->";
export const SH_BEGIN = "# aipex:begin";
export const SH_END = "# aipex:end";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function stripBlock(text, begin, end) {
  const re = new RegExp(`\\n*${esc(begin)}[\\s\\S]*?${esc(end)}\\n?`);
  const m = re.exec(text);
  if (!m) return text;
  const before = text.slice(0, m.index).replace(/\n+$/, "");
  const after = text.slice(m.index + m[0].length).replace(/^\n+/, "");
  return (before ? before + "\n" : "") + after;
}

/** Replaces an existing block, or inserts it: before `beforeRe`'s first match when given, else at the end. */
export function upsertBlock(text, begin, end, body, beforeRe = null) {
  const block = `${begin}\n${body.replace(/\n+$/, "")}\n${end}\n`;
  const re = new RegExp(`${esc(begin)}[\\s\\S]*?${esc(end)}\\n?`);
  if (re.test(text)) return text.replace(re, () => block);
  const at = beforeRe ? text.search(beforeRe) : -1;
  if (at >= 0) return text.slice(0, at) + block + text.slice(at);
  const sep = text === "" ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + sep + block;
}
