/**
 * A note's layout size from its length (lane NS1), as the real core answers it at read time
 * (`LibraryStore.layoutSize` and `NoteShape` in native/Sources/SquurlStore): a short note has no
 * size, so the grid lays it out as short as a file's plain card; a longer one is 5 by 3; a long one
 * 4 by 3. Three steps, not a measure, so the grid stays calm and never measures text.
 *
 * The length is the note's characters (code points, as SQLite's `length` counts them), each line
 * break counted as `BREAK` more, and `TITLE` more when it has a title, read no further than `READ`.
 */
export const NOTE_SHAPE = {
  /** Up to this length a note has no size (0 by 0): the plain card. */
  short: 160,
  /** Up to this length a note is 800 by 480; longer, 800 by 600. */
  middle: 260,
  /** What a line break adds: the part of a line it leaves empty, on average. */
  break: 30,
  /** What a title adds: its own line. */
  title: 40,
} as const;

/** Characters read: any note longer than the middle step is the longest step whatever else. */
const READ = NOTE_SHAPE.middle + 1;

/** The length the steps are chosen by. */
export function noteLength(note: string | undefined, title: string | undefined): number {
  let chars = 0;
  let breaks = 0;
  for (const c of note ?? "") {
    if (chars === READ) break;
    chars++;
    if (c === "\n") breaks++;
  }
  return chars + NOTE_SHAPE.break * breaks + (title ? NOTE_SHAPE.title : 0);
}

/** A note's layout size for its text and title. */
export function noteSize(
  note: string | undefined,
  title: string | undefined,
): { width: number; height: number } {
  const n = noteLength(note, title);
  if (n <= NOTE_SHAPE.short) return { width: 0, height: 0 };
  return { width: 800, height: n <= NOTE_SHAPE.middle ? 480 : 600 };
}

/**
 * The size an item is laid out at: a note's by its length, anything else's stored size. Only the
 * two numbers: item views spread this, and the row holds fields no client is given.
 */
export function layoutSize(row: {
  kind: string;
  note?: string | undefined;
  title?: string | undefined;
  width: number;
  height: number;
}): { width: number; height: number } {
  return row.kind === "note"
    ? noteSize(row.note, row.title)
    : { width: row.width, height: row.height };
}
