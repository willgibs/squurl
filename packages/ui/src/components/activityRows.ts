// Which rows of the activity list are drawn: those in the window and one window's height beyond it
// each way, and the ones asked to stay (the row that has the focus). What is left out takes its
// room as a margin before the next one, or after the last. Rows of a kind are equally high, so where
// a row stands is counted, not measured. No DOM here: the list itself is ActivityFeed.tsx.

/** How high each kind of row is, in px: a session's head with "Undo Session", one without, a change. */
export interface RowHeights {
  head: number;
  plainHead: number;
  row: number;
}

/** A session as far as its place goes. */
export interface RowsOf {
  /** Its head's own key. */
  key: string;
  undoable: boolean;
  rows: readonly string[];
}

export interface RowsLayout {
  sessions: readonly RowsOf[];
  heights: RowHeights;
  /** Where each session begins, and at the end where the last one ends. */
  tops: readonly number[];
  /** The session and the row of each key; a head is row -1. */
  index: ReadonlyMap<string, readonly [session: number, row: number]>;
}

export interface DrawnSession {
  /** Its place among the sessions. */
  at: number;
  /** The room left out before it. */
  before: number;
  rows: { at: number; before: number }[];
  /** The room of the rows left out after its last one drawn. */
  after: number;
}

const headOf = (s: RowsOf, h: RowHeights) => (s.undoable ? h.head : h.plainHead);

export function rowsLayout(sessions: readonly RowsOf[], heights: RowHeights): RowsLayout {
  const tops = [0];
  const index = new Map<string, readonly [number, number]>();
  sessions.forEach((s, at) => {
    index.set(s.key, [at, -1]);
    s.rows.forEach((key, row) => {
      index.set(key, [at, row]);
    });
    tops.push((tops[at] as number) + headOf(s, heights) + s.rows.length * heights.row);
  });
  return { sessions, heights, tops, index };
}

/** Where a row or a head begins, from the list's top. */
export function rowTop(l: RowsLayout, key: string): number | undefined {
  const place = l.index.get(key);
  if (!place) return undefined;
  const [at, row] = place;
  const top = l.tops[at] as number;
  return row < 0 ? top : top + headOf(l.sessions[at] as RowsOf, l.heights) + row * l.heights.row;
}

/** What is drawn for the list's px `from` to `to`, and the room left out after the last of it. */
export function rowsDrawn(
  l: RowsLayout,
  from: number,
  to: number,
  keep: readonly string[],
): { sessions: DrawnSession[]; after: number } {
  const { heights, tops } = l;
  const kept = new Map<number, number[]>();
  for (const key of keep) {
    const place = l.index.get(key);
    if (place) kept.set(place[0], [...(kept.get(place[0]) ?? []), place[1]]);
  }
  const sessions: DrawnSession[] = [];
  let end = 0;
  l.sessions.forEach((s, at) => {
    const top = tops[at] as number;
    const bottom = tops[at + 1] as number;
    const shown = bottom > from && top < to;
    const also = kept.get(at);
    if (!shown && !also) return;
    const first = top + headOf(s, heights);
    const wanted = new Set(also?.filter((row) => row >= 0));
    if (shown) {
      const last = Math.min(s.rows.length, Math.ceil((to - first) / heights.row));
      for (let r = Math.max(0, Math.floor((from - first) / heights.row)); r < last; r++)
        wanted.add(r);
    }
    let next = 0;
    const rows = [...wanted]
      .sort((a, b) => a - b)
      .map((row) => {
        const before = (row - next) * heights.row;
        next = row + 1;
        return { at: row, before };
      });
    sessions.push({ at, before: top - end, rows, after: (s.rows.length - next) * heights.row });
    end = bottom;
  });
  return { sessions, after: (tops.at(-1) as number) - end };
}
