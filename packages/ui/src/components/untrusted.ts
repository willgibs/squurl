// Text another program chose (an agent app's declared name) is a claim, not a fact. It is only
// ever rendered as text; these helpers make it safe to lay out: no control characters, no
// direction overrides that could reorder what the person reads, and a bounded length.

// Line breaks and tabs become spaces first, so words they separated stay apart.
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/gu;
// C0 and C1 controls and DEL; bidi embeddings, overrides, isolates and marks; line and paragraph
// separators; the byte order mark; and the interlinear annotation characters.
const UNSAFE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
  /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u2028\u2029\uFEFF\uFFF9-\uFFFB]/gu;

/** Default cap, in code points, for a name shown in a heading. */
export const UNTRUSTED_NAME_MAX = 40;

/**
 * Untrusted text made safe to show: unsafe characters removed, runs of white space collapsed,
 * trimmed, and cut to `max` code points with an ellipsis. Empty input stays empty.
 */
export function cleanUntrustedText(text: string, max = UNTRUSTED_NAME_MAX): string {
  const clean = text.replace(BREAKS, " ").replace(UNSAFE, "").replace(/\s+/gu, " ").trim();
  const points = Array.from(clean);
  if (points.length <= max) return clean;
  return `${points
    .slice(0, Math.max(1, max - 1))
    .join("")
    .trimEnd()}…`;
}

/** The letter for a letter tile: the first letter or digit of the name, upper-cased. */
export function tileLetter(name: string, fallback = "?"): string {
  const m = cleanUntrustedText(name, 1000).match(/[\p{L}\p{N}]/u);
  return m ? m[0].toLocaleUpperCase() : fallback;
}
