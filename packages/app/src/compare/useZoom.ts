// Zooming and moving the pictures that are compared: all of them, or with Option only the one under
// the pointer, to line it up with the others.
import type { ItemID } from "@squurl/api/types";
import { type RefObject, useRef } from "react";
import type { Point, Rect } from "../shell/zoom.ts";
import { percent } from "../shell/zooming.ts";
import { SPRING } from "./flight.ts";
import { NOBODY, type Scene } from "./scene.ts";
import {
  type Alone,
  AT_FIT,
  aloneBy,
  aloneZoom,
  between,
  IN_LINE,
  isFit,
  movedBy,
  stepFrom,
  type Together,
  zoomAt,
} from "./together.ts";

export interface Zoom {
  /** The zoom as it is seen, also on its way. */
  seen(): Together;
  /** To `z` times Fit, about a point of the window. */
  to(z: number, about?: Point): void;
  pan(dx: number, dy: number, at?: Point): void;
  alone: {
    zoom(by: number, about: Point): void;
    pan(dx: number, dy: number, at?: Point): void;
  };
  fit(): void;
  /** 100% of the finest of them. */
  full(): void;
  step(dir: 1 | -1): void;
  /** What the announcer says of it. */
  words(): string;
}

export function useZoom(o: {
  scene: RefObject<Scene>;
  pointer: RefObject<Point | null>;
  /** Whose part of the window a point is in. */
  sideOf(at: Point): ItemID | undefined;
  /** What is set next is seen to go there. False: it is simply there. */
  glide(): boolean;
  setT(t: Together): void;
  setAlone(alone: ReadonlyMap<ItemID, Alone>): void;
}): Zoom {
  const { scene, pointer, sideOf } = o;
  const way = useRef<{ from: Together; at: number } | null>(null);

  const seen = (): Together => {
    const { t } = scene.current;
    const p = way.current ? SPRING.at(performance.now() - way.current.at) : 1;
    if (p >= 1) way.current = null;
    return way.current ? between(way.current.from, t, p) : t;
  };
  const set = (t: Together, glides: boolean) => {
    const from = seen();
    way.current = glides && o.glide() ? { from, at: performance.now() } : null;
    scene.current.t = t;
    o.setT(t);
  };
  /** The point that stays where it is, and the picture it is on: the pointer's, or the first's middle. */
  const focal = (at = pointer.current): { p: Point; frame: Rect; at: Rect; id: ItemID } | null => {
    const { items, places } = scene.current;
    const id = (at && sideOf(at)) ?? items[0]?.id;
    const place = id && places.get(id);
    if (!id || !place) return null;
    const { x, y, w, h } = place.frame;
    return { p: at ?? { x: x + w / 2, y: y + h / 2 }, frame: place.frame, at: place.at, id };
  };
  const zoom = (z: number, about: Point | undefined, glides: boolean) => {
    const f = focal(about);
    if (f) set(zoomAt(seen(), z, f.p, f.frame, scene.current.most), glides);
  };
  const setOne = (id: ItemID, next: Alone) => {
    const all = new Map(scene.current.alone).set(id, next);
    scene.current.alone = all;
    o.setAlone(all);
  };
  const aloneOf = (id: ItemID) => scene.current.alone.get(id) ?? IN_LINE;

  return {
    seen,
    to: (z, about) => zoom(z, about, false),
    pan(dx, dy, at) {
      const f = focal(at);
      if (f && !isFit(scene.current.t)) set(movedBy(seen(), dx, dy, f.frame), false);
    },
    alone: {
      zoom(by, about) {
        const f = focal(about);
        if (f) setOne(f.id, aloneZoom(aloneOf(f.id), by, f.p, f.at, f.frame, scene.current.t));
      },
      pan(dx, dy, at) {
        const f = focal(at);
        if (f) setOne(f.id, aloneBy(aloneOf(f.id), dx, dy, f.frame, scene.current.t));
      },
    },
    fit() {
      set(AT_FIT, true);
      scene.current.alone = NOBODY;
      o.setAlone(NOBODY);
    },
    full: () => zoom(1 / scene.current.lead.fit, undefined, true),
    step(dir) {
      const { t, lead, most } = scene.current;
      zoom(stepFrom(t.z, dir, lead, most), undefined, true);
    },
    words() {
      const { t, lead } = scene.current;
      return isFit(t) ? "Fit" : percent(lead.fit * t.z);
    },
  };
}
