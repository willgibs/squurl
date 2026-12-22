/**
 * How much text a note holds, as the real core answers it in `Item.textAmount` and
 * `ItemsQueryResult.textAmounts` (`NoteShape` in native/Sources/SquurlStore, where the reasons are):
 * the length of its words set in one line, in ems, plus `BREAK` for each line break. Characters
 * count by class, in tenths of an em; a run of white space is one space; a title is a line of its
 * own; white space and blank lines at either end, and white space that ends or begins a line, count
 * for nothing; nothing past `READ` characters is read. Conformance scenario 80 holds both cores to
 * the same numbers.
 */
export const BREAK = 1000;
/** Characters (code points) read. */
export const READ = 600;

const ASCII: readonly number[] = (() => {
  const widths = Array.from({ length: 0x7f - 0x20 }, () => 6);
  const set = (characters: string, width: number) => {
    for (const c of characters) widths[c.charCodeAt(0) - 0x20] = width;
  };
  set("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 8);
  set(" !'()*,-./:;I[\\]`fijlrt{|}", 3);
  set('cksvxyz"?', 5);
  set("MWmw%@", 9);
  return widths;
})();

/** First and last code point of a class, and its width in tenths of an em; the first one that holds a character decides. */
const CLASSES: readonly (readonly [from: number, to: number, width: number])[] = [
  // Marks set over or under a letter, and what is invisible.
  [0x00, 0x1f, 0],
  [0x7f, 0x9f, 0],
  [0x300, 0x36f, 0],
  [0x591, 0x5c7, 0],
  [0x610, 0x61a, 0],
  [0x64b, 0x65f, 0],
  [0x200b, 0x200f, 0],
  [0x202a, 0x202e, 0],
  [0x2060, 0x206f, 0],
  [0xfe00, 0xfe0f, 0],
  [0xfeff, 0xfeff, 0],
  [0x1f3fb, 0x1f3ff, 0],
  [0xe0000, 0xe01ef, 0],
  // Hebrew and Arabic run narrow.
  [0x590, 0x8ff, 5],
  // Chinese, Japanese and Korean fill the em.
  [0x1100, 0x115f, 10],
  [0x2e80, 0xa4cf, 10],
  [0xac00, 0xd7a3, 10],
  [0xf900, 0xfaff, 10],
  [0xfe30, 0xfe6f, 10],
  [0xff00, 0xff60, 10],
  [0xffe0, 0xffe6, 10],
  [0x20000, 0x3fffd, 10],
  // Emoji and pictographs, wider than it.
  [0x2600, 0x27bf, 13],
  [0x1f000, 0x1faff, 13],
];

/** A character's width in tenths of an em, by class; 0 for one that draws nothing of its own. */
function tenths(c: number): number {
  if (c >= 0x20 && c < 0x7f) return ASCII[c - 0x20] as number;
  return CLASSES.find(([from, to]) => c >= from && c <= to)?.[2] ?? 6;
}

/** White space within a line, the tab and the wide spaces among it. */
const isSpace = (c: number) =>
  c === 0x20 ||
  c === 0xa0 ||
  c === 0x3000 ||
  c === 0x09 ||
  c === 0x0b ||
  c === 0x0c ||
  c === 0x85 ||
  c === 0x1680 ||
  (c >= 0x2000 && c <= 0x200a) ||
  c === 0x202f ||
  c === 0x205f;

const isBreak = (c: number) => c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029;

/** The length of `text` in tenths of an em, and the line breaks between its words. */
function lines(text: string): { width: number; breaks: number } {
  let width = 0;
  let breaks = 0;
  // The breaks and the white space since the last word: they count once another word follows, a run
  // of white space as one space and only between two words of a line.
  let open = 0;
  let spaced = false;
  let before = 0;
  let read = 0;
  for (const character of text) {
    if (read++ === READ) break;
    const c = character.codePointAt(0) as number;
    const last = before;
    before = c;
    if (isBreak(c)) {
      if (!(c === 0x0a && last === 0x0d)) open++;
      spaced = false;
      continue;
    }
    if (isSpace(c)) {
      spaced = true;
      continue;
    }
    // Joined to the character before it (a family of emoji is one picture).
    const w = last === 0x200d ? 0 : tenths(c);
    if (w === 0) continue;
    if (width > 0) {
      breaks += open;
      if (open === 0 && spaced) width += ASCII[0] as number;
    }
    width += w;
    open = 0;
    spaced = false;
  }
  return { width, breaks };
}

/** The amount of text of a note and its title; 0 for a note with neither. */
export function noteAmount(note: string | undefined, title: string | undefined): number {
  const words = lines(note ?? "");
  const heading = lines(title ?? "");
  // The title stands in for a note with no words, as its card shows it.
  if (words.width === 0) return Math.ceil(heading.width / 10);
  return Math.ceil(words.width / 10) + BREAK * (words.breaks + (heading.width > 0 ? 1 : 0));
}

/** What a layout knows of a note; undefined for every other kind. */
export function textAmount(row: {
  kind: string;
  note?: string | undefined;
  title?: string | undefined;
}): number | undefined {
  return row.kind === "note" ? noteAmount(row.note, row.title) : undefined;
}

/** The size an item is laid out at: its stored one, but none for a note, which has no pixels. */
export function layoutSize(row: { kind: string; width: number; height: number }): {
  width: number;
  height: number;
} {
  return row.kind === "note" ? { width: 0, height: 0 } : { width: row.width, height: row.height };
}
