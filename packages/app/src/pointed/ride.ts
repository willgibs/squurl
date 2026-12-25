// The corners of a detail go the picture's way with it: when it glides to a detail and back, and when
// the Inspector takes or gives its room. A point of the picture travels in a straight line and at the
// picture's own pace, so each corner is moved between the same two places by the same easing, on the
// compositor as the picture is. The corner itself keeps its size.
import type { PictureFlight } from "../grid/morph.ts";

/** What rides says which point of the picture it stands at, in fractions. */
export const RIDES = "data-ride";
export const rideAt = (x: number, y: number) => ({ [RIDES]: `${x} ${y}` });

const riding = new WeakMap<Element, { way: PictureFlight; anim: Animation }>();

/** Whether the picture is still on it: by its own clock, which starts with its first drawn frame. */
const onIt = ({ by }: PictureFlight) => by.playState === "running" || by.playState === "paused";

/** Sends everything in `layer` that rides on its way: with the picture, or after it from as far as
 * that is, for what has come since. */
export function ride(layer: HTMLElement | null, way: PictureFlight): void {
  if (!layer || !onIt(way)) return;
  const { from, to, by, pace } = way;
  for (const el of layer.querySelectorAll<HTMLElement>(`[${RIDES}]`)) {
    const on = riding.get(el);
    if (on?.way === way) continue;
    on?.anim.cancel();
    const [x = 0, y = 0] = (el.getAttribute(RIDES) ?? "").split(" ").map(Number);
    const dx = from.x + x * from.w - (to.x + x * to.w);
    const dy = from.y + y * from.h - (to.y + y * to.h);
    const anim = el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], {
      duration: pace.duration,
      easing: pace.easing,
    });
    // Begun before the picture's first frame it is drawn from that frame on too. One that comes later
    // takes the picture's clock, which some engines tell in whole ms: no more than that behind.
    if (by.startTime !== null) anim.startTime = by.startTime;
    riding.set(el, { way, anim });
  }
}

/** Everything stands where it is. */
export function cancelRides(layer: HTMLElement | null): void {
  for (const el of layer?.querySelectorAll(`[${RIDES}]`) ?? []) riding.get(el)?.anim.cancel();
}
