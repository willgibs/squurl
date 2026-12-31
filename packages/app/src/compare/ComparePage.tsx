// Two to four pictures looked at together. They come up from their cards and stand beside each other
// on the ground an open picture has, are zoomed and moved as one, and two can lie over each other with
// an edge between them. Nothing of it is saved.
//
// arrange.ts says where they stand, together.ts how they are zoomed and moved, flight.ts how one goes
// from place to place. One that is pressed opens on the app's stage, which steps through these alone
// and brings it back here (alone.ts).
import type { Item, ItemID } from "@squurl/api/types";
import { onScreenPixels, pointPixels, screenPixels } from "@squurl/canvas/density";
import type { CoreClient } from "@squurl/core-client";
import { followItem, type LibraryStore, tileOf } from "@squurl/data";
import { easeOut, prefersReducedMotion } from "@squurl/tokens";
import { Icon, IconButton, Tooltip } from "@squurl/ui";
import { X } from "lucide-react";
import {
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { nameOf } from "../grid/CardNames.tsx";
import type { GridHandle } from "../grid/index.ts";
import type { PictureRect } from "../grid/layout.ts";
import { backFromLayer, TabRound } from "../grid/TabRound.tsx";
import { onResize } from "../resize.ts";
import { isSvg } from "../shell/details.ts";
import { focusIsFree } from "../shell/focus.ts";
import { isMeta, isTextField } from "../shell/keys.ts";
import { spokenLabel } from "../shell/labels.ts";
import type { MediaOf, PageMedia } from "../shell/media.ts";
import type { Stage } from "../shell/useStage.ts";
import type { CardSize } from "../shell/views.ts";
import { movesWindow } from "../shell/windowPress.ts";
import { closestOf, fitArea, MAX_ZOOM, ownSize, type Point, stageRect } from "../shell/zoom.ts";
import { seenAt, throughCompared } from "./alone.ts";
import { arrange, overlay } from "./arrange.ts";
import { CompareControls } from "./CompareControls.tsx";
import { ComparedPicture } from "./ComparedPicture.tsx";
import type { CompareHandle, Opening } from "./comparing.ts";
import { type Drawn, Flying, onCard, SPRING } from "./flight.ts";
import { usePlayTogether } from "./playTogether.ts";
import { clamp, common, halfAt, NOBODY, type Place, type Scene, within } from "./scene.ts";
import { AT_FIT, drawnAt, isFit, leadOf, mostOf, type Scale } from "./together.ts";
import { useEdge } from "./useEdge.ts";
import { useZoom } from "./useZoom.ts";

/** Between two beside each other, and between two over each other, where a name has to fit. */
const GAPS = { x: 20, y: 36 };
/** The controls recede this long after the pointer stops, as an open picture's do. */
const IDLE_MS = 2000;
/** An arrow key moves zoomed pictures this far, and the edge of two that lie over each other. */
const KEY_STEP = 80;
const EDGE_STEP = 16;
/** A press that moves so far is a drag. */
const SLOP = 3;
const GROUND_IN = easeOut(240);
const GROUND_OUT = easeOut(200);
const FADE = easeOut(160);
/** One that is taken away goes this small. */
const AWAY = 0.94;

export interface ComparePageProps {
  opening: Opening;
  stage: Stage;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  client: CoreClient;
  store: LibraryStore | null;
  mediaOf: MediaOf;
  /** Draws an SVG at any size. */
  pageMedia: PageMedia | undefined;
  size: CardSize;
  announce(text: string): void;
  /** The pictures are on their way back, and what is behind is in use again; or they turned round. */
  onLeaving(leaving: boolean): void;
  onEnd(): void;
  handle: RefObject<CompareHandle | null>;
}

const windowSize = () => ({ w: window.innerWidth, h: window.innerHeight });
const pointOf = (e: { clientX: number; clientY: number }): Point => ({
  x: e.clientX,
  y: e.clientY,
});
/** A card far out of the window: its picture comes from just outside it. */
const near = (r: PictureRect): PictureRect => {
  const { w, h } = windowSize();
  return {
    ...r,
    x: clamp(r.x, -1.2 * r.w, w + 0.2 * r.w),
    y: clamp(r.y, -1.2 * r.h, h + 0.2 * r.h),
  };
};
const onControl = (e: { target: EventTarget }) =>
  (e.target as Element).closest?.(".sq-focus-controls, .sq-compare-away, .sq-focus-corner") !==
  null;

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function ComparePage(p: ComparePageProps): ReactElement {
  const { opening, stage, grid, announce, client, store, mediaOf } = p;
  const { from } = opening;
  const root = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState(opening.items);
  /** Taken away, and still going. */
  const [gone, setGone] = useState<readonly Item[]>([]);
  const [win, setWin] = useState(windowSize);
  const [lies, setLies] = useState(false);
  const [t, setT] = useState(AT_FIT);
  const [alone, setAlone] = useState(NOBODY);
  /** They are on their way back to their cards; or the stage has one of them, and it is over here. */
  const [leaving, setLeaving] = useState(false);
  const [handed, setHanded] = useState<ItemID | null>(null);
  const quiet = leaving || handed !== null;
  /** The open picture it was started from still stands behind. */
  const [arriving, setArriving] = useState(from !== undefined);
  const covered = stage.id !== null && !arriving;
  useSyncExternalStore(onScreenPixels, screenPixels);

  // ------------------------------------------------------------ where they stand

  const s = { ...win, inspector: 0 };
  const whole = stageRect(s);
  const sizes = new Map(items.map((i) => [i.id, ownSize({ w: i.width, h: i.height })]));
  const widthOf = (id: ItemID) => sizes.get(id)?.w ?? 1;
  const shapes = items.map((i) => {
    const { w, h } = sizes.get(i.id) ?? { w: 1, h: 1 };
    return { w, h, most: isSvg(i) ? undefined : w * MAX_ZOOM };
  });
  const [one, two, third] = shapes;
  const laid = lies && one && two && !third ? overlay([one, two], fitArea(s)) : null;
  const over = laid !== null;
  /** Where the edge between two that lie over each other is, in window px; null: in their middle. */
  const edgeAt = useRef<number | null>(null);
  const arranged = laid ? null : arrange(shapes, fitArea(s), whole, GAPS);
  const places = new Map(
    items.map((item, i): [ItemID, Place] => {
      if (laid) {
        const x = edgeAt.current ?? laid.all.x + laid.all.w / 2;
        return [item.id, { at: laid.at[i as 0 | 1], frame: laid.all, pane: halfAt(x, i, whole) }];
      }
      const { at, pane } = arranged?.[i] ?? { at: whole, pane: whole };
      return [item.id, { at, frame: at, pane }];
    }),
  );
  const drawnOf = (id: ItemID): Drawn | null => {
    const place = places.get(id);
    if (!place) return null;
    return { at: drawnAt(place.at, place.frame, t, alone.get(id)), seen: place.pane };
  };
  const scales = items.map(
    (i): Scale => ({
      pixels: i.width * i.height,
      fit: (places.get(i.id)?.at.w ?? 1) / widthOf(i.id),
      closest: closestOf({ w: i.width, h: i.height }, pointPixels()),
    }),
  );
  const lead = leadOf(scales);
  const most = mostOf(scales);
  const atFit = isFit(t) && alone.size === 0;
  const now: Scene = { items, places, whole, t, alone, laid, lead, most };
  const scene = useRef(now);
  scene.current = now;

  // ------------------------------------------------------------------ the pictures

  const [fliers] = useState(() => new Map<ItemID, Flying>());
  const fliersRef = useRef(fliers);
  const seat = useCallback(
    (id: ItemID, pane: HTMLElement | null) => {
      const picture = pane?.firstElementChild;
      if (pane && picture instanceof HTMLElement) fliers.set(id, new Flying(pane, picture));
      else fliers.delete(id);
    },
    [fliers],
  );
  /** What is asked for next is seen to go there. */
  const glides = useRef(false);
  const glide = () => {
    glides.current = !prefersReducedMotion();
    return glides.current;
  };
  /** They change places: what stands on them comes back once they are there. */
  const [flying, setFlying] = useState(true);
  const landing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setOut = useCallback(() => {
    setFlying(true);
    clearTimeout(landing.current);
    landing.current = setTimeout(() => setFlying(false), SPRING.duration * 0.75);
  }, []);
  const travel = () => {
    if (glide()) setOut();
  };

  const light = (to: 0 | 1): Animation | undefined => {
    const el = ground.current;
    if (!el) return undefined;
    const { opacity } = getComputedStyle(el);
    el.style.opacity = `${to}`;
    const by = prefersReducedMotion() ? FADE : to ? GROUND_IN : GROUND_OUT;
    return el.animate([{ opacity }, { opacity: to }], by);
  };

  /** Where a picture is on its card, the tile of a logo included. */
  const cardOf = (id: ItemID, atRest = false): Drawn | null => {
    const tiled = tileOf(items.find((i) => i.id === id)?.color) !== undefined;
    // One that lies under another on a stack comes from the stack.
    const at =
      (tiled ? null : grid.current?.morphHost().sourceRect(id, atRest)) ?? grid.current?.rectOf(id);
    return at ? onCard(near(at)) : null;
  };

  const pins = useRef<(() => void)[]>([]);
  /** The cards are hidden for these pictures, until the stage has one and hides its card itself. */
  const standsIn = useRef(from === undefined);
  /** Gives the cards back. The grid draws at once what is asked of it, so never within a render. */
  const depart = useCallback(() => {
    const [held, cards, stood] = [pins.current, grid.current, standsIn.current];
    pins.current = [];
    queueMicrotask(() => {
      for (const unpin of held) unpin();
      if (stood) cards?.setHidden([]);
    });
  }, [grid]);

  // They set out together, before the first frame is drawn.
  const arrive = useEffectEvent(() => {
    root.current?.focus({ preventScroll: true });
    for (const [id, flier] of fliers) {
      const to = drawnOf(id);
      const place = places.get(id);
      if (!to || !place) continue;
      const seen = from?.at.get(id);
      const card = seen ? onCard(seen) : from ? null : cardOf(id);
      if (card && !prefersReducedMotion()) flier.go(to, place.at, card);
      else {
        flier.put(to, place.at);
        flier.fade(1, FADE);
      }
    }
    setOut();
    const lit = light(1);
    if (!from) {
      const all = items.map((i) => i.id);
      queueMicrotask(() => {
        if (!standsIn.current || !root.current) return;
        pins.current = all.map((id) => grid.current?.pin(id) ?? (() => {}));
        grid.current?.setHidden(all);
      });
      return;
    }
    // The open picture has gone on from where it stood; the rest of its view goes under the ground.
    const { morph } = stage;
    morph.current?.image?.style.setProperty("visibility", "hidden");
    const under = () => {
      morph.current?.image?.style.removeProperty("visibility");
      stage.leave();
      setArriving(false);
    };
    if (lit) lit.finished.then(under, under);
    else under();
  });
  useLayoutEffect(() => {
    arrive();
    return depart;
  }, [depart]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      clearTimeout(landing.current);
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );
  useEffect(() => onResize([root.current], () => setWin(windowSize())), []);

  // ------------------------------------------------------- zoom, and the edge

  const pointer = useRef<Point | null>(null);
  const sideOf = (at: Point): ItemID | undefined =>
    scene.current.items.find((i) => {
      const pane = scene.current.places.get(i.id)?.pane;
      return pane !== undefined && within(at, pane);
    })?.id;
  const pictureAt = (at: Point): ItemID | null => {
    const id = sideOf(at);
    const flier = id && fliers.get(id);
    return flier && within(at, flier.drawn.at) ? id : null;
  };
  const zoom = useZoom({ scene, pointer, sideOf, glide, setT, setAlone });
  const said = (act: () => void) => () => {
    act();
    announce(`Zoom ${zoom.words()}`);
  };
  const edge = useEdge({ scene, at: edgeAt, pointer, fliers: fliersRef, flying });
  const layOver = (to: boolean) => {
    if (items.length !== 2 || to === over || quiet) return;
    edge.reset();
    setLies(to);
    travel();
    announce(to ? "Overlay" : "Side by side");
  };

  // Where they are to be: they are there, or go there.
  useLayoutEffect(() => {
    const goes = glides.current;
    glides.current = false;
    if (quiet) return;
    for (const [id, flier] of fliers) {
      const to = drawnOf(id);
      const place = places.get(id);
      if (!to || !place || flier.stands(to)) continue;
      if (goes) flier.go(to, place.at);
      else flier.put(to, place.at);
    }
    edge.draw();
  });

  // ------------------------------------------------------------------ going away

  /** The stage goes on with one of them, over the ground that stands here. */
  const handOver = (id: ItemID) => {
    const item = [...items, ...opening.items].find((i) => i.id === id);
    const flier = fliers.get(id);
    standsIn.current = false;
    depart();
    stage.open(id, {
      ...(from?.id === id ? { way: from.way } : {}),
      ...(item ? { known: item } : {}),
      ...(flier ? { at: seenAt(flier, item) } : {}),
    });
    setHanded(id);
    timers.current.push(setTimeout(p.onEnd, GROUND_IN.duration + 40));
  };

  const ending = useRef<Promise<unknown> | null>(null);
  const close = () => {
    if (quiet) return;
    if (from) return handOver(from.id);
    setLeaving(true);
    p.onLeaving(true);
    light(0);
    const ways = [...fliers].map(([id, flier]) => {
      const card = prefersReducedMotion() ? null : cardOf(id, true);
      const place = places.get(id);
      return card && place ? flier.go(card, place.at) : flier.fade(0, FADE);
    });
    const all = Promise.allSettled(ways.map((a) => a.finished));
    ending.current = all;
    void all.then(() => {
      if (ending.current !== all) return;
      depart();
      if (focusIsFree(".sq-compare")) queueMicrotask(() => grid.current?.focus());
      p.onEnd();
    });
  };
  const again = () => {
    if (!leaving) return;
    ending.current = null;
    setLeaving(false);
    p.onLeaving(false);
    light(1);
    travel();
    if (prefersReducedMotion()) for (const flier of fliers.values()) flier.fade(1, FADE);
    root.current?.focus({ preventScroll: true });
  };

  const takeAway = (id: ItemID) => {
    const item = items.find((i) => i.id === id);
    if (!item || quiet) return;
    const rest = items.filter((i) => i.id !== id);
    const flier = fliers.get(id);
    announce(`Removed ${spokenLabel(item)} from the comparison`);
    const [last] = rest;
    if (last && rest.length === 1) {
      flier?.fade(0, FADE, AWAY);
      handOver(last.id);
      return;
    }
    const dropped = () => setGone((all) => all.filter((i) => i.id !== id));
    setGone((all) => [...all, item]);
    setItems(rest);
    setHovered(null);
    travel();
    flier?.fade(0, FADE, AWAY).finished.then(dropped, dropped);
    root.current?.focus({ preventScroll: true });
  };
  // One that goes to the Trash meanwhile, from here or elsewhere, is no longer among them.
  const lost = useEffectEvent(takeAway);
  const ids = items.map((i) => i.id).join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ids` says when there are others.
  useEffect(() => {
    const stops = items.map((i) =>
      followItem(client, store, i.id, (is) => {
        if (!is || is.trashedAt) lost(i.id);
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [client, store, ids]);

  // --------------------------------------------------- one alone, and what plays

  const [hands] = useState(() => new Map<ItemID, HTMLButtonElement>());
  /** The one the stage closed on: it has the focus once these are in use again. */
  const back = useRef<ItemID | null>(null);
  const way = useMemo(
    () =>
      throughCompared(
        () => scene.current.items,
        fliers,
        (last) => {
          back.current = last;
        },
      ),
    [fliers],
  );
  useLayoutEffect(() => {
    if (covered || !back.current) return;
    setOut();
    (hands.get(back.current) ?? root.current)?.focus({ preventScroll: true });
    back.current = null;
  }, [covered, hands, setOut]);
  const openAlone = (id: ItemID) => {
    const item = items.find((i) => i.id === id);
    if (item && !quiet) stage.open(id, { way, known: item });
  };
  const playable = (i: Item) => i.kind === "video" && mediaOf(i, "play") !== undefined;
  const { pageMedia } = p;
  const svg = useMemo(
    () => pageMedia && ((item: Item, width: number) => pageMedia.url(item, 1, { width })),
    [pageMedia],
  );
  const [playing, setPlaying] = useState(false);
  const onVideo = usePlayTogether(playing && !covered && !quiet);

  // -------------------------------------------------------------- the pointer

  const [hovered, setHovered] = useState<ItemID | null>(null);
  const [idle, setIdle] = useState(false);
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(resting.current);
    resting.current = setTimeout(() => {
      const used = root.current?.querySelector(".sq-focus-controls :is(:hover, :focus-visible)");
      if (!used) setIdle(true);
    }, IDLE_MS);
  }, []);
  useEffect(() => {
    wake();
    return () => clearTimeout(resting.current);
  }, [wake]);

  const drag = useRef<{ id: number; from: Point; last: Point; edge: boolean } | null>(null);
  /** The press that is on, or was the last one, moved something. */
  const dragged = useRef(false);
  const [grabbed, setGrabbed] = useState(false);
  const onPointerDown = (e: ReactPointerEvent) => {
    dragged.current = false;
    if (e.button !== 0 || onControl(e)) return;
    const at = pointOf(e);
    pointer.current = at;
    drag.current = { id: e.pointerId, from: at, last: at, edge: edge.held && edge.isAt(at) };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const at = pointOf(e);
    pointer.current = at;
    wake();
    const on = onControl(e) ? null : pictureAt(at);
    if (on !== hovered) setHovered(on);
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      if (!dragged.current) {
        if (Math.hypot(at.x - d.from.x, at.y - d.from.y) < SLOP) return;
        dragged.current = true;
        setGrabbed(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // A synthetic pointer cannot be captured.
        }
      }
      const [dx, dy] = [at.x - d.last.x, at.y - d.last.y];
      d.last = at;
      // The picture that was pressed goes with the hand, wherever that comes.
      if (d.edge) edge.nudge(dx);
      else if (e.altKey) zoom.alone.pan(dx, dy, d.from);
      else zoom.pan(dx, dy, d.from);
    }
    edge.moved(e.altKey);
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setGrabbed(false);
  };
  const onClick = (e: ReactMouseEvent) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    if (onControl(e) || quiet) return;
    const byKey = e.detail === 0;
    const hand = (e.target as Element).closest<HTMLElement>("[data-item]")?.dataset.item;
    const id = byKey ? ((hand as ItemID | undefined) ?? null) : pictureAt(pointOf(e));
    if (over) {
      if (byKey) return;
      edge.press();
      announce(edge.held ? "The edge follows the pointer" : "The edge is held");
      return;
    }
    if (!id) return close();
    const item = items.find((i) => i.id === id);
    // A video plays when it is pressed: the second press of two opens it, as a key does.
    if (item && playable(item) && !byKey) setPlaying((was) => !was);
    if (item && playable(item) && !byKey ? e.detail === 2 : e.detail <= 1) openAlone(id);
  };

  const still = quiet || covered;
  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault();
    if (still) return;
    wake();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? win.h : 1;
    const at = pointOf(e);
    pointer.current = at;
    const [dx, dy] = [-e.deltaX * unit, -e.deltaY * unit];
    if (e.ctrlKey || e.metaKey) {
      const by = Math.exp(clamp(dy, -50, 50) / 100);
      if (e.altKey) zoom.alone.zoom(by, at);
      else zoom.to(zoom.seen().z * by, at);
    } else if (e.altKey) zoom.alone.pan(dx, dy, at);
    else zoom.pan(dx, dy, at);
  });
  // WebKit's pinch comes as events of its own.
  type Gesture = Event & { scale?: number; clientX?: number; clientY?: number; altKey?: boolean };
  const pinch = useRef<{ z: number; last: number; at: Point } | null>(null);
  const onGesture = useEffectEvent((e: Gesture) => {
    e.preventDefault();
    if (e.type === "gestureend" || still) {
      pinch.current = null;
      return;
    }
    wake();
    if (e.type === "gesturestart") {
      const at = { x: e.clientX ?? win.w / 2, y: e.clientY ?? win.h / 2 };
      pinch.current = { z: zoom.seen().z, last: 1, at };
      return;
    }
    const g = pinch.current;
    if (!g || typeof e.scale !== "number") return;
    if (e.altKey) zoom.alone.zoom(e.scale / g.last, g.at);
    else zoom.to(g.z * e.scale, g.at);
    g.last = e.scale;
  });
  /** The top of the window moves it wherever no picture is. */
  const isBare = useEffectEvent((at: Point) => pictureAt(at) === null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const heard = new AbortController();
    const on = { passive: false, signal: heard.signal };
    el.addEventListener("wheel", (e) => onWheel(e), on);
    for (const kind of ["gesturestart", "gesturechange", "gestureend"])
      el.addEventListener(kind, (e) => onGesture(e as Gesture), on);
    const stop = movesWindow(el, (e) => isBare(pointOf(e)));
    return () => {
      heard.abort();
      stop();
    };
  }, []);

  // ----------------------------------------------------------------- the keys

  const moveFocus = (by: number) => {
    const all = items.map((i) => hands.get(i.id));
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? (by > 0 ? 0 : all.length - 1) : clamp(at + by, 0, all.length - 1);
    all[next]?.focus({ preventScroll: true });
  };
  const zoomKey = (key: string): (() => void) | null => {
    if (key === "0") return zoom.fit;
    if (key === "1") return zoom.full;
    if (key === "=" || key === "+") return () => zoom.step(1);
    if (key === "-" || key === "_" || key === "−") return () => zoom.step(-1);
    return null;
  };
  const key = (e: KeyboardEvent): boolean => {
    if (still || isTextField(e.target)) return false;
    wake();
    if (isMeta(e)) {
      if (e.altKey) return false;
      const act = zoomKey(e.key);
      if (act) said(act)();
      // What is behind is out of sight: nothing chosen there is changed, and none of its places is
      // gone to.
      return act !== null || /^(2|3|a|c|f|n|s|Backspace|Delete)$/i.test(e.key);
    }
    const arrow = ARROWS[e.key];
    if (arrow) {
      const [x, y] = arrow;
      const far = e.shiftKey ? 10 : 1;
      // Pixel by pixel, to line one up.
      if (e.altKey) zoom.alone.pan(x * far, y * far);
      else if (!isFit(t)) zoom.pan(-x * KEY_STEP, -y * KEY_STEP);
      else if (over) edge.nudge((x || -y) * EDGE_STEP);
      else moveFocus(x + y);
      return true;
    }
    if (e.altKey) return false;
    const focused = (e.target as HTMLElement).closest?.<HTMLElement>("button, [role='slider']");
    switch (e.key) {
      case "Escape":
        if (atFit) close();
        else said(zoom.fit)();
        return true;
      case "o":
      case "O":
        if (!e.repeat) layOver(!over);
        return true;
      case "Backspace":
      case "Delete": {
        const id = (focused?.dataset.item as ItemID | undefined) ?? hovered;
        if (id && !over && !e.repeat) takeAway(id);
        return true;
      }
      case " ":
        if (items.some(playable)) {
          if (!e.repeat) setPlaying((was) => !was);
          return true;
        }
        if (focused?.matches(":focus-visible")) return false;
        close();
        return true;
      default:
        return false;
    }
  };
  useImperativeHandle(p.handle, (): CompareHandle => ({ key, again }));

  // --------------------------------------------------------------------- drawn

  const names = items.map(nameOf);
  return (
    <div
      ref={root}
      className="sq-compare"
      role="dialog"
      aria-modal
      aria-label={`Compare ${items.length} pictures`}
      tabIndex={-1}
      inert={still}
      data-over={arriving || undefined}
      data-flying={flying || undefined}
      data-leaving={quiet || undefined}
      data-movable={!isFit(t) || undefined}
      data-grabbed={grabbed || undefined}
      onKeyDown={backFromLayer}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHovered(null)}
      onClick={onClick}
    >
      <div ref={ground} className="sq-compare-ground" style={{ opacity: 0 }} aria-hidden="true" />
      <TabRound box={root} on={!still}>
        {[...items, ...gone].map((item) => (
          <ComparedPicture
            key={item.id}
            item={item}
            mediaOf={mediaOf}
            size={p.size}
            away={handed === item.id}
            fit={(places.get(item.id)?.at.w ?? 0) / widthOf(item.id)}
            scale={(drawnOf(item.id)?.at.w ?? 0) / widthOf(item.id)}
            svg={svg}
            pixels={(drawnOf(item.id)?.at.w ?? 0) * devicePixelRatio}
            playing={playing}
            seat={seat}
            onVideo={onVideo}
          />
        ))}
        {items.map((item, i) => {
          const drawn = over ? null : drawnOf(item.id);
          if (!drawn) return null;
          const { x, y, w, h } = common(drawn.at, drawn.seen);
          const name = names[i];
          return (
            <div
              key={item.id}
              className="sq-compare-hand"
              data-on={hovered === item.id || undefined}
              style={{ left: x, top: y, width: w, height: h }}
            >
              <button
                ref={(el) => {
                  if (el) hands.set(item.id, el);
                  else hands.delete(item.id);
                }}
                type="button"
                data-item={item.id}
                className="sq-unbutton sq-compare-open"
                aria-label={`Open ${spokenLabel(item)}`}
              />
              {playable(item) && !playing ? (
                <span className="sq-glass sq-compare-play" aria-hidden="true" />
              ) : null}
              <Tooltip content="Remove from Comparison" keys={["⌫"]}>
                <IconButton
                  label={`Remove ${spokenLabel(item)} from Comparison`}
                  size={28}
                  tone="on-glass"
                  className="sq-glass sq-compare-away"
                  onClick={() => takeAway(item.id)}
                >
                  <Icon icon={X} size={14} />
                </IconButton>
              </Tooltip>
              {name && isFit(t) ? <Name {...name} /> : null}
            </div>
          );
        })}
        {laid ? (
          <>
            <div
              ref={edge.line}
              className="sq-compare-edge"
              role="slider"
              tabIndex={0}
              aria-label="Edge"
              aria-valuenow={50}
              aria-valuemin={0}
              aria-valuemax={100}
              data-held={edge.held || undefined}
            >
              <i />
            </div>
            {isFit(t) ? (
              <div
                className="sq-compare-names"
                data-idle={idle || undefined}
                style={{ left: laid.all.x, top: laid.all.y + laid.all.h, width: laid.all.w }}
              >
                {names.map((name, i) => (
                  <Name key={items[i]?.id} title={name?.title ?? ""} from="" />
                ))}
              </div>
            ) : null}
          </>
        ) : null}
        <CompareControls
          idle={idle}
          width={win.w}
          over={items.length === 2 ? over : null}
          onOver={layOver}
          scale={atFit ? "fit" : lead.fit * t.z}
          least={isFit(t)}
          most={t.z >= most - 1e-6}
          onFit={said(zoom.fit)}
          onFull={said(zoom.full)}
          onStep={(dir) => said(() => zoom.step(dir))()}
          onClose={close}
        />
      </TabRound>
    </div>
  );
}

function Name({ title, from }: { title: string; from: string }): ReactElement {
  return (
    <p className="sq-compare-name" aria-hidden="true">
      {title ? <b>{title}</b> : null}
      {from ? <span>{from}</span> : null}
    </p>
  );
}
