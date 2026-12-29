// The Inspector's "Text in Picture" (round 12, board 2), the parts that need no DOM: the text as it
// is shown and copied, its word count, where it stops, and the line that names its languages.
// The text is outside text (anyone can put words in a picture): it is only ever shown as text.
import { cleanUntrustedText } from "@squurl/ui";

/** The text stops after this many lines, with "Show All · n words" (round 12, board 2). */
export const STOP_LINES = 5;

/** Any line break a text may carry; each becomes "\n". */
const LINE_BREAK = /\r\n|[\n\r\u0085\u2028\u2029]/u;

/**
 * The text as shown and copied: each line cleaned as any outside text is (control characters,
 * direction overrides and invisible characters dropped, runs of spaces made one), the line
 * breaks kept, blank lines at the start and end left out.
 */
export function shownText(text: string): string {
  return text
    .split(LINE_BREAK)
    .map((line) => cleanUntrustedText(line, Number.MAX_SAFE_INTEGER))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

/** Two letters or three digits together, or one sign of a script that says a word with it. */
const SAYS =
  /\p{L}{2}|\p{N}{3}|[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}\p{sc=Hangul}\p{sc=Thai}]/u;

/** Whether a text is worth showing: the marks of a ruler or a dial's figures are not. */
export const saysSomething = (text: string): boolean => SAYS.test(text);

/** What makes a piece of text a word. `isWordLike` does not say: in WebKit a number is not one. */
const WORD = /[\p{L}\p{N}]/u;

/**
 * The number of words in the whole text, numbers among them, as `Intl.Segmenter` parts them: text
 * without spaces between its words (Japanese, Chinese, Thai) is counted by word too.
 */
export function wordCount(text: string): number {
  let count = 0;
  for (const { segment } of new Intl.Segmenter("en", { granularity: "word" }).segment(text))
    if (WORD.test(segment)) count++;
  return count;
}

/** "Show All · 31 words": the whole text's count, in the interface's English. Signs are no words. */
export function showAllLabel(words: number): string {
  if (words === 0) return "Show All";
  return `Show All · ${words.toLocaleString("en-US")} ${words === 1 ? "word" : "words"}`;
}

/**
 * Whether the text has more lines than it shows before "Show All". Lines that wrap count too;
 * those are measured where the text shows.
 */
export function stopsByLines(text: string): boolean {
  return text.split("\n").length > STOP_LINES;
}

/**
 * The least text whose languages are named, in Latin-sized characters. Below it the recognizer
 * hedges: three short words of a camera's label read as "Turkish and Danish", and lists of
 * brands and ingredients up to some 50 letters as two languages neither of which they are in.
 */
export const NAMES_FROM = 60;

/** Kana, Han, Hangul and Thai say which language they are in with a few characters. */
const TELLING = /[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}\p{sc=Hangul}\p{sc=Thai}]/u;

/** How much there is to tell a language by: letters only, a telling one counted as four. */
function evidence(text: string): number {
  let n = 0;
  for (const c of text) if (/\p{L}/u.test(c)) n += TELLING.test(c) ? 4 : 1;
  return n;
}

/**
 * "Read as Japanese and English" when the text was read in more than one language; null for one
 * or none, and for too little text to say. Names come from `Intl.DisplayNames` in English; a tag
 * it cannot name is left out.
 */
export function languagesLine(languages: readonly string[], text: string): string | null {
  if (evidence(text) < NAMES_FROM) return null;
  const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
  const named: string[] = [];
  for (const tag of languages) {
    let name: string | undefined;
    try {
      name = typeof tag === "string" ? names.of(tag) : undefined;
    } catch {
      // Not a well-formed language tag.
    }
    if (name && !named.includes(name)) named.push(name);
  }
  if (named.length < 2) return null;
  return `Read as ${new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(named)}`;
}
