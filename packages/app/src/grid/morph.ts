// Card-to-focused-view morph: a hand-rolled FLIP on the Web Animations API.
// The flying image lives in a fixed overlay for the whole flight (never
// clipped by the scroller), runs a compositor transform with a sampled spring,
// and the source card is pinned so windowing cannot unmount it mid-flight.
// Interruptions start from the current position, computed from the flight
// record rather than read from computed style. Reduced motion crossfades.

import {
  easeOut,
  lerp,
  type SampledEasing,
  SPRING_MORPH,
  type Spring,
  springEasing,
} from "@squurl/tokens";
import type { Cut, PictureRect, Rect } from "./layout.ts";

/** What the morph needs from a grid (or any other source of rectangles). */
export interface MorphHost<Id> {
  /**
   * Viewport rectangle of the picture on the item's card, from the model: as it is seen now, or with
   * `atRest` where its card belongs, for one that is on its way there.
   */
  sourceRect(id: Id, atRest?: boolean): PictureRect | null;
  /** Natural size of the item, for fitting the focused view. */
  naturalSize(id: Id): { w: number; h: number } | null;
  /** Scrolls the item into view synchronously. */
  reveal(id: Id): void;
  /** Keeps the card mounted; returns the unpin function. */
  pin(id: Id): () => void;
  /** Hides the card while the overlay image stands in for it. */
  setHidden(id: Id | null): void;
}

/** The open picture on its way from one place to another, and the animation that moves it. */
export interface PictureFlight {
  readonly from: Rect;
  readonly to: Rect;
  readonly by: Animation;
  /** Its easing and its ms as they were given: read back from the animation, an engine has rounded
   * them. */
  readonly pace: Pace;
}

/** How long a way takes, and by which easing. */
export interface Pace {
  readonly duration: number;
  readonly easing: string;
}

export interface MorphElements {
  /** Fixed, full-window layer. */
  root: HTMLElement;
  backdrop: HTMLElement;
  image: HTMLImageElement;
}

export interface MorphOptions {
  spring?: Spring;
  reducedMotion?: () => boolean;
  /** Where the focused image sits; defaults to fitting the window with a margin. `id` is the
   * item's, for a host that sizes from more than the grid's natural size. */
  targetRect?: (
    natural: { w: number; h: number },
    viewport: { w: number; h: number },
    id: unknown,
  ) => Rect;
  viewport?: () => { w: number; h: number };
  /** Loads a full picture ahead of showing it; an `Image` by default. */
  newImage?: () => HTMLImageElement;
  /** Called when a flight settles: open (true) or closed (false). */
  onSettled?: (open: boolean) => void;
}

/** Fits a size into the viewport with a margin; placeholder value for the design system to own. */
export function fitRect(
  natural: { w: number; h: number },
  viewport: { w: number; h: number },
  margin = 40,
): Rect {
  const W = Math.max(1, viewport.w - margin * 2);
  const H = Math.max(1, viewport.h - margin * 2);
  const usable = natural.w > 0 && natural.h > 0 && Number.isFinite(natural.w * natural.h);
  const nw = usable ? natural.w : 1;
  const nh = usable ? natural.h : 1;
  const s = Math.min(W / nw, H / nh);
  // At least a pixel each way: the flight scales by the ratio of two rects.
  const w = Math.max(1, Math.round(nw * s));
  const h = Math.max(1, Math.round(nh * s));
  return { x: Math.round((viewport.w - w) / 2), y: Math.round((viewport.h - h) / 2), w, h };
}

interface Flight {
  from: PictureRect;
  to: PictureRect;
  ease: SampledEasing;
  anim: Animation;
}

interface Fade {
  from: number;
  to: number;
  ease: SampledEasing;
  anim: Animation;
}

const CROSSFADE_MS = 160;

export const transformFor = (r: Rect, base: Rect): string =>
  `translate(${r.x - base.x}px, ${r.y - base.y}px) scale(${r.w / base.w}, ${r.h / base.h})`;

const progress = (a: Animation, e: SampledEasing) =>
  e.at(typeof a.currentTime === "number" ? a.currentTime : 0);

export const WHOLE: Cut = { top: 0, right: 0, bottom: 0, left: 0 };
/** A side nothing is cut from is let out a little: a hairline around the picture is outside it. */
const side = (cut: number): string => (cut > 0 ? `${cut * 100}%` : "-2px");
export const clipFor = (c: Cut): string =>
  `inset(${side(c.top)} ${side(c.right)} ${side(c.bottom)} ${side(c.left)})`;
const cutAt = (a: Cut, b: Cut, p: number): Cut => ({
  top: lerp(a.top, b.top, p),
  right: lerp(a.right, b.right, p),
  bottom: lerp(a.bottom, b.bottom, p),
  left: lerp(a.left, b.left, p),
});

export class FocusMorph<Id> {
  private id: Id | null = null;
  private open_ = false;
  private busy_ = false;
  private base: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private flight: Flight | null = null;
  /** Where the open image is shown instead of `base` (zoomed or moved); null at rest. */
  private view: Rect | null = null;
  private fade: Fade | null = null;
  private imageFade: Fade | null = null;
  /** The open save stands as a page, not a picture: it opens, steps and closes without the
   * flight (only an `<img>` can fly) and its card is never hidden. */
  private still = false;
  private unpin: (() => void) | null = null;
  /** The full picture on its way, while the card's stands in for it. */
  private full: HTMLImageElement | null = null;

  constructor(
    private readonly host: MorphHost<Id>,
    private readonly el: MorphElements,
    private readonly opts: MorphOptions = {},
  ) {}

  get openId(): Id | null {
    return this.open_ ? this.id : null;
  }

  /** True while a flight or fade is running. */
  get busy(): boolean {
    return this.busy_;
  }

  private reduced(): boolean {
    return this.opts.reducedMotion?.() ?? false;
  }

  private viewport(): { w: number; h: number } {
    return this.opts.viewport?.() ?? { w: window.innerWidth, h: window.innerHeight };
  }

  private target(id: Id): Rect {
    const n = this.host.naturalSize(id) ?? { w: 1, h: 1 };
    const vp = this.viewport();
    return this.opts.targetRect ? this.opts.targetRect(n, vp, id) : fitRect(n, vp);
  }

  /** Current rect of the flying image, from the flight record (no style reads). */
  private currentRect(): PictureRect {
    const f = this.flight;
    if (!f) return this.view ?? this.base;
    const p = progress(f.anim, f.ease);
    const [a, b] = [f.from.cut ?? WHOLE, f.to.cut ?? WHOLE];
    return {
      x: lerp(f.from.x, f.to.x, p),
      y: lerp(f.from.y, f.to.y, p),
      w: lerp(f.from.w, f.to.w, p),
      h: lerp(f.from.h, f.to.h, p),
      ...((f.from.cut || f.to.cut) && {
        cut: cutAt(a, b, p),
      }),
    };
  }

  private currentFade(f: Fade | null, fallback: number): number {
    return f ? lerp(f.from, f.to, progress(f.anim, f.ease)) : fallback;
  }

  private place(id: Id, src: string, fallback?: string): void {
    this.base = this.target(id);
    this.view = null;
    const img = this.el.image;
    this.full = null;
    if (img.getAttribute("src") !== src) {
      if (fallback && fallback !== src) this.standIn(src, fallback);
      else {
        img.onerror = null;
        img.src = src;
      }
    }
    const s = img.style;
    s.left = `${this.base.x}px`;
    s.top = `${this.base.y}px`;
    s.width = `${this.base.w}px`;
    s.height = `${this.base.h}px`;
  }

  /**
   * The card's own picture, which the grid has already drawn, stands in the full one's place until
   * that is ready to show, and stays if it never is: an item is never shown under the picture of
   * the one before it. The host hears of a full picture that failed by the image's `error`; until
   * it has, `onerror` is set, so a stand-in that failed is not taken for the picture having failed.
   */
  private standIn(src: string, fallback: string): void {
    const img = this.el.image;
    const full = this.opts.newImage?.() ?? new Image();
    this.full = full;
    const show = () => {
      this.full = null;
      img.onerror = null;
      img.src = src;
    };
    full.src = src;
    // Loaded before: there is nothing to stand in for.
    if (full.complete && full.naturalWidth > 0) {
      show();
      return;
    }
    img.onerror = () => {};
    img.src = fallback;
    full.decode().then(
      () => this.full === full && show(),
      () => {
        if (this.full !== full) return;
        // A picture too large to decode ahead can still be one the image itself draws.
        if (full.naturalWidth > 0) return show();
        this.full = null;
        img.onerror = null;
        img.dispatchEvent(new Event("error"));
      },
    );
  }

  private fadeBackdrop(to: number, duration: number): void {
    const from = this.currentFade(this.fade, to === 1 ? 0 : 1);
    this.fade?.anim.cancel();
    const ease = easeOut(duration);
    const anim = this.el.backdrop.animate([{ opacity: from }, { opacity: to }], {
      duration,
      easing: ease.easing,
      fill: "both",
    });
    this.fade = { from, to, ease, anim };
  }

  private fly(from: PictureRect, to: PictureRect): Animation {
    this.flight?.anim.cancel();
    const ease = springEasing(this.opts.spring ?? SPRING_MORPH);
    const anim = this.el.image.animate(
      [from, to].map((r) => ({
        transform: transformFor(r, this.base),
        ...((from.cut || to.cut) && { clipPath: clipFor(r.cut ?? WHOLE) }),
      })),
      { duration: ease.duration, easing: ease.easing, fill: "both" },
    );
    this.flight = { from, to, ease, anim };
    return anim;
  }

  private fadeImage(to: number): Animation {
    const from = this.currentFade(this.imageFade, to === 1 ? 0 : 1);
    this.imageFade?.anim.cancel();
    this.flight?.anim.cancel();
    this.flight = null;
    const ease = easeOut(CROSSFADE_MS);
    const anim = this.el.image.animate([{ opacity: from }, { opacity: to }], {
      duration: CROSSFADE_MS,
      easing: ease.easing,
      fill: "both",
    });
    this.imageFade = { from, to, ease, anim };
    return anim;
  }

  private settle(anim: Animation, open: boolean, after?: () => void): void {
    anim.finished.then(
      () => {
        if (this.flight?.anim !== anim && this.imageFade?.anim !== anim) return;
        this.busy_ = false;
        after?.();
        this.opts.onSettled?.(open);
      },
      () => {},
    );
  }

  /**
   * `fallback`, the card's picture, shows until `src` has loaded, and stays if it cannot. `at`: the
   * picture is seen somewhere else than on its card, and sets out from there.
   */
  open(id: Id, src: string, fallback?: string, still = false, at?: PictureRect): void {
    const reversing = this.busy_ && !this.open_ && this.id === id;
    if (this.open_ && this.id === id) return;
    if (!reversing && this.id !== null) this.finishClose();
    // No card to fly from (not in the grid's model): the view still opens, without the flight,
    // so its layer and the shell's open state never disagree.
    const from = reversing ? this.currentRect() : (at ?? this.host.sourceRect(id));
    if (!reversing) {
      this.id = id;
      this.unpin = this.host.pin(id);
      this.place(id, src, fallback);
    }
    this.still = still;
    this.open_ = true;
    this.busy_ = true;
    const root = this.el.root.style;
    root.visibility = "visible";
    root.pointerEvents = "auto";
    this.el.root.dataset.open = "true";
    if (this.reduced() || !from || still) {
      // A reversed close of a flown card leaves it hidden: a still opening shows it again.
      if (still) this.host.setHidden(null);
      this.el.image.style.transform = "";
      this.fadeBackdrop(1, CROSSFADE_MS);
      this.settle(this.fadeImage(1), true);
      return;
    }
    this.host.setHidden(id);
    this.imageFade?.anim.cancel();
    this.imageFade = null;
    this.fadeBackdrop(1, 240);
    this.settle(this.fly(from, this.base), true);
  }

  /**
   * `until`: the grid is to show other rows. What is round the picture goes at once, and the picture
   * stays where it is until they are there; then it goes on to its place among them.
   */
  close(until?: Promise<void>): void {
    const id = this.id;
    if (id === null || !this.open_) return;
    this.open_ = false;
    this.busy_ = true;
    this.el.root.style.pointerEvents = "none";
    delete this.el.root.dataset.open;
    if (this.reduced() || this.still) {
      this.fadeBackdrop(0, CROSSFADE_MS);
      this.settle(this.fadeImage(0), false, () => this.finishClose());
      return;
    }
    this.fadeBackdrop(0, 200);
    if (!until) {
      this.land(id);
      return;
    }
    const from = this.currentRect();
    this.flight?.anim.cancel();
    this.flight = null;
    this.view = from;
    this.el.image.style.transform = transformFor(from, this.base);
    this.host.setHidden(id);
    void until.then(() => {
      // Unless it was opened again meanwhile.
      if (this.id === id && !this.open_ && !this.flight) this.land(id);
    });
  }

  /** From where it is to its card. */
  private land(id: Id): void {
    const from = this.currentRect();
    // The card may have scrolled away while focused: bring it back first.
    this.host.reveal(id);
    const to = this.host.sourceRect(id, true);
    if (!to) {
      this.settle(this.fadeImage(0), false, () => this.finishClose());
      return;
    }
    this.host.setHidden(id);
    this.settle(this.fly(from, to), false, () => this.finishClose());
  }

  /**
   * The open save turned out to stand as a page after it opened (its picture failed for good):
   * from now on it steps and closes without the flight, as a page opened as one does, and its
   * card shows again, so the grid never holds a blank place for it.
   */
  standStill(): void {
    if (!this.open_ || this.still) return;
    this.still = true;
    this.host.setHidden(null);
  }

  /**
   * Switches the focused item while open (arrow keys in the focused view), or the same one from its
   * page to the picture it got since.
   */
  go(id: Id, src: string, fallback?: string, still = false): void {
    if (!this.open_ || (this.id === id && this.still === still)) return;
    this.still = still;
    this.unpin?.();
    this.id = id;
    this.unpin = this.host.pin(id);
    this.host.reveal(id);
    if (!this.reduced()) this.host.setHidden(still ? null : id);
    // Cancelling the opening flight rejects its settle, so settle here instead.
    const settling = this.busy_ && this.flight !== null;
    this.flight?.anim.cancel();
    this.flight = null;
    if (settling) {
      this.busy_ = false;
      this.opts.onSettled?.(true);
    }
    this.place(id, src, fallback);
    this.el.image.style.transform = "";
    this.el.image.animate([{ opacity: 0.4 }, { opacity: 1 }], {
      duration: 160,
      easing: "ease-out",
    });
  }

  /**
   * Shows the open image at `r` (zoomed or moved) rather than where it rests; null rests it. A
   * transform only, no layout. An opening flight still running ends where it is. `glide` takes it
   * there from where it is with the flight's own spring (its room changed), at once under reduced
   * motion. Answers with the way it takes, for what goes with it; null where it is simply there.
   */
  setView(r: Rect | null, glide = false): PictureFlight | null {
    if (!this.open_ || this.id === null) return null;
    const from = glide && !this.still && !this.reduced() ? this.currentRect() : null;
    if (this.flight) {
      const settling = this.busy_;
      this.flight.anim.cancel();
      this.flight = null;
      if (settling) {
        this.busy_ = false;
        this.opts.onSettled?.(true);
      }
    }
    this.view = r;
    this.el.image.style.transform = r ? transformFor(r, this.base) : "";
    if (!from) return null;
    const to = r ?? this.base;
    const by = this.fly(from, to);
    return { from, to, by, pace: springEasing(this.opts.spring ?? SPRING_MORPH) };
  }

  /** Where the open image rests: its opening place. */
  get rest(): Rect {
    return this.base;
  }

  private finishClose(): void {
    this.view = null;
    this.full = null;
    this.el.image.style.transform = "";
    this.flight?.anim.cancel();
    this.flight = null;
    this.imageFade?.anim.cancel();
    this.imageFade = null;
    this.fade?.anim.cancel();
    this.fade = null;
    this.el.root.style.visibility = "hidden";
    this.el.root.style.pointerEvents = "none";
    this.el.backdrop.style.opacity = "0";
    this.host.setHidden(null);
    this.unpin?.();
    this.unpin = null;
    this.id = null;
    this.still = false;
    this.busy_ = false;
  }

  /** Closed at once, for something that shows the picture where it stands, and its card's in turn. */
  leave(): void {
    if (this.id === null) return;
    this.open_ = false;
    delete this.el.root.dataset.open;
    this.finishClose();
  }

  destroy(): void {
    if (this.id !== null) this.finishClose();
  }
}
