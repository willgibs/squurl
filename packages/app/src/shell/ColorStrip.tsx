// The grid's scroll bar in the order by color. At rest nothing shows. While the page scrolls, the
// handle has the color of the place it is at; with the pointer at the edge the whole order stands
// there as a ribbon, with the word for the color under the pointer, and a press goes to it.
//
// The system's bar is hidden meanwhile, so this one does what that does. Where the system always
// shows its bars, this one is always there too, in the room they take.
//
// Scrolling renders nothing: one listener moves the handle, and the ribbon inside it the other way.
import type { ShownColor } from "@squurl/api/color-order";
import { shownColor } from "@squurl/api/color-order";
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Calm, type LibraryStore, systemClock } from "@squurl/data";
import { type ReactElement, type RefObject, useEffect, useRef } from "react";
import type { GridController, GridHandle } from "../grid/index.ts";
import { toScroll } from "../grid/window.ts";
import {
  handle,
  ribbon,
  ribbonImage,
  type Sample,
  type Stretch,
  sampled,
  stretches,
  wordAt,
} from "./colorStrip.ts";

/** How long the handle stays after the last scroll, ms. */
const LINGER_MS = 900;
const LEAST_HANDLE = 28;
/**
 * Where bars take room, a page gets a little lower as it makes way for one. It keeps its bar until
 * it is this much lower than the window, or it would have one and lose it by turns, px.
 */
const MAKES_WAY = 40;

export function ColorStrip(p: {
  client: CoreClient;
  store: LibraryStore | null;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
}): ReactElement {
  const { client, store, grid } = p;
  const strip = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ctl = grid.current?.controller;
    if (!strip.current || !probe.current || !ctl?.scroller) return;
    return follow(strip.current, probe.current, ctl, ctl.scroller, client, store);
  }, [client, store, grid]);
  return (
    <>
      <div
        ref={strip}
        className="sq-color-strip"
        role="slider"
        tabIndex={0}
        aria-label="Color"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        hidden
      >
        <div className="sq-color-strip-track" />
        <div className="sq-color-strip-ribbon" />
        <div className="sq-color-strip-handle">
          <div className="sq-color-strip-ribbon" />
        </div>
        <span className="sq-color-strip-word" aria-hidden="true" />
      </div>
      <div ref={probe} className="sq-color-strip-probe" aria-hidden="true">
        <div />
      </div>
    </>
  );
}

function follow(
  el: HTMLElement,
  probe: HTMLElement,
  ctl: GridController<ItemID, Item>,
  scroller: HTMLElement,
  client: CoreClient,
  store: LibraryStore | null,
): () => void {
  const part = <T extends HTMLElement>(name: string) =>
    el.querySelector<T>(`:scope > .sq-color-strip-${name}`) as T;
  const [whole, bar, word] = [part("ribbon"), part("handle"), part("word")];
  const inside = bar.firstElementChild as HTMLElement;
  const gone = new AbortController();
  const { signal } = gone;

  /** The saves read for the ribbon, as they stood in the order, and the colors they gave. */
  let ids: readonly ItemID[] = [];
  let shown: ReadonlyMap<ItemID, ShownColor | null> = new Map();
  /** They as they stand in the page. */
  let samples: Sample[] = [];
  let starts: Stretch[] = [];
  let length = 0;
  let geometry = handle(0, 0, 1, LEAST_HANDLE);

  /** The page's height at the middle of the window. */
  const middle = () => ctl.viewTop + ctl.padTop + ctl.viewportH / 2;

  // ---- the handle

  /** Pulled past an end the page follows the hand, and the handle stays. */
  const top = () =>
    Math.min(
      length - geometry.height,
      Math.max(0, geometry.toStrip(middle()) - geometry.height / 2),
    );
  const place = () => {
    const y = top();
    bar.style.transform = `translateY(${y}px)`;
    inside.style.transform = `translateY(${-y}px)`;
  };
  /** What VoiceOver says: not at every step of a scroll, but where it came to rest. */
  const say = (text?: string) => {
    const most = scroller.scrollHeight - scroller.clientHeight;
    const now = most > 0 ? Math.round((ctl.scrollTop / most) * 100) : 0;
    el.setAttribute("aria-valuenow", String(Math.min(100, Math.max(0, now))));
    const at = text ?? wordAt(samples, middle());
    el.setAttribute("aria-valuetext", at || `${now}%`);
    if (el.matches(":focus-visible")) {
      word.textContent = at;
      word.style.transform = `translateY(${top() + geometry.height / 2}px)`;
    }
  };
  let rest = 0;
  let scrolledAt = 0;
  const settle = () => {
    const left = scrolledAt + LINGER_MS - performance.now();
    if (left > 0) rest = window.setTimeout(settle, left);
    else {
      rest = 0;
      el.removeAttribute("data-scrolling");
      say(jumped?.top === ctl.scrollTop ? jumped.word : undefined);
    }
  };
  const onScroll = () => {
    place();
    scrolledAt = performance.now();
    if (rest) return;
    el.setAttribute("data-scrolling", "");
    rest = window.setTimeout(settle, LINGER_MS);
  };
  scroller.addEventListener("scroll", onScroll, { passive: true, signal });

  // ---- the ribbon

  const paint = () => {
    samples = [];
    for (const id of ids) {
      const i = ctl.rows.indexOf(id) * 4;
      if (i < 0 || !shown.has(id)) continue;
      const { rects } = ctl.layout;
      samples.push({
        y: (rects[i + 1] as number) + ctl.padTop,
        h: rects[i + 3] as number,
        shown: shown.get(id) ?? null,
      });
    }
    samples.sort((a, b) => a.y - b.y);
    starts = stretches(samples);
    const onStrip = samples.map(({ y, h, shown }) => {
      const from = geometry.toStrip(y);
      return { y: from, h: geometry.toStrip(y + h) - from, shown };
    });
    const image = ribbonImage(ribbon(onStrip, length));
    whole.style.backgroundImage = image;
    inside.style.backgroundImage = image;
  };
  const read = async () => {
    const wanted = sampled(ctl.rows.count).map((i) => ctl.rows.idAt(i));
    const ended = calm.begin();
    try {
      const { items } = await client.call("items.get", { ids: wanted });
      if (signal.aborted) return;
      ids = wanted;
      shown = new Map(items.map((item) => [item.id, shownColor(item.palette)]));
      paint();
      say();
    } catch {
      // The ribbon stays as it was; the next change of the order asks again.
    } finally {
      ended();
    }
  };
  const calm = new Calm(systemClock, () => void read());

  /** Where the system's bar would take room of the page, this one stands in as much. */
  const makeRoom = () => {
    const wide = el.hidden ? 0 : probe.offsetWidth - probe.clientWidth;
    const right = wide > 0 ? `${wide}px` : "";
    if (scroller.style.right !== right) scroller.style.right = right;
  };
  /** The page has another height, the window another size, or the rows another order. */
  const measure = () => {
    const view = scroller.clientHeight;
    const keeps = el.hidden || !el.hasAttribute("data-always") ? 0 : MAKES_WAY;
    el.hidden = ctl.docHeight() <= view + 1 - keeps;
    makeRoom();
    length = el.clientHeight;
    geometry = handle(length, view, ctl.docHeight(), LEAST_HANDLE);
    bar.style.height = `${geometry.height}px`;
    whole.style.height = `${length}px`;
    inside.style.height = `${length}px`;
    place();
    paint();
  };
  let frame = 0;
  const check = () => {
    frame = 0;
    el.toggleAttribute("data-always", probe.offsetWidth > probe.clientWidth);
    measure();
    const order = sampled(ctl.rows.count).map((i) => ctl.rows.idAt(i));
    const moved = order.length !== ids.length || order.some((id, i) => id !== ids[i]);
    if (moved && !ctl.loading && !el.hidden) calm.ask();
  };
  const soon = () => {
    frame ||= requestAnimationFrame(check);
  };
  // The grid speaks up for each card that comes into view too: only what the strip goes by is
  // compared, and looked into once a frame.
  let last: readonly unknown[] = [];
  const off = ctl.subscribe(() => {
    const now = [ctl.layout, ctl.rows.count, ctl.total, ctl.viewportH, ctl.padTop, ctl.loading];
    if (now.every((v, k) => v === last[k])) return;
    last = now;
    soon();
  });

  // A picture that has been read has its colors, also where it keeps its place.
  const unread = store?.onItemsChanged(({ entities }) => {
    if (entities.includes("item_text") && !el.hidden) calm.ask();
  });

  // ---- the system's own bar

  const room = new ResizeObserver(soon);
  scroller.setAttribute("data-own-bar", "");
  room.observe(probe.firstElementChild as HTMLElement);
  room.observe(el);

  // ---- a hand on it

  let jumped: { top: number; word: string } | null = null;
  const goTo = (top: number) => ctl.scrollBy(Math.round(top) - ctl.scrollTop);
  /** Brings what the strip has at `y` to the middle of the window. */
  const show = (y: number) => goTo(toScroll(ctl.mapping, geometry.toPage(y) - ctl.viewportH / 2));
  const heightOf = (e: PointerEvent) => e.clientY - el.getBoundingClientRect().top;
  /** The word beside the pointer, in the strip's own height. */
  const name = (y: number) => {
    const at = Math.min(length, Math.max(0, y));
    const text = wordAt(samples, geometry.toPage(at));
    if (word.textContent !== text) word.textContent = text;
    word.style.transform = `translateY(${at}px)`;
  };
  let grip: number | null = null;
  el.addEventListener(
    "pointerdown",
    (e) => {
      e.stopPropagation();
      if (e.button !== 0 || e.ctrlKey) return;
      const y = heightOf(e);
      // Beside the handle the page goes to the color that was pressed, and the drag goes on there.
      if (y < top() || y > top() + geometry.height) show(y);
      grip = y - top() - geometry.height / 2;
      el.setPointerCapture(e.pointerId);
      el.setAttribute("data-held", "");
    },
    { signal },
  );
  el.addEventListener(
    "pointermove",
    (e) => {
      const y = heightOf(e);
      if (grip !== null) show(Math.min(length, Math.max(0, y - grip)));
      name(y);
    },
    { signal },
  );
  const letGo = () => {
    grip = null;
    el.removeAttribute("data-held");
  };
  el.addEventListener("pointerup", letGo, { signal });
  el.addEventListener("lostpointercapture", letGo, { signal });
  // A press here is not one on the page: it takes no focus from a card and begins no lasso.
  for (const type of ["mousedown", "click", "dblclick"] as const)
    el.addEventListener(
      type,
      (e) => {
        e.stopPropagation();
        e.preventDefault();
      },
      { signal },
    );
  // A slow hand moves it by less than a point at a time.
  let owed = 0;
  el.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      const line = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? ctl.viewportH : 1;
      owed += e.deltaY * line;
      const whole = Math.trunc(owed);
      owed -= whole;
      ctl.scrollBy(whole);
    },
    { passive: false, signal },
  );

  // ---- keys: an arrow goes to the next color

  const color = (way: 1 | -1) => {
    const at = jumped?.top === ctl.scrollTop ? jumped.word : wordAt(samples, middle());
    const next = starts[starts.findIndex((s) => s.word === at) + way];
    if (!next) return;
    // Its first card under the toolbar, as the page's first one stands.
    goTo(toScroll(ctl.mapping, next.y - ctl.padTop));
    jumped = { top: ctl.scrollTop, word: next.word };
    say(next.word);
  };
  el.addEventListener(
    "keydown",
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowDown" || e.key === "ArrowRight") color(1);
      else if (e.key === "ArrowUp" || e.key === "ArrowLeft") color(-1);
      else if (e.key === "PageDown") ctl.scrollBy(ctl.viewportH * 0.9);
      else if (e.key === "PageUp") ctl.scrollBy(-ctl.viewportH * 0.9);
      else if (e.key === "Home") goTo(0);
      else if (e.key === "End") goTo(scroller.scrollHeight);
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    { signal },
  );
  el.addEventListener("focus", () => say(), { signal });

  return () => {
    gone.abort();
    off();
    unread?.();
    calm.stop();
    room.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(rest);
    scroller.removeAttribute("data-own-bar");
    scroller.style.right = "";
  };
}
