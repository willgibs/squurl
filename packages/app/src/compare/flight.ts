// One of the pictures that are compared, as it is drawn: a picture under a transform in a pane that
// shows a part of the stage. It goes from place to place on the app's spring, always from where it is
// seen, and several sent in one task set out and land together.
import { lerp, type SampledEasing, SPRING_MORPH, springEasing } from "@squurl/tokens";
import type { PictureRect } from "../grid/layout.ts";
import type { Rect } from "../shell/zoom.ts";

/** Where all of a picture is drawn, and the part of the window it is seen in. */
export interface Drawn {
  readonly at: Rect;
  readonly seen: Rect;
}

/** Everything that goes a way here goes it in this time, by this easing. */
export const SPRING: SampledEasing = springEasing(SPRING_MORPH);

const lerpRect = (a: Rect, b: Rect, p: number): Rect => ({
  x: lerp(a.x, b.x, p),
  y: lerp(a.y, b.y, p),
  w: lerp(a.w, b.w, p),
  h: lerp(a.h, b.h, p),
});

/** A hairline around a picture is outside it. */
const AROUND = 4;
const holds = ({ at, seen }: Drawn): boolean =>
  at.x - AROUND >= seen.x &&
  at.y - AROUND >= seen.y &&
  at.x + at.w + AROUND <= seen.x + seen.w &&
  at.y + at.h + AROUND <= seen.y + seen.h;

const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** What a card shows of a picture, and where all of it lies. */
export function onCard(r: PictureRect): Drawn {
  const { cut } = r;
  // Well outside a picture that is seen whole, so that nothing is cut from it on its way.
  const [by, all] = [4 * AROUND, 8 * AROUND];
  if (!cut) return { at: r, seen: { x: r.x - by, y: r.y - by, w: r.w + all, h: r.h + all } };
  return {
    at: r,
    seen: {
      x: r.x + r.w * cut.left,
      y: r.y + r.h * cut.top,
      w: r.w * (1 - cut.left - cut.right),
      h: r.h * (1 - cut.top - cut.bottom),
    },
  };
}

/** A picture that is somewhere, with what of it is not seen there, for the one that takes over. */
export function cutOf({ at, seen }: Drawn): PictureRect {
  const cut = {
    top: Math.max(0, (seen.y - at.y) / at.h),
    right: Math.max(0, (at.x + at.w - seen.x - seen.w) / at.w),
    bottom: Math.max(0, (at.y + at.h - seen.y - seen.h) / at.h),
    left: Math.max(0, (seen.x - at.x) / at.w),
  };
  return Object.values(cut).some((side) => side > 0) ? { ...at, cut } : { ...at };
}

export class Flying {
  private base: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private now: Drawn = { at: this.base, seen: this.base };
  private way: { from: Drawn; by: Animation } | null = null;
  private rest: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly pane: HTMLElement,
    private readonly picture: HTMLElement,
  ) {}

  /** Where it is seen now, also on its way: worked out, not measured. */
  get drawn(): Drawn {
    if (!this.way) return this.now;
    const at = this.way.by.currentTime;
    const p = SPRING.at(typeof at === "number" ? at : 0);
    return {
      at: lerpRect(this.way.from.at, this.now.at, p),
      seen: lerpRect(this.way.from.seen, this.now.seen, p),
    };
  }

  private transform(r: Rect): string {
    const { x, y, w, h } = this.base;
    return `translate(${r.x - x}px, ${r.y - y}px) scale(${r.w / w}, ${r.h / h})`;
  }

  private clip({ seen: s }: Drawn): string {
    const { innerWidth: w, innerHeight: h } = window;
    return `inset(${s.y}px ${w - s.x - s.w}px ${h - s.y - s.h}px ${s.x}px)`;
  }

  /** Is there. `base`: where all of it stands at Fit, which is the size it is laid out at. */
  put(to: Drawn, base: Rect): void {
    this.way?.by.cancel();
    this.way = null;
    this.now = to;
    const s = this.picture.style;
    if (this.base !== base) {
      this.base = base;
      [s.left, s.top] = [`${base.x}px`, `${base.y}px`];
      [s.width, s.height] = [`${base.w}px`, `${base.h}px`];
    }
    s.transform = this.transform(to.at);
    this.pane.style.clipPath = holds(to) ? "" : this.clip(to);
    this.moves(200);
  }

  /** Goes there from where it is seen, or from `from`. Answers with what moves it. */
  go(to: Drawn, base: Rect, from: Drawn = this.drawn): Animation {
    this.put(to, base);
    const { easing, duration } = SPRING;
    const by = this.picture.animate(
      [{ transform: this.transform(from.at) }, { transform: this.transform(to.at) }],
      { duration, easing },
    );
    if (!holds(from) || !holds(to)) {
      this.pane.animate([{ clipPath: this.clip(from) }, { clipPath: this.clip(to) }], {
        duration,
        easing,
      });
    }
    this.way = { from, by };
    this.moves(duration);
    by.finished.then(
      () => {
        if (this.way?.by === by) this.way = null;
      },
      () => {},
    );
    return by;
  }

  /** Whether it stands there, or is on its way there. */
  stands({ at, seen }: Drawn): boolean {
    return same(this.now.at, at) && same(this.now.seen, seen);
  }

  show(on: boolean): void {
    this.pane.style.visibility = on ? "" : "hidden";
  }

  /** Comes or goes where it is, a little smaller while it is not there. */
  fade(to: 0 | 1, by: SampledEasing, scale = 1): Animation {
    const { opacity } = getComputedStyle(this.pane);
    const now = to === 1 && opacity === "1" ? "0" : opacity;
    const { x, y, w, h } = this.now.at;
    this.pane.style.transformOrigin = `${x + w / 2}px ${y + h / 2}px`;
    return this.pane.animate(
      [
        { opacity: now, scale: to ? scale : 1 },
        { opacity: to, scale: to ? 1 : scale },
      ],
      { duration: by.duration, easing: by.easing, fill: "forwards" },
    );
  }

  /** While it moves it is a layer of its own; at rest it is drawn again at its size, sharp. */
  private moves(ms: number): void {
    this.picture.dataset.moving = "";
    clearTimeout(this.rest);
    this.rest = setTimeout(() => delete this.picture.dataset.moving, ms);
  }
}
