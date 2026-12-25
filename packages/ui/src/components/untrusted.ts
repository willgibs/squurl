// Text another program chose (an agent app's declared name) is a claim, not a fact. It is only
// ever rendered as text; these helpers make it safe to lay out: no control characters, no
// direction overrides that could reorder what the person reads, nothing invisible, no stacks of
// combining marks that spill over neighbouring lines, and a bounded length.
//
// Every escape below is written as `\u` text on purpose: some tools turn escapes into the raw
// invisible characters, which no reviewer can see.

import { removeInvisible } from "@squurl/api/invisible";

// Line breaks and tabs become spaces first, so words they separated stay apart.
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/gu;
// What the rule below does not own: the object replacement character, the blank Braille pattern
// (drawn as nothing), private-use characters and lone surrogates.
const UNSAFE = /[\uFFFC\u2800\p{Co}\p{Cs}]/gu;
// After NFC, no script needs more than three combining marks on one letter; more is "Zalgo"
// text, whose marks stack far above and below the line.
const MARK_RUN = /(\p{M}{3})\p{M}+/gu;

/** Default cap, in characters as the person sees them, for a name shown in a heading. */
export const UNTRUSTED_NAME_MAX = 40;

export {
  INVISIBLE_REMOVED,
  JOINER_ENDS,
  JOINER_SCRIPTS,
  removeInvisible,
  SELECTORS_AFTER,
  TAG_FLAGS,
} from "@squurl/api/invisible";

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
  const clean = removeInvisible(text.normalize("NFC").replace(BREAKS, " ").replace(UNSAFE, ""))
    .replace(MARK_RUN, "$1")
    .replace(/\s+/gu, " ")
    .trim();
  // No longer in code units, so no longer in characters: splitting is slow, and most text is short.
  if (clean.length <= max) return clean;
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
