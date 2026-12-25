// The activity list as the window shows it: which rows are drawn (activityRows.ts), and the scroller
// kept so that what the person looks at stays where it is when rows come in above it. The web view
// has no scroll anchoring of its own.
import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  type DrawnSession,
  type RowHeights,
  type RowsLayout,
  type RowsOf,
  rowsDrawn,
  rowsLayout,
  rowTop,
} from "./activityRows.ts";

/** Until the first ones are drawn and measured. */
const HEIGHTS: RowHeights = { head: 52, plainHead: 52, row: 48 };
/** The part drawn moves on in steps of this many px, so that a scroll does not draw each frame. */
const STEP = 220;
/** What the first draw shows, before the list knows where it stands. */
const FIRST = 1100;

/** The row or head around an element, which carries its key. */
const ENTRY = "[data-entry]";
const entryOf = (el: Element | null | undefined) => el?.closest<HTMLElement>(ENTRY) ?? null;

function scrollerOf(el: HTMLElement): Element {
  for (let up = el.parentElement; up; up = up.parentElement)
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.scrollingElement ?? document.documentElement;
}

interface Held {
  key: string;
  /** Where it stands in the window. */
  top: number;
}

/**
 * What must not move: the row with the focus, or the one whose Undo the pointer is on, where they
 * are in view; else, once the page is scrolled, the first change in view (a head would let what is
 * new push its rows down). At the top nothing is held, and what is new comes in under the eye.
 */
function heldIn(list: HTMLElement, scroller: Element): Held | null {
  const from = Math.max(0, scroller.getBoundingClientRect().top);
  const seen = (el: HTMLElement | null) => {
    const r = el && list.contains(el) ? el.getBoundingClientRect() : null;
    return r && r.bottom > from && r.top < window.innerHeight ? { el, top: r.top } : null;
  };
  const pressed = list.querySelector("[data-activity-undo]:hover");
  let at = seen(entryOf(document.activeElement)) ?? seen(entryOf(pressed));
  if (!at && scroller.scrollTop > 0)
    for (const el of list.querySelectorAll<HTMLElement>("[data-row='row']")) {
      at = seen(el);
      if (at) break;
    }
  const key = at?.el?.dataset.entry;
  return at && key ? { key, top: at.top } : null;
}

export interface RowsInView {
  layout: RowsLayout;
  sessions: readonly DrawnSession[];
  /** The room left out after the last session drawn. */
  after: number;
  /** Draws one row more, wherever it stands, before the call returns: the focus is going there. */
  bring(key: string): void;
}

/**
 * `alone`: nothing else stands on the page but what is about the list, so it keeps its place also
 * when a notice comes in above it. Where other things share the page, only its own rows move it.
 */
export function useRowsInView(
  list: RefObject<HTMLElement | null>,
  sessions: readonly RowsOf[],
  alone: boolean,
): RowsInView {
  const [heights, setHeights] = useState(HEIGHTS);
  const [view, setView] = useState<readonly [from: number, to: number]>([0, FIRST]);
  const [brought, setBrought] = useState<string | null>(null);
  const scroller = useRef<Element | null>(null);
  const layout = useMemo(() => rowsLayout(sessions, heights), [sessions, heights]);
  const drawnBy = useRef(layout);

  // Read while rendering, before anything moves.
  const el = list.current;
  const moves = alone || drawnBy.current !== layout;
  const held = moves && el && scroller.current ? heldIn(el, scroller.current) : null;
  const was = held && drawnBy.current !== layout ? rowTop(drawnBy.current, held.key) : undefined;
  const is = held && was !== undefined ? rowTop(layout, held.key) : undefined;
  const by = was !== undefined && is !== undefined ? is - was : 0;
  const focused = el?.contains(document.activeElement)
    ? entryOf(document.activeElement)?.dataset.entry
    : undefined;
  const keep = [focused, brought].filter((key) => key != null);
  const drawn = rowsDrawn(layout, view[0] + by, view[1] + by, keep);

  const look = () => {
    const el = list.current;
    if (!el) return;
    const top = -el.getBoundingClientRect().top;
    const room = window.innerHeight;
    const from = Math.floor((top - room) / STEP) * STEP;
    const to = Math.ceil((top + 2 * room) / STEP) * STEP;
    setView((v) => (v[0] === from && v[1] === to ? v : [from, to]));
  };

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    drawnBy.current = layout;
    scroller.current ??= scrollerOf(el);
    const entry = held && el.querySelector(`[data-entry="${CSS.escape(held.key)}"]`);
    const moved = entry ? entry.getBoundingClientRect().top - held.top : 0;
    if (Math.abs(moved) >= 0.5) scroller.current.scrollTop += moved;
    const high = (of: string, or: number) =>
      el.querySelector<HTMLElement>(`[data-row="${of}"]`)?.offsetHeight || or;
    setHeights((h) => {
      const now = {
        head: high("head", h.head),
        plainHead: high("plain-head", h.plainHead),
        row: high("row", h.row),
      };
      const same = now.head === h.head && now.plainHead === h.plainHead && now.row === h.row;
      return same ? h : now;
    });
    look();
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: it reads what is so when called.
  useLayoutEffect(() => {
    const on = () => look();
    window.addEventListener("scroll", on, { capture: true, passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on, { capture: true });
      window.removeEventListener("resize", on);
    };
  }, []);

  return { layout, ...drawn, bring: (key) => flushSync(() => setBrought(key)) };
}
