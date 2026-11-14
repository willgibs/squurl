// Text another program chose (an agent app's declared name) is a claim, not a fact. It is only
// ever rendered as text; these helpers make it safe to lay out: no control characters, no
// direction overrides that could reorder what the person reads, nothing invisible, no stacks of
// combining marks that spill over neighbouring lines, and a bounded length.
//
// Every escape below is written as `\u` text on purpose: some tools turn escapes into the raw
// invisible characters, which no reviewer can see.

// Line breaks and tabs become spaces first, so words they separated stay apart.
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/gu;
// C0 and C1 controls and DEL; bidi embeddings, overrides, isolates and marks; the byte order
// mark; the interlinear annotation characters; the object replacement character; the blank
// Braille pattern (drawn as nothing); private-use characters; lone surrogates.
const UNSAFE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
  /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF\uFFF9-\uFFFC\u2800\p{Co}\p{Cs}]/gu;
// Everything Unicode says to draw as nothing (zero-width spaces and joiners, word joiners,
// fillers, soft hyphens, variation selectors, tag characters...). Emoji need two of them, so
// those survive in place: a zero-width joiner between two pictographs, and a variation selector
// right after a pictograph or a keycap base.
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;
const PICTO = /[\p{Extended_Pictographic}\p{Emoji_Modifier}]/u;
const KEYCAP_BASE = /[0-9#*]/u;
// After NFC, no script needs more than three combining marks on one letter; more is "Zalgo"
// text, whose marks stack far above and below the line.
const MARK_RUN = /(\p{M}{3})\p{M}+/gu;

/** Default cap, in characters as the person sees them, for a name shown in a heading. */
export const UNTRUSTED_NAME_MAX = 40;

function keepInvisible(ch: string, before: string, after: string): boolean {
  if (ch === "\u200D") return PICTO.test(before) && PICTO.test(after);
  if (ch === "\uFE0F" || ch === "\uFE0E") return PICTO.test(before) || KEYCAP_BASE.test(before);
  return false;
}

function stripInvisible(text: string): string {
  const points = Array.from(text);
  let out = "";
  let last = "";
  for (let i = 0; i < points.length; i++) {
    const ch = points[i] ?? "";
    if (!INVISIBLE.test(ch) || keepInvisible(ch, last, points[i + 1] ?? "")) {
      out += ch;
      last = ch;
    }
  }
  return out;
}

/** The text split into what the person sees as single characters. */
function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (!Segmenter) return Array.from(text);
  return Array.from(
    new Segmenter(undefined, { granularity: "grapheme" }).segment(text),
    (s) => s.segment,
  );
}

/**
 * Untrusted text made safe to show: unsafe and invisible characters removed, runs of combining
 * marks cut short, runs of white space collapsed, trimmed, and cut to `max` characters (as the
 * person sees them, so an emoji is never split) with an ellipsis. Empty or blank input gives "".
 */
export function cleanUntrustedText(text: string, max = UNTRUSTED_NAME_MAX): string {
  const clean = stripInvisible(
    text.normalize("NFC").replace(BREAKS, " ").replace(UNSAFE, "").replace(MARK_RUN, "$1"),
  )
    .replace(/\s+/gu, " ")
    .trim();
  const chars = graphemes(clean);
  if (chars.length <= max) return clean;
  return `${chars
    .slice(0, Math.max(1, max - 1))
    .join("")
    .trimEnd()}…`;
}

/** The letter for a letter tile: the first letter or digit of the name, upper-cased. */
export function tileLetter(name: string, fallback = "?"): string {
  const m = cleanUntrustedText(name, 1000).match(/[\p{L}\p{N}]/u);
  return m ? m[0].toLocaleUpperCase() : fallback;
}
