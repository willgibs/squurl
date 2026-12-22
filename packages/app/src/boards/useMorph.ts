// The bar at the foot of a board is one piece of glass whatever it holds: it widens and narrows
// about its middle as what it holds changes, and is never seen to go and come again. What leaves
// fades where it stood, inside the glass; what comes waits until there is room for it.
import { duration, ease, prefersReducedMotion } from "@squurl/tokens";
import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** How long what goes is still seen. */
const GONE_MS = 80;
const HURRIED_MS = 40;
/** What comes waits for the glass: nearly all of its way is done by then. */
const WAIT_MS = { wider: 85, narrower: 50 };
const COME_MS = 110;
/** The glass goes this much further than what it holds, both ends together. */
const ENDS = 12;

/**
 * How many of a bar's words fold to their icons, so that it fits in the room it has, tried one
 * after another before the frame is drawn; then its way from the width it had to the one it has.
 * `held` is what the glass holds, which is as wide as that comes out, `ghosts` shows what has just
 * left it, and `says` names everything its width comes from.
 */
export function useBarWidth(
  room: RefObject<HTMLElement | null>,
  held: RefObject<HTMLElement | null>,
  ghosts: RefObject<HTMLElement | null>,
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
  /** The parts that have been seen already. */
  const known = useRef(new WeakSet<Element>());
  useLayoutEffect(() => {
    const el = held.current;
    if (!el || wide === 0) return;
    const seen = going.current ? el.getBoundingClientRect().width : was.current;
    going.current?.cancel();
    going.current = null;
    delete el.dataset.morphing;
    const now = el.offsetWidth;
    if (now + ENDS > wide && tried.folds < most) {
      setTried({ key, folds: tried.folds + 1 });
      return;
    }
    was.current = now;
    const still = prefersReducedMotion();
    const come = [...el.children].filter((part) => !known.current.has(part));
    for (const part of come) {
      known.current.add(part);
      if (seen === 0) continue;
      part.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: still ? duration.reduced : COME_MS,
        delay: still ? 0 : now > seen + ENDS ? WAIT_MS.wider : WAIT_MS.narrower,
        easing: ease.standard,
        fill: "backwards",
      });
    }
    if (seen === 0 || Math.abs(seen - now) < 1 || still) return;
    // As the glass narrows what stays in it comes over what leaves, which has to be quicker.
    if (now < seen) {
      for (const ghost of ghosts.current?.children ?? []) {
        for (const fade of ghost.getAnimations()) {
          fade.effect?.updateTiming({ duration: HURRIED_MS });
        }
      }
    }
    el.dataset.morphing = "";
    const at = (width: number) => ({ width: `${width}px` });
    const way = el.animate([at(seen), at(now)], { duration: duration.barIn, easing: ease.travel });
    going.current = way;
    way.onfinish = () => {
      if (going.current !== way) return;
      going.current = null;
      delete el.dataset.morphing;
    };
  }, [held, ghosts, key, tried, wide, most]);
  return tried.folds;
}

/** Where a bar shows what has just gone from it, over the middle of the glass. */
export const GhostsContext = createContext<RefObject<HTMLElement | null>>({ current: null });

/** Where the parts of a bar stood as the first of them left: the next to leave would have moved. */
const stood = new WeakMap<Element, ReadonlyMap<Element, number>>();

/**
 * For a part of the bar that another takes the place of: a picture of it stays where it stood for
 * a moment and fades. Nothing of the picture can be pressed or read.
 */
export function useFadeAway(): RefObject<HTMLDivElement | null> {
  const ghosts = useContext(GhostsContext);
  const ref = useRef<HTMLDivElement>(null);
  const leave = useCallback(
    (el: HTMLElement) => {
      const [host, bar] = [ghosts.current, el.parentElement];
      if (!host?.isConnected || !bar || prefersReducedMotion()) return;
      let places = stood.get(bar);
      if (!places) {
        const glass = host.getBoundingClientRect();
        const middle = glass.left + glass.width / 2;
        places = new Map(
          [...bar.children].map((part) => [part, part.getBoundingClientRect().left - middle]),
        );
        stood.set(bar, places);
        queueMicrotask(() => stood.delete(bar));
      }
      const ghost = el.cloneNode(true) as HTMLElement;
      for (const named of ghost.querySelectorAll("[id]")) named.removeAttribute("id");
      ghost.style.left = `calc(50% + ${places.get(el) ?? 0}px)`;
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
