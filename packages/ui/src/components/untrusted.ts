// Text another program chose (an agent app's declared name) is a claim, not a fact. It is only
// ever rendered as text; these helpers make it safe to lay out: no control characters, no
// direction overrides that could reorder what the person reads, nothing invisible, no stacks of
// combining marks that spill over neighbouring lines, and a bounded length.
//
// Every escape below is written as `\u` text on purpose: some tools turn escapes into the raw
// invisible characters, which no reviewer can see.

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

// Text nobody can see: the rule is in the API README's Conventions ("Text nobody can see").
type Range = readonly [number, number];
/** Removed wherever they stand. These ranges copy conformance/invisible-pairs.json. */
export const INVISIBLE_REMOVED: readonly Range[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180e, 0x180e],
  [0x200b, 0x200b],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0d],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0x1d173, 0x1d17a],
  [0xe0001, 0xe0001],
];
/** U+200C and U+200D stay between two characters of one of these groups. */
export const JOINER_SCRIPTS: readonly (readonly [string, readonly Range[]])[] = [
  [
    "Arabic",
    [
      [0x0600, 0x06ff],
      [0x0750, 0x077f],
      [0x0870, 0x08ff],
      [0xfb50, 0xfdff],
      [0xfe70, 0xfefe],
    ],
  ],
  ["Syriac", [[0x0700, 0x074f]]],
  ["N'Ko", [[0x07c0, 0x07ff]]],
  ["Devanagari", [[0x0900, 0x097f]]],
  ["Bengali", [[0x0980, 0x09ff]]],
  ["Gurmukhi", [[0x0a00, 0x0a7f]]],
  ["Gujarati", [[0x0a80, 0x0aff]]],
  ["Oriya", [[0x0b00, 0x0b7f]]],
  ["Tamil", [[0x0b80, 0x0bff]]],
  ["Telugu", [[0x0c00, 0x0c7f]]],
  ["Kannada", [[0x0c80, 0x0cff]]],
  ["Malayalam", [[0x0d00, 0x0d7f]]],
  ["Sinhala", [[0x0d80, 0x0dff]]],
  ["Myanmar", [[0x1000, 0x109f]]],
  ["Khmer", [[0x1780, 0x17ff]]],
  ["Mongolian", [[0x1820, 0x18af]]],
];
/** A variation selector of the first ranges stays, one only, right after a character of the second. */
export const SELECTORS_AFTER: readonly (readonly [readonly Range[], readonly Range[]])[] = [
  [
    [
      [0x180b, 0x180d],
      [0x180f, 0x180f],
    ],
    [[0x1800, 0x18af]],
  ],
  [
    [[0xe0100, 0xe01ef]],
    [
      [0x3400, 0x4dbf],
      [0x4e00, 0x9fff],
      [0xf900, 0xfaff],
      [0x20000, 0x323af],
    ],
  ],
];
const ZWNJ = 0x200c;
const ZWJ = 0x200d;
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;
const BLACK_FLAG = 0x1f3f4;
const CANCEL_TAG = 0xe007f;
const EMOJI = /\p{Emoji}/u;

const inRanges = (cp: number | undefined, ranges: readonly Range[]): boolean =>
  cp !== undefined && ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
const isTag = (cp: number | undefined) => cp !== undefined && cp >= 0xe0020 && cp <= CANCEL_TAG;
const scriptOf = (cp: number | undefined) => JOINER_SCRIPTS.findIndex(([, r]) => inRanges(cp, r));
// The Emoji property without the keycap bases 0 to 9, # and *.
const isEmoji = (cp: number | undefined): boolean =>
  cp !== undefined &&
  !(cp >= 0x30 && cp <= 0x39) &&
  cp !== 0x23 &&
  cp !== 0x2a &&
  EMOJI.test(String.fromCodePoint(cp));

/** `text` without the characters nobody can see, by the one rule (see the comment above). */
export function removeInvisible(text: string): string {
  // What comes before and after is judged among the characters left once these are gone.
  const left = Array.from(text, (ch) => ch.codePointAt(0) ?? 0).filter(
    (cp) => !inRanges(cp, INVISIBLE_REMOVED),
  );
  const kept: number[] = [];
  let out = "";
  const keep = (cp: number) => {
    kept.push(cp);
    out += String.fromCodePoint(cp);
  };
  for (let i = 0; i < left.length; i++) {
    const cp = left[i] ?? 0;
    const before = kept.at(-1);
    const after = left[i + 1];
    if (isTag(cp)) {
      // A run that follows a black flag and ends with the cancel tag stays; any other goes.
      let end = i;
      while (isTag(left[end]) && left[end] !== CANCEL_TAG) end++;
      if (before === BLACK_FLAG && left[end] === CANCEL_TAG) {
        for (let j = i; j <= end; j++) keep(left[j] ?? 0);
        i = end;
      } else if (before === BLACK_FLAG) {
        i = end - 1;
      }
      continue;
    }
    const selector = SELECTORS_AFTER.find(([sel]) => inRanges(cp, sel));
    if (selector) {
      if (inRanges(before, selector[1]) && !inRanges(before, selector[0])) keep(cp);
      continue;
    }
    if (cp === VS15 || cp === VS16) {
      if (before !== undefined) keep(cp);
      continue;
    }
    if (cp === ZWNJ || cp === ZWJ) {
      const script = scriptOf(before);
      const base = before === VS16 ? kept.at(-2) : before;
      if (
        (script >= 0 && scriptOf(after) === script) ||
        (cp === ZWJ && isEmoji(base) && isEmoji(after))
      ) {
        keep(cp);
      }
      continue;
    }
    keep(cp);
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
  const clean = removeInvisible(text.normalize("NFC").replace(BREAKS, " ").replace(UNSAFE, ""))
    .replace(MARK_RUN, "$1")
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
