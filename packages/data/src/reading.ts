/**
 * The note at the foot of the rail while many pictures wait to be read (`analysisPendingCount`
 * in `library.info`). It counts what the core reports; it never guesses.
 */

/** The note appears when this many pictures or more wait to be read. */
export const READING_NOTE_FROM = 100;
/** After `analysis.ready`, `library.info` is read at most once in this many milliseconds. */
export const READING_INFO_GAP_MS = 2000;

export interface ReadingProgress {
  /** Pictures to read since the note appeared: grows when pictures are added meanwhile. */
  readonly total: number;
  /** Pictures read (or no longer waiting) since the note appeared: total minus pending. */
  readonly done: number;
  /** The bar, 0 to 1: never smaller than before while the note is up. */
  readonly share: number;
}

/**
 * The note after a new pending count. Null means no note: none below the threshold at the start,
 * and none once nothing waits (the count is then forgotten, so a later burst starts fresh).
 */
export function nextReading(
  prev: ReadingProgress | null,
  pending: unknown,
): ReadingProgress | null {
  if (typeof pending !== "number" || !Number.isFinite(pending)) return null;
  const waiting = Math.floor(pending);
  if (waiting <= 0) return null;
  if (prev === null) {
    return waiting >= READING_NOTE_FROM ? { total: waiting, done: 0, share: 0 } : null;
  }
  const total = Math.max(prev.total, prev.done + waiting);
  const done = total - waiting;
  if (total === prev.total && done === prev.done) return prev;
  return { total, done, share: Math.max(prev.share, done / total) };
}

/** Time for the store, injectable in tests. */
export interface Clock {
  now(): number;
  /** Runs `fn` after `ms`; the returned function cancels it. */
  after(ms: number, fn: () => void): () => void;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  after(ms, fn) {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};
