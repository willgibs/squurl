// The line of a day's first save names the new picture it is like. Where all of it does not fit,
// only that name gives way: the dates in it stay whole.
import type { NamedLine } from "@squurl/data";

/** Fewer letters of a name than this say nothing: the line then does without it. */
const LEAST = 8;

/** The line as it fits `room`, by how wide each text is drawn. */
export function fitLine(line: NamedLine, room: number, width: (text: string) => number): string {
  const { before, name, after, without } = line;
  const whole = `${before}${name}${after}`;
  if (width(whole) <= room) return whole;
  const letters = [...name];
  let least = 0;
  let most = letters.length;
  const cut = (n: number) => `${before}${letters.slice(0, n).join("")}…${after}`;
  while (least < most) {
    const n = Math.ceil((least + most) / 2);
    if (width(cut(n)) <= room) least = n;
    else most = n - 1;
  }
  // At a word's end, unless that gives up much of it; never after a comma, a colon or a bracket.
  const part = letters.slice(0, least).join("");
  const word = /\s/u.test(letters[least] ?? " ") ? part : part.replace(/\s+\S*$/u, "");
  const kept = (word.length >= part.length * 0.6 ? word : part).replace(/[\s(,:;.–-]+$/u, "");
  return [...kept].length >= LEAST ? `${before}${kept}…${after}` : without;
}
