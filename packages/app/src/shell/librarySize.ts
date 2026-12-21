import type { LibraryStorageResult } from "@squurl/api/types";
import { byteWords } from "./details.ts";

/**
 * While the library's size is not measured yet, General asks again: after 0.25, 0.5, 1, 2, 4 and
 * 8 s, then every 10 s. The service starts measuring at the first ask and measures a library of a
 * few thousand items in a few milliseconds, so the size follows the page almost at once, "Measuring…"
 * shows only as long as Finder's "Calculating…" would; a large one is asked after no more often
 * than every 10 s.
 */
export function storageAgainMs(asked: number): number {
  return Math.min(10_000, 250 * 2 ** Math.max(0, asked - 1));
}

/**
 * The Size row's value, never nothing (round 21, SG1): the size once measured, "Measuring…" while
 * the service measures (or before its first answer), "Unknown" when the app could not say.
 */
export function sizeWords(storage: LibraryStorageResult | null | undefined): string {
  if (storage === null) return "Unknown";
  return storage?.bytes === undefined ? "Measuring…" : byteWords(storage.bytes);
}
