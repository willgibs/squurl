// The corners of a detail go the picture's way with it: when it glides to a detail and back, and when
// the Inspector takes or gives its room. A point of the picture travels in a straight line and at the
// picture's own pace, so each corner is moved between the same two places by the same easing, on the
// compositor as the picture is. The corner itself keeps its size.
import type { Rect } from "../shell/zoom.ts";

export interface Travel {
  /** Where the picture was drawn, and where it stands now. */
  readonly from: Rect;
  readonly to: Rect;
  readonly easing: string;
  /** ms */
  readonly duration: number;
  /** What moves the picture, for what joins it later: its clock starts with its first drawn frame. */
  readonly by?: Animation;
}

/** What rides says which point of the picture it stands at, in fractions. */
export const RIDES = "data-ride";
export const rideAt = (x: number, y: number) => ({ [RIDES]: `${x} ${y}` });

const riding = new WeakMap<Element, { way: Travel; anim: Animation }>();

/**
 * Sends everything in `layer` that rides on its way. `starts`: with the picture; else only what has
 * come since goes, from as far as the picture is.
 */
export function ride(
  layer: HTMLElement | null,
  way: Travel & { began: number },
  starts: boolean,
): void {
  const { from, to, easing, duration } = way;
  const gone = performance.now() - way.began;
  const over = way.by ? !["running", "paused"].includes(way.by.playState) : gone >= duration;
  if (!layer || (!starts && over)) return;
  for (const el of layer.querySelectorAll<HTMLElement>(`[${RIDES}]`)) {
    const on = riding.get(el);
    if (on?.way === way) continue;
    on?.anim.cancel();
    const [x = 0, y = 0] = (el.getAttribute(RIDES) ?? "").split(" ").map(Number);
    const dx = from.x + x * from.w - (to.x + x * to.w);
    const dy = from.y + y * from.h - (to.y + y * to.h);
    const anim = el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], {
      duration,
      easing,
    });
    // One begun in the same moment as the picture's is drawn with it from the same frame on.
    if (!starts && way.by) follow(anim, way.by);
    else if (!starts) anim.currentTime = gone;
    riding.set(el, { way, anim });
  }
}

/** Puts one animation on another's clock, at once or when that one begins. */
function follow(anim: Animation, by: Animation): void {
  const join = () => {
    if (by.startTime !== null && anim.playState !== "idle") anim.startTime = by.startTime;
  };
  if (by.startTime !== null) join();
  else by.ready.then(join, () => {});
}

/** Everything stands where it is. */
export function cancelRides(layer: HTMLElement | null): void {
  for (const el of layer?.querySelectorAll(`[${RIDES}]`) ?? []) riding.get(el)?.anim.cancel();
}
