// Grid state lives outside React. React renders a snapshot; scrolling,
// relayout, lasso and navigation all run against the layout model.
import { flushSync } from 'react-dom';
import { appendRows, computeLayout, contentHeight, createLayout, indexOfId, neighbor, queryRect, type Direction, type Layout, type Row } from './layout';
import { probe } from './perf';
import { Selection } from './selection';
import type { ItemRecord, Source } from './source';
import { springEasing, SPRING_RELAYOUT } from './spring';

export const PAD = 16;
export const GAP = 12;

export interface Options {
  overscanPx: number;
  /** Above this scroll speed (px/ms) new cards show placeholders only. */
  fastScrollPxPerMs: number;
}

export class GridController {
  layout: Layout = createLayout(5, GAP, 1000);
  cols = 5;
  width = 1000;
  viewportH = 800;
  scrollTop = 0;
  scroller: HTMLDivElement | null = null;

  total = 0;
  loaded = 0;
  queryId = '';
  private rowsAll: Row[] = [];

  visible: number[] = [];
  records = new Map<number, ItemRecord>();
  private inflight = new Set<number>();
  private recordTimer = 0;
  imgLoaded = new Set<number>();

  selection = Selection.none();
  focusIdx = -1;
  lasso: { x0: number; y0: number; x1: number; y1: number } | null = null;

  /** Ids that must stay mounted whatever the scroll position (morph source, relayout leavers). */
  pinned = new Set<number>();
  private transientPins = new Set<number>();
  hiddenId = -1;
  /** For the Motion variant: the card whose image carries the shared layoutId. */
  morphId = -1;

  fast = false;
  private lastScroll = { t: 0, top: 0 };
  private settleTimer = 0;

  version = 0;
  private listeners = new Set<() => void>();
  private els = new Map<number, HTMLElement>();

  constructor(
    public source: Source,
    public opts: Options,
  ) {}

  // ---------- React plumbing ----------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.version;
  private emit(sync = true): void {
    this.version++;
    if (sync) {
      const t = performance.now();
      flushSync(() => {
        for (const l of this.listeners) l();
      });
      probe.addWork(performance.now() - t);
    } else {
      for (const l of this.listeners) l();
    }
  }
  register(id: number, el: HTMLElement): void {
    this.els.set(id, el);
  }
  unregister(id: number, el: HTMLElement | null): void {
    if (this.els.get(id) === el) this.els.delete(id);
  }
  elementFor(id: number): HTMLElement | undefined {
    return this.els.get(id);
  }

  // ---------- data ----------
  async load(): Promise<void> {
    const q = await this.source.query('');
    this.queryId = q.queryId;
    this.total = q.total;
    this.loaded = 0;
    this.rowsAll = [];
    this.layout = createLayout(this.cols, GAP, this.width, q.total);
    this.records.clear();
    this.inflight.clear();
    this.imgLoaded.clear();
    this.emit(false);
    const pages = Math.ceil(q.total / q.pageSize);
    // Fetch with a small window of concurrency, append strictly in order:
    // masonry placement is prefix-stable, so page k never moves earlier items.
    const pending = new Map<number, Promise<Row[]>>();
    const CONCURRENCY = 3;
    let next = 0;
    const kick = () => {
      while (next < pages && pending.size < CONCURRENCY) {
        const p = next++;
        pending.set(p, this.source.page(q.queryId, p));
      }
    };
    kick();
    for (let p = 0; p < pages; p++) {
      const rows = await pending.get(p)!;
      pending.delete(p);
      kick();
      if (q.queryId !== this.queryId) return; // superseded
      const t = performance.now();
      for (const r of rows) this.rowsAll.push(r);
      appendRows(this.layout, rows);
      this.loaded = this.layout.count;
      probe.addWork(performance.now() - t);
      this.updateVisible(true);
    }
  }

  /** Scroll height: laid-out height plus an estimate for rows not yet received. */
  estimatedHeight(): number {
    const h = contentHeight(this.layout);
    if (this.loaded >= this.total || this.loaded === 0) return h;
    const perItem = h / this.loaded;
    return Math.round(h + perItem * (this.total - this.loaded));
  }

  private requestRecords(ids: number[]): void {
    const need: number[] = [];
    for (const id of ids) if (!this.records.has(id) && !this.inflight.has(id)) need.push(id);
    if (need.length === 0) return;
    for (const id of need) this.inflight.add(id);
    // coalesce into one bridge call per frame
    if (this.recordTimer) return;
    this.recordTimer = requestAnimationFrame(() => {
      this.recordTimer = 0;
      const batch = [...this.inflight].filter((id) => !this.records.has(id));
      if (batch.length === 0) return;
      this.source.records(batch).then((recs) => {
        for (const r of recs) {
          this.records.set(r.id, r);
          this.inflight.delete(r.id);
        }
        this.emit();
      });
    });
  }

  // ---------- windowing ----------
  setViewport(width: number, height: number): void {
    const w = Math.max(200, width - PAD * 2);
    this.viewportH = height;
    if (w !== this.width) {
      this.width = w;
      this.relayout(this.cols, false);
    } else this.updateVisible();
  }

  onScroll(top: number): void {
    const now = performance.now();
    const dt = now - this.lastScroll.t;
    const v = dt > 0 ? Math.abs(top - this.lastScroll.top) / dt : 0;
    this.lastScroll = { t: now, top };
    this.scrollTop = top;
    const wasFast = this.fast;
    this.fast = v > this.opts.fastScrollPxPerMs;
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      if (this.fast) {
        this.fast = false;
        this.emit();
      }
    }, 90);
    this.updateVisible(wasFast !== this.fast);
  }

  updateVisible(force = false): void {
    const t = performance.now();
    const top = this.scrollTop - PAD - this.opts.overscanPx;
    const bottom = this.scrollTop - PAD + this.viewportH + this.opts.overscanPx;
    const out = queryRect(this.layout, -1, top, this.width + 1, bottom);
    for (const id of this.pinned) {
      const i = indexOfId(this.layout, id);
      if (i >= 0) out.push(i);
    }
    for (const id of this.transientPins) {
      const i = indexOfId(this.layout, id);
      if (i >= 0) out.push(i);
    }
    out.sort((a, b) => a - b);
    let n = 0;
    for (let i = 0; i < out.length; i++) if (i === 0 || out[i] !== out[i - 1]) out[n++] = out[i];
    out.length = n;
    const same = out.length === this.visible.length && out.every((v, i) => v === this.visible[i]);
    probe.addWork(performance.now() - t);
    if (same && !force) return;
    this.visible = out;
    const ids = out.map((i) => this.layout.ids[i]);
    this.requestRecords(ids);
    this.emit();
  }

  // ---------- relayout with FLIP on visible cards only ----------
  /** Timing breakdown of the last relayout() call, ms. */
  lastRelayout = { capture: 0, layout: 0, commit: 0, scroll: 0, animate: 0 };

  relayout(cols: number, animate = true): void {
    const tStart = performance.now();
    const old = this.layout;
    const oldScroll = this.scrollTop;
    // Current visual rects (content coords) of mounted cards, honouring any
    // animation in flight so a relayout can interrupt a relayout.
    const from = new Map<number, { x: number; y: number; w: number; h: number }>();
    if (animate) {
      // Two passes: read every in-flight transform first, then cancel. Reading
      // and cancelling per card forces one style recalc per card (35-50 ms in
      // WebKit for ~40 cards); batching the reads costs a single recalc.
      const toCancel: Animation[] = [];
      for (const idx of this.visible) {
        const id = old.ids[idx];
        const el = this.els.get(id);
        const r = idx * 4;
        let x = old.rects[r];
        let y = old.rects[r + 1];
        let w = old.rects[r + 2];
        let h = old.rects[r + 3];
        const anims = el ? el.getAnimations() : [];
        if (el && anims.length) {
          const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
          x = m.e;
          y = m.f;
          w *= m.a;
          h *= m.d;
          toCancel.push(...anims);
        }
        from.set(id, { x, y, w, h });
      }
      for (const a of toCancel) a.cancel();
    }
    // Anchor: the focused card if on screen, else the card nearest the top edge.
    let anchorId = -1;
    let anchorOffset = 0;
    const fIdx = this.focusIdx;
    const fr = fIdx >= 0 ? fIdx * 4 : -1;
    if (fr >= 0 && old.rects[fr + 1] + old.rects[fr + 3] > oldScroll && old.rects[fr + 1] < oldScroll + this.viewportH) {
      anchorId = old.ids[fIdx];
      anchorOffset = old.rects[fr + 1] - oldScroll;
    } else {
      let best = Infinity;
      for (const idx of this.visible) {
        const y = old.rects[idx * 4 + 1];
        const d = Math.abs(y - oldScroll);
        if (y + old.rects[idx * 4 + 3] > oldScroll && d < best) {
          best = d;
          anchorId = old.ids[idx];
          anchorOffset = y - oldScroll;
        }
      }
    }
    const focusId = fIdx >= 0 ? old.ids[fIdx] : -1;

    const t0 = performance.now();
    this.cols = cols;
    this.layout = computeLayout(this.rowsAll, cols, GAP, this.width);
    const t1 = performance.now();
    probe.addWork(t1 - t0);
    this.focusIdx = focusId >= 0 ? indexOfId(this.layout, focusId) : -1;

    let newScroll = oldScroll;
    if (anchorId >= 0) {
      const ai = indexOfId(this.layout, anchorId);
      newScroll = Math.max(0, this.layout.rects[ai * 4 + 1] - anchorOffset);
    }
    // Keep leavers mounted while they animate to their new (off-screen) spot.
    this.transientPins = animate ? new Set(from.keys()) : new Set();
    this.scrollTop = newScroll;
    this.updateVisible(true); // commits synchronously (flushSync)
    const t2 = performance.now();
    if (this.scroller) {
      // The spacer height changed in the commit above, so this write sticks.
      this.scroller.scrollTop = newScroll;
      this.scrollTop = this.scroller.scrollTop;
      this.lastScroll = { t: performance.now(), top: this.scrollTop };
    }
    const t3 = performance.now();
    this.lastRelayout = { capture: t0 - tStart, layout: t1 - t0, commit: t2 - t1, scroll: t3 - t2, animate: 0 };
    if (!animate) return;

    const { easing, duration } = springEasing(SPRING_RELAYOUT);
    const dy = this.scrollTop - oldScroll;
    const L = this.layout;
    for (const idx of this.visible) {
      const id = L.ids[idx];
      const el = this.els.get(id);
      if (!el) continue;
      const r = idx * 4;
      const nx = L.rects[r];
      const ny = L.rects[r + 1];
      const nw = L.rects[r + 2];
      const nh = L.rects[r + 3];
      const f = from.get(id);
      if (f) {
        const fy = f.y + dy;
        el.animate(
          [
            { transform: `translate(${f.x}px, ${fy}px) scale(${f.w / nw}, ${f.h / nh})` },
            { transform: `translate(${nx}px, ${ny}px)` },
          ],
          { duration, easing },
        );
      } else {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
      }
    }
    this.lastRelayout.animate = performance.now() - t3;
    const pins = this.transientPins;
    window.setTimeout(() => {
      if (this.transientPins === pins) {
        this.transientPins = new Set();
        this.updateVisible();
      }
    }, duration + 32);
  }

  // ---------- selection, focus, navigation ----------
  setSelection(s: Selection): void {
    this.selection = s;
    this.emit();
  }

  selectAll(): void {
    this.setSelection(Selection.everything());
  }

  focusIndex(idx: number, scroll = true): void {
    this.focusIdx = idx;
    if (scroll && idx >= 0) this.scrollIntoView(idx);
    this.emit();
  }

  move(dir: Direction): void {
    if (this.layout.count === 0) return;
    if (this.focusIdx < 0) {
      // start from the top-left visible card
      let best = -1;
      let by = Infinity;
      for (const idx of this.visible) {
        const y = this.layout.rects[idx * 4 + 1];
        if (y >= this.scrollTop - 1 && (y < by || (y === by && idx < best))) {
          by = y;
          best = idx;
        }
      }
      this.focusIndex(best >= 0 ? best : 0);
      return;
    }
    this.focusIndex(neighbor(this.layout, this.focusIdx, dir));
  }

  scrollIntoView(idx: number, center = false): void {
    const r = idx * 4;
    const y = this.layout.rects[r + 1] + PAD;
    const h = this.layout.rects[r + 3];
    let top = this.scrollTop;
    if (center) top = y + h / 2 - this.viewportH / 2;
    else if (y < this.scrollTop + PAD) top = y - PAD;
    else if (y + h > this.scrollTop + this.viewportH - PAD) top = y + h - this.viewportH + PAD;
    if (top !== this.scrollTop && this.scroller) {
      this.scroller.scrollTop = Math.max(0, top);
      this.onScroll(this.scroller.scrollTop);
    }
  }

  /** Lasso in content coordinates; hit-testing reads the layout, never the DOM. */
  setLasso(rect: { x0: number; y0: number; x1: number; y1: number } | null, base: Selection | null): void {
    this.lasso = rect;
    if (rect) {
      const t = performance.now();
      const l = Math.min(rect.x0, rect.x1);
      const r = Math.max(rect.x0, rect.x1);
      const tp = Math.min(rect.y0, rect.y1);
      const b = Math.max(rect.y0, rect.y1);
      const hits = queryRect(this.layout, l, tp, r, b);
      const ids = hits.map((i) => this.layout.ids[i]);
      this.selection = base ? base.union(ids) : Selection.of(ids);
      probe.addWork(performance.now() - t);
    }
    this.emit();
  }

  // ---------- pinning (morph) ----------
  pin(id: number): void {
    this.pinned.add(id);
    this.updateVisible(true);
  }
  unpin(id: number): void {
    this.pinned.delete(id);
    this.updateVisible(true);
  }
  setHidden(id: number): void {
    this.hiddenId = id;
    this.emit();
  }
  setMorphId(id: number): void {
    this.morphId = id;
    this.emit();
  }

  /** Viewport rect of a card from the model (no DOM reads besides the scroller box). */
  viewportRectOf(id: number): { x: number; y: number; w: number; h: number } | null {
    const i = indexOfId(this.layout, id);
    if (i < 0 || !this.scroller) return null;
    const box = this.scroller.getBoundingClientRect();
    const r = i * 4;
    return { x: box.left + PAD + this.layout.rects[r], y: box.top + PAD + this.layout.rects[r + 1] - this.scrollTop, w: this.layout.rects[r + 2], h: this.layout.rects[r + 3] };
  }
}
