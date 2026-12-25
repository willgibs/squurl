// filter.text: the rule both cores share (packages/api/README.md, "Text search"). The Swift core
// gets it from its own FTS5 tokenizer, `squurl` (native/Sources/SquurlICU/SquurlWords.c), built
// on the system's ICU; this is the same rule written out, and conformance/text-pairs.json holds
// the two equal.
import { NOT_PLURALS, UNEVEN_PLURALS } from "./search-words.ts";

/** Letters, numbers and private-use characters make words; marks join them. */
const WORD = /[\p{L}\p{N}\p{Co}]/u;
const MARK = /\p{M}/u;
const NON_SPACING = /\p{Mn}/u;
/** The scripts whose marks are ignored. */
const MARKS_IGNORED =
  /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** The scripts written without spaces, and Japanese's own signs: each character is a word. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]/u;
/** Arabic tatweel only stretches a word. */
const TATWEEL = "\u0640";
const WIDTH_FORM = /[\uff00-\uffef]/u;
const HALF_WIDTH_VOICING = /[\uff9e\uff9f]/u;
/** A half-width kana (U+FF65 to U+FF9F) also takes the combining voicing marks with it. */
const HALF_WIDTH_KANA = /[\uff65-\uff9f]/u;
const VOICING = /[\uff9e\uff9f\u3099\u309a]/u;
/** The most marks composed with one character: Unicode's stream-safe bound. */
const MOST_MARKS = 30;
const HANGUL_SYLLABLE = /[\uac00-\ud7a3]/u;
const CHEROKEE = /\p{Script=Cherokee}/u;
const SPACE_ONLY = /^\p{White_Space}*$/u;

/** Simple case folding (ICU's `u_foldCase`), one code point at a time. */
function foldCase(c: string): string {
  if (c === "ı") return c;
  // Cherokee folds to its capitals, and ﬅ to ﬆ (Unicode 16).
  if (CHEROKEE.test(c)) return c.toUpperCase();
  if (c === "\ufb05") return "\ufb06";
  const upper = c.toUpperCase();
  let lower = Array.from(upper).length === 1 ? upper.toLowerCase() : c.toLowerCase();
  if (Array.from(lower).length !== 1) lower = (c.normalize("NFD")[0] ?? c).toLowerCase();
  return lower;
}

/** A character as search reads it, with where it came from in the text, in code points. */
interface Placed {
  c: string;
  start: number;
  end: number;
}

/** A character as search reads it: a Hangul syllable as its jamo, a letter of the five scripts
 * whose marks are ignored as its canonical decomposition, its case folded. */
function readCharacter(c: string, start: number, end: number, out: Placed[]): void {
  const read = HANGUL_SYLLABLE.test(c) || MARKS_IGNORED.test(c) ? c.normalize("NFD") : c;
  for (const d of read) out.push({ c: foldCase(d), start, end });
}

/**
 * The first pass: a full-width or half-width form (with the half-width voicing marks after it,
 * and after a half-width kana the combining ones too) as its compatibility form, case folded; any other character is composed (NFC) with the marks
 * after it (at most 30), and each character of that is read by `readCharacter`. What composition
 * changes is placed at the whole run.
 */
function readPoints(text: string): Placed[] {
  const points = Array.from(text);
  const out: Placed[] = [];
  for (let i = 0; i < points.length; i++) {
    const c = points[i] ?? "";
    const start = i;
    if (WIDTH_FORM.test(c)) {
      let read = c;
      const voicing = HALF_WIDTH_KANA.test(c) ? VOICING : HALF_WIDTH_VOICING;
      let marks = 0;
      while (marks < 8 && voicing.test(points[i + 1] ?? "")) {
        read += points[++i];
        marks++;
      }
      for (const d of read.normalize("NFKC")) out.push({ c: foldCase(d), start, end: i + 1 });
      continue;
    }
    let marks = 0;
    while (marks < MOST_MARKS && MARK.test(points[i + 1] ?? "")) {
      i++;
      marks++;
    }
    const run = points.slice(start, i + 1).join("");
    const composed = run.normalize("NFC");
    if (composed === run)
      for (let k = start; k <= i; k++) readCharacter(points[k] ?? "", k, k + 1, out);
    else for (const d of composed) readCharacter(d, start, i + 1, out);
  }
  return out;
}

/** A word of a text, folded, and where it stands in code points (`end` is past its last). */
export interface WordSpan {
  word: string;
  start: number;
  end: number;
  /** Nothing separated it from the word before. */
  joined: boolean;
}

/** The words of a text, folded, with their places. */
export function wordSpans(text: string): WordSpan[] {
  const out: WordSpan[] = [];
  let word: WordSpan | undefined;
  let unspaced = false;
  let marksIgnored = false;
  let joined = false;
  for (const { c, start, end } of readPoints(text)) {
    const isMark = MARK.test(c);
    if (c === TATWEEL || (isMark && word && marksIgnored && NON_SPACING.test(c))) {
      if (word) word.end = end;
      continue;
    }
    if (isMark && !word) continue;
    const isWord = WORD.test(c);
    if (word && ((isMark && !marksIgnored) || (isWord && !unspaced && !UNSPACED.test(c)))) {
      word.word += c;
      word.end = end;
      if (isWord) marksIgnored = MARKS_IGNORED.test(c);
      continue;
    }
    if (word) {
      out.push(word);
      word = undefined;
      joined = true;
    }
    if (!isWord) {
      joined = false;
      continue;
    }
    word = { word: c, start, end, joined };
    unspaced = UNSPACED.test(c);
    marksIgnored = MARKS_IGNORED.test(c);
  }
  if (word) out.push(word);
  return out;
}

/** The words of a text, folded. */
export function words(text: string): string[] {
  return wordSpans(text).map((w) => w.word);
}

/**
 * What a filter's text asks for: `undefined` for no filter (empty or white space only), `null`
 * for text that can match nothing (no words), otherwise its phrases: each run of words that
 * nothing separated, its words joined by spaces, without repeats.
 */
export function queryWords(text: string | undefined): string[] | null | undefined {
  if (text === undefined || SPACE_ONLY.test(text)) return undefined;
  const phrases = askedPhrases(text);
  return phrases.length > 0 ? phrases.map((p) => p.phrase) : null;
}

/** The phrases of a text as `queryWords` reads them, each with how it was first typed. */
export function askedPhrases(text: string): { phrase: string; typed: string }[] {
  const runs: WordSpan[] = [];
  for (const w of wordSpans(text)) {
    const last = runs[runs.length - 1];
    if (w.joined && last) {
      last.word += ` ${w.word}`;
      last.end = w.end;
    } else runs.push({ ...w });
  }
  const points = Array.from(text);
  const out = new Map<string, string>();
  for (const { word, start, end } of runs) {
    if (!out.has(word)) out.set(word, points.slice(start, end).join(""));
  }
  return [...out].map(([phrase, typed]) => ({ phrase, typed }));
}

const A_TO_Z = /^[a-z]{3,}$/;
const NOT_PLURAL = new Set(NOT_PLURALS);
const UNEVEN = new Map(
  UNEVEN_PLURALS.flatMap(([one, many]): [string, string][] => [
    [one, many],
    [many, one],
  ]),
);
/** What takes "es" and not only "s", and what never ends a plural ("glass", "focus", "tennis"). */
const TAKES_ES = /(?:s|x|z|ch|sh|o)$/;
const NEVER_PLURAL = /(?:ss|us|is)$/;

/**
 * The words that a folded word is the plural or the singular of, itself left out: English, for
 * words of a to z of three letters or more. It is a rule and not a dictionary, so some of them are
 * no words ("horse" for "horses", and "hors"); those stand nowhere.
 */
export function otherNumber(word: string): string[] {
  if (!A_TO_Z.test(word)) return [];
  const out = new Set<string>();
  const uneven = UNEVEN.get(word);
  if (uneven) out.add(uneven);
  const many = [`${word}s`];
  if (TAKES_ES.test(word)) many.push(`${word}es`);
  if (/[^aeiou]y$/.test(word)) many.push(`${word.slice(0, -1)}ies`);
  for (const w of many) if (!NOT_PLURAL.has(w)) out.add(w);
  if (word.endsWith("s") && !NEVER_PLURAL.test(word) && !NOT_PLURAL.has(word)) {
    const one = [word.slice(0, -1)];
    if (word.endsWith("es") && TAKES_ES.test(word.slice(0, -2))) one.push(word.slice(0, -2));
    if (/[^aeiou]ies$/.test(word)) one.push(`${word.slice(0, -3)}y`);
    for (const w of one) if (w.length >= 3) out.add(w);
  }
  return [...out];
}

/**
 * How the last word of a phrase is looked for. begins: it starts a word, or is the plural or the
 * singular of one. whole: it is a word. description: as begins, but a word it starts counts only
 * from five letters on (in Korean from three parts of its syllables), for a description is prose,
 * where "car" starts "carved" (README, "Descriptions").
 */
export type Reading = "begins" | "whole" | "description";
const LETTERS_IN_A_DESCRIPTION = 5;
/** Korean's: a word is read as the parts of its syllables, and a particle is joined to its end. */
const PARTS_IN_A_DESCRIPTION = 3;
const HANGUL_PARTS = /^[\u1100-\u11ff]+$/;

/** Whether a word of a search is long enough to begin another in a description. */
const beginsInProse = (word: string): boolean =>
  Array.from(word).length >=
  (HANGUL_PARTS.test(word) ? PARTS_IN_A_DESCRIPTION : LETTERS_IN_A_DESCRIPTION);

/**
 * Where a phrase stands in a text's words: its words in order, side by side, the last one as
 * `reading` says. Returns the index of each place's first word.
 */
function places(phrase: string, own: WordSpan[], reading: Reading = "begins"): number[] {
  const parts = phrase.split(" ");
  const last = parts.length - 1;
  const asked = parts[last] ?? "";
  const others = reading === "whole" ? [] : otherNumber(asked);
  const starts = reading === "begins" || (reading === "description" && beginsInProse(asked));
  const found: number[] = [];
  for (let i = 0; i + last < own.length; i++) {
    if (
      parts.every((p, j) => {
        const word = own[i + j]?.word ?? "";
        if (word === p) return true;
        return j === last && ((starts && word.startsWith(p)) || others.includes(word));
      })
    ) {
      found.push(i);
    }
  }
  return found;
}

/** Every query phrase stands in one of the item's searchable texts, in any order. */
export function textMatches(
  query: string[],
  texts: (string | undefined)[],
  description?: string,
): boolean {
  const own = texts.map((t) => (t ? wordSpans(t) : []));
  const said = description ? wordSpans(description) : [];
  return query.every(
    (q) => own.some((w) => places(q, w).length > 0) || places(q, said, "description").length > 0,
  );
}

/**
 * What `best_match` orders an item by, the smallest first (API README, "Best match"). `groups`
 * holds the item's texts by how near they are to the person, the nearest first. Each query phrase
 * counts by the first group where it stands: twice that group's number, and one more when no word
 * there is the same, but one begins with it or is its plural or singular. One that stands in the
 * description alone counts twice the number of groups, however it stands there: so an item found by
 * its description alone always comes after one that has any of the words in another text. The item is
 * one that `textMatches` finds.
 */
export function matchRank(
  query: string[],
  groups: (string | undefined)[][],
  description?: string,
): number {
  const words = groupWords(groups);
  const said = description ? wordSpans(description) : undefined;
  return query.reduce((rank, q) => rank + (placeIn(q, words, false, said) ?? 0), 0);
}

/** The words of an item's texts, in their groups. */
export function groupWords(groups: (string | undefined)[][]): WordSpan[][][] {
  return groups.map((texts) => texts.map((t) => (t ? wordSpans(t) : [])));
}

/**
 * Where a query phrase first stands: twice the number of the first group that has it, and one more
 * when no word there is the same (`whole`: only the same counts). In `said`, the words of the
 * description, alone: twice how many groups there are. Null when it stands nowhere.
 */
export function placeIn(
  phrase: string,
  words: WordSpan[][][],
  whole = false,
  said: WordSpan[] = [],
): number | null {
  const stands = (own: WordSpan[], reading: Reading) => places(phrase, own, reading).length > 0;
  const at = words.findIndex((texts) => texts.some((w) => stands(w, whole ? "whole" : "begins")));
  if (at < 0) return stands(said, whole ? "whole" : "description") ? 2 * words.length : null;
  return 2 * at + (words[at]?.some((w) => stands(w, "whole")) ? 0 : 1);
}

/**
 * The first place in a text where some query phrase stands, from its first word to its last
 * (places that overlap it are one, as the index's highlight makes them), or undefined.
 */
export function firstMatch(
  query: string[],
  text: string | undefined,
  reading: Reading = "begins",
): WordSpan | undefined {
  if (!text || query.length === 0) return undefined;
  const own = wordSpans(text);
  const found = query
    .flatMap((q) => places(q, own, reading).map((i) => [i, i + q.split(" ").length - 1] as const))
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const first = found[0];
  if (!first) return undefined;
  let last = first[1];
  for (const [from, to] of found) if (from <= last && to > last) last = to;
  const [a, z] = [own[first[0]], own[last]];
  if (!a || !z) return undefined;
  return {
    word: own
      .slice(first[0], last + 1)
      .map((w) => w.word)
      .join(" "),
    start: a.start,
    end: z.end,
    joined: a.joined,
  };
}

/**
 * Every place in a text where some query phrase stands, in the text's order, in code points
 * (`end` is past the last), places that overlap or nest made one. For marking what was found.
 */
export function matchRanges(
  query: string[],
  text: string,
  reading: Reading = "begins",
): { start: number; end: number }[] {
  const own = wordSpans(text);
  const found = query
    .flatMap((q) =>
      places(q, own, reading).map((i) => ({
        start: own[i]?.start ?? 0,
        end: own[i + q.split(" ").length - 1]?.end ?? 0,
      })),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { start: number; end: number }[] = [];
  for (const at of found) {
    const last = out[out.length - 1];
    if (last && at.start < last.end) last.end = Math.max(last.end, at.end);
    else out.push(at);
  }
  return out;
}

const SPACE = /\p{White_Space}/u;
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/gu;
const ENDS = /^\p{White_Space}+|\p{White_Space}+$/gu;

/**
 * The matched word (`at`, in code points) with up to 40 characters on each side, at most 120 in
 * all, each side cut at a word end (a run of characters that are not white space), line breaks
 * turned into spaces (API README, "Why an item matched").
 */
export function snippet(text: string, at: { start: number; end: number }): string {
  const points = Array.from(text);
  const width = at.end - at.start;
  if (width >= 120) return points.slice(at.start, at.start + 120).join("");
  const room = Math.min(40, Math.floor((120 - width) / 2));
  const space = (i: number) => SPACE.test(points[i] ?? "");
  let from = Math.max(0, at.start - room);
  let to = Math.min(points.length, at.end + room);
  if (from > 0 && !space(from - 1)) while (from < at.start && !space(from)) from++;
  if (to < points.length && !space(to)) while (to > at.end && !space(to - 1)) to--;
  return points.slice(from, to).join("").replace(LINE_BREAK, " ").replace(ENDS, "");
}
