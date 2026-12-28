// Somebody else's text on one line, for whatever shows or sends it as text only.
import { removeInvisible } from "@squurl/api/invisible";

/** Longest name or address kept, in code units; the popup shortens further for display. */
export const KEEP = 2048;

/**
 * Text from outside, made safe to show on one line: line breaks and tabs become spaces, then the
 * characters nobody can see go by the one rule (`@squurl/api/invisible`: controls, direction
 * marks and overrides, zero-width spaces, soft hyphens), then runs of white space become one.
 */
export function plain(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return removeInvisible(raw.slice(0, KEEP).replace(/[\t\n\v\f\r\u0085\u2028\u2029]/gu, " "))
    .replace(/\s+/gu, " ")
    .trim();
}
