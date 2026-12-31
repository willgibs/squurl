// The React view of the grid. State lives in GridController; this renders the
// mounted window, wires native input to the controller, and calls
// `afterCommit()` after every commit so writes land in the same frame.
import { tileOf } from "@squurl/data";
import { modalOver } from "@squurl/ui";
import {
  type CSSProperties,
  cloneElement,
  memo,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { onResize } from "../resize.ts";
import { GridController, type GridOptions } from "./controller.ts";
import { pastViewport } from "./drop.ts";
import { cardFace, type GridWords } from "./face.ts";
import { footOf, type LayoutRow, naturalSize, type PageRule, pictureOnPage } from "./layout.ts";
import type { MorphHost } from "./morph.ts";
import { cssColor } from "./rows.ts";
import { dragSelection, type Selection } from "./selection.ts";
import type { GridSource } from "./source.ts";
import { pictureOnTile, roomOn } from "./tile.ts";
import { autoscrollVelocity } from "./window.ts";

/** A dragged item's picture, as its card shows it. */
export interface DragPicture {
  /** Undefined shows the placeholder colour only. */
  src: string | undefined;
  color: string;
  /** The natural size, for the ratio. */
  w: number;
  h: number;
}

export interface ItemDragStart<Id> {
  /** The card the drag started on. */
  id: Id;
  /** The dragged items: the selection if the card is selected, else just the card. */
  selection: Selection<Id>;
  /** Up to three pictures of the dragged items, bottom first; the pressed card's is last. */
  pictures: DragPicture[];
  /** Where the press landed on the card, as fractions of its width and height. */
  grab: { x: number; y: number };
  clientX: number;
  clientY: number;
}

/** Returned from `onItemDragStart` to follow the rest of the gesture. */
export interface ItemDragSession {
  move?(e: PointerEvent): void;
  /**
   * The pointer went `DRAG_OUT_MARGIN` past the viewport (drop.ts). A function returned takes the
   * drag out of the page: the grid releases the pointer, ends the drag as canceled, then calls it.
   */
  handOff?(e: PointerEvent): (() => void) | undefined;
  end?(e: PointerEvent, canceled: boolean): void;
}

export interface MasonryGridProps<Id, R> {
  source: GridSource<Id, R> | null;
  /** 2 to 8. Changes animate the mounted cards only. */
  columns: number;
  /**
   * What `columns` will be for the room there is now, for a grid whose count follows it: a new size
   * is then laid out once, not at the old count first.
   */
  columnsNow?: (() => number) | undefined;
  /** Thumbnail URL for a record; undefined shows the placeholder colour only. */
  imageOf(record: R): string | undefined;
  /**
   * Accessible name for a card, called once its record has loaded. Until then, or when this
   * returns "", the card is named "Item <position>". Of a stack, the record is that of the picture on
   * it, and `count` says how many items it holds.
   */
  labelOf?(record: R, id: Id, count: number): string;
  /**
   * A card's hover caption, with `captionIcon` before it (the Trash's days left): shown on hover
   * and keyboard focus, never at rest. Null or "" draws none.
   */
  captionOf?(record: R): string | null;
  captionIcon?: ReactNode;
  /**
   * A first line over the caption, with `captionLeadIcon` before it (the app that
   * moved an item to the Trash). Shown only with a caption; null or "" draws none.
   */
  captionLeadOf?(record: R): string | null;
  captionLeadIcon?: ReactNode;
  /**
   * A caption shown at rest, in the hover caption's place, which it replaces (the
   * search matched only the text read in the picture). Null draws none.
   */
  noteOf?(id: Id): GridNote | null;
  /** "12 pages" for a PDF of several: the card stands on the edges of two more, which take no room,
   * and says it on hover where it has no other caption. */
  pagesOf?(record: R): string | null;
  /** Where a save is from, said after its name to whoever hears the card instead of seeing it. */
  aboutOf?: ((record: R) => string) | undefined;
  /** What a card whose picture moves says of it, for alive.ts, which plays it (plays.ts). */
  playsOf?(record: R): string | undefined;
  /** The ids of the mounted cards, after each change and for each query: what the core is asked about. */
  onVisibleIds?(ids: readonly Id[]): void;
  /**
   * The save's file is missing: the card's picture fades and goes gray,
   * and `missingIcon` rests in a round glass mark at its bottom left. A card the host gives words
   * that always show says so in its words instead, and with `plainHeight` it is laid out plain
   *.
   */
  missingOf?: ((id: Id) => boolean) | undefined;
  missingIcon?: ReactNode;
  /**
   * The height in px of a card with no picture to keep: an item the core gives no
   * natural size (a file with no picture) and, under `missingOf`, a save whose file is missing.
   * Undefined or 0 lays such items out at the 4 by 3 placeholder ratio, as before.
   */
  plainHeight?: number | undefined;
  /**
   * The height in px of a card of text in a column so wide, from how much text its row says it
   * holds. The same function for the same type (it is compared). Undefined gives such a row
   * `plainHeight`.
   */
  textHeight?: ((amount: number, colWidth: number) => number) | undefined;
  /** How a saved page's card stands: its picture over a foot (`GridWords.foot`). */
  pageRule?: PageRule | undefined;
  /**
   * The save's own words for a card without a picture: null for a record that never
   * shows them. Shown when `always`, when `imageOf` gives no address, or when its image failed.
   */
  wordsOf?(record: R): GridWords | null;
  /** A card's picture failed to load (each address once): its file may have gone. */
  onImageFailed?(id: Id): void;
  options?: Partial<Omit<GridOptions, "columns" | "reducedMotion">>;
  /** What the host draws over the top of the grid, by a name of its own: `options.paddingTop` is its room. */
  under?: string;
  /** Defaults to the `prefers-reduced-motion` media query. */
  reducedMotion?: boolean;
  onSelectionChange?(selection: Selection<Id>): void;
  onFocusChange?(id: Id | null): void;
  /** Double-click, Enter or Space. */
  onOpen?(id: Id): void;
  onItemDragStart?(info: ItemDragStart<Id>, e: PointerEvent): ItemDragSession | undefined;
  onProgress?(loaded: number, total: number): void;
  /** Loading is over and its rows are drawn: one can be focused and scrolled to. */
  onLoaded?(): void;
  /** Layout pages failed after the automatic retries; `GridHandle.retry()` resumes. */
  onError?(error: unknown): void;
  "aria-label"?: string;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<GridHandle<Id, R>>;
}

/** Why a card was found: its words (the card's accessible description) and what it shows. */
export interface GridNote {
  label: string;
  content: ReactNode;
  /** Shown under the pointer and on focus, where a card has no caption of its own, and not at rest. */
  onHover?: boolean | undefined;
}

export interface GridHandle<Id, R> {
  readonly controller: GridController<Id, R>;
  /** Viewport rect of an item's card, from the model. */
  rectOf(id: Id): { x: number; y: number; w: number; h: number } | null;
  scrollToId(id: Id, align?: "nearest" | "center"): void;
  /** Keeps an item mounted; returns the unpin function. */
  pin(id: Id): () => void;
  /** Hides these cards while something else stands in for them; the others show. */
  setHidden(ids: readonly Id[]): void;
  /** Resumes loading layout pages after the automatic retries gave up (`onError`). */
  retry(): void;
  /** Host for FocusMorph. */
  morphHost(): MorphHost<Id>;
  /**
   * The item's card shows its words, not a picture (a failed load included). `now` is its
   * record where that is newer than the grid's.
   */
  showsWords(id: Id, now?: R): boolean;
  /** To its Tab stop; with `inSight`, to a card that is in view, and nothing scrolls. */
  focus(inSight?: boolean): void;
  /** Focus starts on this item, also while its page is on its way (a press on it opened the grid). */
  startAt(id: Id): void;
}

function useReducedMotion(override: boolean | undefined): boolean {
  const [media, setMedia] = useState(
    () =>
      typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setMedia(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return override ?? media;
}

interface CardProps<Id, R> {
  ctl: GridController<Id, R>;
  id: Id;
  idx: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  src: string | undefined;
  loaded: boolean;
  selected: boolean;
  tabStop: boolean;
  hidden: boolean;
  label: string;
  caption: string | null | undefined;
  captionIcon: ReactNode;
  captionLead: string | null | undefined;
  captionLeadIcon: ReactNode;
  note: GridNote | null;
  about: string | undefined;
  /** How many edges show under it: of a PDF's further pages, of a stack's further pictures. */
  edges: number;
  plays: string | undefined;
  /** The query total, for aria-setsize. */
  setSize: number;
  /** Being dragged: the card stays as a faded place. */
  held: boolean;
  missing: boolean;
  missingIcon: ReactNode;
  /** The words layer, or null; `wordsCard` when the card shows it in place of a picture. */
  words: GridWords | null;
  /** The height of a saved page's foot, 0 for any other card, and what stands in it. */
  foot: number;
  footOf: GridWords["foot"];
  wordsCard: boolean;
  /** The words replace a picture that failed: they fade in, as a picture does. */
  wordsLate: boolean;
  /** The card can show a caption or the missing mark: the words keep its bottom free. */
  clear: boolean;
  /** Its row is gone, and it is still seen going (travel.ts): for the eye alone. */
  leaves?: boolean;
}

function CardImpl<Id, R>(p: CardProps<Id, R>): ReactElement {
  const { ctl, id, idx } = p;
  // Stable ref: a new callback per render would unregister the card (and end its way).
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      ctl.register(id, el);
      return () => ctl.unregister(id, el);
    },
    [ctl, id],
  );
  const isOption = {
    role: "option",
    "aria-posinset": idx + 1,
    "aria-setsize": p.setSize,
    "aria-selected": p.selected,
    "aria-label": p.label,
    "aria-description": p.note?.label ?? p.about,
    tabIndex: p.tabStop ? 0 : -1,
    "data-idx": idx,
    "data-plays": p.plays,
  };
  return (
    <div
      ref={ref}
      {...(p.leaves ? { "aria-hidden": true, "data-leaves": "" } : isOption)}
      data-held={p.held ? "" : undefined}
      data-missing={p.missing ? "" : undefined}
      data-words={p.wordsCard ? "" : undefined}
      data-page={p.foot ? "" : undefined}
      data-away={p.hidden && p.foot ? "" : undefined}
      className="sq-grid-card"
      style={{
        transform: `translate(${p.x}px, ${p.y}px)`,
        width: p.w,
        height: p.h,
        // A missing file's faded picture shows the window behind it, not the placeholder color, or
        // its tile as faded; words sit on the placeholder fill whatever color the row carries.
        backgroundColor: p.foot || p.wordsCard ? undefined : groundOf(p),
        ...(p.foot
          ? ({
              "--sq-card-foot-height": `${p.foot}px`,
              "--sq-card-color": p.color || undefined,
            } as CSSProperties)
          : {}),
        // A page's foot stays where it is while its picture is away (grid.css).
        visibility: p.hidden && !p.foot ? "hidden" : undefined,
      }}
    >
      {p.edges > 0 ? <i className="sq-grid-pages" data-edges={p.edges} aria-hidden="true" /> : null}
      {p.src ? (
        <img
          src={p.src}
          alt=""
          decoding="async"
          draggable={false}
          style={p.foot ? undefined : roomOn(p.color)}
          data-loaded={p.loaded ? "" : undefined}
          onLoad={(e) => {
            ctl.markLoaded(id);
            e.currentTarget.dataset.loaded = "";
          }}
          onError={() => {
            if (p.src) ctl.markFailed(id, p.src);
          }}
        />
      ) : null}
      {p.foot ? (
        <div className="sq-grid-foot" aria-hidden="true">
          {p.footOf?.(p.w)}
        </div>
      ) : null}
      {p.words ? (
        // After the image, which hides it once loaded (grid.css); before every chip and mark.
        <div
          className="sq-grid-words"
          data-late={p.wordsLate ? "" : undefined}
          data-clear={p.clear ? "" : undefined}
          aria-hidden="true"
        >
          {p.words.render(p.w, p.h, p.clear)}
        </div>
      ) : null}
      {p.note && !(p.note.onHover && p.caption) ? (
        // The same source chip as the hover caption, shown at rest unless it waits for the pointer.
        <span
          className={`sq-glass sq-card-source${p.note.onHover ? " sq-grid-caption" : ""}`}
          data-material="chip"
          aria-hidden="true"
        >
          {p.note.content}
        </span>
      ) : p.caption ? (
        // The source chip, revealed by grid.css on hover or focus.
        <span
          className="sq-glass sq-card-source sq-grid-caption"
          data-lines={p.captionLead ? "2" : undefined}
          data-material="chip"
          aria-hidden="true"
        >
          {p.captionLead ? (
            // Two lines: who moved it, over the caption.
            <>
              <span className="sq-grid-caption-line" data-lead="">
                {p.captionLeadIcon}
                <span>{p.captionLead}</span>
              </span>
              <span className="sq-grid-caption-line">
                {p.captionIcon}
                <span>{p.caption}</span>
              </span>
            </>
          ) : (
            <>
              {p.captionIcon}
              <span>{p.caption}</span>
            </>
          )}
        </span>
      ) : null}
      {p.missing && !p.wordsCard ? (
        // After the caption, which hides it while shown (grid.css). A words card says it is
        // missing in its words.
        <span className="sq-glass sq-grid-missing" data-material="chip" aria-hidden="true">
          {p.missingIcon}
        </span>
      ) : null}
      {p.selected ? (
        // The selection tick; mounted only while selected.
        <span className="sq-grid-tick" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path
              d="M2.5 6.25 5 8.75l4.5-5.5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      ) : null}
    </div>
  );
}

/** What a card's picture stands on, and is laid out in before it has loaded. */
function groundOf({ color, missing }: { color: string; missing: boolean }): string | undefined {
  if (!missing) return color || undefined;
  const tile = tileOf(color);
  return tile && `color-mix(in srgb, ${tile} 40%, transparent)`;
}

const Card = memo(CardImpl) as typeof CardImpl;

type Pointer =
  | { kind: "card"; idx: number; x: number; y: number; deferredSelect: boolean; dragging: boolean }
  | {
      kind: "space";
      x: number;
      y: number;
      start: { x: number; y: number };
      /** Where the page stood. */
      top: number;
      additive: boolean;
      lasso: boolean;
    };

const DRAG_SLOP = 4;
/** Quiet time before a selection count is announced. */
const ANNOUNCE_MS = 400;
/** A click this soon after pointer input belongs to that input, not to assistive technology. */
const PRESS_QUIET_MS = 1000;
/** How to open an item, read with the list (a press only selects). */
const OPEN_HINT = "Press Return to open the focused item";

export function MasonryGrid<Id, R>(props: MasonryGridProps<Id, R>): ReactElement {
  const reducedMotion = useReducedMotion(props.reducedMotion);
  const ctlRef = useRef<GridController<Id, R> | null>(null);
  if (!ctlRef.current) {
    ctlRef.current = new GridController<Id, R>({
      ...props.options,
      columns: props.columns,
      reducedMotion,
    });
  }
  const ctl = ctlRef.current;
  ctl.opts.reducedMotion = reducedMotion;
  ctl.opts.columnsNow = props.columnsNow;
  ctl.sync = flushSync;
  const propsRef = useRef(props);
  propsRef.current = props;
  ctl.callbacks = {
    onSelectionChange: (s) => propsRef.current.onSelectionChange?.(s),
    onFocusChange: (id) => propsRef.current.onFocusChange?.(id),
    onOpen: (id) => propsRef.current.onOpen?.(id),
    onImageFailed: (id) => propsRef.current.onImageFailed?.(id),
    onProgress: (a, b) => propsRef.current.onProgress?.(a, b),
    onLoaded: () => propsRef.current.onLoaded?.(),
    onError: (e) => propsRef.current.onError?.(e),
  };

  useSyncExternalStore(ctl.subscribe, ctl.getSnapshot, ctl.getSnapshot);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const announced = useRef(0);
  const layerRef = useRef<HTMLDivElement>(null);
  /** The cards as they were drawn last: one whose row is gone goes as it was. */
  const drawnRef = useRef<ReadonlyMap<Id, ReactElement<CardProps<Id, R>>>>(new Map());
  // The dragged items while a drag is on (their cards stay as faded places).
  const [held, setHeld] = useState<Selection<Id> | null>(null);

  // Writes queued by the controller (scroll position, FLIP, DOM focus) land
  // after every commit and before paint.
  useLayoutEffect(() => {
    ctl.afterCommit();
  });

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const layer = layerRef.current;
    if (!el || !layer) return;
    ctl.attach(el, layer);
    // Before the frame at the new size, with whatever else follows it (`onResize`).
    let unwatch = () => {};
    ctl.batch(() => {
      unwatch = onResize([el], () => ctl.measure());
    });
    const onScroll = () => ctl.onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      unwatch();
      el.removeEventListener("scroll", onScroll);
      ctl.detach();
    };
  }, [ctl]);

  // The one option that may change while the grid is up: the head over it can grow and shrink. Another
  // head is another page: the cards make room for it on their way there.
  const paddingTop = props.options?.paddingTop;
  const { under } = props;
  const wasUnder = useRef(under);
  useLayoutEffect(() => {
    ctl.batch(() => ctl.setPaddingTop(paddingTop, under !== wasUnder.current));
    wasUnder.current = under;
  }, [ctl, paddingTop, under]);

  useLayoutEffect(() => {
    ctl.batch(() => ctl.setSource(props.source));
  }, [ctl, props.source]);
  // Released on cleanup (not disposed), so StrictMode's remount restarts loading.
  useLayoutEffect(() => () => ctl.batch(() => ctl.setSource(null)), [ctl]);

  // One layout for a change of count, of the plain height (a change of card size brings both) and
  // of the missing files, which leave their picture's height. The page is asked for the count: its
  // own word comes a moment after the height, and a layout between the two can bring an earlier
  // card into view, which the next one would hold in place of the first.
  const plainHeight = props.plainHeight ?? 0;
  const plainMissing = props.missingOf ?? null;
  const textHeight = props.textHeight ?? null;
  const pageRule = props.pageRule ?? null;
  useLayoutEffect(() => {
    const columns = ctl.opts.columnsNow?.() ?? props.columns;
    ctl.batch(() =>
      ctl.setColumns(columns, ctl.setPlain(plainHeight, plainMissing, textHeight, pageRule)),
    );
  }, [ctl, props.columns, plainHeight, plainMissing, textHeight, pageRule]);

  useImperativeHandle(
    props.ref,
    (): GridHandle<Id, R> => ({
      controller: ctl,
      rectOf: (id) => ctl.viewportRect(ctl.rows.indexOf(id)),
      scrollToId: (id, align) => ctl.scrollToIndex(ctl.rows.indexOf(id), align),
      pin: (id) => ctl.pin(id),
      setHidden: (ids) => ctl.setHidden(ids),
      retry: () => ctl.retry(),
      startAt: (id) => ctl.startAt(id),
      focus: (inSight) => ctl.focus(inSight),
      showsWords: (id, now) => {
        const rec = now ?? ctl.records?.get(id);
        const words = rec !== undefined ? propsRef.current.wordsOf?.(rec) : null;
        if (rec === undefined || !words) return false;
        return cardFace(words, propsRef.current.imageOf(rec), ctl.imageFailed.get(id), true).words;
      },
      morphHost: () => ({
        sourceRect: (id, atRest) => {
          const i = ctl.rows.indexOf(id);
          const card = ctl.viewportRect(i, atRest);
          const row = ctl.rows.rows[i];
          const foot = row ? footOf(ctl.plain, row) : 0;
          if (!card || !row) return card;
          // Under the picture on its stack an item has no place of its own to fly from or to.
          if (row[0] !== id) return null;
          if (foot > 0) return pictureOnPage(card, foot, row[1], row[2]);
          return roomOn(row[3]) ? pictureOnTile(card) : card;
        },
        naturalSize: (id) => {
          const i = ctl.rows.indexOf(id);
          if (i < 0) return null;
          const row = ctl.rows.rows[i];
          return row && row[0] === id ? naturalSize(row[1], row[2]) : null;
        },
        reveal: (id) => ctl.scrollToIndex(ctl.rows.indexOf(id)),
        pin: (id) => ctl.pin(id),
        setHidden: (id) => ctl.setHidden(id === null ? [] : [id]),
      }),
    }),
    [ctl],
  );

  // Pointer and keyboard input on native listeners, so commits can be synchronous.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let down: Pointer | null = null;
    let drag: ItemDragSession | undefined;
    let last: PointerEvent | null = null;
    let client = { x: 0, y: 0 };
    let raf = 0;
    let lastT = 0;
    let lastPointer = Number.NEGATIVE_INFINITY;

    const cardIdx = (t: EventTarget | null): number => {
      const card = (t as HTMLElement | null)?.closest?.<HTMLElement>("[data-idx]");
      return card ? Number(card.dataset.idx) : -1;
    };
    const lassoRect = (d: Extract<Pointer, { kind: "space" }>) => {
      const p = ctl.toLayout(client.x, client.y);
      return {
        x: Math.min(d.start.x, p.x),
        y: Math.min(d.start.y, p.y),
        w: Math.abs(p.x - d.start.x),
        h: Math.abs(p.y - d.start.y),
      };
    };
    let lassoBase = ctl.selection;
    const autoscroll = (t: number) => {
      raf = 0;
      if (down?.kind !== "space" || !down.lasso) return;
      const dt = lastT ? Math.min(50, t - lastT) : 16;
      lastT = t;
      const v = autoscrollVelocity(client.y, ctl.box.top, ctl.box.top + ctl.viewportH);
      if (v !== 0 && ctl.scrollBy(v * dt) !== 0)
        ctl.setLasso(lassoRect(down), lassoBase, down.additive);
      raf = requestAnimationFrame(autoscroll);
    };

    const pictureOf = ([id, w, h, color]: LayoutRow<Id>): DragPicture => {
      const rec = ctl.records?.get(id);
      const shown = rec !== undefined && (ctl.imagesAllowed || ctl.imageLoaded.has(id));
      return {
        src: shown ? propsRef.current.imageOf(rec) : undefined,
        color: cssColor(color),
        ...naturalSize(w, h),
      };
    };
    const startDrag = (d: Extract<Pointer, { kind: "card" }>, e: PointerEvent) => {
      const id = ctl.rows.idAt(d.idx);
      const selection = dragSelection(id, ctl.selection, ctl.rows.idsAt(d.idx));
      // Two more of the dragged items go under the pressed card: those of its stack, which lie there
      // already, then others in the grid's order.
      const { rows } = ctl.rows;
      const own = rows[d.idx] as LayoutRow<Id>;
      const next = (own[6] ?? []).filter((row) => row[0] !== id);
      const under = next.slice(0, 2).reverse();
      for (let i = 0; i < rows.length && under.length < 2; i++) {
        const row = rows[i] as LayoutRow<Id>;
        if (i !== d.idx && selection.has(row[0])) under.push(row);
      }
      const pictures = [...under, own].map(pictureOf);
      const r = ctl.viewportRect(d.idx);
      const at = (v: number) => Math.min(1, Math.max(0, v));
      const grab = r ? { x: at((d.x - r.x) / r.w), y: at((d.y - r.y) / r.h) } : { x: 0.5, y: 0.5 };
      const info = { id, selection, pictures, grab, clientX: e.clientX, clientY: e.clientY };
      drag = propsRef.current.onItemDragStart?.(info, e);
      if (drag) setHeld(selection);
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return;
      ctl.measureBox();
      last = e;
      client = { x: e.clientX, y: e.clientY };
      const idx = cardIdx(e.target);
      const mods = { toggle: e.metaKey || e.ctrlKey, shift: e.shiftKey };
      if (idx >= 0) {
        const selected = ctl.selection.has(ctl.rows.idAt(idx));
        const plain = !mods.toggle && !mods.shift;
        // A plain press selects on release when it can become a drag: a selected card is dragged
        // with the whole selection, any other card alone, and the selection stays as it is.
        const deferredSelect = plain && (selected || !!propsRef.current.onItemDragStart);
        if (!deferredSelect) ctl.click(idx, mods);
        else ctl.setFocus(idx, { domFocus: true });
        down = { kind: "card", idx, x: e.clientX, y: e.clientY, deferredSelect, dragging: false };
      } else {
        // On a scroll bar that takes room: the page is not pressed.
        if (e.clientX >= el.getBoundingClientRect().left + el.clientLeft + el.clientWidth) {
          down = null;
          return;
        }
        lassoBase = ctl.selection;
        down = {
          kind: "space",
          x: e.clientX,
          y: e.clientY,
          start: ctl.toLayout(e.clientX, e.clientY),
          top: el.scrollTop,
          additive: mods.toggle || mods.shift,
          lasso: false,
        };
        el.focus({ preventScroll: true });
        e.preventDefault();
      }
    };

    const onMove = (e: PointerEvent) => {
      if (!down) return;
      last = e;
      client = { x: e.clientX, y: e.clientY };
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_SLOP;
      if (down.kind === "card") {
        if (!down.dragging && moved) {
          down.dragging = true;
          el.setPointerCapture(e.pointerId);
          startDrag(down, e);
        } else if (down.dragging) {
          const out = pastViewport(e.clientX, e.clientY, win.innerWidth, win.innerHeight)
            ? drag?.handOff?.(e)
            : undefined;
          if (!out) drag?.move?.(e);
          else {
            finish(e, true);
            out();
          }
        }
        return;
      }
      if (!down.lasso && moved) {
        down.lasso = true;
        el.setPointerCapture(e.pointerId);
        lastT = 0;
        raf = requestAnimationFrame(autoscroll);
      }
      if (down.lasso) ctl.setLasso(lassoRect(down), lassoBase, down.additive);
    };

    const finish = (e: PointerEvent, canceled: boolean) => {
      const d = down;
      if (!d) return;
      down = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      cancelAnimationFrame(raf);
      raf = 0;
      if (d.kind === "card") {
        if (d.dragging) {
          drag?.end?.(e, canceled);
          drag = undefined;
          setHeld(null);
          return;
        }
        if (canceled) return;
        if (d.deferredSelect) ctl.click(d.idx, { toggle: false, shift: false });
        return;
      }
      if (d.lasso) ctl.setLasso(null, ctl.selection, true);
      // A bar that lies over the page is told from it by what it did: the page has moved.
      else if (!canceled && !d.additive && d.top === el.scrollTop) ctl.clearSelection();
    };
    const onUp = (e: PointerEvent) => finish(e, false);
    // Pointer events carry no click count in Chromium (detail is 0), so open on dblclick.
    // Only a pair that began here: the first click of one can close what lay over the grid (Restore
    // in the focused view), and its second is not a choice of the card that was under it.
    let beganHere = true;
    const onAnyClick = (e: MouseEvent) => {
      if (e.detail === 1) beganHere = e.target instanceof Node && el.contains(e.target);
    };
    const onDblClick = (e: MouseEvent) => {
      if (!beganHere) return;
      const idx = cardIdx(e.target);
      if (idx >= 0) propsRef.current.onOpen?.(ctl.rows.idAt(idx));
    };
    const onCancel = (e: PointerEvent) => finish(e, true);
    // Escape ends a drag and nothing is dropped; the key goes no further (it would clear the
    // selection the drag carries).
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !drag || !last || down?.kind !== "card" || !down.dragging) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      finish(last, true);
    };

    // A click with no pointer input just before it comes from assistive technology or automation
    // (AXPress, Chromium's default action, element.click()): those send no pointer events, and
    // the simulated mouse events some of them send are not looked at. It toggles the card in the
    // selection and focuses it, as Space does in a multi-select listbox. Real clicks are already
    // handled on pointerdown and pointerup, so any click soon after pointer input is skipped.
    // Timed, not a flag: a tap's click comes in a later task than its pointerup (Chromium), a
    // second finger can lift after the first, and a pointerup can be lost, none of which may
    // leave a press handled twice or a flag stuck.
    const onClick = (e: MouseEvent) => {
      if (e.timeStamp - lastPointer < PRESS_QUIET_MS) return;
      const idx = cardIdx(e.target);
      if (idx < 0) return;
      ctl.click(idx, { toggle: !e.shiftKey, shift: e.shiftKey });
    };
    const onPointerInput = (e: PointerEvent) => {
      lastPointer = Math.max(lastPointer, e.timeStamp);
    };
    const win = el.ownerDocument.defaultView ?? window;

    // Focus that arrives without the controller (Tab, assistive tech) becomes the
    // controller's focus, so the card is pinned and arrows start from it.
    const onFocusIn = (e: FocusEvent) => {
      const idx = cardIdx(e.target);
      if (idx >= 0 && idx !== ctl.focusIdx) ctl.setFocus(idx);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modalOver(el)) return;
      if (ctl.key(e)) e.preventDefault();
    };

    // Capture, so a press the handlers above ignore (another button) counts too; releases on the
    // window, since one can land outside the grid.
    el.addEventListener("pointerdown", onPointerInput, { capture: true });
    win.addEventListener("pointerup", onPointerInput, { capture: true });
    win.addEventListener("pointercancel", onPointerInput, { capture: true });
    el.addEventListener("pointerdown", onDown);
    win.addEventListener("click", onAnyClick, { capture: true });
    el.addEventListener("pointermove", onMove);
    win.addEventListener("pointerup", onUp);
    win.addEventListener("pointercancel", onCancel);
    el.addEventListener("click", onClick);
    el.addEventListener("dblclick", onDblClick);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("keydown", onKey);
    win.addEventListener("keydown", onEscape, { capture: true });
    return () => {
      win.removeEventListener("keydown", onEscape, { capture: true });
      // A grid that goes mid-drag ends the drag: nothing is dropped.
      if (drag && last) finish(last, true);
      el.removeEventListener("pointerdown", onPointerInput, { capture: true });
      win.removeEventListener("pointerup", onPointerInput, { capture: true });
      win.removeEventListener("pointercancel", onPointerInput, { capture: true });
      el.removeEventListener("pointerdown", onDown);
      win.removeEventListener("click", onAnyClick, { capture: true });
      el.removeEventListener("pointermove", onMove);
      win.removeEventListener("pointerup", onUp);
      win.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("click", onClick);
      el.removeEventListener("dblclick", onDblClick);
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("keydown", onKey);
      cancelAnimationFrame(raf);
    };
  }, [ctl]);

  const L = ctl.layout;
  const rects = L.rects;
  const sel = ctl.selection;
  const allowImages = ctl.imagesAllowed;
  const tabStop = ctl.tabStop();
  const labelOf = props.labelOf;
  const captionOf = props.captionOf;
  const captionLeadOf = props.captionLeadOf;
  const noteOf = props.noteOf;
  const imageOf = props.imageOf;
  const missingOf = props.missingOf;
  const wordsOf = props.wordsOf;
  const lasso = ctl.lassoBox();

  // The mounted cards, told after each change (never during a render).
  const onVisibleIds = props.onVisibleIds;
  const toldVisible = useRef<{ ids: readonly Id[]; of: unknown }>({ ids: [], of: null });
  useEffect(() => {
    if (!onVisibleIds) return;
    const ids = ctl.visible.map((i) => ctl.rows.idAt(i));
    const of = ctl.rowsOf;
    const told = toldVisible.current;
    // The same cards under another query are told again: other words can have found them.
    const same = ids.length === told.ids.length && ids.every((id, i) => id === told.ids[i]);
    if (same && (of === told.of || ids.length === 0)) return;
    toldVisible.current = { ids, of };
    onVisibleIds(ids);
  });
  const selectedCount = sel.size(ctl.total);

  // Selection count changes are announced once they settle, so a lasso or a
  // run of Shift-arrows is read out once, with its final count.
  useEffect(() => {
    if (selectedCount === announced.current) return;
    const t = setTimeout(() => {
      announced.current = selectedCount;
      const el = liveRef.current;
      if (el) {
        el.textContent =
          selectedCount === 0
            ? "Selection cleared"
            : `${selectedCount.toLocaleString("en-US")} selected`;
      }
    }, ANNOUNCE_MS);
    return () => clearTimeout(t);
  }, [selectedCount]);

  const cardAt = (id: Id, idx: number): ReactElement<CardProps<Id, R>> => {
    const r = idx * 4;
    const rec = ctl.records?.get(id);
    const loaded = ctl.imageLoaded.has(id);
    const face = cardFace(
      (rec !== undefined && wordsOf?.(rec)) || null,
      rec !== undefined ? imageOf(rec) : undefined,
      ctl.imageFailed.get(id),
      allowImages || loaded,
    );
    const count = ctl.rows.rows[idx]?.[6]?.length ?? 1;
    const pages = rec !== undefined && !face.words ? props.pagesOf?.(rec) : null;
    const caption = (rec !== undefined ? captionOf?.(rec) : null) ?? pages;
    const missing = missingOf?.(id) ?? false;
    const note = noteOf?.(id) ?? null;
    return (
      <Card
        key={String(id)}
        ctl={ctl}
        id={id}
        idx={idx}
        x={ctl.domX(rects[r] as number)}
        y={ctl.cardY(idx)}
        w={rects[r + 2] as number}
        h={rects[r + 3] as number}
        color={cssColor(ctl.rows.colorAt(idx))}
        src={face.src}
        loaded={loaded}
        selected={sel.has(id) || (count > 1 && ctl.rows.idsAt(idx).some((x) => sel.has(x)))}
        tabStop={idx === tabStop}
        hidden={ctl.hidden.has(id)}
        label={(rec !== undefined && labelOf?.(rec, id, count)) || `Item ${idx + 1}`}
        caption={caption}
        captionIcon={props.captionIcon}
        captionLead={rec !== undefined ? captionLeadOf?.(rec) : null}
        captionLeadIcon={props.captionLeadIcon}
        note={note}
        about={(rec !== undefined && count === 1 && props.aboutOf?.(rec)) || undefined}
        edges={pages ? 2 : Math.min(2, count - 1)}
        plays={rec === undefined || face.words || missing ? undefined : props.playsOf?.(rec)}
        setSize={ctl.total - (ctl.rows.items - ctl.rows.count)}
        held={held?.has(id) ?? false}
        missing={missing}
        missingIcon={props.missingIcon}
        words={face.layer ? (wordsOf?.(rec as R) ?? null) : null}
        foot={face.words ? 0 : footOf(ctl.plain, ctl.rows.rows[idx] as LayoutRow<Id>)}
        footOf={rec !== undefined ? wordsOf?.(rec)?.foot : undefined}
        wordsCard={face.words}
        wordsLate={face.words && ctl.imageFailed.has(id)}
        clear={(missing && !face.words) || captionOf !== undefined || note !== null}
      />
    );
  };

  const drawn = new Map<Id, ReactElement<CardProps<Id, R>>>();
  const before = drawnRef.current;
  for (const [id, place] of ctl.leaving) {
    const was = before.get(id);
    const at = { ...place, x: ctl.domX(place.x), y: ctl.domY(place.y) };
    if (was) drawn.set(id, cloneElement(was, { ...at, leaves: true }));
  }
  const cards = ctl.visible.map((idx) => {
    const id = ctl.rows.idAt(idx);
    const card = cardAt(id, idx);
    drawn.set(id, card);
    return card;
  });
  useLayoutEffect(() => {
    drawnRef.current = drawn;
  });

  return (
    <>
      <div
        ref={scrollerRef}
        className={props.className ? `sq-grid ${props.className}` : "sq-grid"}
        style={props.style}
        role="listbox"
        aria-multiselectable="true"
        aria-label={props["aria-label"] ?? "Library"}
        aria-description={OPEN_HINT}
        aria-busy={ctl.loading}
        // Never a Tab stop: with saves a card is the stop; empty, it has nothing to act on. It can
        // still be given focus, as after the Trash is emptied.
        tabIndex={-1}
        data-columns={L.cols}
        data-reduced-motion={reducedMotion ? "" : undefined}
      >
        <div className="sq-grid-spacer" aria-hidden="true" style={{ height: ctl.mapping.spacer }} />
        {/* The controller writes this layer's transform directly in scaled scroll mode. */}
        <div ref={layerRef} className="sq-grid-layer" role="none">
          {cards}
          {[...drawn.values()].filter((card) => card.props.leaves)}
          {lasso ? (
            <div
              className="sq-grid-lasso"
              aria-hidden="true"
              style={{
                transform: `translate(${ctl.domX(lasso.x)}px, ${ctl.domY(lasso.y)}px)`,
                width: lasso.w,
                height: lasso.h,
              }}
            />
          ) : null}
        </div>
      </div>
      <div ref={liveRef} className="sq-grid-live" aria-live="polite" aria-atomic="true" />
    </>
  );
}
