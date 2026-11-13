// Pure shortest-column masonry layout plus the queries the grid needs.
// No DOM access anywhere in this file: every interaction (windowing, lasso,
// keyboard navigation, morph source rects) reads rectangles from here.

/** A compact layout row as the core returns it: [id, naturalWidth, naturalHeight]. */
export type Row = readonly [id: number, width: number, height: number];

export interface Layout {
  readonly cols: number;
  readonly gap: number;
  readonly containerWidth: number;
  /** Number of items placed so far (pages can be appended). */
  count: number;
  /** Item ids by layout index. */
  ids: Int32Array;
  /** x, y, w, h per item, whole CSS pixels. */
  rects: Int32Array;
  /** Column of each item. */
  colOf: Uint8Array;
  /** Position of each item inside its column list. */
  posInCol: Int32Array;
  /** Per column, layout indices in increasing y. */
  columns: Int32Array[];
  colLen: Int32Array;
  /** Bottom edge (including trailing gap) of each column. */
  colHeights: Float64Array;
  /** x and width of each column, whole pixels. */
  colX: Int32Array;
  colW: Int32Array;
  /** Map from id to layout index (filled lazily by indexOfId). */
  idIndex: Map<number, number> | null;
}

export function createLayout(cols: number, gap: number, containerWidth: number, capacity = 1024): Layout {
  if (cols < 1 || cols > 255) throw new RangeError('cols must be 1..255');
  const colX = new Int32Array(cols);
  const colW = new Int32Array(cols);
  const pitch = (containerWidth + gap) / cols;
  for (let c = 0; c < cols; c++) {
    // Snap to whole pixels (crispness rule); widths may differ by 1 px between columns.
    const x0 = Math.round(c * pitch);
    const x1 = Math.round((c + 1) * pitch - gap);
    colX[c] = x0;
    colW[c] = Math.max(1, x1 - x0);
  }
  const perCol = Math.ceil(capacity / cols) + 16;
  return {
    cols,
    gap,
    containerWidth,
    count: 0,
    ids: new Int32Array(capacity),
    rects: new Int32Array(capacity * 4),
    colOf: new Uint8Array(capacity),
    posInCol: new Int32Array(capacity),
    columns: Array.from({ length: cols }, () => new Int32Array(perCol)),
    colLen: new Int32Array(cols),
    colHeights: new Float64Array(cols),
    colX,
    colW,
    idIndex: null,
  };
}

function grow<T extends Int32Array | Uint8Array>(a: T, min: number): T {
  if (a.length >= min) return a;
  const next = new (a.constructor as { new (n: number): T })(Math.max(min, a.length * 2));
  next.set(a);
  return next;
}

/**
 * Append rows in order. Shortest-column placement is a prefix-stable process,
 * so appending page k never moves items from pages before k.
 */
export function appendRows(l: Layout, rows: ArrayLike<Row>): void {
  const n = rows.length;
  const need = l.count + n;
  l.ids = grow(l.ids, need);
  l.rects = grow(l.rects, need * 4);
  l.colOf = grow(l.colOf, need);
  l.posInCol = grow(l.posInCol, need);
  const { cols, gap, colX, colW, colHeights, colLen } = l;
  const ids = l.ids;
  const rects = l.rects;
  const colOf = l.colOf;
  const posInCol = l.posInCol;
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    // shortest column, ties to the leftmost
    let c = 0;
    let best = colHeights[0];
    for (let k = 1; k < cols; k++) {
      if (colHeights[k] < best) {
        best = colHeights[k];
        c = k;
      }
    }
    const w = colW[c];
    const rw = row[1] > 0 ? row[1] : 1;
    const h = Math.max(1, Math.round((w * row[2]) / rw));
    const idx = l.count++;
    ids[idx] = row[0];
    const r = idx * 4;
    rects[r] = colX[c];
    rects[r + 1] = best;
    rects[r + 2] = w;
    rects[r + 3] = h;
    colOf[idx] = c;
    let list = l.columns[c];
    const len = colLen[c];
    if (len >= list.length) {
      list = grow(list, len + 1);
      l.columns[c] = list;
    }
    list[len] = idx;
    posInCol[idx] = len;
    colLen[c] = len + 1;
    colHeights[c] = best + h + gap;
  }
  if (l.idIndex) for (let i = l.count - n; i < l.count; i++) l.idIndex.set(ids[i], i);
}

/** The whole thing in one call: rows to positions. */
export function computeLayout(rows: ArrayLike<Row>, cols: number, gap: number, containerWidth: number): Layout {
  const l = createLayout(cols, gap, containerWidth, rows.length);
  appendRows(l, rows);
  return l;
}

/** Height of the laid-out content (no trailing gap). */
export function contentHeight(l: Layout): number {
  let m = 0;
  for (let c = 0; c < l.cols; c++) if (l.colHeights[c] > m) m = l.colHeights[c];
  return Math.max(0, m - l.gap);
}

export function rectOf(l: Layout, idx: number): { x: number; y: number; w: number; h: number } {
  const r = idx * 4;
  return { x: l.rects[r], y: l.rects[r + 1], w: l.rects[r + 2], h: l.rects[r + 3] };
}

export function indexOfId(l: Layout, id: number): number {
  if (!l.idIndex) {
    l.idIndex = new Map();
    for (let i = 0; i < l.count; i++) l.idIndex.set(l.ids[i], i);
  }
  return l.idIndex.get(id) ?? -1;
}

/** First position in column c whose bottom edge is below `top`. */
function firstBelow(l: Layout, c: number, top: number): number {
  const list = l.columns[c];
  let lo = 0;
  let hi = l.colLen[c];
  const rects = l.rects;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const r = list[mid] * 4;
    if (rects[r + 1] + rects[r + 3] <= top) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Layout indices intersecting the rectangle, per column via binary search:
 * O(cols * log n + k). Used for windowing and for lasso hit-testing.
 * Output is appended to `out` (unsorted across columns).
 */
export function queryRect(l: Layout, left: number, top: number, right: number, bottom: number, out: number[] = []): number[] {
  const rects = l.rects;
  for (let c = 0; c < l.cols; c++) {
    const cx = l.colX[c];
    if (cx > right || cx + l.colW[c] < left) continue;
    const list = l.columns[c];
    const len = l.colLen[c];
    for (let p = firstBelow(l, c, top); p < len; p++) {
      const idx = list[p];
      if (rects[idx * 4 + 1] >= bottom) break;
      out.push(idx);
    }
  }
  return out;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/**
 * Spatial neighbour for arrow keys. Up and down walk the item's column; left
 * and right pick the item in the adjacent column whose vertical span is
 * nearest the current item's centre (skipping empty columns).
 */
export function neighbor(l: Layout, idx: number, dir: Direction): number {
  if (idx < 0 || idx >= l.count) return l.count > 0 ? 0 : -1;
  const c = l.colOf[idx];
  const p = l.posInCol[idx];
  if (dir === 'up') return p > 0 ? l.columns[c][p - 1] : idx;
  if (dir === 'down') return p + 1 < l.colLen[c] ? l.columns[c][p + 1] : idx;
  const step = dir === 'left' ? -1 : 1;
  const r = idx * 4;
  const cy = l.rects[r + 1] + l.rects[r + 3] / 2;
  for (let k = c + step; k >= 0 && k < l.cols; k += step) {
    const len = l.colLen[k];
    if (len === 0) continue;
    let p2 = firstBelow(l, k, cy);
    if (p2 >= len) p2 = len - 1;
    // pick between p2 and p2-1 by distance from centre
    let best = l.columns[k][p2];
    if (p2 > 0) {
      const prev = l.columns[k][p2 - 1];
      const pr = prev * 4;
      const br = best * 4;
      const dPrev = Math.abs(l.rects[pr + 1] + l.rects[pr + 3] / 2 - cy);
      const dBest = Math.abs(l.rects[br + 1] + l.rects[br + 3] / 2 - cy);
      if (dPrev < dBest) best = prev;
    }
    return best;
  }
  return idx;
}
