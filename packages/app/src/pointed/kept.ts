// What somebody wrote and the core did not take. Nobody's words are thrown away: while the picture is
// open they stay where they were written, with the reason beside them. When it was left by then they
// are kept here, and are there again when it is opened, for as long as Squurl is.
import { DETAILS_MAX, DETAILS_WORDS_MAX } from "@squurl/api/limits";
import type { DetailID, ItemDetail, ItemID } from "@squurl/api/types";
import { errorText } from "../shell/messages.ts";
import type { Frame } from "./places.ts";

/** A new detail: its frame and its words. */
export interface Unsent {
  readonly frame: Frame;
  readonly page: number | null;
  /** The moment of a video it is of. */
  readonly at?: number | undefined;
  readonly words: string;
  /** Why it was not taken. */
  readonly refusal: string;
}
/** Changed words of one there is. */
export interface UnsentWords {
  readonly words: string;
  readonly refusal: string;
}
export const unsent = new Map<ItemID, Unsent>();
export const unsentWords = new Map<DetailID, UnsentWords>();

/** Under a refusal that comes when the picture is left. */
export const STILL_THERE = "Open it again and the words are there";

/** What shows the details: a PDF, or anything else, which has one picture. */
export type Shown = "picture" | "PDF";

const many = (n: number) => n.toLocaleString("en-US");
const fullOf = (of: unknown, shown: Shown): string =>
  of === "words"
    ? `the details of this ${shown} hold at most ${many(DETAILS_WORDS_MAX)} characters together, so some words have to go first`
    : `this ${shown} has ${many(DETAILS_MAX)} details, the most it can hold`;

/** Why no further detail goes in, as a sentence; null while one does. `more` are on their way. */
export function fullText(all: readonly ItemDetail[], shown: Shown, more = 0): string | null {
  // As the core counts them.
  const words = all.reduce((sum, d) => sum + Array.from(d.words ?? "").length, 0);
  const of =
    all.length + more >= DETAILS_MAX ? "details" : words >= DETAILS_WORDS_MAX ? "words" : null;
  if (!of) return null;
  const text = fullOf(of, shown);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** What could not be done, and why, by the core's own reason where a person needs other words.
 * `gone`: what is not there any more when the core does not find it. */
export function refusalOf(
  what: string,
  error: unknown,
  shown: Shown,
  gone: "detail" | "item" = "detail",
): string {
  const e = (error ?? {}) as { code?: unknown; error?: { details?: Record<string, unknown> } };
  const { code } = e;
  const details = e.error?.details;
  const why =
    details?.reason === "details_full"
      ? fullOf(details.of, shown)
      : code === "NOT_FOUND"
        ? gone === "item"
          ? `this ${shown} was deleted meanwhile`
          : "this detail was removed meanwhile"
        : errorText(error);
  return `${what}: ${why}`;
}
