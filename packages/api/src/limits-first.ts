// Those of the limits (limits.ts, which gives all of them) that the Mac app's first screen needs: a file is
// loaded whole, and that screen waits for nothing it does not use.
import type { ApiError } from "../generated/types.gen.ts";

/**
 * The largest encoded request envelope (UTF-8 JSON) any transport carries: 32 MiB. A larger
 * request fails with INVALID and one issue at `$`. Send bulk byte adds in several calls.
 */
export const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

/** UTF-8 length of a string, without encoding it. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4; // a surrogate pair is one 4-byte code point
      i++;
    } else n += 3;
  }
  return n;
}

/** The INVALID error for a request envelope (already encoded as JSON) over the limit, or null. */
export function requestTooLarge(json: string): ApiError | null {
  // Each UTF-16 unit is at most 3 bytes, so short strings need no counting.
  if (json.length * 3 <= MAX_REQUEST_BYTES) return null;
  return requestOfBytesTooLarge(utf8Length(json));
}

/** The same for its size, counted elsewhere (limits.ts). */
export function requestOfBytesTooLarge(bytes: number): ApiError | null {
  if (bytes <= MAX_REQUEST_BYTES) return null;
  const message = `the request is ${bytes} bytes; the limit is ${MAX_REQUEST_BYTES} (send bulk adds in several calls)`;
  return { code: "INVALID", message, issues: [{ path: "$", message }] };
}

/** Rows `items.similar` returns when no limit is given, and the most it returns. */
export const SIMILAR_LIMIT_DEFAULT = 50;
export const SIMILAR_LIMIT_MAX = 200;

/**
 * Days an item stays in the trash before the core deletes it forever. Fixed: there is no setting.
 * A client works out the days left from `trashedAt` and this number; it never types 30 itself.
 */
export const TRASH_DAYS_BEFORE_DELETION = 30;

/**
 * Days the activity log keeps an activity (and the change feed a deletion's marker). Older ones
 * are removed when the library opens and once a day while it is open.
 */
export const ACTIVITY_KEEP_DAYS = 30;
