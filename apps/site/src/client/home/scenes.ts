// One thing moves at a time. Of the panels in view, the one nearest the middle of the window plays
// its scene; the others wait, and nothing plays that is not looked at. With Reduce Motion there are
// no scenes at all: every panel stands as the page was built.

export const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.32,.72,0,1)";
/** So much of a panel, or of the window where that is smaller, has to be in view. */
const SEEN = 0.6;

/** Runs once the page and its first pictures are there. */
export function whenLoaded(run: () => void): void {
  if (document.readyState === "complete") run();
  else addEventListener("load", run, { once: true });
}

export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Moves an element and leaves it there; resolves when it has arrived. */
export const to = (el: Element, frames: Keyframe[], duration: number): Promise<unknown> =>
  el.animate(frames, { duration, easing: EASE, fill: "forwards" }).finished;

/** A scene's turn: whether it still has it, and a pause that ends the scene when it has not. */
export interface Turn {
  mine(): boolean;
  pause(ms: number): Promise<void>;
}
/** Thrown by `pause` when the turn is over. */
const OVER = Symbol("the turn is over");

interface Scene {
  el: Element;
  play(mine: () => boolean): Promise<void>;
  /** Out of the window altogether. */
  gone?: (() => void) | undefined;
  /** So much of it has to be in view. */
  seen: number;
}

const scenes: Scene[] = [];
let on: Scene | null = null;
let held = false;

function judge(): void {
  let best: Scene | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const scene of document.hidden || held ? [] : scenes) {
    const { top, bottom, height } = scene.el.getBoundingClientRect();
    const seen = Math.min(bottom, innerHeight) - Math.max(top, 0);
    if (seen <= 0) scene.gone?.();
    if (seen < Math.min(height, innerHeight) * scene.seen) continue;
    const far = Math.abs((top + bottom) / 2 - innerHeight / 2);
    if (far < least) [least, best] = [far, scene];
  }
  if (best === on) return;
  on = best;
  void best?.play(() => on === best);
}

let due = false;
/** Something moved: who plays is decided again before the next frame. */
function look(): void {
  if (due) return;
  due = true;
  requestAnimationFrame(() => {
    due = false;
    judge();
  });
}

/** Something else is all there is to look at: every scene waits. */
export function hold(all: boolean): void {
  held = all;
  look();
}

/** `play` runs from its start each time the turn comes to `el`. */
export function scene(
  el: Element,
  play: (turn: Turn) => Promise<void>,
  { gone, seen = SEEN }: { gone?: () => void; seen?: number } = {},
): void {
  if (quiet) return;
  let last = 0;
  scenes.push({
    el,
    gone,
    seen,
    async play(has) {
      const me = ++last;
      const mine = () => has() && me === last;
      const pause = async (ms: number) => {
        await wait(ms);
        if (!mine()) throw OVER;
      };
      try {
        await play({ mine, pause });
      } catch (reason) {
        if (reason !== OVER) throw reason;
      }
    },
  });
  // The live app joins once it has loaded, with nobody scrolling.
  look();
}

addEventListener("scroll", look, { passive: true });
addEventListener("resize", look, { passive: true });
document.addEventListener("visibilitychange", look);
