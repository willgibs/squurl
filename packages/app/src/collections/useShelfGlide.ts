import type { CollectionID } from "@squurl/api/types";
import { lerp, SPRING_RELAYOUT, springEasing } from "@squurl/tokens";
import { type RefObject, useLayoutEffect, useRef } from "react";

/** The person asked for less motion, on the Mac or in the page's own setting. */
export const stillMotion = (): boolean =>
  document.documentElement.dataset.motion === "reduce" ||
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Shelves that change places glide there on the grid's spring, from where they are now, also in
 * the middle of another glide. Animated by script: a shelf that moves in the list is taken out
 * and put back by React, which ends a CSS transition before it starts.
 *
 * `tops` is where each shelf with elements stands, `order` what must change for them to glide (a
 * card size or a window that changes puts them there at once), `held` the one the pointer has, and
 * `scrolled` how far the page was scrolled in this very commit, so what was held in view stays.
 */
export function useShelfGlide(
  list: RefObject<HTMLElement | null>,
  tops: ReadonlyMap<CollectionID, number>,
  order: string,
  held: CollectionID | null,
  scrolled: RefObject<number>,
): void {
  const last = useRef({ tops, order });
  const flights = useRef(new Map<CollectionID, { from: number; to: number; start: number }>());
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { tops, order };
    const by = scrolled.current;
    scrolled.current = 0;
    if (was.order === order || stillMotion()) return;
    const ease = springEasing(SPRING_RELAYOUT);
    const now = performance.now();
    for (const li of list.current?.querySelectorAll<HTMLElement>("li[data-id]") ?? []) {
      const id = li.dataset.id as CollectionID;
      const to = tops.get(id);
      const f = flights.current.get(id);
      const flying = f && now - f.start < ease.duration;
      const stood = flying ? lerp(f.from, f.to, ease.at(now - f.start)) : was.tops.get(id);
      if (to === undefined || stood === undefined) continue;
      const from = stood + by;
      if (from === to && !flying) continue;
      for (const a of li.getAnimations()) a.cancel();
      flights.current.delete(id);
      if (id === held) continue;
      li.animate([{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], {
        duration: ease.duration,
        easing: ease.easing,
      });
      flights.current.set(id, { from, to, start: now });
    }
  });
}
