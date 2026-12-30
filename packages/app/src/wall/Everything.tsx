// See Everything: every thing of the view in the window at once, by color, by likeness or by time. The
// page has it beside the grid from the start, for a pinch begins there; it draws nothing until it is
// opened.
import type { Item, ItemID } from "@squurl/api/types";
import { onScreenPixels, screenPixels } from "@squurl/canvas/density";
import type { CoreClient } from "@squurl/core-client";
import { type ItemQuery, type LibraryStore, tileOf, type ViewQuery } from "@squurl/data";
import { onColors } from "@squurl/tokens";
import { Glass, modalOpen, SegmentedControl } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { stillMotion } from "../collections/stillMotion.ts";
import type { GridHandle } from "../grid/index.ts";
import { pictureOnTile } from "../grid/tile.ts";
import type { HostServices } from "../host.ts";
import { onResize } from "../resize.ts";
import { PAD, PAD_TOP } from "../shell/gridRoom.ts";
import { isTextField } from "../shell/keys.ts";
import { itemLabel } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import {
  CARD_SIZES,
  type CardSize,
  WALL_ORDER_LABELS,
  WALL_ORDERS,
  type WallOrder,
} from "../shell/views.ts";
import type { WallHandle } from "./KeepAsPicture.tsx";
import { type WallMove, wallRect } from "./layout.ts";
import { cellsFrom } from "./pictures.ts";
import { type Pointed, TIMES_HIGH, type Times, WallSession } from "./session.ts";
import { timeNames } from "./times.ts";
import { STEP } from "./zoom.ts";

export interface EverythingProps {
  client: CoreClient;
  store: LibraryStore | null;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  area: RefObject<HTMLElement | null>;
  /** Everything of the view in an order, without what is searched for in it; null where there is none. */
  whole: ((order: WallOrder) => ViewQuery) | null;
  /** The order it stands in, or is on its way to. */
  order: WallOrder;
  onOrder(order: WallOrder): void;
  /** What the grid shows, whether all of it is here, and whether that is what a search found. */
  items: ItemQuery | null;
  ready: boolean;
  narrowed: boolean;
  mediaOf: MediaOf;
  smallPictures: HostServices["smallPictures"] | undefined;
  /** This view can be seen so. */
  offered: boolean;
  /** Lets the page have all of it drawn as a picture. */
  handle: RefObject<WallHandle | null>;
  /** Whether there is a picture in what stands here, or nothing but words. */
  onPictured(any: boolean): void;
  open: boolean;
  /** More things than this are not drawn. */
  most: number;
  onOpen(open: boolean): void;
  /** The grid keeps this order for as long as the view is looked at; null for its own again. */
  onVisit(order: WallOrder | null): void;
  /** A pinch goes through the card sizes on its way here. */
  size: CardSize;
  onSize(size: CardSize): void;
}

const MOVES: Partial<Record<string, WallMove>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
};
/** A wheel that has been still for this long is a hand that has let go. */
const WHEEL_MS = 140;
/** A thing smaller than this shows itself large where the pointer or the keys are on it. */
const SMALL = 96;
/** About how large, as the side of a square. */
const NEAR = 196;
/** The least width under which a name can be read, and the height of its line under the picture. */
const NAMED = 132;
const FOOT = 28;
/** The switch steps back once the pointer has been still for so long. */
const RESTS_MS = 2400;
/** An order that is ready sooner than this is not waited for: nothing says so. */
const WAITS_MS = 200;

const ORDER_OPTIONS = WALL_ORDERS.map((value) => ({ value, label: WALL_ORDER_LABELS[value] }));

type Gesture = Event & { scale?: number; clientX?: number; clientY?: number };

export function Everything(p: EverythingProps): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const session = useRef<WallSession | null>(null);
  const [on, setOn] = useState<Pointed | null>(null);
  const [count, setCount] = useState(0);
  const [times, setTimes] = useState<Times | null>(null);
  /** An order that takes a while to be made ready. */
  const [waits, setWaits] = useState(false);
  // A canvas whose drawing has gone cannot be drawn on again: each opening has its own.
  const [turn, setTurn] = useState(0);
  const latest = useRef(p);
  latest.current = p;

  const room = () => {
    const box = latest.current.area.current?.getBoundingClientRect() ?? new DOMRect();
    // On whole pixels, or the last column would end between two of them.
    const whole = (v: number) => Math.round(v * screenPixels()) / screenPixels();
    const [x, y] = [whole(box.left + PAD), whole(box.top + PAD_TOP)];
    // On a phone the three places stand at the window's foot, and it ends above them.
    const places = latest.current.area.current
      ?.closest(".sq-shell")
      ?.querySelector(".sq-mode")
      ?.getBoundingClientRect();
    const atFoot = places && places.top > box.top + box.height / 2;
    const foot = atFoot ? places.top - PAD : box.bottom - PAD;
    return { x, y, w: whole(box.right - PAD) - x, h: whole(foot) - y };
  };

  /** Lays the drawing and the list over the room there is. */
  const place = () => {
    const box = latest.current.area.current?.getBoundingClientRect();
    if (!box) return;
    const at = room();
    for (const part of [canvas.current, list.current])
      if (part)
        Object.assign(part.style, {
          left: `${at.x - box.left}px`,
          top: `${at.y - box.top}px`,
          width: `${at.w}px`,
          height: `${at.h}px`,
        });
  };

  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const begin = (): WallSession | null => {
    if (session.current) return session.current;
    const { area, client, whole, offered, most } = latest.current;
    if (!area.current || !canvas.current || !whole || !offered) return null;
    const el = area.current;
    place();
    const get = async (ids: readonly ItemID[]) =>
      (await client.call("items.get", { ids: [...ids] })).items;
    // In full: a worker reads them, for which a short address would begin elsewhere.
    const urlOf = (item: Item, side: number) => {
      const url = latest.current.mediaOf(item, side > 128 ? "card" : "mark");
      return url && new URL(url, document.baseURI).href;
    };
    session.current = new WallSession({
      client,
      whole: (order) => latest.current.whole?.(order) ?? whole(order),
      order: latest.current.order,
      most,
      found,
      items: () => latest.current.items,
      grid: () => latest.current.grid.current?.controller ?? null,
      changes: (hear) => latest.current.store?.onItemsChanged(hear) ?? (() => {}),
      area: el,
      canvas: canvas.current,
      room,
      get,
      urlOf,
      make: cellsFrom({ get, urlOf, small: latest.current.smallPictures }),
      look: () => {
        const style = getComputedStyle(el.querySelector(".sq-grid") ?? el);
        const probe = document.createElement("i");
        probe.style.cssText = "color: var(--sq-fill-control); background: var(--sq-ground)";
        el.append(probe);
        const { color, backgroundColor } = getComputedStyle(probe);
        const words = numberOf(color, backgroundColor);
        probe.remove();
        return {
          ground: backgroundColor,
          words,
          radius: Number.parseFloat(style.getPropertyValue("--sq-card-radius")) || 0,
        };
      },
      reducedMotion: stillMotion,
      visit: (order) => latest.current.onVisit(order),
      turns: (to, stands) => {
        clearTimeout(waiting.current);
        if (to) waiting.current = setTimeout(() => setWaits(true), WAITS_MS);
        else {
          setWaits(false);
          // One that could not be had is not said to stand there.
          if (stands !== latest.current.order) latest.current.onOrder(stands);
        }
      },
      times: setTimes,
      turned: (open) => latest.current.onOpen(open),
      stands: () => {
        // Not out of the search field, where one may be typing.
        if (!isTextField(document.activeElement)) list.current?.focus({ preventScroll: true });
      },
      counts: setCount,
      pictured: (any) => latest.current.onPictured(any),
      pointed: setOn,
      gone: () => {
        session.current = null;
        setCount(0);
        setTimes(null);
        clearTimeout(waiting.current);
        setWaits(false);
        latest.current.onPictured(false);
        setTurn((n) => n + 1);
      },
    });
    return session.current;
  };

  /** What a search found, as far as its answer is here. */
  const found = (): ReadonlySet<ItemID> | null => {
    const { narrowed, items } = latest.current;
    return narrowed ? new Set(items?.rows().map(([id]) => id)) : null;
  };
  // What the last search found stays lit until this one is answered.
  useEffect(() => {
    if (p.narrowed && !p.ready) return;
    const tell = () => session.current?.light();
    tell();
    return p.items?.subscribe(tell);
  }, [p.narrowed, p.ready, p.items]);

  useEffect(() => {
    p.handle.current = {
      keep: async (tell, signal) => {
        if (!session.current) throw new Error("nothing stands here");
        return session.current.keep(tell, signal);
      },
      keysAt: () => list.current,
      changes: (tell) => {
        const now = session.current;
        now?.heard.add(tell);
        return () => now?.heard.delete(tell);
      },
    };
  }, [p.handle]);

  // What the button, the menus and the keys ask for.
  const turned = useEffectEvent((open: boolean) => {
    const now = session.current;
    if (open && !now?.isOpen) void begin()?.open();
    else if (!open && now?.isOpen) now.back();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again once this view can be seen so.
  useEffect(() => turned(p.open), [p.open, p.offered]);
  // Where it is not offered any more (another view, nothing left), or the library is another (the
  // samples), it goes at once, also while it only waits.
  const view = JSON.stringify(p.offered && p.whole?.("color"));
  // biome-ignore lint/correctness/useExhaustiveDependencies: ended when one of these is another.
  useLayoutEffect(() => () => session.current?.end(), [view, p.client, p.store]);

  // Another order was chosen: here, in the palette, or before this was opened.
  useEffect(() => void session.current?.turnTo(p.order), [p.order]);
  const byHand = useRef(false);
  const choose = (order: string) => {
    p.onOrder(order as WallOrder);
    // The arrows go on from picture to picture after a press; who chose with the keys stays there.
    if (byHand.current) list.current?.focus({ preventScroll: true });
  };

  // The switch is there while a hand moves, and steps back from the pictures once it is still.
  const switches = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = p.area.current;
    if (!el || !p.open) return;
    let still: ReturnType<typeof setTimeout> | undefined;
    const stir = () => {
      clearTimeout(still);
      delete switches.current?.dataset.rests;
      still = setTimeout(() => {
        if (switches.current) switches.current.dataset.rests = "";
      }, RESTS_MS);
    };
    stir();
    const names = ["pointermove", "pointerdown", "keydown"] as const;
    for (const name of names) el.addEventListener(name, stir);
    return () => {
      clearTimeout(still);
      for (const name of names) el.removeEventListener(name, stir);
    };
  }, [p.area, p.open]);

  // Its room, its pixels or its colors are others.
  const resized = useEffectEvent(() => {
    if (!session.current) return;
    place();
    session.current.measure();
  });
  useEffect(() => {
    const el = p.area.current;
    if (!el) return;
    const again = () => resized();
    const ends = [onResize([el], again), onScreenPixels(again), onColors(again)];
    return () => {
      for (const end of ends) end();
    };
  }, [p.area]);

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const now = session.current;
    if (!now?.isOpen || e.defaultPrevented || modalOpen()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const from = e.target as HTMLElement;
    const here = from === list.current;
    // From outside, the arrows start here and Escape goes back, as they do in the grid.
    if (!here && (isTextField(from) || from.closest?.("[role='menu'], [role='dialog']"))) return;
    const way = MOVES[e.key];
    // In a bar or a list of links the arrows are its own.
    const barred = !here && !!from.closest?.("[role='toolbar'], nav");
    if (way && !barred && (here || e.key.startsWith("Arrow"))) {
      list.current?.focus({ preventScroll: true });
      now.move(way);
    } else if (here && (e.key === "Enter" || e.key === " ") && on) {
      if (!e.repeat) void now.goIn(on.thing);
    } else if (e.key === "Escape") now.back();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // ---- a pinch, on the grid and here: gestures in WebKit, a wheel with Control elsewhere, and
  // Command with a wheel everywhere

  // biome-ignore lint/correctness/useExhaustiveDependencies: reads the latest props by ref.
  useEffect(() => {
    const el = p.area.current;
    if (!el) return;
    let scale = 1;
    let since = 1;
    let holds = false;
    let gesture = false;
    let still: ReturnType<typeof setTimeout> | undefined;
    const go = (to: number, at: { x: number; y: number }) => {
      scale = to;
      const by = scale / since;
      if (holds) return session.current?.pinch(by);
      const { size, onSize, offered } = latest.current;
      const step = CARD_SIZES.indexOf(size);
      const here = session.current?.isOpen ?? false;
      if (!here && by < 1 / STEP && step > 0) {
        since = scale;
        onSize(CARD_SIZES[step - 1] as CardSize);
      } else if (!here && by > STEP && step < CARD_SIZES.length - 1) {
        since = scale;
        onSize(CARD_SIZES[step + 1] as CardSize);
      } else if (offered && (here ? by > 1.02 : step === 0 && by < 0.98)) {
        const now = begin();
        if (!now) return;
        holds = true;
        // What began it is part of it: with a wheel that may be all there is.
        void now.take(at);
        now.pinch(by);
      }
    };
    const end = () => {
      if (holds) session.current?.release();
      [scale, since, holds] = [1, 1, false];
    };
    const middle = () => {
      const r = room();
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    };
    const point = (e: { clientX?: number; clientY?: number }) =>
      typeof e.clientX === "number" && typeof e.clientY === "number"
        ? { x: e.clientX, y: e.clientY }
        : middle();
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || modalOpen()) return;
      e.preventDefault();
      if (gesture) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      const by = Math.max(-50, Math.min(50, e.deltaY * unit));
      go(scale * Math.exp(-by / 100), point(e));
      clearTimeout(still);
      // On a busy Mac the time can be over with the next turn of the wheel waiting to be heard: it is
      // let in first.
      still = setTimeout(() => {
        still = setTimeout(end, 16);
      }, WHEEL_MS);
    };
    const onGesture = (e: Gesture) => {
      e.preventDefault();
      if (modalOpen()) return;
      if (e.type === "gesturestart") gesture = true;
      else if (e.type === "gesturechange" && gesture) go(e.scale ?? 1, point(e));
      else if (gesture) {
        gesture = false;
        end();
      }
    };
    const names = ["gesturestart", "gesturechange", "gestureend"] as const;
    el.addEventListener("wheel", onWheel, { passive: false });
    for (const name of names) el.addEventListener(name, onGesture as EventListener);
    return () => {
      clearTimeout(still);
      el.removeEventListener("wheel", onWheel);
      for (const name of names) el.removeEventListener(name, onGesture as EventListener);
    };
  }, [p.area]);

  const label = (at: Pointed) => (at.item ? itemLabel(at.item) : `Item ${at.place}`);
  const mark = useId();
  return (
    <div className="sq-wall">
      <div aria-hidden="true">
        <canvas key={turn} ref={canvas} />
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Return does the same (onKey), from the window. */}
      <div
        ref={list}
        className="sq-wall-list"
        role="listbox"
        aria-label={`Everything, by ${WALL_ORDER_LABELS[p.order].toLowerCase()}`}
        aria-description="Arrow keys go from picture to picture. Return shows one in the grid."
        aria-activedescendant={on ? mark : undefined}
        tabIndex={0}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const now = session.current;
          const thing = now?.thingAt(e.clientX - box.left, e.clientY - box.top) ?? -1;
          if (thing !== now?.pointedAt?.thing) now?.point(thing);
        }}
        onPointerLeave={() => !on?.byKey && session.current?.point(-1)}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const now = session.current;
          const thing = now?.thingAt(e.clientX - box.left, e.clientY - box.top) ?? -1;
          if (thing >= 0) void now?.goIn(thing);
        }}
      >
        {on ? (
          <div
            id={mark}
            role="option"
            tabIndex={-1}
            className="sq-wall-mark"
            aria-label={label(on)}
            aria-selected={false}
            aria-posinset={on.place}
            aria-setsize={count}
            data-key={on.byKey ? "" : undefined}
            style={{ left: on.tile.x, top: on.tile.y, width: on.tile.w, height: on.tile.h }}
          />
        ) : null}
        {on ? <Near key={on.id} at={on} name={label(on)} mediaOf={p.mediaOf} /> : null}
        {times ? <TimeNames at={times} /> : null}
      </div>
      <Glass
        ref={switches}
        className="sq-wall-orders"
        data-waits={waits ? "" : undefined}
        aria-busy={waits || undefined}
        onPointerDown={() => {
          byHand.current = true;
        }}
        onKeyDown={() => {
          byHand.current = false;
        }}
      >
        <SegmentedControl
          label="Order"
          options={ORDER_OPTIONS}
          value={p.order}
          onValueChange={choose}
        />
      </Glass>
    </div>
  );
}

/** When what stands in the columns was saved, over them: the years, and the months that have room. */
function TimeNames({ at }: { at: Times }): ReactElement {
  const names = useMemo(() => {
    const probe = document.createElement("span");
    probe.className = "sq-wall-time";
    probe.style.visibility = "hidden";
    (document.querySelector(".sq-wall-list") ?? document.body).append(probe);
    const known = new Map<string, number>();
    const wide = (words: string, first: boolean) => {
      const key = `${first}${words}`;
      let width = known.get(key);
      if (width === undefined) {
        probe.textContent = words;
        probe.toggleAttribute("data-first", first);
        width = probe.getBoundingClientRect().width;
        known.set(key, width);
      }
      return width;
    };
    const out = timeNames(at.wall, at, wide);
    probe.remove();
    return out;
  }, [at]);
  // Right over the columns: a few things do not fill the room and stand in its middle.
  const top = Math.min(...at.wall.columns.map((rows) => wallRect(at.wall, rows[0] as number).y));
  return (
    <div className="sq-wall-times" style={{ top: top - TIMES_HIGH, height: TIMES_HIGH }}>
      {names.map(({ words, x, first }) => (
        <span
          key={`${words} ${x}`}
          className="sq-wall-time"
          data-first={first ? "" : undefined}
          style={{ left: x }}
        >
          {words}
        </span>
      ))}
    </div>
  );
}

/** A small thing as large as one can know it, over its own place. */
function Near({
  at,
  name,
  mediaOf,
}: {
  at: Pointed;
  name: string;
  mediaOf: MediaOf;
}): ReactElement | null {
  const box = useRef<HTMLDivElement>(null);
  const { tile, item } = at;
  // Its record is not here yet: nothing is better than an empty box.
  const shown = item !== undefined && Math.max(tile.w, tile.h) < SMALL;
  const src = item && mediaOf(item, "card");
  // As large as others by its area, wide enough for its name, and never higher than the room.
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const shape = tile.w / tile.h;
  const large = Math.max(NEAR * Math.sqrt(shape), NAMED);
  const w = Math.min(large, Math.max(1, room.h - FOOT) * shape);
  const h = src ? w / shape : 0;
  useLayoutEffect(() => {
    const list = box.current?.parentElement;
    if (shown && list) setRoom({ w: list.clientWidth, h: list.clientHeight });
  }, [shown]);
  if (!shown) return null;
  const within = (from: number, size: number, most: number) =>
    Math.min(Math.max(0, most - size), Math.max(0, from));
  const color = item.palette?.[0]?.color;
  // A logo stands whole on its tile, with the room round it that it has on its card.
  const logo = tileOf(item.color);
  const inside = pictureOnTile({ x: 0, y: 0, w, h });
  return (
    <div
      ref={box}
      className="sq-wall-near"
      aria-hidden="true"
      style={{
        width: src ? w : NEAR,
        left: within(tile.x + (tile.w - (src ? w : NEAR)) / 2, src ? w : NEAR, room.w),
        top: within(tile.y + (tile.h - h) / 2, h + FOOT, room.h),
        visibility: room.w > 0 ? undefined : "hidden",
      }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          style={{
            height: h,
            backgroundColor:
              logo ?? (color === undefined ? undefined : `#${color.toString(16).padStart(6, "0")}`),
            ...(logo ? { objectFit: "contain", padding: `${inside.y}px ${inside.x}px` } : {}),
          }}
        />
      ) : null}
      <span className="sq-wall-near-name">{name}</span>
    </div>
  );
}

/** 0xRRGGBB of a computed color as it lies on a ground. */
function numberOf(color: string, ground: string): number {
  const at = document.createElement("canvas").getContext("2d");
  if (!at) return 0x808080;
  at.fillStyle = ground;
  at.fillRect(0, 0, 1, 1);
  at.fillStyle = color;
  at.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = at.getImageData(0, 0, 1, 1).data;
  return (r << 16) | (g << 8) | b;
}
