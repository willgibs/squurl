// filter.text: the rule both cores share (packages/api/README.md, "Text search"). The Swift core
// gets it from SQLite FTS5's unicode61 tokenizer with remove_diacritics 2; this is the same rule
// written out, checked against that tokenizer over every code point (see the README).

/** Letters, numbers and private-use characters make words; everything else separates them. */
const WORD = /[\p{L}\p{N}\p{Co}]/u;
/** The Latin diacritics: dropped inside a word, as if they were not there. */
// biome-ignore lint/complexity/useRegexLiterals: escaped, the code points stay legible
const DIACRITIC = new RegExp(
  "[\\u0300-\\u0304\\u0306-\\u030c\\u030f\\u0311\\u031b\\u0323-\\u0328\\u032d\\u032e\\u0330\\u0331]",
  "u",
);
const LATIN = /\p{Script=Latin}/u;
/** Latin letters with two marks that the index's tables keep whole (README, "Text search"). */
const KEPT_WHOLE = new Set(["\u01e1", "\u01e3", "\u01ef", "\u01fd", "\u01ff"]);
const SPACE_ONLY = /^\p{White_Space}*$/u;
/**
 * Where the index's tables (Unicode 6.1) differ from today's Unicode on characters 6.1 already had:
 * Cherokee capitals have no small letters there; two Mongolian letters were still letters; New Tai
 * Lue vowel signs and tone marks and two Vedic signs were still marks.
 */
const CHEROKEE_CAPITAL = /[\u13a0-\u13f4]/u;
const WORD_IN_6_1 = /[\u1885\u1886]/u;
const MARK_IN_6_1 = /[\u19b0-\u19c0\u19c8\u19c9\u1cf2\u1cf3]/u;

/** Folds case (simple case folding) and strips a Latin letter's diacritics. */
function fold(c: string): string {
  if (c === "ı" || CHEROKEE_CAPITAL.test(c)) return c;
  const upper = c.toUpperCase();
  let lower = Array.from(upper).length === 1 ? upper.toLowerCase() : c.toLowerCase();
  if (Array.from(lower).length !== 1) lower = (c.normalize("NFD")[0] ?? c).toLowerCase();
  if (KEPT_WHOLE.has(lower)) return lower;
  const parts = Array.from(lower.normalize("NFD"));
  const [base, ...marks] = parts;
  if (base && marks.length > 0 && LATIN.test(base) && marks.every((m) => DIACRITIC.test(m))) {
    return base;
  }
  return lower;
}

/** The words of a text, folded. */
export function words(text: string): string[] {
  const out: string[] = [];
  let word = "";
  for (const c of text) {
    if (DIACRITIC.test(c)) continue;
    if (WORD_IN_6_1.test(c) || (WORD.test(c) && !MARK_IN_6_1.test(c))) {
      word += fold(c);
    } else if (word) {
      out.push(word);
      word = "";
    }
  }
  if (word) out.push(word);
  return out;
}

/**
 * What a filter's text asks for: `undefined` for no filter (empty or white space only), `null`
 * for text that can match nothing (no words), otherwise its words.
 */
export function queryWords(text: string | undefined): string[] | null | undefined {
  if (text === undefined || SPACE_ONLY.test(text)) return undefined;
  const found = words(text);
  return found.length > 0 ? [...new Set(found)] : null;
}

/** Every query word starts some word of the item's searchable texts, in any order. */
export function textMatches(query: string[], texts: (string | undefined)[]): boolean {
  const own = texts.flatMap((t) => (t ? words(t) : []));
  return query.every((q) => own.some((w) => w.startsWith(q)));
}
