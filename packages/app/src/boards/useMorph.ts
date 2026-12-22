// The bar at the foot of a board is one piece of glass whatever it holds: it widens and narrows
// about its middle as what it holds changes, and is never seen to go and come again.
import { duration, ease, prefersReducedMotion } from "@squurl/tokens";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";

/** How long what goes is still seen, under what comes. */
const GONE_MS = 80;
/** The glass goes this much further than what it holds, both ends together. */
const ENDS = 12;

/**
 * How many of a bar's words fold to their icons, so that it fits in the room it has, tried one
 * after another before the frame is drawn; then its way from the width it had to the one it has.
 * `held` is what the glass holds, which is as wide as that comes out; `says` names everything the bar's width comes from.
 */
export function useBarWidth(
  room: RefObject<HTMLElement | null>,
  held: RefObject<HTMLElement | null>,
  says: string,
  most: number,
): number {
  const [wide, setWide] = useState(0);
  const key = `${wide} ${says}`;
  const [tried, setTried] = useState({ key, folds: 0 });
  if (tried.key !== key) setTried({ key, folds: 0 });
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [room]);

  const was = useRef(0);
  const going = useRef<Animation | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another `says`, another width.
  useLayoutEffect(() => {
    const el = held.current;
    if (!el || wide === 0) return;
    const seen = going.current ? el.getBoundingClientRect().width : was.current;
    going.current?.cancel();
    going.current = null;
    const now = el.offsetWidth;
    if (now + ENDS > wide && tried.folds < most) {
      setTried({ key, folds: tried.folds + 1 });
      return;
    }
    was.current = now;
    if (seen === 0 || Math.abs(seen - now) < 1 || prefersReducedMotion()) return;
    const at = (width: number) => ({ width: `${width}px`, overflow: "clip" });
    const way = el.animate([at(seen), at(now)], { duration: duration.barIn, easing: ease.travel });
    going.current = way;
    way.onfinish = () => {
      if (going.current === way) going.current = null;
    };
  }, [held, key, tried, wide, most]);
  return tried.folds;
}

/** Where the parts of a bar stood as the first of them left: the next to leave would have moved. */
const stood = new WeakMap<Element, ReadonlyMap<Element, number>>();

/**
 * For a part of the bar that another takes the place of: a picture of it stays where it stood for
 * a moment and fades. Nothing of the picture can be pressed or read.
 */
export function useFadeAway(
  ghosts: RefObject<HTMLElement | null>,
): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const leave = useCallback(
    (el: HTMLElement) => {
      const [host, bar] = [ghosts.current, el.parentElement];
      if (!host?.isConnected || !bar || prefersReducedMotion()) return;
      let places = stood.get(bar);
      if (!places) {
        const middle = host.getBoundingClientRect().left;
        places = new Map(
          [...bar.children].map((part) => [part, part.getBoundingClientRect().left - middle]),
        );
        stood.set(bar, places);
        queueMicrotask(() => stood.delete(bar));
      }
      const ghost = el.cloneNode(true) as HTMLElement;
      for (const named of ghost.querySelectorAll("[id]")) named.removeAttribute("id");
      ghost.style.left = `${places.get(el) ?? 0}px`;
      host.append(ghost);
      const gone = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: GONE_MS,
        easing: "ease-out",
        fill: "forwards",
      });
      gone.finished.catch(() => {}).then(() => ghost.remove());
    },
    [ghosts],
  );
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el) leave(el);
    };
  }, [leave]);
  return ref;
}
