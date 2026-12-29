// Grid state lives here, outside React. A view (the React grid) renders a
// snapshot and calls `afterCommit()` once its DOM is up to date. Every
// position comes from the layout model; the only DOM reads are the scroller's
// scrollTop on scroll and its box on resize or pointer down. Writes (scroll
// position, Web Animations) happen after the commit, never interleaved with
// reads.

import {
  lerp,
  type SampledEasing,
  SPRING_RELAYOUT,
  type Spring,
  springEasing,
} from "@squurl/tokens";
import { commandForKey, type GridCommand, type KeyInput, moveFocus } from "./keyboard.ts";
import {
  computeLayout,
  contentHeight,
  createLayout,
  type Layout,
  type LayoutRow,
  appendRows as layoutAppend,
  type PageRule,
  type PlainRule,
  queryRect,
  type Rect,
} from "./layout.ts";
import { itemsIn, RowStore } from "./rows.ts";
import {
  clickSelect,
  keyboardSelect,
  lassoSelect,
  type Modifiers,
  Selection,
  type SelectionState,
} from "./selection.ts";
import { type GridSource, type LayoutPage, loadAllPages, RecordCache } from "./source.ts";
import {
  DEFAULT_MAX_SCROLL_HEIGHT,
  estimatedHeight,
  layerPlacement,
  type ScrollMapping,
  sameIndices,
  scrollMapping,
  scrollSpeed,
  toContent,
  toScroll,
  visibleIndices,
} from "./window.ts";

export interface GridOptions {
  /** Column count, 2 to 8 in the library. */
  columns: number;
  /** The count for the room there is now, where a new width can bring another: one layout for both. */
  columnsNow?: (() => number) | undefined;
  /** Placeholder spacing; the design system will own these. */
  gap: number;
  padding: number;
  /** Top inset, when the top needs more room than the sides (a toolbar floats over it). Defaults to `padding`. */
  paddingTop?: number | undefined;
  /** Extra px mounted above and below the viewport. */
  overscanPx: number;
  /** Above this scroll speed (px/ms) newly mounted cards do not request images. */
  fastScrollPxPerMs: number;
  /** Idle time after which a fast scroll counts as settled. */
  settleMs: number;
  /** Cap for the scroll spacer; beyond it scrolling is scaled. */
  maxScrollHeight: number;
  /** Relayout jumps instead of animating; morphs crossfade. */
  reducedMotion: boolean;
  /** Most full records kept in memory. */
  recordCapacity: number;
  /** The wait before a failed layout page is asked for again; it doubles with each try. */
  pageRetryMs: number;
  /** How long a search's later pages wait for somebody to want them. */
  searchRestMs: number;
}

export const DEFAULT_OPTIONS: GridOptions = {
  columns: 5,
  gap: 12,
  padding: 16,
  overscanPx: 600,
  fastScrollPxPerMs: 4,
  settleMs: 90,
  maxScrollHeight: DEFAULT_MAX_SCROLL_HEIGHT,
  reducedMotion: false,
  recordCapacity: 4000,
  pageRetryMs: 1000,
  searchRestMs: 600,
};

/** How many decoded images the grid remembers: many screens' worth, never the whole library. */
export const IMAGE_MEMORY = 2000;
/** Wait before asking again for records whose batch failed. */
const RECORD_RETRY_MS = 1000;
/** The rest of a search is wanted once so many windows' heights are left under the one that shows. */
const REST_NEAR = 3;
/** A failed layout page is retried this many times: after 1, 2, 4, 8 and 16 s at the default wait. */
const PAGE_RETRIES = 5;

/** In another order: how far off a card that comes on screen starts, px. */
const SETTLE_FROM = 40;
/** So many new cards in view at once come one after another, from the top down, not in one blink. */
const WAVE_FROM = 6;
/** The last of them begins this long after the first, ms, and each rises this far, px. */
const WAVE_MS = 420;
const WAVE_RISE = 28;
const WAVE_IN_MS = 320;
/** What stood there goes in this time, once it is covered. */
const WAVE_LEAVE_MS = 120;
/** And how long one that goes off screen fades where it stands, ms. */
const LEAVE_MS = 140;

/** Large is one column at the narrowest window (looks pass, fault 6). */
export const MIN_COLUMNS = 1;
export const MAX_GRID_COLUMNS = 8;

export interface GridCallbacks<Id> {
  onSelectionChange?(selection: Selection<Id>): void;
  onFocusChange?(id: Id | null): void;
  onOpen?(id: Id): void;
  /** A card's picture failed to load, once per address. */
  onImageFailed?(id: Id): void;
  /** Counts as they change, before the rows are drawn: the host's own state joins that commit. */
  onProgress?(loaded: number, total: number): void;
  /**
   * Loading is over and the rows that arrived are drawn (also after a failure, and after
   * `replaceRows`). From here a row can be focused and scrolled to: until the commit, the page is
   * as tall as the rows before it, and a scroll past that is cut short.
   */
  onLoaded?(): void;
  onError?(error: unknown): void;
}

interface Flight {
  from: Rect;
  to: Rect;
  ease: SampledEasing;
  /** How long it waits at `from`, ms. */
  delay: number;
  anim: Animation;
}

interface PendingRelayout {
  /** Screen-relative rectangles (y relative to the viewport's top in layout coords). */
  from: Map<number, Rect>;
  /**
   * The rows went into another order: whether a card stood further on in the old one than where it
   * is now. Only cards on screen before and after fly; from many screens away it would be a rush.
   */
  cameFromBelow?: (idx: number) => boolean;
  /** Many new cards are in view: they come from the top down (WAVE_FROM). */
  wave?: boolean;
  /** Those that lay under the picture on their stack come out from under it. */
  under?: ReadonlySet<number>;
  /** Cards that come in (`enter`), in place of a relayout's own spring. */
  entrance?: Entrance;
}

/** A card, and how far under the viewport's top it stands. */
interface Anchor<Id> {
  id: Id;
  offset: number;
}

/** How cards come in from places outside the grid. */
export interface Entrance {
  spring: Spring;
  /** They wait where they start, ms. Default 0. */
  delay?: number;
  /** They fade in where they start. */
  fade?: boolean;
  /** Rows that change meanwhile wait until all are in their places; else those are there at once. */
  whole?: boolean;
}

/** The same query's rows in another form (`GridController.turnTo`). */
export interface Turn {
  /** Where the scroller stands with them. */
  scrollTop: number;
  /** What the host then draws over the top of the grid takes so much room (`GridOptions.paddingTop`). */
  paddingTop: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Two rows of one save that are laid out alike, and hold the same items. */
const sameShape = <Id>(a: LayoutRow<Id>, b: LayoutRow<Id>): boolean =>
  a[0] === b[0] &&
  a[1] === b[1] &&
  a[2] === b[2] &&
  a[4] === b[4] &&
  a[5] === b[5] &&
  a[6]?.length === b[6]?.length &&
  (a[6]?.every(([id], i) => id === b[6]?.[i]?.[0]) ?? true);

/** How many pictures of a stack are kept at hand: what a drag shows of it. */
const STACK_SHOWS = 3;

export class GridController<Id, R> {
  opts: GridOptions;
  callbacks: GridCallbacks<Id> = {};

  readonly rows = new RowStore<Id>();
  layout: Layout;
  /** How many items the query has; the grid has a row for each, and one for all of a stack. */
  total = 0;
  loading = false;
  /** The automatic page retries gave up; `retry()` resumes. */
  loadFailed = false;
  private resumeCursor: string | null = null;
  private pageAttempts = 0;
  private pageRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private source: GridSource<Id, R> | null = null;
  private loadAbort: AbortController | null = null;
  records: RecordCache<Id, R> | null = null;

  /** Inner content width (scroller width minus padding). */
  width = 0;
  viewportW = 0;
  viewportH = 0;
  /** The scroller's scrollTop (DOM coordinates). */
  scrollTop = 0;
  /** Layout y at the top of the viewport. */
  viewTop = 0;
  mapping: ScrollMapping = { spacer: 0, ratio: 1 };
  layerBase = 0;
  layerOffset = 0;

  visible: number[] = [];
  private pins = new Map<Id, number>();
  private transientPins: ReadonlySet<number> = new Set();
  private transientTimer = 0;
  /** Runs while cards come in (`enter`). */
  private enteringTimer = 0;
  /** The cards that faded in with the newest rows or the newest entrance. */
  private fades: Animation[] = [];
  hiddenId: Id | null = null;
  /** Something lies over the whole grid: its cards are in new places at once, for nobody sees them go. */
  covered = false;

  sel: SelectionState<Id> = { selection: Selection.none(), anchor: -1 };
  focusIdx = -1;
  /** Lasso rectangle in layout coordinates, or null. */
  lasso: Rect | null = null;

  fast = false;
  /**
   * Ids whose image has decoded once (they show without the fade when they mount again). Kept
   * to the most recent IMAGE_MEMORY, so scrolling through a large library does not grow it to
   * the library's size.
   */
  readonly imageLoaded = new Set<Id>();
  /**
   * The address whose image failed to load, by id (lane KC1): the card shows its words instead.
   * Kept by address, so a new one (after `media.ready`) is asked for once more. Bounded as above.
   */
  readonly imageFailed = new Map<Id, string>();
  /** The plain rule every layout of this grid uses (`setPlain`). */
  plain: PlainRule<Id> | null = null;
  private lastScroll = { t: 0, top: 0 };
  private settleTimer = 0;
  private retryTimer = 0;

  version = 0;
  private listeners = new Set<() => void>();
  /** Commits listeners synchronously; the React view sets this to flushSync. */
  sync: (fn: () => void) => void = (fn) => fn();
  private deferSync = 0;

  scroller: HTMLElement | null = null;
  layer: HTMLElement | null = null;
  /** Scroller box in viewport coordinates, measured on resize and pointer down. */
  box = { left: 0, top: 0 };
  private els = new Map<number, HTMLElement>();
  private flights = new Map<number, Flight>();
  private pendingScroll: number | null = null;
  /**
   * The card the last change held in place, and where: the next one holds the same card. It counts
   * only while nothing else has laid the grid out or scrolled it since.
   */
  private held: (Anchor<Id> & { layout: Layout; top: number }) | null = null;
  private pendingRelayout: PendingRelayout | null = null;
  /** The next change of width glides (`glideNext`). */
  private gliding = false;
  /** How far the scroller reaches to the left of the grid just now (`reachBack`). */
  private reach = 0;
  private reachTimer = 0;
  private pendingFocus = -1;
  /** The grid was given the focus before it had a card: the first to come takes it. */
  private firstTakesFocus = false;
  /** The pending focus follows a press, so it shows no keyboard ring. */
  private quietFocus = false;
  private focusScroller = false;
  /** The item focused before a new query, while its pages are still arriving. */
  private refocus: {
    id: Id;
    scroll: boolean | "unseen";
    domFocus: boolean;
    quiet?: boolean;
  } | null = null;
  /** What the rows are searched for, and whether they came with it: they show from the first. */
  private search = "";
  private fromTop = false;
  /** The focused card a new search left where it is: the rows after the search bring it back. */
  private passedBy: Id | null = null;

  /** Timing of the last relayout, ms, for probes. */
  lastRelayoutMs = 0;
  /** Optional probe: receives the duration of each commit (React render and DOM update), ms. */
  probe: ((ms: number) => void) | null = null;

  constructor(opts: Partial<GridOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...opts };
    this.opts.columns = clamp(Math.round(this.opts.columns), MIN_COLUMNS, MAX_GRID_COLUMNS);
    this.layout = createLayout(this.opts.columns, this.opts.gap, 1);
  }

  /** The top inset in px: `paddingTop`, else `padding`. */
  get padTop(): number {
    return this.opts.paddingTop ?? this.opts.padding;
  }

  // ---------------------------------------------------------------- store

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): number => this.version;

  private emit(): void {
    this.version++;
    const notify = () => {
      for (const l of this.listeners) l();
    };
    const t = this.probe ? performance.now() : 0;
    if (this.deferSync > 0) notify();
    else this.sync(notify);
    if (this.probe) this.probe(performance.now() - t);
  }

  /** Runs `fn` without synchronous commits (for calls made from inside React effects). */
  batch(fn: () => void): void {
    this.deferSync++;
    try {
      fn();
    } finally {
      this.deferSync--;
    }
  }

  // ----------------------------------------------------------------- DOM

  attach(scroller: HTMLElement, layer: HTMLElement): void {
    this.scroller = scroller;
    this.layer = layer;
  }

  detach(): void {
    for (const f of this.flights.values()) f.anim.cancel();
    this.flights.clear();
    clearTimeout(this.settleTimer);
    clearTimeout(this.transientTimer);
    clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.endEntrance();
    this.reachBack(0);
    this.scroller = null;
    this.layer = null;
  }

  register(idx: number, el: HTMLElement): void {
    this.els.set(idx, el);
  }

  unregister(idx: number, el: HTMLElement): void {
    if (this.els.get(idx) === el) this.els.delete(idx);
    const f = this.flights.get(idx);
    if (f) {
      f.anim.cancel();
      this.flights.delete(idx);
    }
  }

  elementAt(idx: number): HTMLElement | undefined {
    return this.els.get(idx);
  }

  /** Reads the scroller's box and size (one batch of reads), then updates. */
  measure(): void {
    const el = this.scroller;
    if (!el) return;
    const box = this.boxOf(el);
    const w = el.clientWidth - this.reach;
    const h = el.clientHeight;
    const was = this.box;
    this.box = box;
    this.setViewport(w, h, { x: was.left - this.box.left, y: was.top - this.box.top });
  }

  /**
   * The next change of width is part of a movement (the sidebar goes or comes): the cards glide from
   * where they stand, at the same count too. It holds for the frame that is on its way.
   */
  glideNext(): void {
    this.gliding = true;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        this.gliding = false;
      }),
    );
  }

  /** Re-reads only the box (pointer down, before any writes). */
  measureBox(): void {
    if (this.scroller) this.box = this.boxOf(this.scroller);
  }

  private boxOf(el: HTMLElement): { left: number; top: number } {
    const r = el.getBoundingClientRect();
    return { left: r.left + el.clientLeft + this.reach, top: r.top + el.clientTop };
  }

  /**
   * The scroller cuts what is outside its box. Where that begins `px` further to the right than the
   * cards stood, it reaches back to them until they are in their places. The room is padding, and
   * no measure counts it: neither the layout nor who observes the scroller's size knows of it.
   */
  private reachBack(px: number): void {
    clearTimeout(this.reachTimer);
    if (px !== this.reach && this.scroller && this.layer) {
      this.reach = px;
      const by = (v: number) => (px ? `${v}px` : "");
      Object.assign(this.scroller.style, { left: by(-px), paddingLeft: by(px) });
      this.layer.style.left = by(px);
    }
    if (px === 0) return;
    const { duration } = springEasing(SPRING_RELAYOUT);
    this.reachTimer = window.setTimeout(() => this.reachBack(0), duration + 50);
  }

  /** `moved`: how far the box itself has gone from under its cards, which stood still. */
  setViewport(clientW: number, clientH: number, moved?: { x: number; y: number }): void {
    const width = Math.max(1, clientW - this.opts.padding * 2);
    this.viewportW = clientW;
    this.viewportH = clientH;
    if (width !== this.width) {
      this.width = width;
      const cols = this.countOf(this.opts.columnsNow?.() ?? this.opts.columns);
      const glides = this.gliding || cols !== this.opts.columns;
      if (this.gliding && this.animates) this.reachBack(Math.max(0, -(moved?.x ?? 0)));
      this.relayout(cols, glides && this.animates, moved);
    } else {
      this.refreshMapping();
      this.updateWindow(true);
    }
  }

  /**
   * Room for what the host draws over the top of the grid (a view's line, a collection's name).
   * A grid at its top stays there and its cards move; a scrolled one keeps its cards in place.
   */
  setPaddingTop(px: number | undefined): void {
    const was = this.padTop;
    this.opts.paddingTop = px;
    const moved = this.padTop - was;
    if (moved === 0) return;
    this.mapping = scrollMapping(this.docHeight(), this.viewportH, this.opts.maxScrollHeight);
    if (this.scrollTop > 0) {
      const top = clamp(this.scrollTop + moved, 0, this.maxScrollTop());
      this.pendingScroll = this.scroller ? top : null;
      this.lastScroll = { t: performance.now(), top };
      this.placeFromScroll(top);
    } else this.placeFromScroll(0);
    this.updateWindow(true);
  }

  // ---------------------------------------------------------------- data

  setSource(source: GridSource<Id, R> | null): void {
    if (source === this.source) return;
    this.waitsAbove = null;
    this.loadAbort?.abort(new DOMException("superseded", "AbortError"));
    this.records?.dispose();
    clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.cancelPageRetry();
    // The focused card is about to unmount: keep keyboard focus in the grid.
    const active = typeof document === "undefined" ? null : document.activeElement;
    const domFocus = !!this.scroller && active !== this.scroller && this.scroller.contains(active);
    if (domFocus) this.focusScroller = true;
    // If the focused item comes back in the new results, focus returns to it.
    if (this.focusIdx >= 0 && this.focusIdx < this.layout.count) {
      const y = this.layout.rects[this.focusIdx * 4 + 1] as number;
      const h = this.layout.rects[this.focusIdx * 4 + 3] as number;
      const id = this.rows.idAt(this.focusIdx);
      this.refocus = {
        id,
        scroll: id === this.passedBy || (y + h > this.viewTop && y < this.viewTop + this.viewportH),
        domFocus,
      };
    }
    // (Otherwise a refocus still pending from the previous query carries over.)
    this.focusIdx = -1;
    this.source = source;
    this.rows.clear();
    this.total = 0;
    this.layout = createLayout(this.opts.columns, this.opts.gap, Math.max(1, this.width));
    this.cancelFlights();
    // The host mirrors selection and focus, so tell it they are gone.
    const had = this.sel.selection;
    this.sel = { selection: Selection.none(), anchor: -1 };
    if (had.all || had.set.size > 0) this.callbacks.onSelectionChange?.(this.sel.selection);
    this.lasso = null;
    this.imageLoaded.clear();
    this.imageFailed.clear();
    this.visible = [];
    this.records = null;
    if (!source) {
      this.loading = false;
      this.refreshMapping();
      this.emit();
      return;
    }
    const search = source.search ?? "";
    this.fromTop = search !== "" && search !== this.search;
    this.search = search;
    if (this.fromTop) {
      this.scrollTop = 0;
      this.lastScroll = { t: performance.now(), top: 0 };
      this.pendingScroll = this.scroller ? 0 : null;
    }
    this.records = new RecordCache(
      source,
      () => this.emit(),
      undefined,
      this.opts.recordCapacity,
      () => this.retryRecords(),
    );
    this.loadPages(null);
    this.refreshMapping();
    this.emit();
  }

  /** Fetches pages from `cursor` on; a failure retries with backoff, then gives up. */
  private loadPages(cursor: string | null): void {
    const source = this.source;
    if (!source) return;
    const ac = new AbortController();
    this.loadAbort = ac;
    this.loading = true;
    this.loadFailed = false;
    const pause = source.search ? () => this.wanted(ac.signal) : undefined;
    loadAllPages(source, ac.signal, (page) => this.appendPage(page), cursor, pause).then(
      () => {
        if (this.loadAbort !== ac) return;
        this.loading = false;
        this.dropRefocus();
        this.emit();
        // The commit may have brought a new source, whose rows are not here yet.
        if (!ac.signal.aborted) this.callbacks.onLoaded?.();
      },
      (err) => {
        if (ac.signal.aborted || this.loadAbort !== ac) return;
        if (this.pageAttempts < PAGE_RETRIES) {
          // Still loading: keep the estimate, try again from the failed page.
          const delay = this.opts.pageRetryMs * 2 ** this.pageAttempts++;
          this.pageRetryTimer = setTimeout(() => {
            this.pageRetryTimer = undefined;
            this.loadPages(this.resumeCursor);
          }, delay);
          return;
        }
        // Give up: count and scroll only what arrived, until retry().
        this.loading = false;
        this.loadFailed = true;
        this.total = this.rows.items;
        this.callbacks.onProgress?.(this.rows.items, this.total);
        this.callbacks.onError?.(err);
        this.dropRefocus();
        this.refreshMapping();
        this.updateWindow(true);
        if (!ac.signal.aborted) this.callbacks.onLoaded?.();
      },
    );
  }

  /**
   * When the later pages of a search are wanted. Its first page is dozens of windows high and says how
   * many there are, and most searches are one letter on the way to another: their other pages would be
   * asked for, a great many in a large library, for nobody. So they wait until the end of what is
   * laid out comes near, until every row is needed, or for as long as nobody goes on typing.
   */
  private wanted(signal: AbortSignal): Promise<void> {
    // A view that goes back to a card looks for it on every page.
    if ((this.refocus && !this.fromTop) || this.nearsEnd()) return Promise.resolve();
    return new Promise((go) => {
      const end = () => {
        clearTimeout(timer);
        this.wantRest = null;
        go();
      };
      const timer = setTimeout(end, this.opts.searchRestMs);
      this.wantRest = end;
      signal.addEventListener("abort", end, { once: true });
    });
  }
  private wantRest: (() => void) | null = null;

  private nearsEnd(): boolean {
    return this.viewTop + (1 + REST_NEAR) * this.viewportH > contentHeight(this.layout);
  }

  /** Resumes loading after the automatic retries gave up. */
  retry(): void {
    if (!this.loadFailed) return;
    this.pageAttempts = 0;
    this.loadPages(this.resumeCursor);
    this.emit();
  }

  private cancelPageRetry(): void {
    clearTimeout(this.pageRetryTimer);
    this.pageRetryTimer = undefined;
    this.pageAttempts = 0;
    this.loadFailed = false;
    this.resumeCursor = null;
  }

  private appendPage(page: LayoutPage<Id>): void {
    this.resumeCursor = page.nextCursor;
    this.pageAttempts = 0;
    this.total = page.total;
    this.rows.append(page.rows);
    layoutAppend(this.layout, page.rows, this.plain);
    this.callbacks.onProgress?.(this.rows.items, this.total);
    this.refreshMapping();
    const rf = this.refocus;
    const idx = rf ? this.rows.indexOf(rf.id) : -1;
    if (rf && idx >= 0) {
      this.refocus = null;
      if (rf.domFocus) this.focusScroller = false;
      const wanted = rf.scroll === "unseen" ? !this.seen(idx) : rf.scroll;
      const scroll = wanted && !this.fromTop;
      this.passedBy = wanted && this.fromTop ? rf.id : null;
      // The document takes its new height with a commit; a scroll before it would be cut short.
      if (scroll) this.updateWindow(true);
      this.quietFocus = rf.quiet ?? false;
      this.setFocus(idx, { scroll, domFocus: rf.domFocus });
    } else {
      this.updateWindow(true);
      if (this.firstTakesFocus && this.rows.count > 0) {
        this.firstTakesFocus = false;
        // Unless it has gone on meanwhile.
        if (document.activeElement === this.scroller)
          this.setFocus(this.firstOnScreen(), { domFocus: true });
      }
    }
  }

  /**
   * Gives the grid the focus: its Tab stop, or the first card to come while its page is still on
   * its way. An empty grid takes it itself. With `inSight` nothing scrolls: a card that is out of
   * view leaves it to the first one that is not.
   */
  focus(inSight = false): void {
    const away = inSight && this.focusIdx >= 0 && !this.seen(this.focusIdx);
    const stop = away ? this.firstOnScreen() : this.tabStop();
    if (stop >= 0) {
      this.setFocus(stop, { scroll: !inSight, domFocus: true });
      return;
    }
    this.firstTakesFocus = this.loading || !this.source;
    this.scroller?.focus();
  }

  /**
   * Focus starts on `id`, now or as its page arrives: the grid was opened by a press on it. A
   * grid that already shows it stays at its top.
   */
  startAt(id: Id): void {
    const idx = this.rows.indexOf(id);
    if (idx < 0) {
      if (this.loading) this.refocus = { id, scroll: "unseen", domFocus: true, quiet: true };
      return;
    }
    this.quietFocus = true;
    this.setFocus(idx, { scroll: !this.seen(idx), domFocus: true });
  }

  /** Enough of a card is in view to know it by. */
  private seen(idx: number): boolean {
    const y = this.layout.rects[idx * 4 + 1] as number;
    const h = this.layout.rects[idx * 4 + 3] as number;
    const least = Math.min(80, h / 2);
    return y + h - least > this.viewTop && y + least < this.viewTop + this.viewportH;
  }

  /** Loading ended without the item focused before the query: focus stays on the grid. */
  private dropRefocus(): void {
    if (!this.refocus) return;
    this.refocus = null;
    this.callbacks.onFocusChange?.(null);
  }

  /** A record batch failed: ask again for whatever is mounted then. */
  private retryRecords(): void {
    if (this.retryTimer) return;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = 0;
      this.records?.request(this.visible.map((i) => this.rows.idAt(i)));
    }, RECORD_RETRY_MS);
  }

  /**
   * Replaces the rows of the current query in place (items added, removed or reordered by a
   * change), without starting the query again. A grid at its top stays at its top, so new
   * saves show; otherwise the focused card on screen, or the first card in view, keeps its place.
   * Selection and focus follow their ids, and mounted cards that survive glide to their new
   * place with the relayout spring. A no-op while pages are loading.
   *
   * `reordered`: the same items in another order. The focused card on screen keeps its place and
   * the rest is arranged round it; without one the grid shows the top of the new order. Cards on
   * screen before and after glide to their places, those that go fade where they stand, and those
   * that come settle in from a little way off, on the side they come from.
   *
   * `others` says which new rows came by themselves, not by the person's own hand. Those that belong
   * above a view that is scrolled wait (`letIn`): one more row there sends most cards under it to
   * another column, though the first keeps its place.
   *
   * A stack that comes apart sends its cards out from where it lies, and cards that become one gather
   * where it will be.
   */
  replaceRows(
    given: readonly LayoutRow<Id>[],
    of = itemsIn(given),
    reordered = false,
    others?: (id: Id) => boolean,
    turn?: Turn,
  ): boolean {
    if (!this.source || this.loading || performance.now() < this.waveUntil) return false;
    const above = others && !reordered && !turn ? this.arrivedAbove(given, others) : null;
    this.waitsAbove = above && { rows: given, total: of };
    const rows = above ? given.filter((row) => !above.has(row[0])) : given;
    const total = of - (above ? itemsIn(given) - itemsIn(rows) : 0);
    if (!turn && total === this.total && this.sameShapes(rows)) {
      // Only colors changed (a picture was read): nothing moves, nor stops what is moving.
      this.rows.clear();
      this.rows.append(rows);
      this.emit();
      this.callbacks.onLoaded?.();
      return true;
    }
    // Cards still coming in are in their places before the rest changes round them.
    this.endEntrance();
    const animate = this.animates;
    const oldViewTop = this.viewTop;
    const old = this.layout;
    const idAt = (i: number) => this.rows.idAt(i);

    // 1. Where each mounted card is now (screen-relative), by id.
    const fromById = new Map<Id, Rect>();
    const covered: Id[] = [];
    if (animate) {
      for (const idx of this.visible) {
        const r = this.visualRect(idx);
        const at = { x: r.x, y: r.y - oldViewTop, w: r.w, h: r.h };
        for (const id of this.rows.idsAt(idx)) {
          fromById.set(id, at);
          if (id !== idAt(idx)) covered.push(id);
        }
      }
    }
    // 2. Anchor: none at the top of the grid, so it stays at its top and new saves show there
    // (lane GS1). Otherwise the focused card if on screen, else the first card in view that
    // stays: what the person is looking at does not move, and new saves wait above.
    const next = new Map<Id, number>();
    for (const [i, row] of rows.entries()) {
      next.set(row[0], i);
      for (const [id] of row[6] ?? []) next.set(id, i);
    }
    const focusId = this.focusIdx >= 0 && this.focusIdx < old.count ? idAt(this.focusIdx) : null;
    const onFocus =
      focusId !== null && next.has(focusId) && this.inView(old, oldViewTop, this.focusIdx);
    let anchor: Anchor<Id> | null = null;
    if (turn) this.held = null;
    else if (reordered) {
      this.held = null;
      if (onFocus) anchor = this.anchorAt(old, oldViewTop, this.focusIdx);
    } else if (this.scrollTop > 0) {
      // How far most of the cards here went in the order: one that a change sent elsewhere in it
      // does not take the view along.
      const moved = (i: number) => (next.get(idAt(i)) ?? Number.NaN) - i;
      const all = this.visible.map(moved).filter((n) => !Number.isNaN(n));
      const usual = all.sort((a, b) => a - b)[all.length >> 1] ?? 0;
      anchor = onFocus
        ? this.anchorAt(old, oldViewTop, this.focusIdx)
        : this.anchorIn(old, oldViewTop, (i) => Math.abs(moved(i) - usual) <= old.cols);
    }
    const active = typeof document === "undefined" ? null : document.activeElement;
    const domFocus = !!this.scroller && active !== this.scroller && this.scroller.contains(active);
    const oldFocusIdx = this.focusIdx;
    const began = this.sel.anchor;
    const rangeId = began >= 0 && began < this.rows.count ? idAt(began) : null;
    this.cancelFlights();
    // Select all covers the items that were there: items another client adds meanwhile are not
    // selected, so a Delete never takes something the person has not seen.
    const newcomers: Id[] = [];
    if (this.sel.selection.all) {
      for (const id of next.keys()) if (this.rows.indexOf(id) < 0) newcomers.push(id);
    }

    // 3. New rows and layout.
    const was = new Map<Id, number>();
    if (reordered && animate) for (const [i, row] of this.rows.rows.entries()) was.set(row[0], i);
    this.rows.clear();
    this.rows.append(rows);
    const totalBefore = this.total;
    this.total = Math.max(total, this.rows.items);
    if (turn) this.opts.paddingTop = turn.paddingTop;
    this.layout = computeLayout(
      this.rows.rows,
      this.opts.columns,
      this.opts.gap,
      this.width,
      this.plain,
    );
    this.mapping = scrollMapping(this.docHeight(), this.viewportH, this.opts.maxScrollHeight);
    if (turn) this.scrollTop = turn.scrollTop;
    else if (reordered && !anchor) this.scrollTop = 0;
    this.holdPlace(anchor);
    // The focus says for itself which card the next change holds.
    if (onFocus) this.held = null;

    // 4. Selection, where a range began and focus follow ids; a removed focus moves to the item
    // now in its place.
    const sel = this.sel.selection;
    let retained = sel.retain((id) => next.has(id));
    if (newcomers.length > 0) retained = retained.exclude(newcomers);
    // Select all is not a list of ids, so it does not change as its items leave. How many it holds
    // does, which is told; and once none is left nothing is selected.
    if (sel.all && retained.isEmpty(this.total)) retained = Selection.none();
    if (retained !== sel) this.setSel({ selection: retained, anchor: -1 });
    else {
      if (rangeId !== null) this.sel = { selection: sel, anchor: this.rows.indexOf(rangeId) };
      if (sel.all && this.total !== totalBefore) this.callbacks.onSelectionChange?.(sel);
    }
    let focus = focusId === null ? -1 : this.rows.indexOf(focusId);
    if (focus < 0 && oldFocusIdx >= 0 && this.rows.count > 0) {
      focus = Math.min(oldFocusIdx, this.rows.count - 1);
    }
    this.focusIdx = focus;
    if (focus >= 0 ? idAt(focus) !== focusId : focusId !== null) {
      this.callbacks.onFocusChange?.(focus >= 0 ? idAt(focus) : null);
    }
    if (domFocus) {
      if (focus >= 0) this.pendingFocus = focus;
      else this.focusScroller = true;
    }
    if (this.hiddenId !== null && !next.has(this.hiddenId)) this.hiddenId = null;
    for (const id of this.imageLoaded) if (!next.has(id)) this.imageLoaded.delete(id);
    for (const id of this.imageFailed.keys()) if (!next.has(id)) this.imageFailed.delete(id);

    // 5. Survivors fly from where they were; newcomers fade in.
    const from = new Map<number, Rect>();
    for (const [id, r] of fromById) {
      const i = this.rows.indexOf(id);
      // A stack comes from where the picture on it was.
      if (i >= 0 && (idAt(i) === id || !from.has(i))) from.set(i, r);
    }
    clearTimeout(this.transientTimer);
    const wave = animate && !reordered && !turn && this.newInView(fromById, WAVE_FROM);
    this.transientPins = new Set(reordered || wave ? from.keys() : []);
    // Before the new cards are drawn: their pictures come whole, with no fade of their own (moves.css).
    if (wave && this.scroller) this.scroller.dataset.wave = "";
    const cameFromBelow = (idx: number) => (was.get(idAt(idx)) ?? 0) > idx;
    const under = new Set(covered.map((id) => this.rows.indexOf(id)));
    this.pendingRelayout = animate
      ? { from, wave, under, ...(reordered ? { cameFromBelow } : {}) }
      : null;
    this.callbacks.onProgress?.(this.rows.items, this.total);
    const source = this.source;
    this.updateWindow(true);
    if (this.source === source) this.callbacks.onLoaded?.();
    return true;
  }

  /**
   * The same query in another form, or a part of it, as the inside of a stack is: a place to go to and
   * come back from. The cards that are in both glide, and the rest is there or gone at once.
   */
  turnTo(rows: readonly LayoutRow<Id>[], total: number, turn: Turn): boolean {
    return this.replaceRows(rows, total, false, undefined, turn);
  }

  /** The new rows that belong above the last card in view, null when there is none or no scroll. */
  private arrivedAbove(
    rows: readonly LayoutRow<Id>[],
    others: (id: Id) => boolean,
  ): ReadonlySet<Id> | null {
    if (this.scrollTop <= 0) return null;
    const seen = new Set<Id>();
    for (const i of this.visible)
      if (this.inView(this.layout, this.viewTop, i))
        for (const id of this.rows.idsAt(i)) seen.add(id);
    const last = rows.findLastIndex((row) => seen.has(row[0]));
    const above = new Set<Id>();
    const isNew = ([id]: LayoutRow<Id>) => this.rows.indexOf(id) < 0 && others(id);
    for (const row of rows.slice(0, last + 1))
      if (row[6]?.every(isNew) ?? isNew(row)) above.add(row[0]);
    return above.size > 0 ? above : null;
  }

  /**
   * What waits above the view comes in. Nothing acts on rows that nobody can see: the top of the
   * grid, Select All, the keys on their way up and a save that is to be shown let them in first.
   */
  letIn(): void {
    const waits = this.waitsAbove;
    if (waits && !this.replaceRows(waits.rows, waits.total)) this.waitsAbove = waits;
  }
  private waitsAbove: { rows: readonly LayoutRow<Id>[]; total: number } | null = null;
  /** How many wait above the view. */
  get waiting(): number {
    return this.waitsAbove ? this.waitsAbove.total - this.total : 0;
  }

  /**
   * Some rows of the current query as they are now, each still in its place: their pictures were
   * read. Colors cost those rows and move nothing; a size lays the grid out again, as
   * `replaceRows` does. A no-op while pages are loading.
   */
  changeRows(changed: readonly LayoutRow<Id>[]): boolean {
    if (!this.source || this.loading) return false;
    const { rows } = this.rows;
    const at = changed
      .map((row) => [this.rows.indexOf(row[0]), row] as const)
      .filter(([idx, row]) => idx >= 0 && this.rows.idAt(idx) === row[0]);
    if (at.every(([idx, row]) => sameShape(rows[idx] as LayoutRow<Id>, row))) {
      for (const [idx, row] of at) rows[idx] = row;
      const shown = new Set(this.visible);
      if (at.some(([idx]) => shown.has(idx))) this.emit();
      return true;
    }
    const next = [...rows];
    for (const [idx, row] of at) next[idx] = row;
    const waits = this.waitsAbove;
    const done = this.replaceRows(next, this.total);
    this.waitsAbove = waits;
    return done;
  }

  /** The rows are the ones laid out, in their order and at their sizes. */
  private sameShapes(rows: readonly LayoutRow<Id>[]): boolean {
    return (
      rows.length === this.rows.count &&
      rows.every((row, i) => sameShape(this.rows.rows[i] as LayoutRow<Id>, row))
    );
  }

  /** Drops cached records (or all of them) so they are fetched again: they changed in the core. */
  invalidateRecords(ids: Iterable<Id> | "all"): void {
    if (!this.records) return;
    this.records.invalidate(ids);
    this.records.request(this.visible.map((i) => this.rows.idAt(i)));
  }

  /** Undefined also for a card that stands there still while its rows are gone, as another query begins. */
  record(idx: number): R | undefined {
    return idx < this.rows.count ? this.records?.get(this.rows.idAt(idx)) : undefined;
  }

  // ------------------------------------------------------------ geometry

  /** Height of the scrolled document, estimated until every page has arrived. */
  docHeight(): number {
    const laid = contentHeight(this.layout);
    const rows = this.total - (this.rows.items - this.rows.count);
    return estimatedHeight(laid, this.layout.count, rows) + this.padTop + this.opts.padding;
  }

  private refreshMapping(): void {
    const old = this.mapping;
    this.mapping = scrollMapping(this.docHeight(), this.viewportH, this.opts.maxScrollHeight);
    if (this.mapping.ratio === old.ratio || this.scrollTop === 0) {
      this.placeFromScroll(this.scrollTop);
      return;
    }
    // A new ratio (estimate converging, resize) would move the content under a
    // fixed scrollTop: keep the content still and move the scrollbar instead.
    const top = clamp(
      Math.round(toScroll(this.mapping, toContent(old, this.scrollTop))),
      0,
      this.maxScrollTop(),
    );
    this.placeFromScroll(top);
    this.lastScroll = { t: performance.now(), top };
    this.pendingScroll = this.scroller ? top : null;
  }

  private maxScrollTop(): number {
    return Math.max(0, this.mapping.spacer - this.viewportH);
  }

  /** Derives the content position and card layer placement from a scrollTop. */
  private placeFromScroll(top: number): boolean {
    this.scrollTop = top;
    this.viewTop = toContent(this.mapping, top) - this.padTop;
    const { base, offset } = layerPlacement(this.mapping, top);
    const baseChanged = base !== this.layerBase;
    this.layerBase = base;
    if (offset !== this.layerOffset) {
      this.layerOffset = offset;
      // Scaled mode only: one compositor write per scroll; cards stay put inside the layer.
      if (this.layer) this.layer.style.transform = offset ? `translateY(${offset}px)` : "";
    }
    if (baseChanged) this.cancelFlights();
    return baseChanged;
  }

  /** Card position inside the layer for a layout rect. */
  domX(x: number): number {
    return x + this.opts.padding;
  }

  domY(y: number): number {
    return y + this.padTop - this.layerBase;
  }

  /**
   * Card y inside the layer. In scaled mode a pinned card far from the window
   * (focus, morph source) is parked just outside the mounted band: at its true
   * place it would stretch the scroller past the capped spacer.
   */
  cardY(idx: number): number {
    const r = idx * 4;
    let y = this.layout.rects[r + 1] as number;
    if (this.mapping.ratio !== 1) {
      const band = this.opts.overscanPx;
      const h = this.layout.rects[r + 3] as number;
      y = clamp(y, this.viewTop - band - h, this.viewTop + this.viewportH + band);
    }
    return this.domY(y);
  }

  /** The lasso as drawn: in scaled mode clipped to the mounted band, for the same reason. */
  lassoBox(): Rect | null {
    const l = this.lasso;
    if (!l || this.mapping.ratio === 1) return l;
    const band = this.opts.overscanPx;
    const y0 = Math.max(l.y, this.viewTop - band);
    const y1 = Math.min(l.y + l.h, this.viewTop + this.viewportH + band);
    return { x: l.x, y: y0, w: l.w, h: Math.max(0, y1 - y0) };
  }

  /** Its own place, in layout coordinates. */
  private placeOf(idx: number): Rect {
    const [x, y, w, h] = this.layout.rects.slice(idx * 4, idx * 4 + 4) as unknown as number[];
    return { x: x as number, y: y as number, w: w as number, h: h as number };
  }

  /** Current visual rect in layout coordinates, following any relayout in flight. */
  visualRect(idx: number): Rect {
    const f = this.flights.get(idx);
    if (!f) return this.placeOf(idx);
    const t = typeof f.anim.currentTime === "number" ? f.anim.currentTime : 0;
    const p = f.ease.at(t - f.delay);
    return {
      x: lerp(f.from.x, f.to.x, p),
      y: lerp(f.from.y, f.to.y, p),
      w: lerp(f.from.w, f.to.w, p),
      h: lerp(f.from.h, f.to.h, p),
    };
  }

  /** Viewport (client) rectangle of an item from the model, or null if unknown. */
  viewportRect(idx: number): Rect | null {
    if (idx < 0 || idx >= this.layout.count) return null;
    const v = this.visualRect(idx);
    return {
      x: this.box.left + this.opts.padding + v.x,
      y: this.box.top + v.y - this.viewTop,
      w: v.w,
      h: v.h,
    };
  }

  /** Client point to layout coordinates. */
  toLayout(clientX: number, clientY: number): { x: number; y: number } {
    return {
      x: clientX - this.box.left - this.opts.padding,
      y: clientY - this.box.top + this.viewTop,
    };
  }

  // ----------------------------------------------------------- windowing

  onScroll(): void {
    if (!this.scroller) return;
    this.handleScroll(this.scroller.scrollTop);
  }

  handleScroll(top: number, now = performance.now()): void {
    const v = scrollSpeed(this.lastScroll.top, this.lastScroll.t, top, now);
    this.lastScroll = { t: now, top };
    if (top <= 0 && this.waitsAbove) {
      this.placeFromScroll(0);
      this.letIn();
    }
    const wasFast = this.fast;
    this.fast = v > this.opts.fastScrollPxPerMs;
    clearTimeout(this.settleTimer);
    if (this.fast) {
      this.settleTimer = window.setTimeout(() => {
        this.fast = false;
        this.emit();
      }, this.opts.settleMs);
    }
    const baseChanged = this.placeFromScroll(top);
    this.updateWindow(baseChanged || wasFast !== this.fast);
  }

  private pinnedIndices(): number[] {
    const out: number[] = [];
    for (const id of this.pins.keys()) out.push(this.rows.indexOf(id));
    for (const i of this.transientPins) out.push(i);
    if (this.focusIdx >= 0) out.push(this.focusIdx);
    return out;
  }

  updateWindow(force = false): void {
    if (this.wantRest && this.nearsEnd()) this.wantRest();
    const next = visibleIndices(
      this.layout,
      this.viewTop,
      this.viewportH,
      this.opts.overscanPx,
      this.pinnedIndices(),
    ).filter((i) => i < this.layout.count);
    if (!force && sameIndices(next, this.visible)) return;
    this.visible = next;
    this.records?.request(next.flatMap((i) => this.rows.idsAt(i).slice(0, STACK_SHOWS)));
    this.emit();
  }

  /** Images are requested only while not scrolling fast. */
  get imagesAllowed(): boolean {
    return !this.fast;
  }

  markLoaded(id: Id): void {
    const seen = this.imageLoaded;
    seen.delete(id);
    seen.add(id);
    if (seen.size > IMAGE_MEMORY) {
      // A Set iterates in insertion order: the first id is the one loaded longest ago.
      for (const old of seen) {
        seen.delete(old);
        break;
      }
    }
  }

  /** The image at `src` failed to load: the card redraws with its words (when it has some). */
  markFailed(id: Id, src: string): void {
    const failed = this.imageFailed;
    if (failed.get(id) === src) return;
    failed.delete(id);
    failed.set(id, src);
    if (failed.size > IMAGE_MEMORY) {
      for (const old of failed.keys()) {
        failed.delete(old);
        break;
      }
    }
    this.emit();
    this.callbacks.onImageFailed?.(id);
  }

  /** Scrolls so that layout y range [y, y + h] is in view. Writes, never reads. */
  scrollToRange(y: number, h: number, align: "nearest" | "center" = "nearest"): void {
    const vt = this.viewTop;
    const pad = this.opts.padding;
    const padTop = this.padTop;
    let top = vt;
    if (align === "center") top = y + h / 2 - this.viewportH / 2;
    else if (y < vt + padTop) top = y - padTop;
    else if (y + h > vt + this.viewportH - pad) top = y + h - this.viewportH + pad;
    if (top === vt) return;
    const s = clamp(Math.round(toScroll(this.mapping, top + padTop)), 0, this.maxScrollTop());
    this.writeScroll(s);
  }

  scrollToIndex(idx: number, align: "nearest" | "center" = "nearest"): void {
    if (idx < 0 || idx >= this.layout.count) return;
    // A card still coming in may be far below its place: what matters is where it will be.
    const r = this.enteringTimer ? this.placeOf(idx) : this.visualRect(idx);
    this.scrollToRange(r.y, r.h, align);
  }

  /** Scrolls so that a card's middle stands `y` under the viewport's top, as near as the ends let it. */
  bringTo(idx: number, y: number): void {
    if (idx < 0 || idx >= this.layout.count) return;
    const r = this.placeOf(idx);
    const to = Math.round(toScroll(this.mapping, r.y + r.h / 2 - y + this.padTop));
    const top = clamp(to, 0, this.maxScrollTop());
    // Not a fling past what lies between, which would hold the pictures back.
    this.lastScroll = { t: performance.now(), top };
    this.writeScroll(top);
  }

  /** Relative scroll (lasso autoscroll). Returns the applied delta in scroll px. */
  scrollBy(dy: number): number {
    const s = clamp(this.scrollTop + dy, 0, this.maxScrollTop());
    const d = s - this.scrollTop;
    if (d !== 0) this.writeScroll(s);
    return d;
  }

  private writeScroll(s: number): void {
    // A grid whose cards are coming in cannot scroll: they are in their places first.
    this.endEntrance();
    if (this.scroller) this.scroller.scrollTop = s;
    // Do not read back: use the value we wrote (it is already clamped).
    this.handleScroll(s);
  }

  // ------------------------------------------------------------- relayout

  /** `force` lays out again at an unchanged count (the plain rule changed). */
  setColumns(cols: number, force = false): void {
    const n = this.countOf(cols);
    if (!force && n === this.opts.columns && n === this.layout.cols) return;
    this.relayout(n, this.animates);
  }

  private countOf(cols: number): number {
    return clamp(Math.round(cols), MIN_COLUMNS, MAX_GRID_COLUMNS);
  }

  private get animates(): boolean {
    return !this.opts.reducedMotion && !this.covered && this.scroller !== null;
  }

  /**
   * Cards with no picture to keep (lane CD1): `height` px for an item without a natural size and
   * for each one `missing` names, or 0 for the ratio rule alone; `text` gives the height of a card
   * of text (`PlainRule`). Returns whether the rule changed; the caller lays out again
   * (`setColumns(n, true)`), so a change of size and count is one move.
   */
  setPlain(
    height: number,
    missing: ((id: Id) => boolean) | null,
    text: ((amount: number, colWidth: number) => number) | null = null,
    page: PageRule | null = null,
  ): boolean {
    const h = height > 0 && Number.isFinite(height) ? Math.round(height) : 0;
    const was = this.plain;
    const same =
      h === 0
        ? was === null
        : was?.height === h &&
          (was.of ?? null) === missing &&
          (was.text ?? null) === text &&
          (was.page ?? null) === page;
    if (same) return false;
    this.plain =
      h > 0
        ? { height: h, of: missing ?? undefined, text: text ?? undefined, page: page ?? undefined }
        : null;
    return true;
  }

  /**
   * Recomputes every rectangle for a column count, keeps a grid at its top at its top and
   * otherwise the first card in view at the same screen position, and animates only the
   * mounted cards (FLIP). No DOM
   * reads: in-flight positions come from the flight records.
   */
  relayout(cols: number, animate: boolean, moved = { x: 0, y: 0 }): void {
    const t0 = performance.now();
    const old = this.layout;
    const oldViewTop = this.viewTop;

    // 1. Where each mounted card is now, relative to the viewport top.
    const from = new Map<number, Rect>();
    if (animate) {
      for (const idx of this.visible) {
        const r = this.visualRect(idx);
        from.set(idx, { x: r.x + moved.x, y: r.y + moved.y - oldViewTop, w: r.w, h: r.h });
      }
    }
    this.cancelFlights();

    // 2. Anchor (lane GS1): none at the top of the grid, so it stays at its top. Otherwise the
    // card first in view stays first in view, at the same place, as Photos keeps its place when
    // its grid zooms. Not the focused card: one left focused by an earlier step pulled a grid at
    // its top down to wherever that card went.
    // A person who changes the card size looks at what is in view now, whatever was held before;
    // the same columns laid out again belong to the new saves that asked for it.
    const resized = cols !== old.cols;
    if (resized) this.held = null;
    const anchor = this.scrollTop > 0 ? this.anchorIn(old, oldViewTop) : null;

    // 3. New layout (about 1 ms for 50k), new scroll position from the anchor.
    this.opts.columns = cols;
    this.layout = computeLayout(
      this.rows.rows,
      cols,
      this.opts.gap,
      Math.max(1, this.width),
      this.plain,
    );
    this.mapping = scrollMapping(this.docHeight(), this.viewportH, this.opts.maxScrollHeight);
    this.holdPlace(anchor);
    if (resized) this.held = null;

    // 4. Leavers stay mounted while they fly to their new (off-screen) place.
    clearTimeout(this.transientTimer);
    this.transientPins = new Set(from.keys());
    this.pendingRelayout = animate ? { from } : null;
    this.updateWindow(true);
    this.lastRelayoutMs = performance.now() - t0;
  }

  private anchorAt(L: Layout, top: number, i: number): Anchor<Id> {
    return { id: this.rows.idAt(i), offset: (L.rects[i * 4 + 1] as number) - top };
  }

  /**
   * The card a change holds in place: the one the last change held, else the first in view. The
   * new layout may bring a card that comes earlier in the order into view above the held one. Taking
   * that one next would let go of the first, and a run of new saves would carry it away.
   */
  private anchorIn(L: Layout, top: number, keep: (i: number) => boolean = () => true) {
    const held = this.held;
    if (held && held.layout === L && Math.abs(held.top - this.scrollTop) < 1) {
      const i = this.rows.indexOf(held.id);
      if (i >= 0 && keep(i) && this.inView(L, top, i)) return held;
    }
    const first = this.firstInView(L, top, keep);
    return first < 0 ? null : this.anchorAt(L, top, first);
  }

  /** Scrolls the new layout so that `anchor` is where it was; with none the scroll stays. */
  private holdPlace(anchor: Anchor<Id> | null): void {
    const i = anchor === null ? -1 : this.rows.indexOf(anchor.id);
    const y = i < 0 ? 0 : (this.layout.rects[i * 4 + 1] as number);
    const wanted =
      anchor === null || i < 0
        ? this.scrollTop
        : Math.round(toScroll(this.mapping, y - anchor.offset + this.padTop));
    const top = clamp(wanted, 0, this.maxScrollTop());
    this.placeFromScroll(top);
    this.lastScroll = { t: performance.now(), top };
    this.pendingScroll = this.scroller ? top : null;
    // At an end of the grid the card stops short of its place, and is held where it is.
    this.held =
      anchor === null || i < 0
        ? null
        : {
            id: anchor.id,
            offset: top === wanted ? anchor.offset : y - this.viewTop,
            layout: this.layout,
            top,
          };
  }

  /** Whether `most` cards or more are in view that `had` does not have. */
  private newInView(had: ReadonlyMap<Id, Rect>, most: number): boolean {
    let found = 0;
    for (let i = 0; i < this.layout.count && found < most; i++) {
      if (this.inView(this.layout, this.viewTop, i) && !had.has(this.rows.idAt(i))) found++;
    }
    return found >= most;
  }

  /** Whether card `i` of layout `L` overlaps the viewport whose top is at layout y `top`. */
  private inView(L: Layout, top: number, i: number): boolean {
    const y = L.rects[i * 4 + 1] as number;
    return y + (L.rects[i * 4 + 3] as number) > top && y < top + this.viewportH;
  }

  /**
   * The first card in view in reading order (the lowest index on screen) that `keep` accepts, or
   * -1. Every card after it in the order lays out after it, so holding it holds the rest of what
   * was in view below it. Reads `visible`, which still indexes `L`.
   */
  private firstInView(L: Layout, top: number, keep: (i: number) => boolean = () => true): number {
    let first = -1;
    for (const i of this.visible) {
      if (i >= L.count || (first >= 0 && i >= first)) continue;
      if (this.inView(L, top, i) && keep(i)) first = i;
    }
    return first;
  }

  /**
   * The mounted cards come to their places from where something else showed them: `from` gives a
   * card's rectangle in the window, and a card it names none for fades in where it is. With reduced
   * motion every card fades in.
   */
  enter(from: ReadonlyMap<Id, Rect>, entrance: Entrance): void {
    if (!this.scroller) return;
    this.measureBox();
    this.cancelFlights();
    this.cancelFades();
    const places = new Map<number, Rect>();
    if (!this.opts.reducedMotion) {
      for (const idx of this.visible) {
        const r = from.get(this.rows.idAt(idx));
        if (!r) continue;
        const x = r.x - this.box.left - this.opts.padding;
        places.set(idx, { x, y: r.y - this.box.top, w: r.w, h: r.h });
      }
    }
    // Cards from outside the grid's box are not cut at its edge as they come. A grid that shows its
    // scroll bar loses it meanwhile: the margin keeps the width the cards are laid out for.
    // Nor can it scroll: a wheel ends the entrance.
    const el = this.scroller;
    if (places.size > 0 && this.scrollTop === 0) {
      el.style.marginInlineEnd = `${el.offsetWidth - el.clientWidth}px`;
      el.dataset.entering = "";
      el.addEventListener("wheel", this.endEntrance, { passive: true });
    }
    const { duration } = springEasing(entrance.spring);
    clearTimeout(this.enteringTimer);
    this.enteringTimer = window.setTimeout(
      () => this.endEntrance(),
      (entrance.delay ?? 0) + duration + 50, // the timer starts a frame before they do
    );
    if (entrance.whole) this.waveUntil = performance.now() + (entrance.delay ?? 0) + duration;
    this.pendingRelayout = { from: places, entrance };
    this.emit();
  }

  /** Cards still coming in are at once in their places. */
  endEntrance = (): void => {
    if (!this.enteringTimer) return;
    clearTimeout(this.enteringTimer);
    this.enteringTimer = 0;
    this.waveUntil = 0;
    this.cancelFlights();
    this.cancelFades();
    if (!this.scroller) return;
    this.scroller.removeEventListener("wheel", this.endEntrance);
    this.scroller.style.marginInlineEnd = "";
    delete this.scroller.dataset.entering;
  };

  private cancelFades(): void {
    for (const fade of this.fades) fade.cancel();
    this.fades = [];
  }

  private cancelFlights(): void {
    for (const f of this.flights.values()) f.anim.cancel();
    this.flights.clear();
  }

  /**
   * Called by the view after it commits a render, before paint. Applies the
   * pending scroll position, starts relayout animations and moves DOM focus.
   * Writes only.
   */
  afterCommit(): void {
    if (this.pendingScroll !== null && this.scroller) {
      // The spacer height changed in this commit, so the write is not clamped.
      this.scroller.scrollTop = this.pendingScroll;
    }
    this.pendingScroll = null;
    const pending = this.pendingRelayout;
    this.pendingRelayout = null;
    if (pending) this.startRelayoutFlights(pending);
    if (this.pendingFocus >= 0) {
      const quiet = this.quietFocus ? { focusVisible: false } : {};
      this.els.get(this.pendingFocus)?.focus({ preventScroll: true, ...quiet });
      this.pendingFocus = -1;
      this.quietFocus = false;
    }
    if (this.focusScroller) {
      this.focusScroller = false;
      this.scroller?.focus({ preventScroll: true });
    }
  }

  private startRelayoutFlights(p: PendingRelayout): void {
    const { spring = SPRING_RELAYOUT, delay = 0, fade = false } = p.entrance ?? {};
    const ease = springEasing(spring);
    const L = this.layout;
    this.fades = [];
    let longest = 0;
    const onScreen = (r: Rect) => r.y + r.h > 0 && r.y < this.viewportH;
    /** When the wave has come down to a card at `y` of the viewport. */
    const waveAt = (y: number) =>
      (clamp(y, 0, this.viewportH) / Math.max(1, this.viewportH)) * WAVE_MS;
    for (const idx of this.visible) {
      const el = this.els.get(idx);
      if (!el) continue;
      const r = idx * 4;
      const to: Rect = {
        x: L.rects[r] as number,
        y: L.rects[r + 1] as number,
        w: L.rects[r + 2] as number,
        h: L.rects[r + 3] as number,
      };
      let f = p.from.get(idx);
      if (p.cameFromBelow) {
        const was = f !== undefined && onScreen(f);
        const is = onScreen({ ...to, y: to.y - this.viewTop });
        if (f && was && !is) {
          const at = `translate(${this.domX(f.x)}px, ${this.domY(f.y + this.viewTop)}px) scale(${f.w / to.w}, ${f.h / to.h})`;
          el.animate(
            [
              { transform: at, opacity: 1 },
              { transform: at, opacity: 0 },
            ],
            // Once it ends the card is at its own place, off screen.
            { duration: LEAVE_MS, easing: "ease-out" },
          );
          longest = Math.max(longest, LEAVE_MS);
        }
        if (!is) continue;
        if (!was) {
          const off = p.cameFromBelow(idx) ? SETTLE_FROM : -SETTLE_FROM;
          f = { ...to, y: to.y - this.viewTop + off };
          el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
        }
      }
      if (f && p.wave && !onScreen({ ...to, y: to.y - this.viewTop })) {
        // Its new place is far down: it stands under what comes until that covers it, and goes.
        if (!onScreen(f)) continue;
        const at = `translate(${this.domX(f.x)}px, ${this.domY(f.y + this.viewTop)}px) scale(${f.w / to.w}, ${f.h / to.h})`;
        const wait = waveAt(f.y + f.h) + WAVE_IN_MS / 2;
        el.animate(
          [
            { transform: at, zIndex: -1, opacity: 1, offset: 0 },
            { transform: at, zIndex: -1, opacity: 1, offset: wait / (wait + WAVE_LEAVE_MS) },
            { transform: at, zIndex: -1, opacity: 0, offset: 1 },
          ],
          { duration: wait + WAVE_LEAVE_MS, easing: "linear" },
        );
        longest = Math.max(longest, wait + WAVE_LEAVE_MS);
        continue;
      }
      if (!f && p.wave) {
        const wait = waveAt(to.y - this.viewTop);
        const x = this.domX(to.x);
        const at = this.domY(to.y);
        const shown = el.animate(
          [
            { opacity: 0, transform: `translate(${x}px, ${at + WAVE_RISE}px)` },
            // Whole almost at once: two pictures are never seen through each other.
            { opacity: 1, offset: 0.08 },
            { opacity: 1, transform: `translate(${x}px, ${at}px)` },
          ],
          {
            duration: WAVE_IN_MS,
            easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
            delay: wait,
            fill: "backwards",
          },
        );
        this.fades.push(shown);
        longest = Math.max(longest, wait + WAVE_IN_MS);
        continue;
      }
      if (!f || fade) {
        const duration = this.opts.reducedMotion ? 120 : 200; // --sq-dur-reduced
        const shown = el.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration,
          easing: "ease-out",
        });
        this.fades.push(shown);
      }
      if (!f) continue;
      const from: Rect = { x: f.x, y: f.y + this.viewTop, w: f.w, h: f.h };
      if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) continue;
      const depth = p.under?.has(idx) ? { zIndex: -1 } : {};
      const anim = el.animate(
        [
          {
            transform: `translate(${this.domX(from.x)}px, ${this.domY(from.y)}px) scale(${from.w / to.w}, ${from.h / to.h})`,
            ...depth,
          },
          { transform: `translate(${this.domX(to.x)}px, ${this.domY(to.y)}px)`, ...depth },
        ],
        { duration: ease.duration, easing: ease.easing, delay, fill: "backwards" },
      );
      const flight: Flight = { from, to, ease, delay, anim };
      this.flights.set(idx, flight);
      anim.finished.then(
        () => {
          if (this.flights.get(idx) === flight) this.flights.delete(idx);
        },
        () => {},
      );
      longest = Math.max(longest, delay + ease.duration);
    }
    if (p.wave) this.waveUntil = performance.now() + longest;
    const pins = this.transientPins;
    this.transientTimer = window.setTimeout(() => {
      if (this.transientPins !== pins) return;
      if (this.scroller) delete this.scroller.dataset.wave;
      this.transientPins = new Set();
      this.updateWindow();
    }, longest + 32);
  }

  /** Rows that change during a wave wait for its end: it comes once, whole. So does an entrance that asks for it. */
  private waveUntil = 0;

  /** True while any relayout card is in flight. */
  get animating(): boolean {
    return this.flights.size > 0;
  }

  // -------------------------------------------------- selection and focus

  private setSel(next: SelectionState<Id>): void {
    if (next === this.sel) return;
    this.sel = next;
    this.callbacks.onSelectionChange?.(next.selection);
  }

  get selection(): Selection<Id> {
    return this.sel.selection;
  }

  setSelection(selection: Selection<Id>, anchor = this.sel.anchor): void {
    this.setSel({ selection, anchor });
    this.emit();
  }

  selectAll(): void {
    this.letIn();
    this.wantRest?.();
    this.setSelection(Selection.everything());
  }

  clearSelection(): void {
    this.setSelection(Selection.none(), -1);
  }

  /** Pointer click on a card. */
  click(idx: number, mods: Modifiers): void {
    this.setSel(clickSelect(this.sel, idx, (i) => this.rows.idsAt(i), mods));
    this.setFocus(idx, { scroll: false, domFocus: true });
  }

  /** Moves focus; the focused card is pinned so it is never unmounted. */
  setFocus(idx: number, o: { scroll?: boolean; domFocus?: boolean } = {}): void {
    if (idx >= 0) this.refocus = null;
    const prev = this.focusIdx;
    this.focusIdx = idx;
    if (o.domFocus && idx >= 0) this.pendingFocus = idx;
    if (prev !== idx) {
      this.callbacks.onFocusChange?.(idx >= 0 ? this.rows.idAt(idx) : null);
    }
    if (o.scroll && idx >= 0) this.scrollToIndex(idx);
    this.updateWindow(true);
  }

  /** Keyboard input. Returns true when the key was handled. */
  key(e: KeyInput): boolean {
    const cmd = commandForKey(e);
    if (!cmd) return false;
    return this.exec(cmd);
  }

  exec(cmd: GridCommand): boolean {
    switch (cmd.type) {
      case "selectAll":
        this.selectAll();
        return true;
      case "clear":
        if (this.sel.selection.isEmpty(this.rows.items)) return false;
        this.clearSelection();
        return true;
      case "open":
        if (this.focusIdx < 0) return false;
        this.callbacks.onOpen?.(this.rows.idAt(this.focusIdx));
        return true;
      case "move": {
        if (this.layout.count === 0) return false;
        const target = () =>
          moveFocus(
            this.layout,
            this.focusIdx,
            cmd.move,
            this.viewportH - this.padTop - this.opts.padding,
            this.firstOnScreen(),
          );
        let next = target();
        // On its way to the first rows: those that wait above come in before it gets there.
        if (this.waitsAbove && next >= 0 && next < 2 * this.layout.cols) {
          this.letIn();
          next = target();
        }
        if (next < 0) return false;
        if (!cmd.focusOnly) {
          this.setSel(
            keyboardSelect(this.sel, next, (i) => this.rows.idsAt(i), {
              toggle: false,
              shift: cmd.extend,
            }),
          );
        }
        this.setFocus(next, { scroll: true, domFocus: true });
        return true;
      }
    }
  }

  /** The top-left item in the viewport (reading order), or 0. */
  firstOnScreen(): number {
    let best = -1;
    let by = Number.POSITIVE_INFINITY;
    const L = this.layout;
    for (const i of this.visible) {
      const y = L.rects[i * 4 + 1] as number;
      if (y + (L.rects[i * 4 + 3] as number) <= this.viewTop) continue;
      if (y >= this.viewTop + this.viewportH) continue;
      if (y < by || (y === by && i < best)) {
        by = y;
        best = i;
      }
    }
    return Math.max(best, 0);
  }

  /** The roving tab stop: the focused card, else the first card on screen. */
  tabStop(): number {
    return this.focusIdx >= 0 ? this.focusIdx : this.visible.length ? this.firstOnScreen() : -1;
  }

  // ---------------------------------------------------------------- lasso

  /** Lasso in layout coordinates; hit testing reads the model, never the DOM. */
  setLasso(rect: Rect | null, base: Selection<Id>, additive: boolean): void {
    this.lasso = rect;
    if (rect) {
      const hits = queryRect(this.layout, rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
      this.setSel({
        selection: lassoSelect(
          base,
          hits.flatMap((i) => this.rows.idsAt(i)),
          additive,
        ),
        anchor: this.sel.anchor,
      });
    }
    this.emit();
  }

  // ------------------------------------------------------- pins and morph

  /** Keeps an item mounted whatever the scroll position. Returns the unpin function. */
  pin(id: Id): () => void {
    this.pins.set(id, (this.pins.get(id) ?? 0) + 1);
    this.updateWindow(true);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = (this.pins.get(id) ?? 1) - 1;
      if (n <= 0) this.pins.delete(id);
      else this.pins.set(id, n);
      this.updateWindow();
    };
  }

  get pinCount(): number {
    return this.pins.size;
  }

  setHidden(id: Id | null): void {
    if (this.hiddenId === id) return;
    this.hiddenId = id;
    this.emit();
  }

  dispose(): void {
    this.loadAbort?.abort(new DOMException("disposed", "AbortError"));
    this.cancelPageRetry();
    this.records?.dispose();
    this.detach();
    this.listeners.clear();
  }
}
