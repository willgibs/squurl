// Text nobody can see, by one rule (the API README's Conventions, "Text nobody can see"), for
// every client that shows library text to a person (`@squurl/api/invisible`). The ranges copy
// conformance/invisible-pairs.json, whose pairs the TypeScript and Swift tests both play.
//
// Every escape below is written as `\u` text on purpose: some tools turn escapes into the raw
// invisible characters, which no reviewer can see.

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
  [0x2065, 0x2065],
  [0x2066, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0d],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfff8],
  [0xfff9, 0xfffb],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0000],
  [0xe0001, 0xe0001],
  [0xe0002, 0xe001f],
  [0xe0080, 0xe00ff],
  [0xe01f0, 0xe0fff],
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
/** After one of these U+200D stays whatever follows: an Arabic letter that joins at the end of a word,
 * and the sign that takes an Indian letter's vowel (half letters, Malayalam's final consonants). */
export const JOINER_ENDS: readonly Range[] = [
  [0x0620, 0x064a],
  [0x066e, 0x06d3],
  [0x094d, 0x094d],
  [0x09cd, 0x09cd],
  [0x0a4d, 0x0a4d],
  [0x0acd, 0x0acd],
  [0x0b4d, 0x0b4d],
  [0x0bcd, 0x0bcd],
  [0x0c4d, 0x0c4d],
  [0x0ccd, 0x0ccd],
  [0x0d4d, 0x0d4d],
  [0x0dca, 0x0dca],
];
/** The flags that are written with tag characters: England, Scotland and Wales. */
export const TAG_FLAGS: readonly string[] = ["gbeng", "gbsct", "gbwls"];
const ZWNJ = 0x200c;
const ZWJ = 0x200d;
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;
const BLACK_FLAG = 0x1f3f4;
const CANCEL_TAG = 0xe007f;
const KEYCAP = 0x20e3;
const EMOJI = /\p{Emoji}/u;

const inRanges = (cp: number | undefined, ranges: readonly Range[]): boolean =>
  cp !== undefined && ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
const isTag = (cp: number | undefined) => cp !== undefined && cp >= 0xe0020 && cp <= CANCEL_TAG;
const scriptOf = (cp: number | undefined) => JOINER_SCRIPTS.findIndex(([, r]) => inRanges(cp, r));
const isKeycapBase = (cp: number | undefined): boolean =>
  cp !== undefined && ((cp >= 0x30 && cp <= 0x39) || cp === 0x23 || cp === 0x2a);
// The Emoji property without the keycap bases 0 to 9, # and *.
const isEmoji = (cp: number | undefined): boolean =>
  cp !== undefined && !isKeycapBase(cp) && EMOJI.test(String.fromCodePoint(cp));
const flagRuns = TAG_FLAGS.map((name) => [
  ...Array.from(name, (letter) => 0xe0000 + (letter.codePointAt(0) ?? 0)),
  CANCEL_TAG,
]);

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
      // They spell letters that nobody sees, so only what makes one of the flags stays, right after
      // the black flag.
      let end = i;
      while (isTag(left[end]) && left[end] !== CANCEL_TAG) end++;
      const run = left.slice(i, end + 1);
      if (
        before === BLACK_FLAG &&
        flagRuns.some((f) => f.length === run.length && f.every((tag, at) => tag === run[at]))
      ) {
        run.forEach(keep);
      }
      // Passed over at once: looked at again from each of its characters, a long run would take minutes.
      i = isTag(left[end]) ? end : end - 1;
      continue;
    }
    const selector = SELECTORS_AFTER.find(([sel]) => inRanges(cp, sel));
    if (selector) {
      if (inRanges(before, selector[1]) && !inRanges(before, selector[0])) keep(cp);
      continue;
    }
    if (cp === VS15 || cp === VS16) {
      // One, after what it changes.
      if (isEmoji(before) || (isKeycapBase(before) && after === KEYCAP)) keep(cp);
      continue;
    }
    if (cp === ZWNJ || cp === ZWJ) {
      const script = scriptOf(before);
      const base = before === VS16 ? kept.at(-2) : before;
      if (
        (script >= 0 && scriptOf(after) === script) ||
        (cp === ZWJ && (inRanges(before, JOINER_ENDS) || (isEmoji(base) && isEmoji(after))))
      ) {
        keep(cp);
      }
      continue;
    }
    keep(cp);
  }
  return out;
}
