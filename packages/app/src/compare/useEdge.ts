// The edge between two pictures that lie over each other: the first is seen on its left, the second on
// its right. It goes with the pointer until a press holds it. It is drawn without a render, since it
// moves with every move of the pointer.
import type { ItemID } from "@squurl/api/types";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Point, Rect } from "../shell/zoom.ts";
import type { Flying } from "./flight.ts";
import { clamp, common, halfAt, type Scene, within } from "./scene.ts";
import { drawnAt } from "./together.ts";

/** It is held by so much at its sides. */
const GRIP = 14;
/** It comes to the pointer in about this time, and is on it from then on. */
const CHASE_MS = 70;

export interface Edge {
  line: RefObject<HTMLDivElement | null>;
  held: boolean;
  /** Draws it where it stands. */
  draw(): void;
  /** Takes it by so many px, and holds it there. */
  nudge(dx: number): void;
  isAt(p: Point): boolean;
  /** The pointer moved; `still`: it moves something else meanwhile. */
  moved(still?: boolean): void;
  /** Holds it, or lets it go with the pointer again. */
  press(): void;
  /** In the middle once more, for two that come to lie over each other. */
  reset(): void;
}

export function useEdge(o: {
  scene: RefObject<Scene>;
  /** Its place in window px; null: in the middle of the two. */
  at: RefObject<number | null>;
  pointer: RefObject<Point | null>;
  fliers: RefObject<ReadonlyMap<ItemID, Flying>>;
  /** They are still on their way. */
  flying: boolean;
}): Edge {
  const { scene, at, pointer, fliers, flying } = o;
  const line = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const chase = useRef<{ off: number; at: number; frame: number } | null>(null);
  const on = useRef(false);

  /** The two as they are seen, from their left to their right. */
  const reach = (): Rect | null => {
    const { laid, t, whole } = scene.current;
    return laid && common(drawnAt(laid.all, laid.all, t), whole);
  };
  const place = (r: Rect) => clamp(at.current ?? r.x + r.w / 2, r.x, r.x + r.w);
  const draw = () => {
    const el = line.current;
    const r = reach();
    if (!el || !r) return;
    const x = place(r);
    el.style.transform = `translate(${x}px, ${r.y}px)`;
    el.style.height = `${r.h}px`;
    el.setAttribute("aria-valuenow", `${Math.round(((x - r.x) / Math.max(1, r.w)) * 100)}`);
  };
  const set = (x: number) => {
    const r = reach();
    if (!r) return;
    const to = clamp(x, r.x, r.x + r.w);
    at.current = to;
    const { items, places, whole } = scene.current;
    items.forEach((item, i) => {
      const flier = fliers.current.get(item.id);
      const its = places.get(item.id);
      if (!flier || !its) return;
      its.pane = halfAt(to, i, whole);
      flier.put({ at: flier.drawn.at, seen: its.pane }, its.at);
    });
    draw();
  };

  const stop = useCallback(() => {
    cancelAnimationFrame(chase.current?.frame ?? 0);
    chase.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  /** To the pointer: softly at first, and then with it. */
  const follow = () => {
    const p = pointer.current;
    const c = chase.current;
    if (!p) return;
    if (c) {
      const now = performance.now();
      c.off *= Math.exp(-(now - c.at) / CHASE_MS);
      c.at = now;
      if (Math.abs(c.off) < 0.5) chase.current = null;
      else c.frame = requestAnimationFrame(follow);
    }
    set(p.x + (chase.current?.off ?? 0));
  };
  const goTo = () => {
    const p = pointer.current;
    const r = reach();
    if (!p || !r) return;
    stop();
    chase.current = { off: place(r) - p.x, at: performance.now(), frame: 0 };
    follow();
  };

  return {
    line,
    held,
    draw,
    nudge(dx) {
      const r = reach();
      if (!r) return;
      stop();
      setHeld(true);
      set(place(r) + dx);
    },
    isAt(p) {
      const r = reach();
      return r !== null && Math.abs(p.x - place(r)) <= GRIP;
    },
    moved(still = false) {
      const p = pointer.current;
      const r = reach();
      if (!p || !r || held || flying) return;
      const was = on.current;
      on.current = !still && within(p, r);
      if (still) stop();
      else if (on.current && !was) goTo();
      // As the pointer leaves them it goes along to their end.
      else if (on.current ? !chase.current : was) follow();
    },
    press() {
      if (held) goTo();
      else stop();
      on.current = held;
      setHeld(!held);
    },
    reset() {
      stop();
      at.current = null;
      on.current = false;
      setHeld(false);
    },
  };
}
