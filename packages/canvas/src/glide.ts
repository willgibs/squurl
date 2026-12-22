/**
 * Things finding their new places by themselves: tidied up, undone, moved by someone else, or put
 * back when a drag is called off. The element is already where it belongs; the animation starts
 * from where it was seen last, so one glide can take over from another.
 */

import { duration, lerp, type SampledEasing, SPRING_RELAYOUT, springEasing } from "@squurl/tokens";
import { sameBox } from "./geometry.ts";
import type { Box, NodeID } from "./model.ts";

interface Glide {
  from: Box;
  to: Box;
  /** On the document's clock. */
  t0: number;
  ease: SampledEasing;
  /** None for a thing drawn from far, which is drawn where `seen` says. */
  anim: Animation | null;
}

/** More than this many at once and the rest are simply there. */
const MOST = 400;

const clock = () => Number(document.timeline.currentTime ?? performance.now());

export class Glides {
  readonly #running = new Map<NodeID, Glide>();

  /** Something is still on its way: whoever draws around things draws again next frame. */
  get active(): boolean {
    if (this.#running.size === 0) return false;
    const now = clock();
    for (const [id, g] of this.#running) {
      if (now > g.t0 + g.ease.duration) this.#running.delete(id);
    }
    return this.#running.size > 0;
  }
  running(id: NodeID): boolean {
    return this.#running.has(id);
  }

  /** Where a thing is seen now; `at` when it is not gliding. */
  seen(id: NodeID, at: Box): Box {
    const g = this.#running.get(id);
    if (!g) return at;
    const k = g.ease.at(clock() - g.t0);
    return {
      x: lerp(g.from.x, g.to.x, k),
      y: lerp(g.from.y, g.to.y, k),
      w: lerp(g.from.w, g.to.w, k),
      h: lerp(g.from.h, g.to.h, k),
    };
  }

  /** Glides a thing that now stands at `to` from where it was seen. */
  start(id: NodeID, el: HTMLElement | undefined, from: Box, to: Box, delay = 0): void {
    this.drop(id);
    if (sameBox(from, to) || this.#running.size >= MOST) return;
    const ease = springEasing(SPRING_RELAYOUT);
    const t0 = clock() + delay;
    const [kx, ky] = to.w > 0 && to.h > 0 ? [from.w / to.w, from.h / to.h] : [1, 1];
    const anim = el?.animate(
      [
        { transform: `translate(${from.x}px, ${from.y}px) scale(${kx}, ${ky})` },
        { transform: `translate(${to.x}px, ${to.y}px) scale(1, 1)` },
      ],
      { duration: ease.duration, easing: ease.easing, fill: "backwards" },
    );
    if (anim) anim.startTime = t0;
    this.#running.set(id, { from, to, t0, ease, anim: anim ?? null });
  }

  /** The thing is where it belongs at once: a hand took it, or it left. */
  drop(id: NodeID): void {
    const g = this.#running.get(id);
    if (!g) return;
    this.#running.delete(id);
    g.anim?.cancel();
  }
}

/** Something new comes in: a short fade, growing the last few hundredths. */
export function arrive(el: HTMLElement, at: Box, delay: number, reduced: boolean): void {
  const place = `translate(${at.x}px, ${at.y}px)`;
  const small = `translate(${at.x + at.w * 0.02}px, ${at.y + at.h * 0.02}px) scale(0.96)`;
  el.animate(
    [
      { opacity: 0, transform: reduced ? place : small },
      { opacity: 1, transform: place },
    ],
    {
      duration: reduced ? duration.reduced : duration.crossfade,
      easing: "ease-out",
      delay,
      fill: "backwards",
    },
  );
}

/** Something was taken off: what it looked like fades where it was. */
export function leave(el: HTMLElement): void {
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const name of ["id", "role", "data-node-id", "aria-label"]) ghost.removeAttribute(name);
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  el.after(ghost);
  const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: duration.hoverIn,
    easing: "ease-out",
    fill: "forwards",
  });
  fade.onfinish = () => ghost.remove();
}
