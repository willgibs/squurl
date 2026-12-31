// How one thing gives way to the next: the old one sinks back into the ground and is gone, and the new one
// comes forward out of it, so each is seen alone and nothing travels over the window. Also the first
// picture's way from its card and the last one's back. Every way begins where the thing is seen at that
// moment, so a press midway goes on from there.
import { SPRING_MORPH, springEasing } from "@squurl/tokens";
import type { PictureRect, Rect } from "../../grid/layout.ts";
import { clipFor, transformFor, WHOLE } from "../../grid/morph.ts";
import type { Size } from "../zoom.ts";

/** One goes for so much of the change, and the other comes for as much at its end: they hardly meet, and
 * the window is never empty for long. */
const PART = 0.55;
/** It stays bright and is soon gone; the other is soon there and then takes its time. */
const GOES = "cubic-bezier(0.45, 0, 0.75, 0.9)";
const COMES = "cubic-bezier(0.2, 0.2, 0.2, 1)";
/** Its size while it is back in the ground. */
const BACK = 0.965;

export interface Change {
  ms: number;
  view: Size;
  /** Less motion: nothing moves, one only fades into the other. */
  still: boolean;
}

interface Look {
  opacity: number;
  transform: string;
}
const REST: Look = { opacity: 1, transform: "none" };

/** Back in the ground: smaller about the middle of the window, where a page's own middle is not. */
function gone(el: HTMLElement, { view, still }: Change): Look {
  if (still) return { ...REST, opacity: 0 };
  const [x, y] = [view.w / 2 - el.offsetLeft, view.h / 2 - el.offsetTop].map((v) => v * (1 - BACK));
  return { opacity: 0, transform: `translate(${x}px, ${y}px) scale(${BACK})` };
}

function go(
  el: HTMLElement,
  from: Keyframe,
  to: Keyframe,
  timing: KeyframeAnimationOptions,
): Animation {
  for (const a of el.getAnimations()) a.cancel();
  return el.animate([from, to], { fill: "both", ...timing });
}

export function comeIn(el: HTMLElement, c: Change): Animation {
  const part = c.still ? 1 : PART;
  return go(
    el,
    { ...gone(el, c) },
    { ...REST },
    {
      duration: c.ms * part,
      delay: c.ms * (1 - part),
      easing: COMES,
    },
  );
}

export function goOut(el: HTMLElement, c: Change): Animation {
  const { opacity, transform } = getComputedStyle(el);
  const part = c.still ? 1 : PART;
  return go(
    el,
    { opacity, transform },
    { ...gone(el, c) },
    { duration: c.ms * part, easing: GOES },
  );
}

export function fadeTo(el: HTMLElement, opacity: number, duration: number): Animation {
  const { opacity: now, transform } = getComputedStyle(el);
  return go(
    el,
    { opacity: now, transform },
    { opacity, transform },
    { duration, easing: "ease-out" },
  );
}

/** Between a card and where a picture stands: `base` is where it lies without a way. */
export function fly(el: HTMLElement, from: PictureRect, to: PictureRect, base: Rect): Animation {
  const { duration, easing } = springEasing(SPRING_MORPH);
  const cuts = from.cut || to.cut;
  const at = (r: PictureRect, opacity: number): Keyframe => ({
    transform: transformFor(r, base),
    opacity,
    ...(cuts && { clipPath: clipFor(r.cut ?? WHOLE) }),
  });
  // Halfway through a change it is not all there yet.
  const { opacity } = getComputedStyle(el);
  return go(el, at(from, Number(opacity)), at(to, 1), { duration, easing });
}
