// Dragging saves onto drop targets (board R11-5), with pointer events: the grid owns the gesture
// (pointer capture, the 4 px threshold, Escape) and this follows it over the page. Targets mark
// themselves with `data-drop`; the one under the pointer carries `data-drop-target`. A list that
// marks itself with `data-drop-scroll` scrolls while the pointer rests within 24 px of its top or
// bottom edge. Nothing here knows what a target is, and nothing is sent anywhere: the drop is
// reported, once, to whoever started the drag. A drag that goes DRAG_OUT_MARGIN past the window's
// edge may be handed to the host, which carries the saves out to another app.

import type { Item, ItemID } from "@squurl/api/types";
import type { DragOutSaves } from "../host.ts";
import type { ItemDragSession } from "./MasonryGrid.tsx";
import { autoscrollVelocity } from "./window.ts";

/** How close to a list's top or bottom edge the pointer scrolls it. */
export const SCROLL_EDGE = 24;
/** px per ms at the very edge. */
const SCROLL_MAX = 0.8;
/**
 * How far past the viewport's edge, in CSS px, a drag is handed to the system: the rail lies
 * along the left edge, and overshooting a row a little must not lose the page's drag.
 */
export const DRAG_OUT_MARGIN = 24;
/** Most saves one drag out carries (`shell.beginFileDrag`), of every kind together. */
export const DRAG_OUT_MAX = 500;

/**
 * The pointer is at least `margin` past one of the viewport's edges (0 and `width` across, 0 and
 * `height` down).
 */
export function pastViewport(
  x: number,
  y: number,
  width: number,
  height: number,
  margin = DRAG_OUT_MARGIN,
): boolean {
  return Math.max(-x, -y, x - width, y - height) >= margin;
}

/**
 * What a drag out carries for some saves: a picture, a video or a file as its original, a saved
 * page or link as its address (with its title), a note as its text. A save whose record the page
 * does not hold goes as its original. The pressed save, when given, is drawn on top outside
 * (`pressed`); without it the last save of each list is.
 */
export function dragOutSaves(
  ids: readonly ItemID[],
  recordOf: (id: ItemID) => Item | undefined,
  pressedId?: ItemID,
): DragOutSaves {
  const out: DragOutSaves = { items: [], links: [], notes: [] };
  const mark = (kind: "items" | "links" | "notes", id: ItemID) => {
    if (id === pressedId) out.pressed = { kind, index: out[kind].length - 1 };
  };
  for (const id of ids) {
    const r = recordOf(id);
    if ((r?.kind === "url" || r?.kind === "post") && r.url) {
      out.links.push(r.title ? { url: r.url, title: r.title } : { url: r.url });
      mark("links", id);
    } else if (r?.kind === "note") {
      out.notes.push(r.note ?? "");
      mark("notes", id);
    } else {
      out.items.push({
        id,
        ...(r?.fileName ? { fileName: r.fileName } : {}),
        ...(r?.title ? { title: r.title } : {}),
      });
      mark("items", id);
    }
  }
  return out;
}

export interface DropHandlers {
  /** Each move, and each time a list scrolls under a resting pointer; null over no target. */
  move(x: number, y: number, target: HTMLElement | null): void;
  /** Released over a target. */
  drop(target: HTMLElement): void;
  /** Escape, a release over no target, or a lost pointer: nothing happens. */
  cancel(): void;
  /**
   * The pointer went DRAG_OUT_MARGIN past the viewport. A function returned takes the drag out
   * of the window: the page's drag ends as canceled (`cancel`), then it is called. Undefined
   * keeps the page's drag. Asked again at each such move until it hands off.
   */
  out?(): (() => void) | undefined;
}

/** The drop target at a point: the nearest element marked `data-drop`. */
export function dropTargetAt(doc: Document, x: number, y: number): HTMLElement | null {
  return doc.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]") ?? null;
}

/** Follows the rest of a drag that the grid started; returns the grid's session. */
export function followDrop(doc: Document, on: DropHandlers): ItemDragSession {
  const win = doc.defaultView ?? window;
  let over: HTMLElement | null = null;
  let at = { x: 0, y: 0 };
  let raf = 0;
  let lastT = 0;
  let carry = 0;
  let done = false;

  const mark = (el: HTMLElement | null) => {
    if (el === over) return;
    over?.removeAttribute("data-drop-target");
    el?.setAttribute("data-drop-target", "");
    over = el;
  };
  const update = () => {
    mark(dropTargetAt(doc, at.x, at.y));
    on.move(at.x, at.y, over);
  };
  const tick = (t: number) => {
    raf = 0;
    const list = doc.elementFromPoint(at.x, at.y)?.closest<HTMLElement>("[data-drop-scroll]");
    const box = list?.getBoundingClientRect();
    const v = box ? autoscrollVelocity(at.y, box.top, box.bottom, SCROLL_EDGE, SCROLL_MAX) : 0;
    if (!list || v === 0) {
      lastT = 0;
      carry = 0;
      return;
    }
    carry += v * (lastT ? Math.min(50, t - lastT) : 16);
    lastT = t;
    const step = Math.trunc(carry);
    carry -= step;
    const before = list.scrollTop;
    if (step !== 0) list.scrollTop = before + step;
    // The rows moved under a pointer that did not: the target is found again.
    if (list.scrollTop !== before) update();
    raf = win.requestAnimationFrame(tick);
  };
  const stop = () => {
    done = true;
    mark(null);
    win.cancelAnimationFrame(raf);
    raf = 0;
  };

  return {
    handOff() {
      return done ? undefined : on.out?.();
    },
    move(e) {
      if (done) return;
      at = { x: e.clientX, y: e.clientY };
      update();
      if (!raf) raf = win.requestAnimationFrame(tick);
    },
    end(e, canceled) {
      if (done) return;
      const target = canceled ? null : dropTargetAt(doc, e.clientX, e.clientY);
      stop();
      if (target) on.drop(target);
      else on.cancel();
    },
  };
}
