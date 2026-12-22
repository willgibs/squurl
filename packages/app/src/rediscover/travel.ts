// Going on, the picture on the stage becomes the small one beside the line, so it is seen where the
// next one came from; going back, the small one becomes the picture again. The stage's own image
// changes at once (morph.ts), so what leaves is a copy of it, laid over the stage where it stood.
import type { ItemID } from "@squurl/api/types";
import type { RediscoverSave } from "@squurl/data";
import type { Rect } from "../grid/index.ts";

/** How long a picture is on its way (the drawing's 400 ms). */
const TRAVEL_MS = 400;
const FADE_MS = 160;
/** The tokens' --sq-ease-travel and --sq-ease-standard, for the Web Animations API. */
const EASE_TRAVEL = "cubic-bezier(0.32, 0.72, 0, 1)";
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
/** The tokens' --sq-radius-card and --sq-radius-row: the picture's corners, large and small. */
const LARGE_RADIUS = 10;
const SMALL_RADIUS = 8;

/** What stood on the stage as a key was pressed, before anything changed. */
export interface Leaving {
  save: RediscoverSave;
  /** A copy of its picture; null for a save with none (a note, a link, a file). */
  picture: HTMLElement | null;
  /** A copy of its line's words. */
  words: HTMLElement | null;
  /** The small picture beside its line: where it stood, and a copy of it. */
  small: { at: Rect; copy: HTMLElement } | null;
}

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};

/** A copy of an element that stands exactly where it does, for the layer the travel is drawn in. */
function copyOf(el: HTMLElement, className: string): HTMLElement {
  const at = rectOf(el);
  const copy = el.cloneNode(true) as HTMLElement;
  for (const name of copy.getAttributeNames())
    if (name === "style" || name.startsWith("data-")) copy.removeAttribute(name);
  copy.classList.add(className);
  Object.assign(copy.style, {
    left: `${at.x}px`,
    top: `${at.y}px`,
    width: `${at.w}px`,
    height: `${at.h}px`,
  });
  return copy;
}

/** Takes what is on the stage as it is now. */
export function leavingFrom(image: HTMLImageElement, save: RediscoverSave): Leaving {
  const layer = image.closest(".sq-morph");
  const small = layer?.querySelector<HTMLElement>(".sq-rediscover-from");
  const said = layer?.querySelector<HTMLElement>(".sq-rediscover-said");
  // A step taken while the last one is still on its way starts from where that one is.
  for (const el of [image, small]) for (const a of el?.getAnimations() ?? []) a.finish();
  // A page has no picture to send: it goes as the next one comes.
  const pictured = !!image.currentSrc && !image.hasAttribute("data-page");
  const picture = pictured ? (copyOf(image, "sq-rediscover-leaving") as HTMLImageElement) : null;
  if (picture) {
    picture.classList.remove("sq-morph-image");
    picture.decoding = "sync";
    picture.src = image.currentSrc;
  }
  return {
    save,
    picture,
    words: said ? copyOf(said, "sq-rediscover-leaving") : null,
    small: small ? { at: rectOf(small), copy: copyOf(small, "sq-rediscover-leaving") } : null,
  };
}

/**
 * How the next save comes. `in`: what left becomes the small picture. `out`: the small picture
 * becomes the one that comes. `beside`: the same small picture stands by both lines (a note between
 * two). `fade`: neither has anything to do with the other.
 */
export function howTo(
  last: RediscoverSave,
  next: RediscoverSave,
): "in" | "out" | "beside" | "fade" {
  const from = next.from?.id as ItemID | undefined;
  if (from === last.id) return "in";
  if (last.from?.id === next.id) return "out";
  return from !== undefined && from === last.from?.id ? "beside" : "fade";
}

/** One moment of a picture's way. */
export interface Moment extends Keyframe {
  transform: string;
  clipPath: string;
}

/**
 * A picture standing at `large` on its way to the small square `to`, `p` of it gone (0 to 1): at
 * the end it is scaled until it covers the square and cut to its middle. In the picture's own
 * space, so one element goes all the way.
 */
export function onItsWay(large: Rect, to: Rect, p: number): Moment {
  const small = Math.max(to.w / large.w, to.h / large.h);
  const cutX = (large.w - to.w / small) / 2;
  const cutY = (large.h - to.h / small) / 2;
  const x = to.x - large.x - cutX * small;
  const y = to.y - large.y - cutY * small;
  const k = 1 + (small - 1) * p;
  const radius = LARGE_RADIUS + (SMALL_RADIUS - LARGE_RADIUS) * p;
  return {
    transform: `translate(${x * p}px, ${y * p}px) scale(${k})`,
    clipPath: `inset(${cutY * p}px ${cutX * p}px round ${radius / k}px)`,
  };
}
/** Enough of them that its corners stay as round as they look at both ends. */
type Way = Moment & { offset: number };
const wayTo = (large: Rect, to: Rect): Way[] =>
  [0, 0.25, 0.5, 0.7, 0.85, 0.95, 1].map((offset) => ({ ...onItsWay(large, to, offset), offset }));
const backwards = (way: Way[]): Way[] => way.map((m) => ({ ...m, offset: 1 - m.offset })).reverse();

/**
 * Goes from one save to the next, once the next one's picture and line are in their places. Under
 * Reduce Motion the two crossfade where they are.
 */
export function travel(image: HTMLImageElement, from: Leaving, next: RediscoverSave): void {
  const layer = image.closest(".sq-morph");
  const over = layer?.querySelector(".sq-rediscover-travel");
  if (!over) return;
  const small = layer?.querySelector<HTMLElement>(".sq-rediscover-from") ?? null;
  const { picture, words } = from;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const how = howTo(from.save, next);
  // The small picture goes with its words, but for one that stays or that grows into the next.
  const last = how === "in" || how === "fade" || still ? (from.small?.copy ?? null) : null;
  over.replaceChildren(...[words, last, picture].filter((el) => el !== null));

  const fade = (el: HTMLElement | null, duration = FADE_MS) => {
    if (!el) return;
    const gone = () => el.remove();
    el.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration,
      easing: EASE,
      fill: "forwards",
    }).finished.then(gone, gone);
  };
  const flight = { duration: TRAVEL_MS, easing: EASE_TRAVEL };
  fade(words, FADE_MS * 0.75);
  fade(last, FADE_MS * 0.75);

  switch (still ? "fade" : how) {
    case "in": {
      if (!picture || !small) {
        fade(picture);
        return;
      }
      // The place beside the line stays empty until the picture has landed there.
      small.style.visibility = "hidden";
      const landed = () => {
        small.style.visibility = "";
        picture.remove();
      };
      picture
        .animate(wayTo(rectOf(picture), rectOf(small)), { ...flight, fill: "forwards" })
        .finished.then(landed, landed);
      return;
    }
    case "out":
      fade(picture);
      if (from.small && !image.hasAttribute("data-page"))
        image.animate(backwards(wayTo(rectOf(image), from.small.at)), flight);
      return;
    case "beside": {
      fade(picture);
      const dx = from.small && small ? from.small.at.x - rectOf(small).x : 0;
      small?.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], flight);
      return;
    }
    default:
      fade(picture);
  }
}
