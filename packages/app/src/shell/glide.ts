// When the Inspector is hidden or shown the picture takes or gives its room with the flight's own
// spring (FocusMorph.setView). Everything else that stands on the stage goes with it: measured
// where it was, laid out where it is, and drawn on its way between the two. Transforms only.
import { SPRING_MORPH, springEasing } from "@squurl/tokens";
import type { PictureFlight } from "../grid/morph.ts";

/** A video over its poster takes the poster's size as well; the rest only move. */
const MEDIA = "sq-focus-media";
const STANDS =
  ".sq-focus-media, .sq-focus-zoom, .sq-focus-page, .sq-focus-failed, .sq-focus-video, .sq-focus-loop";

export type Places = ReadonlyMap<HTMLElement, DOMRect>;

const still = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where everything on the stage is now, or what plays in the picture's place alone. */
export function placesOn(layer: HTMLElement | null | undefined, media = false): Places {
  const all = layer?.querySelectorAll<HTMLElement>(media ? `.${MEDIA}` : STANDS) ?? [];
  return new Map(Array.from(all, (el) => [el, el.getBoundingClientRect()]));
}

/** Brings what stands on the stage from where it was to where it has been laid out. What plays in the
 * picture's place takes the picture's own way. */
export function glideFrom(before: Places, picture: PictureFlight | null = null): void {
  if (still()) return;
  const { easing, duration } = springEasing(SPRING_MORPH);
  for (const [el, was] of before) {
    if (!el.isConnected) continue;
    const media = el.classList.contains(MEDIA);
    const own = media && picture;
    const from = own ? new DOMRect(own.from.x, own.from.y, own.from.w, own.from.h) : was;
    const to = own
      ? new DOMRect(own.to.x, own.to.y, own.to.w, own.to.h)
      : el.getBoundingClientRect();
    // Text keeps its left edge as its lines break anew; a control keeps its middle.
    const edge = media || el.classList.contains("sq-focus-page") ? 0 : 0.5;
    const x = from.x + from.width * edge - (to.x + to.width * edge);
    const y = media ? from.y - to.y : 0;
    const scale = media && to.width > 0 ? from.width / to.width : 1;
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
    el.animate(
      [
        { translate: `${x}px ${y}px`, ...(media ? { scale } : {}) },
        { translate: "0px 0px", ...(media ? { scale: 1 } : {}) },
      ],
      { duration, easing },
    );
  }
}
