// Pure shortest-column masonry layout plus the spatial queries the grid needs.
// No DOM and no React here: windowing, hit testing, the lasso, arrow keys, the
// relayout anchor and the morph's source rectangle all read this model.

/** Placeholder colour shown before the image loads: 0xRRGGBB, any CSS colour string, or null (not known yet: the grid's fallback colour). */
export type GridColor = number | string | null;

/**
 * A compact layout row as the core sends it: `[id, width, height, colour]`.
 * Width and height are the item's natural size; only their ratio matters here.
 */
export type LayoutRow<Id> = readonly [
  id: Id,
  width: number,
  height: number,
  color: GridColor,
  /** How much text it holds, for a card of nothing but text (`PlainRule.text`). */
  text?: number | undefined,
  /** A saved page: its picture stands over a foot (`PlainRule.page`). */
  page?: boolean | undefined,
  /** A stack: the rows of all its items in their order, two or more, this one's own among them. */
  stack?: readonly LayoutRow<Id>[],
];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Item rectangles for one column count and width. Index `i` is the i-th row in
 * query order, so an index means the same item across relayouts of one query.
 */
export interface Layout {
  readonly cols: number;
  readonly gap: number;
  readonly width: number;
  /** Items placed so far (pages are appended in order). */
  count: number;
  /** x, y, w, h per item in whole CSS pixels, relative to the content origin. */
  rects: Int32Array;
  colOf: Uint8Array;
  /** Position of each item inside its column list. */
  posInCol: Int32Array;
  /** Per column, layout indices in increasing y. */
  columns: Int32Array[];
  colLen: Int32Array;
  /** Bottom edge of each column, including the trailing gap. */
  colHeights: Float64Array;
  colX: Int32Array;
  colW: Int32Array;
}

export const MAX_COLUMNS = 255;

export function createLayout(cols: number, gap: number, width: number, capacity = 1024): Layout {
  if (!Number.isInteger(cols) || cols < 1 || cols > MAX_COLUMNS) {
    throw new RangeError(`cols must be an integer in 1..${MAX_COLUMNS}`);
  }
  const colX = new Int32Array(cols);
  const colW = new Int32Array(cols);
  const pitch = (width + gap) / cols;
  for (let c = 0; c < cols; c++) {
    // Whole pixels keep images crisp; neighbouring columns may differ by 1 px.
    const x0 = Math.round(c * pitch);
    const x1 = Math.round((c + 1) * pitch - gap);
    colX[c] = x0;
    colW[c] = Math.max(1, x1 - x0);
  }
  const cap = Math.max(1, capacity);
  const perCol = Math.ceil(cap / cols) + 16;
  return {
    cols,
    gap,
    width,
    count: 0,
    rects: new Int32Array(cap * 4),
    colOf: new Uint8Array(cap),
    posInCol: new Int32Array(cap),
    columns: Array.from({ length: cols }, () => new Int32Array(perCol)),
    colLen: new Int32Array(cols),
    colHeights: new Float64Array(cols),
    colX,
    colW,
  };
}

function grow<T extends Int32Array | Uint8Array>(a: T, min: number): T {
  if (a.length >= min) return a;
  const next = new (a.constructor as new (n: number) => T)(Math.max(min, a.length * 2));
  next.set(a);
  return next;
}

/**
 * Tallest card, as a multiple of its width. Only absurd sizes reach it; without
 * it one bad row can overflow the Int32 rectangles and break every query.
 * A sanity guard only: how very tall items display is a later design decision.
 */
export const MAX_CARD_ASPECT = 100;

/**
 * The size shown for an item the core has not measured yet (0 by 0 until ingest reads its
 * header and `media.ready` brings the real size), or any size the grid cannot use: 4 by 3, the
 * shape the core gives a note or a link, so a file nobody can measure is never a square nobody
 * chose.
 */
export const PLACEHOLDER_SIZE: Readonly<{ w: number; h: number }> = { w: 4, h: 3 };

/** A natural size the grid can lay out: the size itself, or the 4 by 3 placeholder size. */
export function naturalSize(width: number, height: number): { w: number; h: number } {
  const usable = (n: number) => n > 0 && Number.isFinite(n);
  return usable(width) && usable(height) ? { w: width, h: height } : { ...PLACEHOLDER_SIZE };
}

/**
 * Cards with no picture to keep: an item without a natural size (a file nobody can
 * draw, an item not measured yet) and every item `of` names (a save whose file is missing) is laid
 * out `height` px tall, the height its words need, in place of a ratio.
 */
export interface PlainRule<Id> {
  /** Whole CSS px, the same in every column. */
  readonly height: number;
  /**
   * The height of a card of nothing but text, in px, from how much text its row says there is (the
   * core's `textAmount`) and the column's width. Undefined gives it the plain height.
   */
  readonly text?: ((amount: number, colWidth: number) => number) | undefined;
  readonly of?: ((id: Id) => boolean) | undefined;
  /** How a saved page stands in a column, from its picture's size. */
  readonly page?: PageRule | undefined;
}

/** A page's card in a column `w` px wide: the picture's height over the foot's. */
export interface PageRule {
  readonly foot: number;
  picture(w: number, width: number, height: number): number;
}

/** The foot of a row's card in px, 0 for a card without one. */
export function footOf<Id>(rule: PlainRule<Id> | null | undefined, row: LayoutRow<Id>): number {
  return rule?.page && row[5] && !isPlainRow(rule, row) ? rule.page.foot : 0;
}

/** Where a whole picture lies, and how much of it something cuts away there. */
export interface PictureRect extends Rect {
  cut?: Cut;
}

/** What is cut away at each side, as fractions of the picture. */
export interface Cut {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The whole picture of a page's card, which shows its top over the foot. */
export function pictureOnPage(
  card: Rect,
  foot: number,
  width: number,
  height: number,
): PictureRect {
  const shown = card.h - foot;
  if (!(width > 0 && height > 0 && shown > 0)) return card;
  const k = Math.max(card.w / width, shown / height);
  const [w, h] = [width * k, height * k];
  const side = (w - card.w) / 2 / w;
  const cut = { top: 0, right: side, bottom: (h - shown) / h, left: side };
  // Less than a pixel is the card's own rounding.
  const some = w - card.w > 1 || h - shown > 1;
  return some
    ? { x: card.x - (w - card.w) / 2, y: card.y, w, h, cut }
    : { x: card.x, y: card.y, w: card.w, h: shown };
}

/** The row is laid out plain under the rule. */
export function isPlainRow<Id>(
  rule: PlainRule<Id> | null | undefined,
  row: LayoutRow<Id>,
): boolean {
  if (!rule || !(rule.height > 0)) return false;
  const usable = (n: number) => n > 0 && Number.isFinite(n);
  return !usable(row[1]) || !usable(row[2]) || (rule.of?.(row[0]) ?? false);
}

/** The height of a plain row in a column: its text's when it holds text, else the rule's own. */
function plainRowHeight<Id>(rule: PlainRule<Id>, row: LayoutRow<Id>, colWidth: number): number {
  const amount = rule.text && !rule.of?.(row[0]) ? row[4] : undefined;
  const h = rule.text && amount ? rule.text(amount, colWidth) : rule.height;
  return Math.max(1, Math.round(Number.isFinite(h) ? h : rule.height));
}

/** Card height for a column width and a natural size; degenerate sizes fall back to 4 by 3. */
export function cardHeight(colWidth: number, width: number, height: number): number {
  const n = naturalSize(width, height);
  return Math.max(1, Math.min(colWidth * MAX_CARD_ASPECT, Math.round((colWidth * n.h) / n.w)));
}

/**
 * Append rows in order. Shortest-column placement is prefix-stable: appending
 * page k never moves an item from an earlier page.
 */
export function appendRows<Id>(
  l: Layout,
  rows: ArrayLike<LayoutRow<Id>>,
  plain?: PlainRule<Id> | null,
): void {
  const n = rows.length;
  const need = l.count + n;
  l.rects = grow(l.rects, need * 4);
  l.colOf = grow(l.colOf, need);
  l.posInCol = grow(l.posInCol, need);
  const { cols, gap, colX, colW, colHeights, colLen, rects, colOf, posInCol } = l;
  for (let i = 0; i < n; i++) {
    const row = rows[i] as LayoutRow<Id>;
    // Shortest column, ties to the leftmost.
    let c = 0;
    let best = colHeights[0] as number;
    for (let k = 1; k < cols; k++) {
      const hk = colHeights[k] as number;
      if (hk < best) {
        best = hk;
        c = k;
      }
    }
    const w = colW[c] as number;
    const h =
      plain && isPlainRow(plain, row)
        ? plainRowHeight(plain, row, w)
        : plain?.page && row[5]
          ? plain.page.picture(w, row[1], row[2]) + plain.page.foot
          : cardHeight(w, row[1], row[2]);
    const idx = l.count++;
    const r = idx * 4;
    rects[r] = colX[c] as number;
    rects[r + 1] = best;
    rects[r + 2] = w;
    rects[r + 3] = h;
    colOf[idx] = c;
    let list = l.columns[c] as Int32Array;
    const len = colLen[c] as number;
    if (len >= list.length) {
      list = grow(list, len + 1);
      l.columns[c] = list;
    }
    list[len] = idx;
    posInCol[idx] = len;
    colLen[c] = len + 1;
    colHeights[c] = best + h + gap;
  }
}

/** Rows to rectangles in one call. About 1 ms for 50,000 rows. */
export function computeLayout<Id>(
  rows: ArrayLike<LayoutRow<Id>>,
  cols: number,
  gap: number,
  width: number,
  plain?: PlainRule<Id> | null,
): Layout {
  const l = createLayout(cols, gap, width, rows.length);
  appendRows(l, rows, plain);
  return l;
}

/** Height of the laid-out content, without the trailing gap. */
export function contentHeight(l: Layout): number {
  if (l.count === 0) return 0;
  let m = 0;
  for (let c = 0; c < l.cols; c++) m = Math.max(m, l.colHeights[c] as number);
  return Math.max(0, m - l.gap);
}

export function rectOf(l: Layout, idx: number): Rect {
  const r = idx * 4;
  const rs = l.rects;
  return {
    x: rs[r] as number,
    y: rs[r + 1] as number,
    w: rs[r + 2] as number,
    h: rs[r + 3] as number,
  };
}

const at = (a: Int32Array, i: number): number => a[i] as number;

/** First position in column c whose bottom edge is below `top`. */
function firstBelow(l: Layout, c: number, top: number): number {
  const list = l.columns[c] as Int32Array;
  const rs = l.rects;
  let lo = 0;
  let hi = at(l.colLen, c);
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const r = at(list, mid) * 4;
    if (at(rs, r + 1) + at(rs, r + 3) <= top) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Layout indices whose rectangle intersects [left, right) x [top, bottom),
 * per column by binary search: O(cols log n + k). Appended to `out`, grouped
 * by column (not sorted).
 */
export function queryRect(
  l: Layout,
  left: number,
  top: number,
  right: number,
  bottom: number,
  out: number[] = [],
): number[] {
  if (right <= left || bottom <= top) return out;
  const rs = l.rects;
  for (let c = 0; c < l.cols; c++) {
    const cx = at(l.colX, c);
    if (cx >= right || cx + at(l.colW, c) <= left) continue;
    const list = l.columns[c] as Int32Array;
    const len = at(l.colLen, c);
    for (let p = firstBelow(l, c, top); p < len; p++) {
      const idx = at(list, p);
      if (at(rs, idx * 4 + 1) >= bottom) break;
      out.push(idx);
    }
  }
  return out;
}

/** The item under a point in content coordinates, or -1 for empty space (gaps included). */
export function hitTest(l: Layout, x: number, y: number): number {
  for (let c = 0; c < l.cols; c++) {
    const cx = at(l.colX, c);
    if (x < cx || x >= cx + at(l.colW, c)) continue;
    const p = firstBelow(l, c, y);
    if (p >= at(l.colLen, c)) return -1;
    const idx = at(l.columns[c] as Int32Array, p);
    return at(l.rects, idx * 4 + 1) <= y ? idx : -1;
  }
  return -1;
}

export type Direction = "up" | "down" | "left" | "right";

/**
 * Spatial neighbour for arrow keys. Up and down walk the item's column. Left
 * and right pick, in the nearest non-empty column, the item level with this
 * item's vertical centre, or the closer of its neighbours when the centre
 * falls in a gap. Returns `idx` at an edge.
 */
export function neighbor(l: Layout, idx: number, dir: Direction): number {
  if (l.count === 0) return -1;
  if (idx < 0 || idx >= l.count) return 0;
  const c = l.colOf[idx] as number;
  const p = at(l.posInCol, idx);
  const list = l.columns[c] as Int32Array;
  if (dir === "up") return p > 0 ? at(list, p - 1) : idx;
  if (dir === "down") return p + 1 < at(l.colLen, c) ? at(list, p + 1) : idx;
  const step = dir === "left" ? -1 : 1;
  const r = idx * 4;
  const cy = at(l.rects, r + 1) + at(l.rects, r + 3) / 2;
  for (let k = c + step; k >= 0 && k < l.cols; k += step) {
    const len = at(l.colLen, k);
    if (len === 0) continue;
    const col = l.columns[k] as Int32Array;
    const p2 = Math.min(firstBelow(l, k, cy), len - 1);
    let best = at(col, p2);
    if (p2 > 0) {
      const prev = at(col, p2 - 1);
      const center = (i: number) => at(l.rects, i * 4 + 1) + at(l.rects, i * 4 + 3) / 2;
      if (Math.abs(center(prev) - cy) < Math.abs(center(best) - cy)) best = prev;
    }
    return best;
  }
  return idx;
}

/**
 * Page Up / Page Down: the item in the same column nearest `dy` pixels above or
 * below this item's top edge.
 */
export function pageNeighbor(l: Layout, idx: number, dy: number): number {
  if (l.count === 0) return -1;
  if (idx < 0 || idx >= l.count) return 0;
  const c = l.colOf[idx] as number;
  const len = at(l.colLen, c);
  const target = at(l.rects, idx * 4 + 1) + dy;
  const p = Math.max(0, Math.min(len - 1, firstBelow(l, c, target)));
  return at(l.columns[c] as Int32Array, p);
}
