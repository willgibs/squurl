// What a picture on a board is for (`BoardTake`), as its caption says it, and the room a layout
// keeps for that caption. Every core has the same steps: conformance/layout-pairs.json holds them.

import type { BoardTake, BoardTakeKind } from "../generated/types.gen.ts";

/** Every kind and its word, in the order a caption says them and the core keeps them. */
export const TAKE_WORDS: readonly (readonly [kind: BoardTakeKind, word: string])[] = [
  ["color", "Color"],
  ["type", "Type"],
  ["layout", "Layout"],
  ["mood", "Mood"],
  ["detail", "Detail"],
  ["not_this", "Not This"],
];

/** It says what to leave rather than what to take. */
export const isNotThis = (take: BoardTake): boolean => take.kinds.includes("not_this");

/** The first part of a caption: "Color, Type", "Not This", "Not This: Type"; empty without kinds. */
export function takeLead(take: BoardTake): string {
  const said = TAKE_WORDS.flatMap(([kind, word]) =>
    kind !== "not_this" && take.kinds.includes(kind) ? [word] : [],
  ).join(", ");
  if (!isNotThis(take)) return said;
  return said ? `Not This: ${said}` : "Not This";
}

/** What stands between the kinds and the person's own words. */
export const TAKE_BETWEEN = " · ";

/** The whole caption. */
export function takeCaption(take: BoardTake): string {
  return [takeLead(take), take.words ?? ""].filter((part) => part !== "").join(TAKE_BETWEEN);
}

/**
 * What a picture is for as it is kept: each kind once, in one order, and the words in one line.
 * Null when it says nothing.
 */
export function keptTake(take: BoardTake): BoardTake | null {
  const kinds = TAKE_WORDS.flatMap(([kind]) => (take.kinds.includes(kind) ? [kind] : []));
  const words = (take.words ?? "").trim().replace(/\s+/g, " ");
  if (kinds.length === 0 && words === "") return null;
  return words === "" ? { kinds } : { kinds, words };
}

/** From a picture's lower edge to its caption, and the caption's lines, in the board's px. */
export const TAKE_GAP = 8;
export const TAKE_LINE = 18;
/** A caption runs at least this wide, under however narrow a picture. */
export const TAKE_LEAST = 120;
/** How wide one character is taken to be: a little more than most are. */
const LETTER = 7;
/** From here on, characters are about two letters wide: Chinese, Japanese, Korean and emoji. */
const WIDE_FROM = 0x2e80;
/** The mark before "Not This", in letters. */
const MARK = 3;
/** What a line that wraps leaves empty at its end, in letters. */
const WRAP = 3;

/** The room under a picture `width` wide for its caption: an estimate, since no core sets type. */
export function takeRoom(take: BoardTake | undefined, width: number): number {
  if (!take) return 0;
  return captionRoom(captionLength(take), width);
}

/** How long a caption is, in letters. */
export function captionLength(take: BoardTake): number {
  let letters = isNotThis(take) ? MARK : 0;
  for (const c of takeCaption(take)) letters += (c.codePointAt(0) as number) >= WIDE_FROM ? 2 : 1;
  return letters;
}

/** The same room for a caption of so many letters; none for 0. */
export function captionRoom(letters: number, width: number): number {
  if (letters === 0) return 0;
  // A little more, so that a width in whole px is not on the edge of one letter more or less.
  const across = Math.floor((Math.max(width, TAKE_LEAST) + 0.3) / LETTER);
  const lines = letters <= across ? 1 : Math.ceil(letters / (across - WRAP));
  return TAKE_GAP + lines * TAKE_LINE;
}
