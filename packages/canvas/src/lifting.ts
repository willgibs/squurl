/**
 * The moment a thing is lifted out of its picture. A light runs once round its edge; then the picture
 * behind it, with a hole where it stood, falls over backwards, and it stands on the board by itself.
 * Where a picture holds several things, each lights up under the pointer first.
 */

import type { PictureSubject } from "@squurl/api/types";
import { duration } from "@squurl/tokens";
import type { DrawItem, ItemPlace } from "./faces.ts";
import { outlineOn, ringsOf, roundedRing } from "./lift.ts";
import type { Box, Point } from "./model.ts";
import { div, svg } from "./stage.ts";

/** The light's way round. */
const RUN_MS = 640;
/** How long the edge goes on glowing once it is closed. */
const GLOW_MS = 420;
/** The picture's fall, and how long it lies there. */
const FALL_MS = 640;
/** The fall is seen from this high above the ground, of the height of what stands there. */
const EYE = 0.9;
/** The light is a tail of dashes that end at one point: how long each is, how wide and how strong. */
const TAIL: readonly (readonly [long: number, wide: number, alpha: number])[] = [
  [0.3, 11, 0.1],
  [0.22, 8, 0.16],
  [0.15, 5, 0.3],
  [0.09, 3.2, 0.6],
  [0.045, 2.4, 1],
];
/** The glow of a whole edge, soft on both sides: strokes over each other, how wide and how strong. */
const GLOW: readonly (readonly [wide: number, alpha: number])[] = [
  [18, 0.06],
  [13, 0.09],
  [9, 0.14],
  [5.5, 0.26],
];
/** A ring this much shorter than the longest is a hole nobody would follow. */
const LEAST_RING = 0.25;
/** The light's corners are rounded over so much of the picture's longer side. */
const ROUND = 0.014;
/** How a lifted thing goes up and lands, which is `sq-cutout-lands` in canvas.css. */
const LANDS_MS = 680;
const RISE = 0.026;
const GROW = 1.03;

const rounded = (b: Box, r: number): string => {
  const k = Math.min(r, b.w / 2, b.h / 2);
  const arc = (x: number, y: number) => `a${k} ${k} 0 0 1 ${x} ${y}`;
  return `M${b.x + k} ${b.y}h${b.w - 2 * k}${arc(k, k)}v${b.h - 2 * k}${arc(-k, k)}h${2 * k - b.w}${arc(-k, -k)}v${2 * k - b.h}${arc(k, -k)}z`;
};

/** The light over a picture, in the board's own px: it lies among the things, and zooms with them. */
export class Light {
  readonly root = svg("svg", "sq-board__light");
  readonly #things: {
    rings: string[];
    shape: Path2D;
    edge: SVGGElement;
    shade: SVGPathElement;
  }[];
  readonly #veil = svg("path", "sq-board__light-veil");
  readonly #hit = document.createElement("canvas").getContext("2d");

  /** `box`: where the picture shows; `picture`: where the whole of it lies. */
  constructor(box: Box, picture: Box, subjects: readonly PictureSubject[], radius: number) {
    const inside = { x: box.x - picture.x, y: box.y - picture.y, w: box.w, h: box.h };
    const paths = subjects.map((s) => outlineOn(s.outline, { ...picture, x: 0, y: 0 }));
    this.root.style.transform = `translate(${picture.x}px, ${picture.y}px)`;
    this.#veil.setAttribute("d", rounded(inside, radius) + paths.join(""));
    this.root.append(this.#veil);
    this.#things = paths.map((path) => {
      const shade = svg("path", "sq-board__light-shade");
      shade.setAttribute("d", path);
      const rings = ringsOf(path).map((r) =>
        roundedRing(r, Math.max(picture.w, picture.h) * ROUND),
      );
      const edge = svg("g", "sq-board__light-edge");
      const line = svg("path", "sq-board__light-line");
      line.setAttribute("d", rings.join(""));
      for (const [wide, alpha] of GLOW) {
        const glow = line.cloneNode() as SVGPathElement;
        glow.setAttribute("class", "sq-board__light-glow");
        glow.style.strokeWidth = `calc(var(--sq-light-px) * ${wide})`;
        glow.style.strokeOpacity = `${alpha}`;
        edge.append(glow);
      }
      edge.append(line);
      this.root.append(shade, edge);
      return { rings, shape: new Path2D(path), edge, shade };
    });
    this.#origin = picture;
  }
  readonly #origin: Point;

  /** Lines are as wide at any zoom. */
  zoom(zoom: number): void {
    this.root.style.setProperty("--sq-light-px", `${1 / zoom}px`);
  }

  /** Which thing is at a point of the board, the smallest where one lies in another's outline. */
  at(p: Point): number | null {
    const [x, y] = [p.x - this.#origin.x, p.y - this.#origin.y];
    const i = this.#things.findLastIndex((t) => this.#hit?.isPointInPath(t.shape, x, y, "evenodd"));
    return i === -1 ? null : i;
  }

  /** Several to choose from: what is not `on` steps back, once anything is. */
  choose(on: ReadonlySet<number>): void {
    this.root.dataset.choosing = "";
    for (const [i, t] of this.#things.entries()) {
      t.edge.toggleAttribute("data-on", on.has(i));
      t.shade.toggleAttribute("data-on", on.size > 0 && !on.has(i));
    }
  }

  /** Runs once round these things. */
  async run(which: readonly number[], zoom: number): Promise<void> {
    this.zoom(zoom);
    delete this.root.dataset.choosing;
    const ends: Promise<unknown>[] = [];
    for (const [i, t] of this.#things.entries()) {
      t.edge.removeAttribute("data-on");
      t.shade.removeAttribute("data-on");
      if (!which.includes(i)) continue;
      const rings = t.rings.map((d) => {
        const path = svg("path");
        path.setAttribute("d", d);
        return { d, long: path.getTotalLength() };
      });
      const longest = Math.max(...rings.map((r) => r.long));
      for (const { d, long } of rings) if (long >= longest * LEAST_RING) this.#comet(d, long);
      const glow = t.edge.animate([{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }], {
        duration: GLOW_MS,
        delay: RUN_MS - 160,
      });
      ends.push(glow.finished.catch(() => {}));
    }
    await new Promise((done) => setTimeout(done, RUN_MS));
    void Promise.all(ends).then(() => this.remove());
  }

  /** Goes up with what it ran round, and down again. `box`: where that stands on the board. */
  rise(box: Box): void {
    const { x, y } = this.#origin;
    const foot = `${box.x + box.w / 2 - x}px ${box.y + box.h - y}px`;
    for (const { edge } of this.#things) {
      edge.style.transformOrigin = foot;
      edge.animate(
        [
          { transform: "none", easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
          {
            transform: `translateY(${-RISE * box.h}px) scale(${GROW})`,
            offset: 0.4,
            easing: "cubic-bezier(0.45, 0, 0.35, 1)",
          },
          { transform: "none" },
        ],
        LANDS_MS,
      );
    }
  }

  #comet(d: string, long: number): void {
    const comet = svg("g", "sq-board__light-comet");
    for (const [share, wide, alpha] of TAIL) {
      const dash = svg("path");
      dash.setAttribute("d", d);
      dash.style.strokeWidth = `calc(var(--sq-light-px) * ${wide})`;
      dash.style.strokeOpacity = `${alpha}`;
      dash.style.strokeDasharray = `${share * long} ${2 * long}`;
      comet.append(dash);
      // Its end is where the others' are: a longer one begins further back.
      dash.animate(
        [{ strokeDashoffset: `${share * long}` }, { strokeDashoffset: `${(share - 1) * long}` }],
        { duration: RUN_MS, easing: "cubic-bezier(0.45, 0.05, 0.35, 1)", fill: "both" },
      );
    }
    comet.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }],
      { duration: RUN_MS + 120, fill: "both" },
    );
    this.root.append(comet);
  }

  remove(): void {
    this.root.remove();
  }

  /** Goes without having lifted anything. */
  leave(): void {
    const end = this.root.animate([{ opacity: 1 }, { opacity: 0 }], duration.crossfade).finished;
    end.catch(() => {}).then(() => this.remove());
  }
}

/** A picture as it was, for as long as it takes to go; or a thing as it was, until its picture is back. */
function copyOf(draw: DrawItem, place: ItemPlace, at: Box, z: number) {
  const el = div("sq-node sq-node--item");
  const inner = div("sq-node__face");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = `transform: translate(${at.x}px, ${at.y}px); width: ${at.w}px; height: ${at.h}px; z-index: ${z}; pointer-events: none`;
  el.append(inner);
  const face = draw(inner, place);
  const remove = () => {
    face.remove();
    el.remove();
  };
  return { el, inner, remove };
}

export interface Standing {
  /** The element of the thing on the board, and the box it has now. */
  el: HTMLElement;
  now: Box;
  z: number;
  draw: DrawItem;
  /** How it was drawn before, and where. */
  place: ItemPlace;
  was: Box;
  /** Without anything that moves: a plain fade. */
  still: boolean;
}

/** The picture falls away from what was lifted out of it. `hole`: the address of that. */
export function fallAway(s: Standing, hole: string | null): void {
  const { el, inner, remove } = copyOf(s.draw, s.place, s.was, s.z);
  // Of one place in the order: what comes first in the page lies under what comes after.
  s.el.before(el);
  if (hole) {
    const { x, y, w, h } = s.place.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const [pw, ph] = [s.was.w / w, s.was.h / h];
    const image = `url(${JSON.stringify(hole)})`;
    inner.style.maskImage = `${image}, linear-gradient(#000, #000)`;
    inner.style.maskSize = `${pw}px ${ph}px, 100% 100%`;
    inner.style.maskPosition = `${-x * pw}px ${-y * ph}px, 0 0`;
    inner.style.maskRepeat = "no-repeat";
    inner.style.maskComposite = "exclude";
  }
  if (s.still) {
    const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], duration.crossfade);
    fade.finished.catch(() => {}).then(remove);
    return;
  }
  // The room it falls in has the depth and not the picture: turned by itself alone, it goes over straight.
  const room = div("sq-node");
  const axis = { x: s.now.x + s.now.w / 2 - s.was.x, y: s.now.y + s.now.h - s.was.y };
  room.style.cssText = `${el.style.cssText}; perspective: ${Math.max(s.was.w, s.was.h) * 2.4}px; perspective-origin: ${axis.x}px ${axis.y - s.now.h * EYE}px`;
  el.style.transform = "none";
  el.style.transformOrigin = `${axis.x}px ${axis.y}px`;
  el.replaceWith(room);
  room.append(el);
  const fall = el.animate(
    [
      { transform: "rotateX(0deg)", opacity: 1, easing: "cubic-bezier(0.55, 0, 0.9, 0.6)" },
      { transform: "rotateX(90deg)", opacity: 0.9, offset: 0.68, easing: "ease-out" },
      { transform: "rotateX(90deg)", opacity: 0 },
    ],
    { duration: FALL_MS, fill: "forwards" },
  );
  fall.finished
    .catch(() => {})
    .then(() => {
      remove();
      room.remove();
    });
  // It gives a little hop as it is let go, and lands in its shadow (canvas.css).
  s.el.dataset.lands = "";
  setTimeout(() => delete s.el.dataset.lands, 720);
}

/** The picture comes back around the thing, which never moves. */
export function comeBack(s: Standing): void {
  const { el, remove } = copyOf(s.draw, s.place, s.was, s.z);
  s.el.before(el);
  const fade = s.el.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: s.still ? duration.crossfade : 260,
    easing: "ease-out",
  });
  fade.finished.catch(() => {}).then(remove);
}
