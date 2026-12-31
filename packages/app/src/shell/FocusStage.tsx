// The focused view's stage: zoom and moving around a picture,
// the corner overview, next and previous, and controls that recede. The picture is the morph's own
// image; the stage only moves it with a transform (FocusMorph.setView), never with layout.
import type { Item, ItemID, ItemsSubjectsResult, PictureSubject } from "@squurl/api/types";
import { onScreenPixels, pointPixels, screenPixels } from "@squurl/canvas/density";
import { type FoundWords, tileOf } from "@squurl/data";
import { prefersReducedMotion, SPRING_MORPH, springEasing } from "@squurl/tokens";
import {
  Button,
  Glass,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  once,
  Tooltip,
} from "@squurl/ui";
import { ChevronLeft, ChevronRight, FileQuestion, Minus, Plus, Scissors } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { pastViewport } from "../grid/drop.ts";
import type { ItemDragSession } from "../grid/index.ts";
import type { PictureFlight } from "../grid/morph.ts";
import { cssColor } from "../grid/rows.ts";
import type { LiftedOut, LiftedUrl } from "../host.ts";
import { usePart } from "../lazy.ts";
import type { LiftHandle } from "../lifted/LiftLayer.tsx";
import { LIFT_FAILED, LIFT_LATER, LIFT_NOTHING } from "../lifted/words.ts";
import { usePaletteCommands } from "../palette/registry.ts";
import type { PointedHandle } from "../pointed/state.ts";
import { type Pointed, type PointedWith, usePointed } from "../pointed/usePointed.tsx";
import { onResize } from "../resize.ts";
import { isSvg } from "./details.ts";
import { FocusCaption } from "./FocusCaption.tsx";
import { FocusCorner, type InspectorSwitch } from "./FocusCorner.tsx";
import { FocusFullSize } from "./FocusFullSize.tsx";
import {
  FilePage,
  LinkPage,
  NotePage,
  type PageFile,
  type PageNote,
  type PagePicture,
  PdfPanel,
} from "./FocusPage.tsx";
import { FocusPlayer, type PlayerHandle } from "./FocusPlayer.tsx";
import { focusIsFree } from "./focus.ts";
import type { FocusPage } from "./focusPage.ts";
import { glideFrom, type Places, placesOn } from "./glide.ts";
import { BESIDE_FROM } from "./inspectorPlace.ts";
import { keepShown } from "./keptFrame.ts";
import { isTextField } from "./keys.ts";
import { cleanName, itemLabel, itemName } from "./labels.ts";
import { refusalText } from "./messages.ts";
import { PageSign } from "./PageSign.tsx";
import {
  type PagesAt,
  type PagesHandle,
  type PagesSource,
  PdfPages,
  pageWords,
  usePdf,
} from "./PdfPages.tsx";
import { type Drawn, PickColor, type PickHandle, type Shown } from "./PickColor.tsx";
import { liftedPart } from "./parts.ts";
import { sizeOf } from "./pdfPages.ts";
import { playerOf } from "./player.ts";
import type { StageDrag } from "./useDragOut.ts";
import type { Frame } from "./useStage.ts";
import { movesWindow } from "./windowPress.ts";
import {
  clampView,
  clampZoom,
  closestOf,
  fitArea,
  fitScale,
  footMargin,
  MARGIN,
  MARGIN_SIDE,
  maxZoom,
  minZoom,
  openingRect,
  openingView,
  ownSize,
  type Point,
  type Rect,
  type Size,
  type Stage,
  stageRect,
  stopsShort,
  usable,
  type View,
  viewRect,
} from "./zoom.ts";
import {
  fitView,
  movable,
  movableAcross,
  moveBy,
  moveByOverview,
  overflows,
  overviewFrame,
  overviewSize,
  readout,
  zoomAbout,
  zoomName,
  zoomStep,
} from "./zooming.ts";

/** The controls recede this long after the pointer stops. */
export const IDLE_MS = 2000;
/** Which page it is is said once pages have stopped going by. */
const TOLD_MS = 300;
const PDF_SHUT = {
  locked: "This PDF opens with a password",
  // Damaged, or set aside after it brought down what was reading it.
  unreadable: "This PDF cannot be opened here",
  // Broken, too much for the helper that draws it, or nothing to see in it.
  undrawn: "This SVG cannot be drawn here",
};
/** A picture that glides back to Fit has left the Inspector's place after this. */
const LEAVES_MS = 110;
/** An edge arrow shows while the pointer is this close to the stage's left or right edge. */
const EDGE = 120;
/** A press that moves so far drags the picture (the grid's own measure). */
const DRAG_SLOP = 4;
/** An arrow key moves a zoomed picture this far. */
const KEY_STEP = 80;
/** From the view's right to the zoom capsule: the corner's inset, the corner with so many buttons
 * (32 each, 2 between, 4 at its ends) and 12 between. A wide view with the Inspector shown has it at
 * the picture's right edge instead; a narrow one has no room there beside the counter. */
const zoomRight = (buttons: number): number => 24 + (34 * buttons + 6) + 12;
/** A PDF's page is asked for this wide, once, for all the crops of its details. */
const CROPS_FROM = 1536;

export interface FocusStageHandle {
  /** A key pressed in the focused view (outside a text field): true when the stage took it. */
  key(e: KeyboardEvent): boolean;
  /** Whether a color can be picked from what shows. */
  canPick(): boolean;
  /** Starts the lens that picks one. */
  pick(): void;
  /** A key while that lens is there, or while a detail is being made: true when it was taken. */
  pickKey(e: KeyboardEvent): boolean;
  /** The details of the picture, for the list beside it. */
  pointed: PointedHandle;
}

/** What the stage needs of the morph layer. */
export interface StagePicture {
  /** Answers with the way it takes, if it is seen to go one. */
  setView(r: Rect | null, glide?: boolean): PictureFlight | null;
  readonly image: HTMLImageElement | null;
  /** The morph is still flying (opening, closing or going to another item). */
  readonly busy?: boolean;
}

export interface FocusStageProps {
  /** Changes with the item shown: the view returns to where the item opens. */
  itemKey: ItemID;
  natural: Size;
  /** A small picture of the whole item for the overview (the card's image). */
  overviewSrc?: string | undefined;
  /** The item's place among those stepped through, from 0, and how many there are, for the
   * counter; without it there is neither the counter nor an arrow at the stage's edges. */
  place?: { index: number; count: number; more?: boolean } | undefined;
  /** What stands around the picture in place of the focused view's own: then there is no zoom
   * capsule (its keys stay), no line under the picture and no corner, and a click on the ground is
   * no way out. */
  frame?: Frame | undefined;
  /** The width the Inspector takes at the window's right, its insets included; 0 while hidden. */
  inspector: number;
  /** The Inspector's button, beside Close in the corner. */
  inspectorSwitch: InspectorSwitch | undefined;
  /** Keeps the picture in sight over the other apps; absent where it cannot be. */
  onKeepInSight?: (() => void) | undefined;
  /** The item's record, for the line under it while the Inspector is hidden. */
  item: Item | null;
  picture: () => StagePicture | null;
  onStep(dir: 1 | -1): void;
  /** Close, and a click on the ground beside the picture; absent, neither is there. */
  onDismiss?: (() => void) | undefined;
  /** The address of what plays, for a video or an animated picture. */
  plays: string | undefined;
  /** The save's file is missing: one panel over the stage says so, and there is no
   * zoom (no full size to zoom into): the zoom capsule is not drawn. */
  missing?: { title: string; onTrash(): void } | undefined;
  /** The host's verbs for the save's file. */
  file: PageFile;
  /** Where the pages of a PDF come from; absent, it shows its first page's picture. */
  pages?: PagesSource | undefined;
  /** The words a search found it by, asked as it opens: it opens on their page. */
  foundOn?: ((id: ItemID) => FoundWords | undefined) | undefined;
  /** The save has no picture: a note's words, a link's address or a file's name stand
   * in its place, and there is no zoom, as for a missing file. */
  page?: StagePage | undefined;
  /** The picture is dragged into another app; absent, it cannot be. */
  onDragOut?: StageDrag | undefined;
  /** Lifts things out of the picture; absent where nothing can be. */
  lift?: StageLift | undefined;
  /** What a change to the picture's details needs, and a frame of it that is kept; absent, neither
   * is made here. */
  details?: PointedWith | undefined;
  announce(text: string): void;
  ref?: Ref<FocusStageHandle>;
}

/** What lifting out of the open picture needs. */
export interface StageLift {
  find(id: ItemID): Promise<ItemsSubjectsResult>;
  url: LiftedUrl;
  out: LiftedOut;
  toast(text: string): void;
}

export interface StagePage {
  page: FocusPage;
  /** The host's verbs for a file with no preview. */
  file: PageFile;
  /** Why the save's picture does not stand there, where that is known. */
  why?: string | undefined;
  onOpenLink(url: string): void;
  /** Get Picture; absent where nothing visits a page. */
  picture?: PagePicture | undefined;
  /** A note's words, edited on its page; absent, the page only shows them. */
  note?: PageNote | undefined;
}

/** Where the picture is drawn for a view (null: where it opens), on whole pixels so a picture
 * at a whole-number zoom stays sharp. */
function placed(held: View | null, n: Size, s: Stage): Rect {
  if (!held) return openingRect(n, s);
  const r = viewRect(clampView(held, n, s), n);
  return { ...r, x: Math.round(r.x), y: Math.round(r.y) };
}

/** The page at a point of the window, or the one shown, and the sharpest picture of it that is drawn
 * at a point: a page has its card's, its own and one of the part looked at closely. */
function pageShown(layer: Element | null | undefined, p?: Point): Shown | null {
  const all = [...(layer?.querySelectorAll<HTMLElement>(".sq-pdf-page") ?? [])];
  const page = p
    ? all.find((el) => inside(p, rectOf(el)))
    : all.find((el) => el.hasAttribute("data-shown"));
  if (!page) return null;
  return {
    rect: rectOf(page),
    at(q) {
      const el = [...page.querySelectorAll("img")]
        .reverse()
        .find((img) => img.complete && img.naturalWidth > 0 && inside(q, rectOf(img)));
      return el ? { el, rect: rectOf(el) } : null;
    },
  };
}
const rectOf = (el: Element): Rect => {
  const { x, y, width: w, height: h } = el.getBoundingClientRect();
  return { x, y, w, h };
};

const windowSize = (): Size => ({ w: window.innerWidth, h: window.innerHeight });
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * b;
const inside = (p: Point, r: Rect) =>
  p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;
const count = (n: number) => n.toLocaleString("en-US");

export function FocusStage(props: FocusStageProps): ReactElement {
  const { inspector, frame } = props;
  // A PDF's pages, once the core has counted them; until then it is the picture it was.
  const item = props.item?.id === props.itemKey ? props.item : null;
  const known = usePdf(item, props.missing ? undefined : props.pages);
  const shut = typeof known === "string" ? PDF_SHUT[known] : undefined;
  const doc = typeof known === "string" || props.page ? null : known;
  const pages = useRef<PagesHandle>(null);
  const [where, setWhere] = useState<(PagesAt & { key: string }) | null>(null);
  const seen = doc && where?.key === props.itemKey ? where : null;
  const page = seen?.page ?? 1;
  // Asked for here too: a window that grows with its text is as large to the page as before.
  useSyncExternalStore(onScreenPixels, screenPixels);
  const own = props.natural;
  // Asked of the screen the window is on now.
  const n = doc ? sizeOf(doc, page) : { ...ownSize(own), closest: closestOf(own, pointPixels()) };
  const [win, setWin] = useState(windowSize);
  const s: Stage = {
    w: win.w,
    h: win.h,
    inspector,
    left: frame?.left,
    margin: frame?.margin,
  };
  // Null: where the item opens. Kept as given; clamped to the window as it is when read.
  const [held, setHeld] = useState<View | null>(null);
  const opening = openingView(n, s);
  const v = seen?.view ?? (held ? clampView(held, n, s) : opening);

  // Only what can zoom has the zoom capsule (looks pass, fault 1): a missing file and a save
  // drawn as a page have none, not a greyed one. The other capsules are placed on their own, so
  // the counter and the corner keep their places.
  const zooms = !frame && props.missing === undefined && props.page === undefined;
  /** What stands in the capsule for 100% says why the picture is not shown at it. */
  const short = zooms && stopsShort(n, s);
  const latest = useRef({ v, n, s, held, props, doc, page, short });
  latest.current = { v, n, s, held, props, doc, page, short };

  // ------------------------------------------------------------------ the picture

  // While it moves the picture is its own layer; at rest it is drawn again at its scale, sharp.
  const moving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** When a glide will have come to its end, by the clock: a covered window draws no frame of it. */
  const until = useRef(0);
  const gliding = () => performance.now() < until.current;
  const show = useCallback((next: View | null, of?: number, glide = false) => {
    const L = latest.current;
    if (next && (L.props.missing || L.props.page)) return null;
    if (!glide) until.current = 0;
    if (L.doc) {
      // The pages move themselves, and say where they came to.
      const to = next && !near(next.k, openingView(L.n, L.s).k) ? next : null;
      pages.current?.show(to, of ?? L.page, glide);
      L.v = next ?? L.v;
      L.held = to;
      setHeld(to);
      return null;
    }
    const at = next ?? openingView(L.n, L.s);
    L.v = at;
    L.held = next;
    const pic = L.props.picture();
    const flight = pic?.setView(placed(next, L.n, L.s), glide) ?? null;
    if (pic) {
      const img = pic.image;
      img?.setAttribute("data-moving", "");
      clearTimeout(moving.current);
      const long = glide ? springEasing(SPRING_MORPH).duration : 200;
      moving.current = setTimeout(() => img?.removeAttribute("data-moving"), long);
    }
    setHeld(next);
    return flight;
  }, []);

  /** Where the picture shown is drawn now: on its way while it glides, else where it stands. */
  const drawn = (): Rect => {
    const L = latest.current;
    if (L.doc) return (gliding() && pages.current?.drawn(L.page)) || viewRect(L.v, L.n);
    const img = L.props.picture()?.image;
    const rest = placed(L.held, L.n, L.s);
    if (!img || !gliding()) return rest;
    // The tile behind it is part of its box.
    const box = rectOf(img);
    const by = box.w / img.offsetWidth;
    const edge = parseFloat(getComputedStyle(img).paddingLeft) || 0;
    const [w, h] = [img.offsetWidth - 2 * edge, img.offsetHeight - 2 * edge];
    return { x: box.x + edge * by, y: box.y + edge * by, w: w * by, h: h * by };
  };
  /** The view to go on from: where the picture is seen, also on its way. */
  const seenView = (): View => {
    const L = latest.current;
    if (!gliding()) return L.v;
    const r = drawn();
    return { k: r.w / usable(L.n).w, x: r.x, y: r.y };
  };
  /**
   * Takes the picture to a view and draws the way there, with what stands on it. All of it is there
   * at once: the way is only drawn, can be turned round at any point of it, and never waited for.
   */
  const travel = (next: View | null, of?: number): void => {
    const L = latest.current;
    if (prefersReducedMotion()) {
      show(next, of);
      return;
    }
    const places = placesOn(surface.current?.closest<HTMLElement>(".sq-morph"), true);
    until.current = performance.now() + springEasing(SPRING_MORPH).duration;
    // Drawn where it comes to in the same task, so that all of it sets out together. What goes with
    // the picture sets out from where the picture says it does: measured beside it, on a way that is
    // turned round, the two would be a frame apart.
    let flight: PictureFlight | null = null;
    flushSync(() => {
      flight = show(next, of, true);
    });
    if (L.doc) return;
    glideFrom(places, flight);
    if (flight) pointed.current?.rides(flight);
  };

  const pointed = useRef<Pointed>(null);
  /** Whether a moment is of the frame a video stands on; null while it plays. */
  const stands = useRef<((at: number) => boolean) | null>(null);
  /** The details of that frame, as one word. */
  const there = () =>
    (latest.current.props.item?.details ?? [])
      .filter(({ place: { at } }) => at !== undefined && stands.current?.(at))
      .map((d) => d.id)
      .join(" ");
  // Drawn again only where others are there than were drawn, not for each frame that is stepped to.
  // One that was just made is drawn as it comes, with no word from the video.
  const drawnThere = useRef("");
  useLayoutEffect(() => {
    drawnThere.current = there();
  });
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  const onStand = (is: ((at: number) => boolean) | null) => {
    stands.current = is;
    if (there() !== drawnThere.current) drawAgain();
  };
  const [unplayed, setUnplayed] = useState<ItemID | null>(null);

  // The window or the item's size changed (a size that arrives late): the picture follows the
  // view as it is now, not where the morph placed it at open.
  const surface = useRef<HTMLDivElement>(null);
  // The room between what stands at the sides: the Inspector, or a way's own (the rail).
  const area = fitArea(s);
  const sides = `${area.x} ${area.w}`;
  const size = `${n.w} ${n.h} ${s.w} ${s.h} ${area.h}`;
  const placedFor = useRef({ key: props.itemKey, sides, size, sw: s.w });
  // Read while rendering, before the new layout: where things were when what stands there came or
  // went.
  const before = useRef<Places | null>(null);
  if (placedFor.current.sides !== sides && placedFor.current.sw === s.w)
    before.current ??= placesOn(surface.current?.closest<HTMLElement>(".sq-morph"));
  useLayoutEffect(() => {
    const was = placedFor.current;
    placedFor.current = { key: props.itemKey, sides, size, sw: s.w };
    const from = before.current;
    before.current = null;
    if (was.key !== props.itemKey || isUp.current) return;
    if (was.sides === sides && was.size === size) return;
    // Its room alone changed: it glides, and what stands with it. A window being resized does not.
    const flight = props.picture()?.setView(placed(held, n, s), from !== null) ?? null;
    if (!from) return;
    glideFrom(from, flight);
    if (!flight || doc) return;
    until.current = performance.now() + springEasing(SPRING_MORPH).duration;
    pointed.current?.rides(flight);
  });

  // A new item opens where it opens (the morph has already placed it there).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the item is what resets the view.
  useLayoutEffect(() => {
    latest.current.held = null;
    setHeld(null);
  }, [props.itemKey]);

  // Sharp pixels from 200% (the file's pixels drawn as squares), and a hairline at the file's
  // edge for an item smaller than the stage.
  // A page has no pixels of its own to show.
  const pixels = !n.paper && v.k >= 2 - 1e-6;
  const small = !n.paper && fitScale(n, s) >= 1;
  const tile = tileOf(item?.color);
  // Half the margin a picture at Fit has beside it.
  const room = !tile ? 0 : small ? 24 : 12;
  useLayoutEffect(() => {
    const img = props.picture()?.image;
    if (!img) return;
    img.toggleAttribute("data-pixels", pixels);
    img.toggleAttribute("data-small", small);
    img.toggleAttribute("data-held", held !== null);
    img.style.setProperty("--sq-tile-room", `${room}px`);
    return () => {
      img.removeAttribute("data-held");
      img.removeAttribute("data-pixels");
      img.removeAttribute("data-small");
    };
  });

  // By its layer, which is the whole window: the window's own `resize` can come a frame late.
  useEffect(() => {
    const layer = surface.current?.closest(".sq-morph");
    return onResize([layer], () => {
      const now = windowSize();
      setWin((was) => (was.w === now.w && was.h === now.h ? was : now));
    });
  }, []);

  // ------------------------------------------------------------ a PDF's pages

  /** The pages stand in the picture's place. The picture stays the first page's, for the flights: it
   * goes from where that page is drawn, or from where it rests under the page shown. */
  const isUp = useRef(false);
  const onUp = useCallback((up: boolean) => {
    isUp.current = up;
    latest.current.props.picture()?.image?.toggleAttribute("data-away", up);
  }, []);
  const onPagesGlide = useCallback((way: PictureFlight) => pointed.current?.rides(way), []);
  const itemId = props.itemKey;
  const onAt = useCallback((at: PagesAt) => setWhere({ ...at, key: itemId }), [itemId]);
  useLayoutEffect(() => {
    if (!isUp.current || !doc) return;
    const first = sizeOf(doc, 1);
    props.picture()?.setView(page === 1 && held ? viewRect(v, first) : openingRect(first, s));
  });
  const pageCount = shut ? 0 : (doc?.count ?? n.paper?.pages ?? 0);
  const { announce } = props;
  const told = useRef({ key: itemId, page: 1 });
  useEffect(() => {
    if (told.current.key !== itemId) told.current = { key: itemId, page: 1 };
    if (!doc || told.current.page === page) return;
    const t = setTimeout(() => {
      told.current.page = page;
      announce(pageWords(page, doc.count));
    }, TOLD_MS);
    return () => clearTimeout(t);
  }, [doc, itemId, page, announce]);

  // --------------------------------------------------------------- zoom actions

  const pointer = useRef<Point | null>(null);
  /** The pointer if it is over the stage, else the stage's centre. */
  const focal = (): Point => {
    const r = stageRect(latest.current.s);
    const p = pointer.current;
    return p && inside(p, r) ? p : { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  /** Moved by hand from here on: there is no way back to a view before a detail. */
  const byHand = () => pointed.current?.left();
  /** `from` zoomed to `k` about `p`. The strip of pages runs on past a page's edges, so its view is
   * not held to them. */
  const zoomed = (from: View, k: number, p: Point): View => {
    const L = latest.current;
    if (!L.doc) return zoomAbout(from, k, p, L.n, L.s);
    const k2 = clampZoom(k, L.n, L.s);
    const f = k2 / from.k;
    return { k: k2, x: p.x - (p.x - from.x) * f, y: p.y - (p.y - from.y) * f };
  };
  /** At once, as ever; a picture that glides goes on gliding, to there. */
  const turnTo = (next: View | null): void => {
    byHand();
    if (gliding()) travel(next);
    else show(next);
  };
  const zoomTo = (k: number, p: Point = focal(), from = seenView()): void =>
    turnTo(zoomed(from, k, p));
  const toFit = (): void => {
    const L = latest.current;
    const f = fitView(L.n, L.s);
    const o = openingView(L.n, L.s);
    turnTo(near(o.k, f.k) ? null : f);
  };
  /** Moves the picture by a hand's px. One caught on its way is drawn in where it may not be. */
  const shift = (from: View, dx: number, dy: number, page?: number): void => {
    byHand();
    const L = latest.current;
    const free = { k: from.k, x: from.x + dx, y: from.y + dy };
    if (L.doc) {
      show(free, page);
      return;
    }
    const to = moveBy(from, dx, dy, L.n, L.s);
    if (gliding() && Math.hypot(to.x - free.x, to.y - free.y) > 2) travel(to);
    else show(to);
  };
  const atFit = (): boolean => {
    const L = latest.current;
    return near(L.v.k, fitScale(L.n, L.s));
  };
  const step = (dir: 1 | -1): void => {
    const L = latest.current;
    const k = zoomStep(L.v.k, dir, L.n, L.s);
    // At either end it stands as it stood, also where it opened by itself.
    if (!near(k, L.v.k)) zoomTo(k);
  };
  /** 100%, or why this picture is not shown at it. */
  const toFull = (): void => {
    const L = latest.current;
    if (L.short) setAsked(L.props.itemKey);
    else zoomTo(1);
  };
  const say = (): void => {
    const L = latest.current;
    L.props.announce(`Zoom ${zoomName(L.v.k, L.n, L.s)}`);
  };
  /** A control's action, then the announcer says the zoom. */
  const said = (act: () => void) => () => {
    if (latest.current.props.missing || latest.current.props.page) return;
    act();
    say();
  };

  // --------------------------------------------------------- receding controls

  const [idle, setIdle] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /** The picture of which it is said why it is not shown at 100%. */
  const [asked, setAsked] = useState<ItemID | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const hovering = useRef(false);
  const menuRef = useRef(false);
  menuRef.current = menuOpen || asked === props.itemKey;
  // A paused video or loop keeps the controls, as the pointer on them does.
  const paused = useRef(false);
  const player = useRef<PlayerHandle>(null);
  const [controlsEl, setControlsEl] = useState<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(timer.current);
    const fade = () => {
      const c = controls.current;
      const focusIn = !!c && c.contains(document.activeElement);
      // Never while the pointer is over a control, focus is in one or the menu is open.
      const making = pointed.current?.making() ?? false;
      // A toast stands above a video's bar, and would go down with it from under the pointer.
      const toast = document.querySelector(".sq-toast:is(:hover, :focus-within)") !== null;
      if (hovering.current || focusIn || menuRef.current || paused.current || making || toast)
        timer.current = setTimeout(fade, IDLE_MS);
      else setIdle(true);
    };
    timer.current = setTimeout(fade, IDLE_MS);
  }, []);
  useEffect(() => {
    wake();
    return () => clearTimeout(timer.current);
  }, [wake]);

  // An edge arrow while the pointer is near the stage's left or right edge.
  const [edge, setEdge] = useState<-1 | 0 | 1>(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
      wake();
      const r = stageRect(latest.current.s);
      const x = e.clientX - r.x;
      setEdge(x >= 0 && x < EDGE ? -1 : x <= r.w && x > r.w - EDGE ? 1 : 0);
    };
    // Not a key that looks closely at a video: the controls would come over what it looks at.
    const onKey = (e: KeyboardEvent) => {
      if (isTextField(e.target) || !player.current?.quiet(e)) wake();
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [wake]);

  // What a way draws around the save can recede with these controls: the layer says when.
  useLayoutEffect(() => {
    const layer = surface.current?.closest(".sq-morph");
    layer?.toggleAttribute("data-idle", idle);
    return () => layer?.removeAttribute("data-idle");
  }, [idle]);

  // ------------------------------------------------- wheel, pinch and gestures

  // biome-ignore lint/correctness/useExhaustiveDependencies: reads the latest state by ref.
  useEffect(() => {
    const root = surface.current?.closest<HTMLElement>(".sq-morph");
    if (!root) return;
    let gesture: { v: View; p: Point; page: number } | null = null;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as Element | null;
      const zoom = e.ctrlKey || e.metaKey;
      // A page scrolls itself; a pinch or Cmd-scroll over it zooms nothing, the web view included.
      if (latest.current.props.page) {
        if (zoom) e.preventDefault();
        else wake();
        return;
      }
      // The Inspector scrolls itself; a pinch over it still never zooms the page.
      if (t?.closest?.(".sq-shell-inspector, [role='menu']")) {
        if (zoom) e.preventDefault();
        return;
      }
      wake();
      const L = latest.current;
      // The pages scroll by themselves, with the trackpad's own momentum.
      if (L.doc && !zoom && t?.closest?.(".sq-pdf")) {
        byHand();
        return;
      }
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? L.s.h : 1;
      if (zoom) {
        // WebKit's pinch comes as gesture events; Chromium's, and Cmd-scroll, as a wheel.
        if (gesture) return;
        const d = Math.max(-50, Math.min(50, e.deltaY * unit));
        pointer.current = { x: e.clientX, y: e.clientY };
        const v = seenView();
        byHand();
        show(zoomed(v, v.k * Math.exp(-d / 100), pointer.current));
      } else if (L.doc) {
        byHand();
        pages.current?.wheel(e.deltaX * unit, e.deltaY * unit);
      } else if (movable(L.v, L.n, L.s)) {
        shift(seenView(), -e.deltaX * unit, -e.deltaY * unit);
      }
    };
    type Gesture = Event & { scale?: number; clientX?: number; clientY?: number };
    const onGestureStart = (e: Gesture) => {
      e.preventDefault();
      wake();
      const p =
        typeof e.clientX === "number" && typeof e.clientY === "number"
          ? { x: e.clientX, y: e.clientY }
          : focal();
      gesture = { v: seenView(), p, page: latest.current.page };
    };
    const onGestureChange = (e: Gesture) => {
      e.preventDefault();
      if (!gesture || typeof e.scale !== "number") return;
      byHand();
      show(zoomed(gesture.v, gesture.v.k * e.scale, gesture.p), gesture.page);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gesture = null;
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("gesturestart", onGestureStart);
    root.addEventListener("gesturechange", onGestureChange);
    root.addEventListener("gestureend", onGestureEnd);
    return () => {
      root.removeEventListener("wheel", onWheel);
      root.removeEventListener("gesturestart", onGestureStart);
      root.removeEventListener("gesturechange", onGestureChange);
      root.removeEventListener("gestureend", onGestureEnd);
    };
  }, [show, wake]);

  // ------------------------------------------------------------ drag and click

  const drag = useRef<{
    id: number;
    from: Point;
    v: View;
    page: number;
    moved: boolean;
    on: boolean;
    /** The picture itself is held, to take it into another app. */
    out: boolean;
  } | null>(null);
  const carried = useRef<{ session: ItemDragSession; last: PointerEvent } | null>(null);
  /** The picture is let go: back in its place, or on its way in the system's own drag. */
  const letGo = (canceled: boolean): void => {
    const c = carried.current;
    if (!c) return;
    carried.current = null;
    c.session.end?.(c.last, canceled);
    surface.current?.closest(".sq-morph")?.removeAttribute("data-carried");
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: another save, or none: it is let go.
  useEffect(() => () => letGo(true), [props.itemKey]);
  const carry = (e: ReactPointerEvent, from: Point): void => {
    const L = latest.current;
    const { item, onDragOut, overviewSrc } = L.props;
    if (!item || !onDragOut) return;
    const r = viewRect(L.v, L.n);
    const grab = { x: (from.x - r.x) / r.w, y: (from.y - r.y) / r.h };
    const picture = { src: overviewSrc, color: cssColor(item.color ?? 0), w: L.n.w, h: L.n.h };
    const session = onDragOut(item, { pictures: [picture], grab }, e.nativeEvent);
    carried.current = { session, last: e.nativeEvent };
    surface.current?.closest(".sq-morph")?.setAttribute("data-carried", "");
  };
  /** It is taken along, and past the window's edge the host carries it on. */
  const carryOn = (e: ReactPointerEvent): void => {
    const c = carried.current;
    if (!c) return;
    c.last = e.nativeEvent;
    const { clientX: x, clientY: y } = e;
    const out = pastViewport(x, y, window.innerWidth, window.innerHeight)
      ? c.session.handOff?.(c.last)
      : undefined;
    if (!out) {
      c.session.move?.(c.last);
      return;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    letGo(true);
    out();
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    drag.current = null;
    // The words chosen beside it are let go. WebKit does so by itself; and a field that keeps the focus
    // through the press, as the words of a detail do, keeps its caret.
    if (!isTextField(document.activeElement)) getSelection()?.removeAllRanges();
    if (lens.current?.over() || pointed.current?.down(e)) return;
    const L = latest.current;
    const p = { x: e.clientX, y: e.clientY };
    const held = inside(p, viewRect(L.v, L.n));
    const moves = movable(L.v, L.n, L.s);
    // One that fits has nowhere to be moved to: it is taken along. Of a larger one Command says so.
    const out = held && (!moves || e.metaKey) && !L.props.page && L.props.onDragOut !== undefined;
    const on = held && moves && !out;
    drag.current = { id: e.pointerId, from: p, v: L.v, page: L.page, moved: false, on, out };
    // Held from the press on: a quick pull can be out of the window at its first move, and neither
    // that nor the button coming up out there would be heard here.
    if (on || out) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // A synthetic pointer cannot be captured.
      }
    }
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (pointed.current?.move(e)) return;
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.from.x;
    const dy = e.clientY - d.from.y;
    if (!d.moved && Math.hypot(dx, dy) < (d.out ? DRAG_SLOP : 3)) return;
    if (d.out && !d.moved) carry(e, d.from);
    // Caught on its way, it is held where it was caught.
    if (d.on && !d.moved && gliding()) {
      d.v = seenView();
      d.from = { x: e.clientX, y: e.clientY };
    }
    d.moved = true;
    if (d.out) {
      carryOn(e);
      return;
    }
    if (!d.on) return;
    setDragging(true);
    shift(d.v, e.clientX - d.from.x, e.clientY - d.from.y, d.page);
  };
  const endDrag = (e: ReactPointerEvent) => {
    if (pointed.current?.up(e)) return;
    if (drag.current?.id !== e.pointerId) return;
    letGo(e.type !== "pointerup");
    if (!drag.current.moved) drag.current = null;
    setDragging(false);
  };
  const onClick = (e: ReactMouseEvent) => {
    const moved = drag.current?.moved ?? false;
    drag.current = null;
    if (moved || lens.current?.click(e) || pointed.current?.click(e)) return;
    const L = latest.current;
    // Beside a page it is all ground: the picture's place holds nothing.
    if (L.props.page || !inside({ x: e.clientX, y: e.clientY }, viewRect(L.v, L.n)))
      L.props.onDismiss?.();
  };
  // Double-click toggles Fit and 100% at that point.
  const onDoubleClick = (e: ReactMouseEvent) => {
    if (lens.current?.over() || pointed.current?.making()) return;
    const L = latest.current;
    const p = { x: e.clientX, y: e.clientY };
    // The first of the two presses may have taken the picture to a detail: it counts from before.
    const first = pointed.current?.before();
    const v = first ? (first.view ?? openingView(L.n, L.s)) : L.v;
    if (!inside(p, viewRect(v, L.n))) return;
    if (!near(v.k, fitScale(L.n, L.s))) return toFit();
    const fit = fitScale(L.n, L.s);
    const o = openingView(L.n, L.s);
    if (L.short && near(maxZoom(L.n, L.s), fit)) return toFull();
    zoomTo(fit < 1 || minZoom(L.n, L.s) < fit ? 1 : Math.max(o.k, fit), p, v);
  };

  // ------------------------------------------------------------------ the page

  // A save shown as a page has no picture: the morph's image (empty or broken) never shows.
  const pageScroll = useRef<HTMLDivElement>(null);
  // A press that began on the page: a selection let go beside it clicks their shared parent.
  const pressedPage = useRef(false);
  const paged = props.page !== undefined;
  const itemKey = props.itemKey;

  // The top of the window moves it wherever neither the picture nor a page's words are.
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    return movesWindow(el, ({ clientX: x, clientY: y }) => {
      const L = latest.current;
      return !!L.props.page || !inside({ x, y }, viewRect(L.v, L.n));
    });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each item has a scroller of its own.
  useEffect(() => {
    const el = pageScroll.current;
    if (!el) return;
    return movesWindow(el, ({ target }) => !(target as Element).closest(".sq-focus-page"));
  }, [itemKey, paged]);
  useLayoutEffect(() => {
    const img = props.picture()?.image;
    img?.toggleAttribute("data-page", paged);
    return () => img?.removeAttribute("data-page");
  });

  // ------------------------------------------------------------ picking a color

  const lens = useRef<PickHandle>(null);
  /** What shows on the stage. Never the still of what moves: its colors are not those seen. */
  const shown = (p?: Point): Shown | null | false => {
    const L = latest.current;
    const pic = L.props.picture();
    // While a detail is made the pointer draws its frame.
    if (L.props.missing || L.props.page || pointed.current?.making()) return false;
    if (isUp.current) return pageShown(surface.current?.closest(".sq-morph"), p);
    if (L.doc || !pic || pic.busy) return null;
    let el: Drawn | null = pic.image;
    const kind = L.props.item?.kind;
    if (kind === "video" || kind === "gif") {
      const frame = player.current ? player.current.frame() : false;
      if (!frame) return frame;
      if (frame !== "still") el = frame;
    }
    if (!el || (el instanceof HTMLImageElement && !(el.complete && el.naturalWidth))) return null;
    const all = { el, rect: drawn() };
    return { rect: all.rect, at: () => all };
  };
  const seenIn = (): Rect => {
    const r = stageRect(latest.current.s);
    return { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 };
  };
  const pan = (dx: number, dy: number): void => {
    byHand();
    const L = latest.current;
    if (L.doc) pages.current?.wheel(-dx, -dy);
    else shift(seenView(), dx, dy);
  };

  // ------------------------------------------------------------------ details

  const plays = item ? playerOf(item, props.plays, props.file) : undefined;
  const given = props.details;
  const shows = item !== null && !props.missing && !props.page && !shut && known !== "locked";
  const captioned = inspector === 0 && !frame && shows && !held && !seen?.between;
  const svg = item !== null && isSvg(item);
  const found = props.foundOn?.(props.itemKey);
  const foundIn = found?.detail && item?.details?.find((d) => d.id === found.detail);
  pointed.current = usePointed({
    ...given,
    itemKey: props.itemKey,
    item,
    found: found?.detail,
    page: doc && !svg ? page : null,
    shows: shows && (n.w > 0 || doc !== null),
    stage: s,
    listed: inspector > 0,
    lined: captioned && !overflows(v, n, s),
    idle,
    at: seen ? viewRect(v, n) : placed(held, n, s),
    sizeOf: (of) => (doc ? sizeOf(doc, of) : n),
    drawn,
    kept: () => ({ view: latest.current.held, page: latest.current.page }),
    travel,
    pan,
    busy: () => props.picture()?.busy ?? false,
    seek: (to) => player.current?.seek(to),
    still: () => player.current?.still() ?? null,
    stands: (to) => stands.current?.(to) ?? false,
    playable: plays?.kind === "video" && unplayed !== props.itemKey,
    small: props.overviewSrc,
    tile,
    pageUrl: (of) => (item && doc ? props.pages?.url(item, of, { width: CROPS_FROM }) : undefined),
    wake,
    announce: props.announce,
    root: () => surface.current?.closest<HTMLElement>(".sq-morph") ?? null,
  });

  // ---------------------------------------------------------------- lifting out

  const [things, setThings] = useState<{ of: ItemID; subjects: PictureSubject[] } | null>(null);
  const LiftLayer = usePart(liftedPart, things !== null);
  const liftLayer = useRef<LiftHandle>(null);
  const { lift: lifts } = props;
  const canLift =
    lifts !== undefined && item?.kind === "image" && shows && !doc && !svg && !frame && n.w > 0;
  const lifting = canLift && things?.of === item.id ? things.subjects : null;
  const asking = useRef(false);
  const startLift = async () => {
    if (!canLift || lifting || asking.current) return;
    asking.current = true;
    const of = item.id;
    try {
      const [{ state, subjects }] = await Promise.all([lifts.find(of), liftedPart.load()]);
      // Asked for while the picture still flies: as soon as it has landed.
      const isHere = () => latest.current.props.itemKey === of && !!latest.current.props.picture();
      while (isHere() && latest.current.props.picture()?.busy)
        await new Promise(requestAnimationFrame);
      if (!isHere()) return;
      if (subjects.length === 0) {
        lifts.toast(state === "pending" ? LIFT_LATER : LIFT_NOTHING);
        return;
      }
      // All of it is in sight for this.
      if (!atFit()) show(null, undefined, true);
      setTimeout(
        () => latest.current.props.itemKey === of && setThings({ of, subjects }),
        Math.max(0, until.current - performance.now()),
      );
    } catch (e) {
      lifts.toast(`${LIFT_FAILED}: ${refusalText(e)}`);
    } finally {
      asking.current = false;
    }
  };
  const isLifting = lifting !== null && LiftLayer !== null;
  useLayoutEffect(() => {
    const layer = surface.current?.closest(".sq-morph");
    layer?.toggleAttribute("data-lifting", isLifting);
    return () => layer?.removeAttribute("data-lifting");
  }, [isLifting]);
  usePaletteCommands([
    {
      id: "focus.lift",
      label: "Lift Out of Its Picture",
      keywords: ["cut out", "background", "remove", "subject", "isolate"],
      shortcut: ["X"],
      icon: Scissors,
      available: () => canLift && !lifting,
      run: () => void startLift(),
    },
  ]);

  // --------------------------------------------------------------------- keys

  useImperativeHandle(
    props.ref,
    (): FocusStageHandle => ({
      canPick: () => lens.current?.can() ?? false,
      pick: () => lens.current?.start(),
      pickKey: (e) =>
        (liftLayer.current?.key(e) || lens.current?.key(e) || pointed.current?.key(e)) ?? false,
      get pointed() {
        return (pointed.current as Pointed).handle;
      },
      key(e) {
        // Escape puts a picture back that is being dragged; no other key acts on it.
        if (carried.current) {
          if (e.key === "Escape") letGo(true);
          return true;
        }
        const L = latest.current;
        if (player.current?.key(e)) return true;
        const meta = e.metaKey || e.ctrlKey;
        if (meta && !e.altKey) {
          const k = e.key;
          if (k === "0") toFit();
          else if (k === "1") {
            toFull();
            // What opens then is read out by itself.
            if (L.short) return true;
          } else if (k === "=" || k === "+") step(1);
          else if (k === "-" || k === "_" || k === "−") step(-1);
          // The app's own Cmd+2 and Cmd+3 do not act behind the focused view.
          else if (k === "2" || k === "3") return true;
          else return false;
          say();
          return true;
        }
        if (e.altKey || e.shiftKey) return false;
        if (canLift && (e.key === "x" || e.key === "X")) {
          if (!e.repeat) void startLift();
          return true;
        }
        if (e.key === "d" || e.key === "D") {
          if (!e.repeat) pointed.current?.handle.ask(true);
          return pointed.current?.making() ?? false;
        }
        if (e.key === "Escape") {
          if (pointed.current?.back()) return true;
          if (atFit() || L.props.missing || L.props.page) return false;
          toFit();
          say();
          return true;
        }
        if (L.props.page) {
          // A long note scrolls by key as a tall picture moves; one that fits, and a card or a
          // panel, leaves the keys to the view (↑ and ↓ step by grid row).
          const el = pageScroll.current;
          if (!el || el.scrollHeight <= el.clientHeight) return false;
          const page = el.clientHeight - 2 * MARGIN;
          const by = { ArrowUp: -KEY_STEP, ArrowDown: KEY_STEP, PageUp: -page, PageDown: page }[
            e.key
          ];
          if (by === undefined) return false;
          el.scrollTop += by;
          return true;
        }
        if (pages.current?.key(e)) {
          byHand();
          return true;
        }
        if (!movable(L.v, L.n, L.s)) return false;
        // One view's height: the stage below the controls, less the margin at its foot.
        const page = fitArea(L.s).h;
        const moves: Record<string, [number, number]> = {
          ArrowLeft: [KEY_STEP, 0],
          ArrowRight: [-KEY_STEP, 0],
          ArrowUp: [0, KEY_STEP],
          ArrowDown: [0, -KEY_STEP],
          PageUp: [0, page],
          PageDown: [0, -page],
        };
        const m = moves[e.key];
        // A tall picture opens at the width that fits: beside it there is nothing to move to, and
        // ← and → go to the save before and the next one, as on any other.
        if (!m || (m[0] !== 0 && !movableAcross(L.v, L.n, L.s))) return false;
        shift(seenView(), m[0], m[1]);
        return true;
      },
    }),
  );

  // ----------------------------------------------------------------- render

  const r = readout(v.k, n, s);
  const stage = stageRect(s);
  const capsule = useRef<HTMLDivElement>(null);
  // Close, and what stands before it.
  const corner =
    1 + (props.inspectorSwitch ? 1 : 0) + (props.onKeepInSight ? 1 : 0) + (canLift ? 1 : 0);
  const over = (!doc || held !== null) && overflows(v, n, s);
  const at = seen ? viewRect(v, n) : placed(held, n, s);
  const { place } = props;
  const first = !place || place.index <= 0;
  const last = !place || (place.index >= place.count - 1 && !place.more);
  const hold = {
    onPointerEnter: () => {
      hovering.current = true;
    },
    onPointerLeave: () => {
      hovering.current = false;
      wake();
    },
  };
  // A zoomed picture passes under the Inspector: its glass comes (inspector.css).
  const under = inspector > 0 && over && at.x + at.w > stage.x + stage.w + 0.5;
  useLayoutEffect(() => {
    const layer = surface.current?.closest<HTMLElement>(".sq-morph");
    // On its way back a picture is still under it for a moment, and so its glass stays that long.
    if (under || !gliding()) layer?.toggleAttribute("data-under", under);
    else {
      const gone = setTimeout(() => layer?.removeAttribute("data-under"), LEAVES_MS);
      return () => clearTimeout(gone);
    }
  });
  useLayoutEffect(() => {
    const layer = surface.current?.closest<HTMLElement>(".sq-morph");
    return () => layer?.removeAttribute("data-under");
  }, []);
  const seg = (on: boolean) => ({
    className: "sq-unbutton sq-focus-seg",
    "aria-pressed": on,
  });
  const readoutButton =
    r.on === "readout" ? (
      <Menu
        open={menuOpen}
        onOpenChange={(o) => {
          setMenuOpen(o);
          if (o) return;
          wake();
          // The readout may be gone (a choice of Fit or 100%): focus goes to what is now on.
          requestAnimationFrame(() =>
            capsule.current
              ?.querySelector<HTMLElement>("[aria-pressed='true'], [data-on]")
              ?.focus({ preventScroll: true }),
          );
        }}
      >
        <MenuTrigger
          render={
            <button type="button" className="sq-unbutton sq-focus-seg" data-on="">
              {r.text}
            </button>
          }
        />
        <MenuContent anchor={capsule} align="start" sideOffset={8} label="Zoom" finalFocus={false}>
          <MenuItem shortcut="⌘0" onClick={said(() => toFit())}>
            Fit
          </MenuItem>
          <MenuItem shortcut="⌘1" onClick={short ? toFull : said(() => zoomTo(1))}>
            100%
          </MenuItem>
          <MenuSeparator />
          <MenuItem shortcut="⌘+" onClick={said(() => step(1))}>
            Zoom In
          </MenuItem>
          <MenuItem shortcut="⌘−" onClick={said(() => step(-1))}>
            Zoom Out
          </MenuItem>
        </MenuContent>
      </Menu>
    ) : null;

  // A control that goes away with focus in it (the readout at 100%, or moving to the other side
  // of 100%; an edge arrow at the first or last item) hands focus on rather than to the page.
  const lastFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const onFocusIn = (e: FocusEvent) => {
      lastFocus.current = e.target instanceof HTMLElement ? e.target : null;
    };
    c.addEventListener("focusin", onFocusIn);
    return () => c.removeEventListener("focusin", onFocusIn);
  }, []);
  useLayoutEffect(() => {
    const was = lastFocus.current;
    if (!was || was.isConnected) return;
    lastFocus.current = null;
    if (!focusIsFree()) return;
    const side = was.dataset.side;
    const to = side
      ? controls.current?.querySelectorAll<HTMLElement>(".sq-focus-counter button")[
          side === "previous" ? 0 : 1
        ]
      : capsule.current?.querySelector<HTMLElement>("[aria-pressed='true'], [data-on]");
    to?.focus({ preventScroll: true });
  });

  // At twice the overview's own width.
  const overviewSrc =
    over && page > 1 && item ? props.pages?.url(item, page, { width: 192 }) : props.overviewSrc;
  const o = overviewSize(n);
  const f = overviewFrame(v, n, s);
  const frameDrag = useRef<{ id: number; from: Point; v: View } | null>(null);
  const onOverviewDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const L = latest.current;
    const box = e.currentTarget.getBoundingClientRect();
    const p = { x: e.clientX - box.left, y: e.clientY - box.top };
    const fr = overviewFrame(L.v, L.n, L.s);
    // A press outside the frame brings the frame there first.
    let start = L.v;
    byHand();
    if (!inside(p, fr)) {
      start = moveByOverview(L.v, p.x - (fr.x + fr.w / 2), p.y - (fr.y + fr.h / 2), L.n, L.s);
      show(start);
    }
    frameDrag.current = { id: e.pointerId, from: { x: e.clientX, y: e.clientY }, v: start };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic pointer cannot be captured.
    }
  };
  const onOverviewMove = (e: ReactPointerEvent) => {
    const d = frameDrag.current;
    if (!d || d.id !== e.pointerId) return;
    const L = latest.current;
    show(moveByOverview(d.v, e.clientX - d.from.x, e.clientY - d.from.y, L.n, L.s));
  };
  const onOverviewUp = () => {
    frameDrag.current = null;
  };

  const foot = footMargin(s);
  const ground = {
    // The words of a frame keep the focus while the frame is held.
    onMouseDown: (e: ReactMouseEvent) => pointed.current?.making() && e.preventDefault(),
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    // However the pointer went, what was taken along is not left hanging.
    onLostPointerCapture: () => letGo(true),
    onClick,
    onDoubleClick,
  };
  return (
    <>
      {plays ? (
        <FocusPlayer
          key={`${props.itemKey} ${plays.src}`}
          ref={player}
          kind={plays.kind}
          src={plays.src}
          mime={plays.mime}
          tile={tile}
          base={openingRect(n, s)}
          at={at}
          room={{
            start: stage.x,
            left: over ? stage.x + 24 + o.w + 12 : 0,
            right: stage.x + stage.w,
            // Clear of what stands at the foot, when the picture runs under it.
            bottom: foot > MARGIN ? stage.h - foot : stage.h,
          }}
          pixels={pixels}
          busy={() => props.picture()?.busy ?? false}
          picture={() => props.picture()?.image ?? null}
          controls={controlsEl}
          hold={hold}
          onHold={(p) => {
            paused.current = p;
          }}
          wake={wake}
          announce={props.announce}
          onKeep={
            item && item.trashedAt === undefined && given
              ? (el, at) => keepShown(given.client, item, el, at, given.undo.toast)
              : undefined
          }
          moments={item?.details?.some((d) => d.place.at !== undefined) ?? false}
          onStand={onStand}
          onFail={() => setUnplayed(props.itemKey)}
          file={plays.file}
        />
      ) : null}
      <div
        ref={surface}
        className="sq-focus-stage"
        data-movable={movable(v, n, s) || undefined}
        data-dragging={dragging || undefined}
        {...ground}
        aria-hidden="true"
      />
      {doc && item && props.pages ? (
        <PdfPages
          key={props.itemKey}
          ref={pages}
          doc={doc}
          item={item}
          name={cleanName(itemName(item)) || itemLabel(item)}
          url={props.pages.url}
          version={props.pages.version}
          stage={s}
          zoom={held?.k ?? null}
          start={Math.min(doc.count, found?.page ?? foundIn?.place.page ?? 1)}
          cover={props.overviewSrc}
          room={isSvg(item) ? room : null}
          busy={() => props.picture()?.busy ?? false}
          onUp={onUp}
          onAt={onAt}
          surface={ground}
          movable={held !== null && movable(v, n, s)}
          dragging={dragging}
          over={(of, at) => pointed.current?.marks(svg ? null : of, at)}
          onGlide={onPagesGlide}
        />
      ) : null}
      {props.page ? (
        // A click beside the page closes, as the ground does.
        // biome-ignore lint/a11y/useKeyWithClickEvents: Escape and Space close from the keyboard.
        // biome-ignore lint/a11y/noStaticElementInteractions: the ground, not a control.
        <div
          key={props.itemKey}
          ref={pageScroll}
          className="sq-focus-page-scroll"
          data-kind={props.page.page.kind}
          style={{ left: stage.x, width: stage.w, "--sq-stage-foot": `${foot}px` } as CSSProperties}
          onPointerDown={(e) => {
            pressedPage.current = !!(e.target as Element).closest(".sq-focus-page");
          }}
          onClick={(e) => {
            if (pressedPage.current || (e.target as Element).closest(".sq-focus-page")) return;
            props.onDismiss?.();
          }}
        >
          {props.page.page.kind === "note" ? (
            <NotePage page={props.page.page} alone={!inspector} edit={props.page.note} />
          ) : props.page.page.kind === "link" ? (
            <LinkPage
              page={props.page.page}
              alone={!inspector}
              onOpen={props.page.onOpenLink}
              picture={props.page.picture}
            />
          ) : (
            <FilePage
              page={props.page.page}
              alone={!inspector}
              file={props.page.file}
              why={shut ?? props.page.why}
            />
          )}
        </div>
      ) : null}
      {doc && isUp.current
        ? null
        : pointed.current.marks(doc && !svg ? page : null, doc ? viewRect(v, n) : at)}
      {pointed.current.beside}
      <div
        ref={(el) => {
          controls.current = el;
          setControlsEl(el);
        }}
        className="sq-focus-controls"
        data-idle={idle || undefined}
        // From the window's edge, so what is placed by where the picture is needs no correction.
        style={{ width: stage.x + stage.w, "--sq-stage-left": `${stage.x}px` } as CSSProperties}
      >
        {place ? (
          <Glass
            className="sq-focus-capsule sq-focus-counter"
            role="group"
            aria-label="Items"
            {...hold}
          >
            <Tooltip content="Previous" keys={["K"]}>
              <IconButton
                label="Previous"
                tone="on-glass"
                aria-disabled={first || undefined}
                onClick={() => !first && props.onStep(-1)}
              >
                <Icon icon={ChevronLeft} />
              </IconButton>
            </Tooltip>
            <span className="sq-focus-count">
              {count(place.index + 1)} of {count(place.count)}
            </span>
            <Tooltip content="Next" keys={["J"]}>
              <IconButton
                label="Next"
                tone="on-glass"
                aria-disabled={last || undefined}
                onClick={() => !last && props.onStep(1)}
              >
                <Icon icon={ChevronRight} />
              </IconButton>
            </Tooltip>
          </Glass>
        ) : null}
        {pageCount > 1 ? (
          <PageSign page={page} count={pageCount} pages={doc ? pages : undefined} hold={hold} />
        ) : null}
        {zooms ? (
          <Glass
            ref={capsule as Ref<HTMLElement>}
            className="sq-focus-capsule sq-focus-zoom"
            style={{
              right: s.w >= BESIDE_FROM && inspector ? MARGIN_SIDE : zoomRight(corner) - inspector,
            }}
            role="group"
            aria-label="Zoom"
            {...hold}
          >
            <Tooltip content="Zoom Out" keys={["⌘", "−"]}>
              <IconButton
                label="Zoom Out"
                tone="on-glass"
                aria-disabled={v.k <= minZoom(n, s) * (1 + 1e-3) || undefined}
                onClick={said(() => step(-1))}
              >
                <Icon icon={Minus} />
              </IconButton>
            </Tooltip>
            <button type="button" {...seg(r.on === "fit")} onClick={said(() => toFit())}>
              Fit
            </button>
            {r.on === "readout" && !r.after ? readoutButton : null}
            {short ? (
              <FocusFullSize
                file={props.file}
                open={asked === props.itemKey}
                onOpenChange={(o) => {
                  setAsked(o ? props.itemKey : null);
                  if (!o) wake();
                }}
              />
            ) : (
              <button type="button" {...seg(r.on === "100")} onClick={said(() => zoomTo(1))}>
                100%
              </button>
            )}
            {r.on === "readout" && r.after ? readoutButton : null}
            <Tooltip content="Zoom In" keys={["⌘", "+"]}>
              <IconButton
                label="Zoom In"
                tone="on-glass"
                aria-disabled={v.k >= maxZoom(n, s) - 1e-6 || undefined}
                onClick={said(() => step(1))}
              >
                <Icon icon={Plus} />
              </IconButton>
            </Tooltip>
          </Glass>
        ) : null}
        {inspector === 0 && zooms && !held && !over && !seen?.between && props.item ? (
          <FocusCaption
            item={props.item}
            hint={pointed.current.hint}
            at={{ ...at, h: at.h + room }}
            stageWidth={stage.w}
            margin={MARGIN_SIDE}
          />
        ) : null}
        {first ? null : (
          <IconButton
            label="Previous"
            tabIndex={-1}
            tone="on-glass"
            className="sq-glass sq-focus-edge"
            data-side="previous"
            data-shown={(edge === -1 && !dragging) || undefined}
            onClick={() => props.onStep(-1)}
            {...hold}
          >
            <Icon icon={ChevronLeft} size={18} />
          </IconButton>
        )}
        {last ? null : (
          <IconButton
            label="Next"
            tabIndex={-1}
            tone="on-glass"
            className="sq-glass sq-focus-edge"
            data-side="next"
            data-shown={(edge === 1 && !dragging) || undefined}
            onClick={() => props.onStep(1)}
            {...hold}
          >
            <Icon icon={ChevronRight} size={18} />
          </IconButton>
        )}
        {over ? (
          <Glass className="sq-focus-overview" shape="none" aria-hidden="true" {...hold}>
            <div
              className="sq-focus-overview-picture"
              style={{ width: o.w, height: o.h }}
              onPointerDown={onOverviewDown}
              onPointerMove={onOverviewMove}
              onPointerUp={onOverviewUp}
              onPointerCancel={onOverviewUp}
            >
              {overviewSrc ? (
                <img
                  className="sq-focus-overview-image"
                  style={{ backgroundColor: tile }}
                  src={overviewSrc}
                  alt=""
                  draggable={false}
                />
              ) : null}
              <div
                className="sq-focus-overview-frame"
                style={{
                  width: f.w,
                  height: f.h,
                  transform: `translate(${f.x}px, ${f.y}px)`,
                }}
              />
            </div>
          </Glass>
        ) : null}
        {shut && !props.page ? (
          <PdfPanel
            why={shut}
            file={props.file}
            style={{ left: stage.x + stage.w / 2, maxWidth: stage.w - 24 }}
          />
        ) : null}
        {props.missing ? (
          // The panel for a video that cannot be played, centered in the stage on the plain card's grey fill.
          <div
            className="sq-focus-failed sq-focus-card"
            data-missing=""
            style={{ left: stage.x + stage.w / 2, maxWidth: stage.w - 24 }}
          >
            <div className="sq-focus-failed-said" role="status">
              <Icon icon={FileQuestion} size={24} />
              <p className="sq-focus-failed-title">{props.missing.title}</p>
            </div>
            <Button variant="neutral" size="sm" onClick={once(() => props.missing?.onTrash())}>
              Move to Trash
            </Button>
          </div>
        ) : null}
      </div>
      {lifting && LiftLayer && lifts && item ? (
        <LiftLayer
          ref={liftLayer}
          key={item.id}
          item={item}
          name={itemName(item)}
          subjects={lifting}
          at={at}
          middle={stage.x + stage.w / 2}
          url={(lift, pixels) => lifts.url(item, lift, pixels)}
          out={lifts.out}
          toast={lifts.toast}
          announce={props.announce}
          onEnd={() => {
            setThings(null);
            surface.current?.closest<HTMLElement>(".sq-morph")?.focus({ preventScroll: true });
          }}
        />
      ) : null}
      {frame || !props.onDismiss ? null : (
        <FocusCorner
          inspector={props.inspectorSwitch}
          onKeepInSight={props.onKeepInSight}
          onLift={canLift ? () => void startLift() : undefined}
          onClose={props.onDismiss}
          hold={hold}
        />
      )}
      <PickColor
        ref={lens}
        itemKey={props.itemKey}
        shown={shown}
        room={seenIn}
        pan={pan}
        announce={props.announce}
      />
    </>
  );
}
