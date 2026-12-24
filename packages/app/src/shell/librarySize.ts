import type { LibraryStorageResult } from "@squurl/api/types";
import { byteWords } from "./details.ts";

/** How often a size that is known is asked for as General opens: for the last time after 7.75 s. */
const ASKS = 6;

/**
 * When General asks for the library's size again, or null for no more: after 0.25, 0.5, 1, 2, 4 and
 * 8 s, then every 10 s. An ask is answered at once with the size last measured, which can be from
 * long before, and starts a new measurement (LibrarySize.swift). So a size that is known is asked
 * for again too, until a measurement begun by the first ask has had time to end; one that is not
 * is asked for until it is. A library of a few thousand items is measured well within a second.
 */
export function storageAgainMs(asked: number, known: boolean): number | null {
  if (known && asked >= ASKS) return null;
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
