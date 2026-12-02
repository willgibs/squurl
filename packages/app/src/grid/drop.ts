// Dragging saves onto drop targets (board R11-5), with pointer events: the grid owns the gesture
// (pointer capture, the 4 px threshold, Escape) and this follows it over the page. Targets mark
// themselves with `data-drop`; the one under the pointer carries `data-drop-target`. A list that
// marks itself with `data-drop-scroll` scrolls while the pointer rests within 24 px of its top or
// bottom edge. Nothing here knows what a target is, and nothing is sent anywhere: the drop is
// reported, once, to whoever started the drag.

import type { ItemDragSession } from "./MasonryGrid.tsx";
import { autoscrollVelocity } from "./window.ts";

/** How close to a list's top or bottom edge the pointer scrolls it. */
export const SCROLL_EDGE = 24;
/** px per ms at the very edge. */
const SCROLL_MAX = 0.8;

export interface DropHandlers {
  /** Each move, and each time a list scrolls under a resting pointer; null over no target. */
  move(x: number, y: number, target: HTMLElement | null): void;
  /** Released over a target. */
  drop(target: HTMLElement): void;
  /** Escape, a release over no target, or a lost pointer: nothing happens. */
  cancel(): void;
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
    move(e) {
      if (done) return;
      at = { x: e.clientX, y: e.clientY };
      update();
      if (!raf) raf = win.requestAnimationFrame(tick);
    },
    end(e, cancelled) {
      if (done) return;
      const target = cancelled ? null : dropTargetAt(doc, e.clientX, e.clientY);
      stop();
      if (target) on.drop(target);
      else on.cancel();
    },
  };
}
