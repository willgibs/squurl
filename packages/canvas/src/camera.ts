/** Where a board is looked at from, and how the view gets from one place to another. */

import { duration, ease, lerp, prefersReducedMotion } from "@squurl/tokens";
import { between, type Flight, flight, flightTime } from "./flight.ts";
import {
  boxToScreen,
  center,
  clamp,
  clearArea,
  containsBox,
  edgePull,
  fitBox,
  type Insets,
  inflate,
  panBy,
  type Size,
  toBoard,
  type Viewport,
  withinReach,
} from "./geometry.ts";
import type { Box, Point } from "./model.ts";
import { cubicBezier, easingFromToken } from "./motion.ts";

/** The view has come to rest: pictures are sharpened, and elements take over from far. */
const REST_MS = 160;
/** A drag held at the edge scrolls after this long, so that passing over it does not. */
const EDGE_WAIT_MS = 120;
/** How far inside the clear room a thing brought into view stands. */
const REVEAL_PAD = 16;

const travel = easingFromToken(ease.travel);
/** A flight sets off gently and takes its time to come down. */
export const flyEase = cubicBezier(0.45, 0, 0.12, 1);
/** A flight is high over the board where its scale is under this share of the smaller of its ends. */
const HIGH = 0.65;
/** Where on its way a flight is looked at beforehand, as shares of it. */
const PASSES = [0.1, 0.3, 0.5, 0.7, 0.9];
/** Sent elsewhere on its way, it turns within this long. */
const TURN_MS = 320;

/** The same to the eye: nothing on screen is half a px elsewhere. */
export const sameView = (a: Viewport, b: Viewport): boolean =>
  Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom / b.zoom - 1) < 1e-4;

interface Journey {
  to: Viewport;
  /** When it began; below 0 until its first frame. */
  t0: number;
  ms: number;
  ease(share: number): number;
  at(share: number): Viewport;
  /** The one it was on when it was sent elsewhere. */
  before?: Journey | undefined;
}

export interface CameraHost {
  /** The smallest box around everything on the board. */
  bounds(): Box | null;
  /** The view is, or is about to be, somewhere else: draw it. */
  moved(): void;
  /** It has been still for a moment. */
  rested(): void;
}

export class Camera {
  size: Size = { w: 0, h: 0 };
  insets: Insets;
  readonly #host: CameraHost;
  #at: Viewport = { x: 0, y: 0, zoom: 1 };
  /** Everything is shown, and stays so when the window or the controls change. */
  #fitted = false;
  #journey: Journey | null = null;
  /** How far on its way it is, from 0 to 1. */
  #share = 1;
  /** Some views a flight passes, so that how much of the board it sees is known as it sets off. */
  passes: readonly Viewport[] = [];
  /** The smaller of the two scales a flight goes between. */
  #ends = 0;
  #rest: ReturnType<typeof setTimeout> | undefined;
  #edgeSince = 0;
  /** Off for a drag that comes in over an edge, until it has been inside. */
  edgeArmed = true;

  constructor(insets: Insets, host: CameraHost) {
    this.insets = insets;
    this.#host = host;
  }

  get at(): Viewport {
    return this.#at;
  }
  /** Where a journey is going to, else where it is. */
  get soon(): Viewport {
    return this.#journey?.to ?? this.#at;
  }
  get fitted(): boolean {
    return this.#fitted;
  }
  get moving(): boolean {
    return this.#rest !== undefined || this.#journey !== null;
  }
  /** How much of its way is behind it, from 0 to 1: 1 where it is not on one. */
  get share(): number {
    return this.#journey ? this.#share : 1;
  }
  /** On a flight, well above both its ends. */
  get high(): boolean {
    const ends = this.#journey && this.passes.length > 0 ? this.#ends : 0;
    return this.#at.zoom < ends * HIGH;
  }
  /** The middle of the part of the board the controls leave clear. */
  get middle(): Point {
    return toBoard(this.#at, center(clearArea(this.size, this.insets)));
  }

  resize(size: Size): boolean {
    if (size.w === this.size.w && size.h === this.size.h) return false;
    this.size = size;
    if (this.#fitted) this.#at = this.#fit();
    this.#changed();
    return true;
  }

  /** Goes somewhere, at once or on the app's curve. */
  look(to: Viewport, animate: boolean): void {
    this.#fitted = false;
    if (animate && !prefersReducedMotion()) {
      const at = straight(this.#at, to, this.size);
      this.#set({ to, t0: -1, ms: duration.focusOpen, ease: travel, at });
      return;
    }
    this.#journey = null;
    this.passes = [];
    this.#at = { ...to };
    this.#changed();
  }
  /** Goes somewhere as a hand goes over a table (flight.ts). `way`: another way there. */
  fly(to: Viewport, way: Flight = flight(this.#at, to, this.size), ms = flightTime(way)): void {
    this.#fitted = false;
    const was = this.#journey;
    const before = was && was.t0 >= 0 ? { ...was, before: undefined } : undefined;
    this.#set({ to, t0: -1, ms, ease: flyEase, at: way.at, before });
    this.passes = PASSES.map(way.at);
    this.#ends = Math.min(way.at(0).zoom, to.zoom);
  }
  #set(journey: Journey): void {
    this.#journey = journey;
    this.passes = [];
    this.#share = 0;
    this.#host.moved();
  }
  fit(animate: boolean): void {
    const to = this.#fit();
    if (!sameView(to, this.soon)) this.look(to, animate);
    this.#fitted = true;
  }
  /** All of a board with these bounds is in the clear part of the view, or soon will be. */
  sees(bounds: Box | null): boolean {
    const clear = clearArea(this.size, this.insets);
    return !bounds || containsBox(inflate(clear, 0.5), boxToScreen(this.soon, bounds));
  }
  refit(insets: Insets): void {
    this.insets = insets;
    if (this.#fitted) this.fit(true);
  }
  #fit(): Viewport {
    const b = this.#host.bounds();
    return b ? fitBox(b, this.size, this.insets) : { x: 0, y: 0, zoom: 1 };
  }

  /** The view moved under a hand, which never loses the board. */
  move(v: Viewport): void {
    this.stop();
    this.#at = withinReach(v, this.#host.bounds(), this.size, this.insets);
    this.#changed();
  }
  /** A hand came down on the board: it stays where it is. */
  stop(): void {
    this.#journey = null;
    this.passes = [];
    this.#fitted = false;
  }

  /**
   * Brings a thing into the clear part of the view, going no further than it must. `foot` is how
   * much of the view something covers from below for now.
   */
  reveal(thing: Box, foot = 0): void {
    const { insets } = this;
    const clear = clearArea(this.size, {
      ...insets,
      bottom: Math.max(insets.bottom, foot),
    });
    if (this.#fitted) {
      // At the edges things have less room than is asked for here, which is no reason to give up
      // showing everything. What came or went beyond them since is taken in.
      const seen = (from: Viewport) => containsBox(inflate(clear, 0.5), boxToScreen(from, thing));
      if (seen(this.#journey?.to ?? this.#at)) return;
      if (seen(this.#fit())) {
        this.fit(true);
        return;
      }
    }
    const area = inflate(clear, -REVEAL_PAD);
    const b = boxToScreen(this.#at, thing);
    const by = (at: number, len: number, start: number, room: number) =>
      len > room ? start + (room - len) / 2 - at : clamp(at, start, start + room - len) - at;
    const dx = by(b.x, b.w, area.x, area.w);
    const dy = by(b.y, b.h, area.y, area.h);
    if (dx === 0 && dy === 0) return;
    this.stop();
    this.#at = panBy(this.#at, dx, dy);
    this.#changed();
  }

  /** One frame of a journey. */
  travel(now: number): void {
    const j = this.#journey;
    if (!j) return;
    if (j.t0 < 0) j.t0 = now;
    this.#share = j.ease(Math.min(1, (now - j.t0) / j.ms));
    if (this.#share >= 1) {
      this.#journey = null;
      this.passes = [];
      this.#at = j.to;
      this.#changed();
      return;
    }
    const at = j.at(this.#share);
    const { before } = j;
    const turned = before ? Math.min(1, (now - j.t0) / TURN_MS) : 1;
    if (before && turned < 1) {
      const was = before.at(before.ease(Math.min(1, (now - before.t0) / before.ms)));
      this.#at = between(was, at, turned * turned * (3 - 2 * turned), this.size);
    } else this.#at = at;
    this.#host.moved();
  }

  /** Scrolls while a drag is held near the edge at `at`; true when the board moved. */
  pull(at: Point | null, now: number, dt: number): boolean {
    const pull = at ? edgePull(at, this.size) : null;
    if (!pull || (pull.x === 0 && pull.y === 0)) {
      this.#edgeSince = 0;
      if (at) this.edgeArmed = true;
      return false;
    }
    if (!this.edgeArmed) return false;
    if (this.#edgeSince === 0) this.#edgeSince = now;
    this.#host.moved();
    if (now - this.#edgeSince < EDGE_WAIT_MS) return false;
    this.stop();
    this.#at = panBy(this.#at, pull.x * dt, pull.y * dt);
    this.#changed();
    return true;
  }

  #changed(): void {
    clearTimeout(this.#rest);
    this.#rest = setTimeout(() => {
      this.#rest = undefined;
      if (!this.#journey) this.#host.rested();
    }, REST_MS);
    this.#host.moved();
  }

  destroy(): void {
    clearTimeout(this.#rest);
  }
}

/** Even in scale, the board's point in the middle going straight. */
function straight(from: Viewport, to: Viewport, size: Size): Journey["at"] {
  const c = { x: size.w / 2, y: size.h / 2 };
  const [a, b] = [toBoard(from, c), toBoard(to, c)];
  return (k) => {
    const zoom = Math.exp(lerp(Math.log(from.zoom), Math.log(to.zoom), k));
    // At every scale it keeps an even pace on screen, not on the board.
    const p =
      from.zoom === to.zoom ? k : (1 / from.zoom - 1 / zoom) / (1 / from.zoom - 1 / to.zoom);
    return { zoom, x: c.x - lerp(a.x, b.x, p) * zoom, y: c.y - lerp(a.y, b.y, p) * zoom };
  };
}
