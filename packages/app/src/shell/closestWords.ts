// The line over a search in which no item has every word (`ItemQuery.closest`).
import type { ClosestAnswer } from "@squurl/api/types";

/** The longest a word is quoted, in characters: the line is one line. */
const QUOTED = 24;

function quoted(word: string): string {
  const letters = Array.from(word);
  return `“${letters.length > QUOTED ? `${letters.slice(0, QUOTED - 1).join("")}…` : word}”`;
}

function listed(words: readonly string[], last: "and" | "or"): string {
  const all = words.map(quoted);
  const end = all.pop() ?? "";
  return all.length > 0 ? `${all.join(", ")} ${last} ${end}` : end;
}

const capital = (text: string): string => text.replace(/\p{L}/u, (c) => c.toLocaleUpperCase("en"));

/** `here`: only a part of the library is searched, so the rest is not spoken of. */
export function closestLine(answer: ClosestAnswer, here: boolean): string {
  const { words, most, missing, colors } = answer;
  const nothing = here ? "Nothing here" : "Nothing";
  if (most === words) {
    if (colors.length > 0)
      return `${capital(listed(colors, "and"))} ${colors.length > 1 ? "are read as colors" : "is read as a color"}.`;
    return `${nothing} has exactly ${words > 1 ? "these words" : "this word"}.`;
  }
  const says =
    missing.length > 0 && missing.length <= 2
      ? `mentions ${listed(missing, "or")}`
      : words === 2
        ? "has both words"
        : "has all the words";
  return `${nothing} ${says}. These come closest.`;
}
