// Details on the open picture: the parts of it somebody pointed at. This is the stage's side: which
// one is under the pointer, going to one and back, and making or changing one, by the pointer and by
// the keys. The stage asks it about a press before it does anything with it itself, as it asks the
// lens; Marks.tsx draws the corners, Beside.tsx what stands beside a part, PointedList.tsx the list
// in the Inspector.
//
// What is so changes at once, never at a frame or at the end of a movement: a covered window has
// neither. A movement only draws the way there.
import type { DetailID, Item, ItemDetail, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { prefersReducedMotion } from "@squurl/tokens";
import { ScanSearch } from "lucide-react";
import {
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { PictureFlight } from "../grid/morph.ts";
import { usePaletteCommands } from "../palette/registry.ts";
import { isTextField } from "../shell/keys.ts";
import { playbackKey } from "../shell/playback.ts";
import type { UndoLog } from "../shell/useUndoLog.ts";
import {
  footMargin,
  MARGIN,
  MARGIN_TOP,
  type Point,
  type Rect,
  type Size,
  type Stage,
  stageRect,
  type View,
} from "../shell/zoom.ts";
import { Beside, Field, Hint } from "./Beside.tsx";
import { type Copy, copyOf, inksOf } from "./ink.ts";
import { fullText, refusalOf, type Shown, STILL_THERE, unsent, unsentWords } from "./kept.ts";
import { cornerOf, Mark } from "./Marks.tsx";
import {
  ALL_SHOWN,
  between,
  byKey,
  clearness,
  distanceTo,
  type Frame,
  frameIn,
  frameWords,
  type Grip,
  gripAt,
  keyWords,
  LEAST,
  OUT,
  partAt,
  pulled,
  pushed,
  rectOn,
  sameFrame,
  showsCorner,
  viewOf,
} from "./places.ts";
import { cancelRides, ride } from "./ride.ts";
import {
  AT_REST,
  type CropSource,
  type PointedHandle,
  type PointedState,
  rowsShown,
} from "./state.ts";

const DRAG = "Drag over a part of the picture";
const BY_KEYS = "Arrows move it, ⇧ sizes it";
/** The same, heard: a sign is not a word. */
const BY_KEYS_HEARD = "The arrow keys move it, and with Shift they size it";
const ADJUST = "Drag the frame or its corners";
/** What a detail's corners show at while the pointer is on another part of the picture. */
const QUIET = 0.72;
/** One smaller than this on the screen is gone to before its frame is changed. */
const EASY = 40;
const OPEN_MENU = "[role='menu']:not([hidden])";
/** The most of a way is behind the picture after this. */
const WAY_MS = 250;
/** A press that moves less than this draws nothing. */
const SLOP = 3;

/** What the changes to a picture's details need of the window. */
export interface PointedWith {
  readonly client: CoreClient;
  readonly undo: Pick<UndoLog, "toast" | "begin">;
  /** The stage's record of an item, as answered. */
  take(id: ItemID, item: Item | null): void;
  /** The whole picture, as the stage shows it. */
  readonly full: string | undefined;
}

export interface PointedOnStage extends Partial<PointedWith> {
  itemKey: ItemID;
  /** Its record; null until it is here, and once it is gone. */
  item: Item | null;
  /** The detail whose words a search found it by. */
  found: DetailID | undefined;
  /** The page of a PDF that shows; null for anything else. */
  page: number | null;
  /** A picture shows that can be gone into. */
  shows: boolean;
  stage: Stage;
  /** The Inspector stands beside the picture. */
  listed: boolean;
  /** The line under the picture can say what to do. */
  lined: boolean;
  /** The view's controls have receded, and the corners with them. */
  idle: boolean;
  /** Where the picture shown is at rest. */
  at: Rect;
  sizeOf(page: number): Size;
  /** Where it is drawn now: on its way while it moves. */
  drawn(): Rect;
  /** The view as it is kept (null: as it opened), and its page. */
  kept(): Kept;
  /** Takes the picture there, drawing the way. */
  travel(view: View | null, page: number): void;
  pan(dx: number, dy: number): void;
  /** The picture still flies in from its card. */
  busy(): boolean;
  /** To a moment of a video, where it stands. */
  seek(at: number): void;
  /** Stops a video on the frame that is seen, and says its moment; null where it cannot. */
  still(): Promise<number> | null;
  /** A video stands on the frame of this moment. */
  stands(at: number): boolean;
  /** It is a video that can be played, and so stand on a frame. */
  playable: boolean;
  /** A small copy of the whole picture. */
  small: string | undefined;
  tile: string | undefined;
  pageUrl(page: number): string | undefined;
  wake(): void;
  announce(text: string): void;
  root(): HTMLElement | null;
}

export interface Kept {
  readonly view: View | null;
  readonly page: number;
}

/** A frame that is being made or changed. */
interface Hand {
  readonly frame: Frame;
  readonly page: number | null;
  /** The moment of a video that a new one is of, known once the video stands. */
  readonly moment?: Promise<number> | null;
  /** The detail whose frame it is; null for a new one. */
  readonly of: ItemDetail | null;
  /** The arrows put it there: the pointer takes over once it moves. */
  readonly byKeys: boolean;
  /** Its words are being written. */
  readonly field: boolean;
  /** On its way to the core. */
  readonly saving: boolean;
  /** Why the core did not take it, which stands beside its words. */
  readonly refusal?: string | undefined;
}

interface Now {
  /** The pointer is on the picture, with nothing over it there. */
  over: boolean;
  pointer: Point | null;
  hot: DetailID | null;
  /** The list lit it. */
  byList: boolean;
  gone: DetailID | null;
  asked: boolean;
  hand: Hand | null;
  open: boolean;
  fresh: DetailID | null;
  /** The cursor over what is held or could be. */
  cursor: string | null;
}
const NOTHING: Now = {
  over: false,
  pointer: null,
  hot: null,
  byList: false,
  gone: null,
  asked: false,
  hand: null,
  open: false,
  fresh: null,
  cursor: null,
};

const NONE: readonly ItemDetail[] = [];
const at = (e: { clientX: number; clientY: number }): Point => ({ x: e.clientX, y: e.clientY });
const cursorOf = ({ x, y }: Grip): string =>
  x === 0 && y === 0
    ? "move"
    : x === 0
      ? "ns-resize"
      : y === 0
        ? "ew-resize"
        : x === y
          ? "nwse-resize"
          : "nesw-resize";

export interface Pointed {
  handle: PointedHandle;
  /** Something is being made: the controls stay, and the lens stays away. */
  making(): boolean;
  /** A press on the stage; true when it is taken, and then the drag and the click of it are too. */
  down(e: ReactPointerEvent): boolean;
  move(e: ReactPointerEvent): boolean;
  up(e: ReactPointerEvent): boolean;
  click(e: ReactMouseEvent): boolean;
  /** The view a double click counts from: the one before its first press went somewhere. */
  before(): Kept | null;
  /** A key while something is being made, before anything else has it. */
  key(e: KeyboardEvent): boolean;
  /** Back to the view before the picture went to a detail; false where it did not. */
  back(): boolean;
  /** The person moved the picture themselves: there is no way back to keep. */
  left(): void;
  /** What stands on the stage goes the picture's way with it. */
  rides(way: PictureFlight): void;
  /** The corners on a page, or on the picture, drawn at `rect` of what holds them. */
  marks(page: number | null, rect: Rect): ReactElement | null;
  /** What stands beside a part, over all of the picture. */
  beside: ReactElement | null;
  /** What to do, for the line under the picture. */
  hint: string | null;
}

export function usePointed(p: PointedOnStage): Pointed {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  // Read and written between renders too: an answer, a key and a press can come in one frame.
  const now = useRef<Now>(NOTHING);
  const set = (change: Partial<Now>) => {
    const was = now.current;
    if ((Object.keys(change) as (keyof Now)[]).every((k) => was[k] === change[k])) return;
    now.current = { ...was, ...change };
    draw();
  };
  const props = useRef(p);
  props.current = p;
  const N = now.current;

  const details = p.item?.details ?? NONE;
  const video = p.item?.kind === "video";
  // On a video each is of a moment, and there while the video stands on that frame. One of its still,
  // which it need not show at any time, is there only once it was gone to.
  const here = details.filter(({ id, place }) =>
    video
      ? place.at === undefined
        ? id === N.gone
        : p.stands(place.at)
      : p.page === null || place.page === p.page,
  );
  const can = p.shows && p.item !== null && (!video || p.playable) && p.client !== undefined;
  const pressable = video ? here.filter((d) => d.place.at !== undefined) : here;
  const live = useRef({ details, here: pressable, can });
  live.current = { details, here: pressable, can };
  const find = (id: DetailID | null) => live.current.details.find((d) => d.id === id);

  const making = () => now.current.asked || now.current.hand !== null;
  const { asked, hand } = N;
  const hint = hand
    ? hand.field || hand.saving
      ? null
      : hand.of
        ? ADJUST
        : hand.byKeys
          ? BY_KEYS
          : DRAG
    : asked
      ? DRAG
      : null;

  // ------------------------------------------------------------ what the list reads

  const heard = useRef(new Set<() => void>());
  const told = useRef<PointedState>(AT_REST);
  const { hot, gone, open, fresh } = N;
  useLayoutEffect(() => {
    const next: PointedState = { can, hot, gone, hint, open, fresh };
    const was = told.current;
    if ((Object.keys(next) as (keyof PointedState)[]).every((k) => next[k] === was[k])) return;
    told.current = next;
    for (const fn of heard.current) fn();
  }, [can, hot, gone, hint, open, fresh]);

  // --------------------------------------------------------------- there, and back

  /** The view before the picture went to the first of the details it is among now. */
  const before = useRef<Kept | null>(null);
  /** When it last set out, there or back: words beside a part wait until it is there. */
  const setOut = useRef(Number.NEGATIVE_INFINITY);
  /** The view before the first of two presses, for a double click. */
  const pressed = useRef<Kept | null>(null);

  const go = (id: DetailID): void => {
    const d = find(id);
    const P = props.current;
    if (!d) return;
    if (now.current.gone === id) {
      back();
      return;
    }
    if (!P.shows) return;
    before.current ??= P.kept();
    const { place } = d;
    const page = place.page ?? 1;
    set({ gone: id, fresh: null });
    if (place.at !== undefined) P.seek(place.at);
    setOut.current = performance.now();
    P.wake();
    P.travel(viewOf(place, P.sizeOf(page), P.stage), page);
    P.announce(d.words ?? frameWords(place));
  };
  const back = (): boolean => {
    const to = before.current;
    if (now.current.gone === null || !to) return false;
    before.current = null;
    set({ gone: null });
    const P = props.current;
    P.wake();
    setOut.current = performance.now();
    P.travel(to.view, to.page);
    P.announce("Back");
    return true;
  };
  const left = (): void => {
    before.current = null;
    set({ gone: null });
  };

  // --------------------------------------------------------------- making one

  const words = useRef("");
  const toStage = () => props.current.root()?.focus({ preventScroll: true });
  const room = (): Rect => {
    const { stage } = props.current;
    const r = stageRect(stage);
    // Clear of the view's controls, and of what stands at the foot where a picture is sorted.
    const foot = footMargin(stage) > MARGIN ? footMargin(stage) : MARGIN / 2;
    return { x: r.x + 8, y: MARGIN_TOP - 4, w: r.w - 16, h: r.h - MARGIN_TOP + 4 - foot };
  };

  const isVideo = () => props.current.item?.kind === "video";
  const ask = (byKeys: boolean): void => {
    const P = props.current;
    if (!live.current.can) return;
    // Said before there is a frame and words that nothing would take.
    const { hand } = now.current;
    const full = fullText(live.current.details, shown(), hand && !hand.of ? 1 : 0);
    if (full) {
      P.undo?.toast(full);
      return;
    }
    // A frame is drawn on what stands still. One that is not there yet cannot.
    if (isVideo() && P.still() === null) return;
    if (hand) keep();
    left();
    P.wake();
    // Its keys come from the view, not from a button that would take them.
    toStage();
    const frame = frameIn(stageRect(P.stage), P.at);
    set({
      asked: true,
      hot: null,
      hand: byKeys
        ? { frame, page: P.page, of: null, byKeys: true, field: false, saving: false }
        : null,
    });
    P.announce(byKeys ? `${BY_KEYS_HEARD}. ${frameWords(frame)}` : DRAG);
  };
  const cancel = (): void => {
    if (!making()) return;
    const { hand } = now.current;
    held.current = null;
    set({ asked: false, hand: null, cursor: null });
    toStage();
    props.current.announce(hand?.of ? "The frame is as it was" : "No detail added");
  };
  /** The frame stands: now its words. */
  const write = (frame: Frame, page: number | null): void => {
    words.current = "";
    set({
      asked: false,
      cursor: null,
      hand: {
        frame,
        page,
        // Asked for now: the words can take long, and the video may be left with them.
        moment: isVideo() ? props.current.still() : null,
        of: null,
        byKeys: false,
        field: true,
        saving: false,
      },
    });
  };
  /** The menu a frame was asked for from: on its way out it is still in the page, with the focus. */
  const leaving = useRef<Element | null>(null);
  const adjust = (id: DetailID): void => {
    const d = find(id);
    const P = props.current;
    if (!d || !live.current.can) return;
    leaving.current = document.querySelector(OPEN_MENU);
    if (now.current.hand) keep();
    const page = d.place.page ?? 1;
    const r = rectOn(d.place, P.at);
    const seen = stageRect(P.stage);
    const small = Math.min(r.w, r.h) < EASY;
    const outside =
      r.x < seen.x || r.y < seen.y || r.x + r.w > seen.x + seen.w || r.y + r.h > seen.y + seen.h;
    const { at: when } = d.place;
    if (now.current.gone !== id && (small || outside || page !== (P.page ?? 1))) go(id);
    else if (when !== undefined && !P.stands(when)) P.seek(when);
    left();
    P.wake();
    toStage();
    const { x, y, width, height } = d.place;
    set({
      asked: false,
      hot: null,
      hand: {
        frame: { x, y, width, height },
        page: d.place.page ?? null,
        of: d,
        byKeys: false,
        field: false,
        saving: false,
      },
    });
    P.announce(`${BY_KEYS_HEARD}. ${frameWords(d.place)}`);
  };

  /** Puts what the core answered in the stage's record, before the core's own word of it comes. */
  const took = (id: ItemID, change: (all: readonly ItemDetail[]) => ItemDetail[]): void => {
    const P = props.current;
    if (P.item?.id !== id) return;
    const { details: all = [], ...item } = P.item;
    const next = change(all);
    P.take?.(id, next.length > 0 ? { ...item, details: next } : item);
  };
  const instead = (d: ItemDetail) => (all: readonly ItemDetail[]) =>
    all.map((x) => (x.id === d.id ? d : x));
  const shown = (): Shown => (props.current.page === null ? "picture" : "PDF");
  const refused = (what: string, e: unknown) =>
    props.current.undo?.toast(refusalOf(what, e, shown()));

  /** Whether the stage is still there: an answer can come after it. */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** Sends a new one. What the core does not take is as it was, its words in it and the reason
   * beside them; or it waits until its picture is opened again. */
  const send = (itemKey: ItemID, h: Hand, said: string): void => {
    const { client, undo } = props.current;
    if (!client || !undo) return;
    let when: number | undefined;
    const add = () =>
      client.call("details.add", {
        itemId: itemKey,
        place: {
          ...h.frame,
          ...(h.page === null ? {} : { page: h.page }),
          ...(when === undefined ? {} : { at: when }),
        },
        ...(said ? { words: said } : {}),
      });
    const made = h.moment
      ? h.moment.then((at) => {
          when = at;
          return add();
        })
      : add();
    undo.begin(made.then((r) => [r.activityId]));
    const here = () => alive.current && props.current.itemKey === itemKey;
    made.then(
      (r) => {
        took(itemKey, (all) => [...all.filter((d) => d.id !== r.detail.id), r.detail]);
        if (now.current.hand === h) set({ hand: null });
        // It shows where it lands: a list that would fold it away opens. One with room for it stays
        // as it is, so that what an agent adds after it does not unfold the list.
        if (here()) {
          const before = live.current.details.filter((d) => d.id !== r.detail.id).length;
          const hides = before >= rowsShown(before + 1, false);
          set({ fresh: r.detail.id, open: now.current.open || hides });
        }
        props.current.announce("Added the detail");
      },
      (e: unknown) => {
        const refusal = refusalOf(
          "Could not add the detail",
          e,
          h.page === null ? "picture" : "PDF",
          "item",
        );
        const free = now.current.hand === h || (!now.current.hand && !now.current.asked);
        if (here() && free) {
          words.current = said;
          set({ asked: false, hand: { ...h, field: true, saving: false, refusal } });
          return;
        }
        unsent.set(itemKey, { frame: h.frame, page: h.page, at: when, words: said, refusal });
        undo.toast(refusal, undefined, { description: [STILL_THERE] });
      },
    );
  };

  const keep = (): void => {
    const { client, undo, itemKey, announce } = props.current;
    const { hand: h } = now.current;
    if (!h || h.saving || !client || !undo) return;
    held.current = null;
    if (h.of) {
      const { of } = h;
      const { at } = of.place;
      const place = {
        ...h.frame,
        ...(h.page === null ? {} : { page: h.page }),
        ...(at === undefined ? {} : { at }),
      };
      if (sameFrame(of.place, h.frame)) {
        set({ hand: null, cursor: null });
        return;
      }
      set({ hand: { ...h, saving: true }, cursor: null });
      const made = client.call("details.update", { id: of.id, place });
      undo.begin(made.then((r) => (r.activityId ? [r.activityId] : undefined)));
      made.then(
        (r) => {
          took(itemKey, instead(r.detail));
          if (now.current.hand?.of === of) set({ hand: null });
          announce("Saved the frame");
        },
        (e: unknown) => {
          if (now.current.hand?.of === of) set({ hand: { ...h, saving: false } });
          refused("Could not save the frame", e);
        },
      );
      return;
    }
    // By the arrows, a frame without its words is not done: a press beside it leaves it.
    if (!h.field) {
      set({ hand: null, asked: false, cursor: null });
      return;
    }
    const sent: Hand = { ...h, saving: true, refusal: undefined };
    set({ hand: sent, asked: false, cursor: null });
    send(itemKey, sent, words.current.trim());
  };

  const say = async (id: DetailID, text: string): Promise<void> => {
    const { client, undo, itemKey } = props.current;
    if (!client || !undo) return;
    const d = find(id);
    const made = client.call("details.update", { id, words: text || null });
    undo.begin(made.then((r) => (r.activityId ? [r.activityId] : undefined)));
    try {
      took(itemKey, instead((await made).detail));
    } catch (e) {
      const refusal = refusalOf("Could not save the words", e, shown());
      // Its row says why, beside what was written. A row that is gone cannot.
      if (!alive.current || props.current.itemKey !== itemKey) {
        // Of one that is gone as well, they wait as a new one's.
        const whole: ItemDetail["place"] = { x: 0, y: 0, width: 1, height: 1 };
        const { page = null, at, ...frame } = d?.place ?? whole;
        if (d && (e as { code?: unknown }).code === "NOT_FOUND")
          unsent.set(itemKey, { frame, page, at, words: text, refusal });
        else unsentWords.set(id, { words: text, refusal });
        undo.toast(refusal, undefined, { description: [STILL_THERE] });
      }
      throw new Error(refusal);
    }
  };
  const remove = async (id: DetailID): Promise<void> => {
    const { client, undo, itemKey } = props.current;
    if (!client || !undo) return;
    try {
      const r = await client.call("details.remove", { id });
      took(itemKey, (all) => all.filter((d) => d.id !== id));
      undo.toast("Removed the detail", [r.activityId]);
    } catch (e) {
      refused("Could not remove the detail", e);
      throw e;
    }
  };

  // ------------------------------------------------------------ the pointer on the picture

  /** What a press holds: a side of the frame in the hand, or the point where a new one begins. */
  const held = useRef<{
    id: number;
    from: Point;
    /** Where it began, as fractions of the picture: it may be scrolled meanwhile. */
    start: Point;
    grip: Grip | null;
    frame: Frame | null;
    was: Hand | null;
    moved: boolean;
  } | null>(null);
  const mine = useRef(false);

  const down = (e: ReactPointerEvent): boolean => {
    mine.current = making();
    if (!mine.current) return false;
    const P = props.current;
    const { hand: h } = now.current;
    if (h?.saving) return true;
    const from = at(e);
    const on = P.drawn();
    const grip = h && h.page === P.page ? gripAt(from, rectOn(h.frame, on)) : null;
    // A press beside it keeps it.
    if (h && !grip && (h.field || h.of)) {
      const field = h.field;
      keep();
      if (field) toStage();
      return true;
    }
    // Asked for, it may have been played on: it stops under the press.
    if (!grip && isVideo()) void P.still();
    held.current = {
      id: e.pointerId,
      from,
      start: { x: (from.x - on.x) / on.w, y: (from.y - on.y) / on.h },
      grip,
      frame: grip && h ? h.frame : null,
      was: h,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic pointer cannot be captured.
    }
    return true;
  };
  const move = (e: ReactPointerEvent): boolean => {
    const d = held.current;
    if (!d || d.id !== e.pointerId) return mine.current && e.buttons !== 0;
    const P = props.current;
    const p2 = at(e);
    const [dx, dy] = [p2.x - d.from.x, p2.y - d.from.y];
    if (!d.moved && Math.hypot(dx, dy) < SLOP) return true;
    d.moved = true;
    const on = P.drawn();
    if (d.grip && d.frame && d.was) {
      set({ hand: { ...d.was, frame: pulled(d.frame, d.grip, dx, dy, on) } });
      return true;
    }
    const start = { x: on.x + d.start.x * on.w, y: on.y + d.start.y * on.h };
    set({
      hand: {
        frame: between(start, p2, on),
        page: P.page,
        of: null,
        byKeys: false,
        field: false,
        saving: false,
      },
    });
    return true;
  };
  const up = (e: ReactPointerEvent): boolean => {
    const d = held.current;
    if (!d || d.id !== e.pointerId) return mine.current;
    held.current = null;
    const { hand: h } = now.current;
    if (e.type !== "pointerup") {
      // The system took the press: what was in the hand before it stays there.
      set({ hand: d.was });
      return true;
    }
    if (!d.moved || !h || d.grip) return true;
    const r = rectOn(h.frame, props.current.drawn());
    // Too small to be meant; a frame is still asked for.
    if (r.w < LEAST || r.h < LEAST) set({ hand: null });
    else write(h.frame, h.page);
    return true;
  };
  /** The detail at a point of the window, as the picture is drawn now. */
  const under = (to: Point): ItemDetail | undefined => {
    const P = props.current;
    const on = P.drawn();
    const seen = stageRect(P.stage);
    const there = live.current.here.filter(
      (d) => d.id === now.current.gone || showsCorner(rectOn(d.place, on), seen),
    );
    return partAt(to, there, on);
  };
  const click = (e: ReactMouseEvent): boolean => {
    if (e.detail <= 1) pressed.current = null;
    if (mine.current || making()) {
      mine.current = false;
      return true;
    }
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !props.current.shows) return false;
    // On its way a picture is pressed where it is seen.
    const d = under(at(e));
    if (!d) return false;
    // The second of a double click is not another press.
    if (e.detail > 1) return true;
    pressed.current = props.current.kept();
    go(d.id);
    return true;
  };

  const look = useEffectEvent((e: PointerEvent) => {
    const P = props.current;
    const to = at(e);
    const free = !!(e.target as Element | null)?.closest?.(".sq-focus-stage") && !P.busy();
    const was = now.current;
    const near = was.pointer && Math.hypot(was.pointer.x - to.x, was.pointer.y - to.y) < 1;
    const on = P.drawn();
    const over = free && P.shows && distanceTo(to, on) <= OUT;
    const { hand: h } = was;
    if (h) {
      const waits = h.byKeys && !h.field && !h.of;
      // The pointer takes over from the arrows, as it does with the lens.
      if (waits && over && !near && was.pointer)
        set({ hand: null, asked: true, cursor: null, pointer: to });
      else {
        const grip = held.current || h.saving ? null : gripAt(to, rectOn(h.frame, on));
        set({
          pointer: to,
          ...(held.current ? {} : { cursor: grip && free ? cursorOf(grip) : null }),
        });
      }
      return;
    }
    const d = over && !was.asked ? under(to) : undefined;
    // With many, how clear each is goes by where the pointer is.
    const many = live.current.here.length > ALL_SHOWN;
    if (!many) now.current.pointer = to;
    set({
      over,
      ...(many ? { pointer: to } : {}),
      ...(d || !was.byList || over ? { hot: d?.id ?? null, byList: false } : {}),
    });
  });
  // What moved under a pointer that rests is looked at once the way is over.
  const lookAgain = useEffectEvent(() => {
    const to = now.current.pointer;
    if (!to || now.current.hand || now.current.byList) return;
    const free = !!document.elementFromPoint(to.x, to.y)?.closest(".sq-focus-stage");
    const over = free && distanceTo(to, props.current.drawn()) <= OUT;
    const d = over ? under(to) : undefined;
    set({ over, hot: now.current.asked ? null : (d?.id ?? null) });
  });
  /** A press beside the stage is for what is there, and keeps what is in the hand. */
  const elsewhere = useEffectEvent((e: PointerEvent) => {
    const { hand: h } = now.current;
    const t = e.target as Element | null;
    if (!h || h.saving || t?.closest?.(".sq-focus-stage, .sq-pointed-field")) return;
    // Looking closer is no leaving, and a button that ends it says how.
    if (t?.closest?.(".sq-focus-zoom, .sq-focus-overview, .sq-pointed-asking")) return;
    keep();
  });
  const outside = useEffectEvent(() => set({ over: false }));
  useEffect(() => {
    const pointer = (e: PointerEvent) => look(e);
    const press = (e: PointerEvent) => elsewhere(e);
    const out = () => outside();
    window.addEventListener("pointermove", pointer, true);
    window.addEventListener("pointerdown", press, true);
    document.documentElement.addEventListener("pointerleave", out);
    return () => {
      window.removeEventListener("pointermove", pointer, true);
      window.removeEventListener("pointerdown", press, true);
      document.documentElement.removeEventListener("pointerleave", out);
    };
  }, []);

  // ---------------------------------------------------------------------- keys

  const key = (e: KeyboardEvent): boolean => {
    if (!making() || isTextField(e.target)) return false;
    const t = e.target as Element | null;
    // An open menu has its keys. The one the frame was asked for from has none left.
    for (const menu of document.querySelectorAll(OPEN_MENU))
      if (menu !== leaving.current) return false;
    const { hand: h } = now.current;
    if (h?.saving) {
      // It is on its way, and no key waits for the answer. A held Return is still the one that sent it.
      if (e.key !== "Escape") return e.key === "Enter" || e.key.startsWith("Arrow");
      set({ hand: null });
      return true;
    }
    if (e.key === "Escape") {
      cancel();
      return true;
    }
    if (e.metaKey || e.ctrlKey) return false;
    const P = props.current;
    // A frame is of what stands under it. A new one may still look for its frame of the video.
    if (h && isVideo()) {
      const act = playbackKey(e, "video")?.act;
      if (act === "step" && !h.of) return false;
      if (act && act !== "seek") return true;
    }
    const arrow = e.key.startsWith("Arrow");
    if (arrow && !h) {
      ask(true);
      return true;
    }
    if (arrow && h && !h.field) {
      const frame = byKey(h.frame, e, P.at);
      if (!frame) return true;
      held.current = null;
      set({ hand: { ...h, frame } });
      const by = pushed(rectOn(frame, P.at), stageRect(P.stage));
      if (by.x || by.y) P.pan(by.x, by.y);
      P.announce(keyWords(h.frame, frame, e));
      return true;
    }
    if (e.key === "Enter" || e.key === " ") {
      // One pressed on a button is the button's.
      if (t?.closest?.("button, a[href]")) return false;
      if (e.repeat || !h) return true;
      if (h.of) keep();
      else if (!h.field) write(h.frame, h.page);
      return true;
    }
    // Nothing goes to the Trash under a frame, and D has been pressed.
    return e.key === "Backspace" || e.key === "Delete" || e.key.toLowerCase() === "d";
  };

  usePaletteCommands([
    {
      id: "focus.detail",
      label: "Add Detail",
      keywords: ["part", "crop", "point", "region", "mark", "annotate"],
      shortcut: ["D"],
      icon: ScanSearch,
      available: () => live.current.can,
      run: () => ask(true),
    },
  ]);

  /** The picture's way, for the corners that come while it is on it. */
  const way = useRef<PictureFlight | null>(null);

  // Another item has other details. What was being written for the one before is kept.
  const item = useRef(p.itemKey);
  /** Sends the words in the field for an item that is left, if there are any. */
  const last = (of: ItemID): void => {
    const h = now.current.hand;
    const said = words.current.trim();
    if (h?.field && !h.saving && said) send(of, h, said);
  };
  useLayoutEffect(() => {
    if (item.current === p.itemKey) return;
    last(item.current);
    item.current = p.itemKey;
    before.current = null;
    pressed.current = null;
    held.current = null;
    cancelRides(props.current.root());
    way.current = null;
    set({ ...NOTHING, pointer: now.current.pointer });
  });
  const closed = useRef(last);
  closed.current = last;
  useEffect(() => () => closed.current(item.current), []);
  // Found by the words of one that a folded list would hide, it is shown.
  const opened = useRef<ItemID | null>(null);
  useLayoutEffect(() => {
    if (opened.current === p.itemKey || !p.item) return;
    opened.current = p.itemKey;
    // What could not be kept when it was left is still to be kept.
    const kept = unsent.get(p.itemKey);
    if (kept) {
      unsent.delete(p.itemKey);
      const { frame, page, at, refusal } = kept;
      words.current = kept.words;
      const moment = at === undefined ? null : Promise.resolve(at);
      const as = { of: null, byKeys: false, field: true, saving: false };
      set({ hand: { frame, page, moment, ...as, refusal } });
      if (at !== undefined) p.seek(at);
    }
    const i = details.findIndex((d) => d.id === p.found);
    if (p.found && i >= rowsShown(details.length, false)) set({ open: true, fresh: p.found });
  });
  // One that another client took away is not lit, gone to or changed any more.
  useLayoutEffect(() => {
    const { hot: lit, gone: at, hand: h } = now.current;
    const is = (id: DetailID) => details.some((d) => d.id === id);
    if (lit && !is(lit)) set({ hot: null });
    if (at && !is(at)) left();
    if (h?.of && !is(h.of.id)) set({ hand: null, cursor: null });
  });

  // --------------------------------------------------------------- what is drawn

  const settled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const layer = () => props.current.root();
  const rides = (t: PictureFlight): void => {
    way.current = t;
    ride(layer(), t);
    clearTimeout(settled.current);
    settled.current = setTimeout(() => lookAgain(), t.pace.duration + 20);
  };
  useLayoutEffect(() => {
    if (way.current) ride(layer(), way.current);
  });
  useEffect(() => () => clearTimeout(settled.current), []);

  const quiet = asked || hand !== null;
  const read = details.length > 0 || quiet;
  // Its still says nothing of the frame a video stands on: the corners have the ink for anything.
  const copySrc = !read || video ? undefined : p.page === null ? p.small : p.pageUrl(p.page);
  const copy = useCopy(copySrc, p.tile, p.root);
  const many = here.length > ALL_SHOWN;
  const clear = clearness(many ? N.pointer : null, here, p.at);
  const strengthOf = (d: ItemDetail, i: number): number => {
    if (quiet || p.idle || !p.shows) return 0;
    if (d.id === hot || d.id === gone) return 1;
    if (gone || N.byList || !N.over) return 0;
    return QUIET * (clear[i] ?? 0);
  };

  const marks = (page: number | null, rect: Rect): ReactElement | null => {
    const those = page === p.page ? here : [];
    const inHand = hand && hand.page === page ? hand : null;
    if (those.length === 0 && !inHand) return null;
    // Its size says all there is to say of where it is on the screen; its place is `rect`'s.
    const on = { ...p.at, w: rect.w, h: rect.h };
    return (
      <div className="sq-pointed-marks" aria-hidden="true">
        {those.map((d, i) => {
          const strength = d.id === hand?.of?.id ? 0 : strengthOf(d, i);
          const long = cornerOf(d.place, rect, false);
          return (
            <Mark
              key={d.id}
              frame={d.place}
              on={rect}
              long={long}
              strength={strength}
              inks={strength > 0 ? inksOf(d.place, copy, on, long) : undefined}
            />
          );
        })}
        {inHand ? (
          <Mark
            hand
            frame={inHand.frame}
            on={rect}
            long={cornerOf(inHand.frame, rect, true)}
            strength={1}
            inks={inksOf(inHand.frame, copy, on, cornerOf(inHand.frame, rect, true))}
          />
        ) : null}
      </div>
    );
  };

  // The words of the one that is lit stand under it where no row of the list says them.
  const said =
    quiet || p.idle ? undefined : (here.find((d) => d.id === (hot ?? gone)) ?? undefined);
  const row = said ? details.indexOf(said) : -1;
  const inList = p.listed && row < rowsShown(details.length, open);
  const space = room();
  const footing = footMargin(p.stage);
  const hintFoot = footing > MARGIN ? footing + 8 : MARGIN / 2;
  const beside =
    (said?.words && !inList && !N.byList) || hand?.field || (hint && !p.listed && !p.lined) ? (
      <div className="sq-pointed">
        {said?.words && !inList && !N.byList ? (
          <Beside
            key={`${said.id} ${gone === said.id}`}
            detail={said}
            part={rectOn(said.place, p.at)}
            room={space}
            within={p.at}
            late={performance.now() - setOut.current < WAY_MS && !prefersReducedMotion()}
          />
        ) : null}
        {hand?.field && !hand.saving && hand.page === p.page ? (
          <Field
            part={rectOn(hand.frame, p.at)}
            room={space}
            within={p.at}
            words={words}
            refusal={hand.refusal}
            onKeep={(byKey) => {
              keep();
              if (byKey) toStage();
            }}
            onDrop={cancel}
          />
        ) : null}
        {hint && !p.listed && !p.lined ? (
          <Hint text={hint} stage={p.stage} foot={hintFoot} />
        ) : null}
      </div>
    ) : null;

  // How the pointer looks over the stage, and that a frame is asked for (pointed.css).
  const cursor = asked && !hand ? "crosshair" : hand ? N.cursor : null;
  const { root } = p;
  useLayoutEffect(() => {
    const el = root();
    if (!el) return;
    const points =
      cursor ?? (hot && !N.byList && !quiet ? (hot === gone ? "zoom-out" : "zoom-in") : "");
    if (points) el.style.setProperty("--sq-pointed-cursor", points);
    el.toggleAttribute("data-pointed", points !== "");
    el.toggleAttribute("data-making", quiet);
    return () => {
      el.removeAttribute("data-pointed");
      el.removeAttribute("data-making");
    };
  });

  const crop = (d: ItemDetail): CropSource | null => {
    const P = props.current;
    const { item: it } = P;
    if (!it || !P.shows || d.place.at !== undefined) return null;
    if (d.place.page !== undefined) {
      const src = P.pageUrl(d.place.page);
      return src ? { src, size: P.sizeOf(d.place.page) } : null;
    }
    // One that moves stands still in the list.
    const src = it.kind === "gif" ? P.small : (P.full ?? P.small);
    return src ? { src, spare: P.small, size: P.sizeOf(1), tile: P.tile } : null;
  };

  const light = (id: DetailID | null): void => {
    if (id === null && !now.current.byList) return;
    set({ hot: id, byList: id !== null });
    if (id) props.current.wake();
  };
  const unfold = (to: boolean): void => set({ open: to, fresh: null });
  const verbs = { light, go, ask, cancel, adjust, say, remove, unfold, crop };
  const verb = useRef(verbs);
  verb.current = verbs;
  const handle = useMemo<PointedHandle>(
    () => ({
      subscribe(fn) {
        heard.current.add(fn);
        return () => heard.current.delete(fn);
      },
      get: () => told.current,
      light: (id) => verb.current.light(id),
      go: (id) => verb.current.go(id),
      ask: (byKeys) => verb.current.ask(byKeys),
      cancel: () => verb.current.cancel(),
      adjust: (id) => verb.current.adjust(id),
      say: (id, text) => verb.current.say(id, text),
      remove: (id) => verb.current.remove(id),
      unfold: (to) => verb.current.unfold(to),
      crop: (d) => verb.current.crop(d),
    }),
    [],
  );

  return {
    handle,
    making,
    down,
    move,
    up,
    click,
    before: () => {
      const from = pressed.current;
      pressed.current = null;
      return from;
    },
    key,
    back,
    left,
    rides,
    marks,
    beside,
    hint,
  };
}

/** The picture's small copy, once it is read; null until then and where it cannot be. */
function useCopy(
  src: string | undefined,
  tile: string | undefined,
  root: () => HTMLElement | null,
): Copy | null {
  const [copy, setCopy] = useState<{ of: string; is: Copy | null } | null>(null);
  const ground = useEffectEvent(() => {
    const back = root()?.querySelector(".sq-morph-backdrop");
    return tile ?? (back ? getComputedStyle(back).backgroundColor : "#fff");
  });
  useEffect(() => {
    if (!src) return;
    let gone = false;
    void copyOf(src, ground()).then((is) => {
      if (!gone) setCopy({ of: src, is });
    });
    return () => {
      gone = true;
    };
  }, [src]);
  return copy && copy.of === src ? copy.is : null;
}
