// How the grid's cards go from one arrangement to the next, whatever brought it: another order, a
// filter, a search, a card size, something that came or went. It is one movement. A card in view
// that has a place near by in the new one travels there on the app's spring; one that has none goes
// at once, small, where it stands; and as those have gone, what is new rises in its place.
//
// Only cards in view take part, and each one's whole way is handed to the browser at once, which
// runs it without the page. So a wait is a part of the way: one given as an animation's `delay` ends
// only when the page has time for it, and pages are busiest just then. Where a card is seen at any
// moment is worked out from the same numbers and never read from the page, so a change in the middle
// takes each card from where it is, as fast as it was going.
import {
  easeOut,
  lerp,
  type SampledEasing,
  SPRING_RELAYOUT,
  type Spring,
  springEasing,
  springKick,
} from "@squurl/tokens";
import type { Rect } from "./layout.ts";

/** Where a card is seen, and how much of it: 0 to 1. */
export interface Pose extends Rect {
  o: number;
  /** How fast it goes, px a ms. */
  v?: Rect;
  /** It is on a way that is not over, also while it waits there: it goes on, however far that is. */
  under?: boolean;
}

/** The whole of one card's way. */
export interface Way {
  from: Pose;
  to: Pose;
  /** It stays at `from` so long, ms. */
  wait: number;
  move: SampledEasing;
  /** What it stays for is only its place: it is seen more or less from the start. */
  fadesAtOnce?: boolean;
  /** What its speed at `from` does to a way on this spring. */
  kick?: (t: number) => number;
  fade: SampledEasing;
  /** Over the cards that stand, or under them. */
  z?: 2 | 1 | -1;
}

/** Everything that is seen just now, measured from the window's top left. */
export interface Scene<Id> {
  poses: Map<Id, Pose>;
  /** Those with a card of their own; the others lie under another on its stack. */
  cards: Set<Id>;
}

/** How cards come in from places outside the grid. */
export interface Entrance {
  spring: Spring;
  /** They wait where they start, ms. Default 0. */
  delay?: number;
  /** They fade in where they start. */
  fade?: boolean;
  /** Rows that change meanwhile wait until all are in their places; else those are there at once. */
  whole?: boolean;
}

/** What it asks of the grid. Places are in the layout's coordinates. */
export interface Ground<Id> {
  readonly scroller: HTMLElement | null;
  /** Layout y at the top of the window, and the window's size. */
  readonly viewTop: number;
  readonly viewportW: number;
  readonly viewportH: number;
  /** Nothing travels: Reduce Motion. */
  readonly still: boolean;
  /** The card that goes over all others, and one that something else stands in for meanwhile. */
  readonly foremost: Id | null;
  readonly hiddenId: Id | null;
  /** The mounted cards: the item each shows, all it stands for, and its place. */
  mounted(): Iterable<{ id: Id; all: readonly Id[]; place: Rect }>;
  /** The place of the card an item is on, and whether it is the one that shows. */
  whereIs(id: Id): { place: Rect; shows: boolean } | null;
  elementOf(id: Id): HTMLElement | undefined;
  /** A card's place in the element that holds the cards. */
  domX(x: number): number;
  domY(y: number): number;
  /** Which cards have to be mounted has changed. */
  changed(): void;
}

const SPRING = springEasing(SPRING_RELAYOUT);
const KICK = springKick(SPRING_RELAYOUT);
/** The cards set off in an order, from the top left on: the last so long after the first, ms. */
const SPREAD_MS = 36;
/** What goes, goes in this time, and this small. */
const LEAVE = easeOut(120);
const LEAVE_SCALE = 0.9;
/** What is new begins once what goes is nearly gone, rises this far and is whole in this time. */
const COME_AFTER_MS = 55;
const COME_RISE = 26;
const COME_SCALE = 0.96;
const COME_FADE = easeOut(130);
/** A place this share of the window's height outside it is near enough to travel from or to. */
const NEAR = 0.5;
/** With Reduce Motion what stands somewhere else, or is new, fades in there (--sq-dur-reduced). */
const STILL_FADE = easeOut(120);
const ENTRANCE_FADE = easeOut(200);

/** So many new cards in view at once come one after another, from the top down, not in one blink. */
export const WAVE_FROM = 6;
/** The last of them begins this long after the first, ms, and each rises this far, px. */
const WAVE_MS = 420;
const WAVE_RISE = 28;
const WAVE_COME = easeOut(320);
/** Whole almost at once: two pictures are never seen through each other. */
const WAVE_FADE = easeOut(26);
/** What stood there goes in this time, once it is covered. */
const WAVE_LEAVE = easeOut(120);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const about = (r: Rect, k: number, down = 0): Rect => ({
  x: r.x + (r.w * (1 - k)) / 2,
  y: r.y + (r.h * (1 - k)) / 2 + down,
  w: r.w * k,
  h: r.h * k,
});

const samePlace = (a: Rect, b: Rect): boolean =>
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.w - b.w) < 0.5 &&
  Math.abs(a.h - b.h) < 0.5;

/** A card's way at `t` ms of it. */
export function poseAt(way: Way, t: number): Pose {
  const { from, to, kick } = way;
  const at = t - way.wait;
  const p = way.move.at(at);
  const k = kick && from.v ? kick(at) : 0;
  const v = from.v ?? { x: 0, y: 0, w: 0, h: 0 };
  return {
    x: lerp(from.x, to.x, p) + v.x * k,
    y: lerp(from.y, to.y, p) + v.y * k,
    w: lerp(from.w, to.w, p) + v.w * k,
    h: lerp(from.h, to.h, p) + v.h * k,
    o: lerp(from.o, to.o, way.fade.at(way.fadesAtOnce ? t : at)),
  };
}

/** The same with its speed, for the way it is sent on next. */
function movingAt(way: Way, t: number): Pose {
  const now = poseAt(way, t);
  const was = poseAt(way, t - 4);
  const by = (k: keyof Rect) => (now[k] - was[k]) / 4;
  const v = { x: by("x"), y: by("y"), w: by("w"), h: by("h") };
  const goes = Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.w) + Math.abs(v.h) > 0.05;
  return { ...now, under: true, ...(goes && { v }) };
}

const lengthOf = (way: Way): number => way.wait + Math.max(way.move.duration, way.fade.duration);

const moves = ({ from, to }: Way): boolean => !samePlace(from, to);

/** What an arrangement is worked out from: all of it measured from the window's top left. */
export interface Change<Id> {
  was: Scene<Id>;
  /** The mounted cards' new places. */
  is: ReadonlyMap<Id, Rect>;
  /** Where the card is that an item without one of its own lies under now. */
  under(id: Id): Rect | null;
  w: number;
  h: number;
  foremost?: Id | null;
  still?: boolean;
  /** Many come at once over what stands there: one after another from the top down. */
  wave?: boolean;
}

/** The way of each card that has one. A card that is not named is simply in its place. */
export function waysOf<Id>(c: Change<Id>): Map<Id, Way> {
  const { was, is, h } = c;
  const ways = new Map<Id, Way>();
  const seen = (r: Rect) => r.y + r.h > 0 && r.y < h;
  const near = (r: Rect) => r.y + r.h > -h * NEAR && r.y < h * (1 + NEAR);
  /** From the top left on, 0 to 1. */
  const turn = (r: Rect) =>
    0.75 * clamp(r.y / Math.max(1, h), 0, 1) + 0.25 * clamp(r.x / Math.max(1, c.w), 0, 1);

  if (c.still) {
    for (const [id, to] of is) {
      const from = was.poses.get(id);
      if (!seen(to) || (from && from.o === 1 && samePlace(from, to))) continue;
      const there = { ...to, o: 1 };
      ways.set(id, {
        from: { ...to, o: 0 },
        to: there,
        wait: 0,
        move: STILL_FADE,
        fade: STILL_FADE,
      });
    }
    return ways;
  }

  const coming: [Id, Rect][] = [];
  const going: [Id, Pose][] = [];
  for (const [id, to] of is) {
    const from = was.poses.get(id);
    if (!(seen(to) || (from && seen(from)))) continue;
    if (from && (c.wave ? seen(to) : (near(from) || from.under) && near(to))) {
      if (from.o === 1 && !from.v && samePlace(from, to)) continue;
      ways.set(id, {
        from,
        to: { ...to, o: 1 },
        // One that is on its way already does not stop for its turn.
        wait: from.under || c.wave ? 0 : SPREAD_MS * turn(to),
        move: SPRING,
        kick: KICK,
        fade: COME_FADE,
        // What lay under the picture on its stack comes out from under it.
        z: id === c.foremost ? 2 : was.cards.has(id) ? 1 : -1,
      });
    } else if (seen(to)) coming.push([id, to]);
    else if (from) going.push([id, from]);
  }
  for (const id of was.cards) {
    const from = was.poses.get(id) as Pose;
    if (is.has(id) || !seen(from)) continue;
    const onto = c.under(id);
    if (onto && near(onto))
      ways.set(id, {
        from,
        to: { ...onto, o: 1 },
        wait: 0,
        move: SPRING,
        kick: KICK,
        fade: COME_FADE,
        z: -1,
      });
    else going.push([id, from]);
  }

  /** When the wave has come down to `y`. */
  const waveAt = (y: number) => (clamp(y, 0, h) / Math.max(1, h)) * WAVE_MS;
  for (const [id, from] of going)
    ways.set(
      id,
      c.wave
        ? {
            // It stands under what comes until that covers it.
            from: { ...from, o: 1 },
            to: { ...from, o: 0 },
            wait: waveAt(from.y + from.h) + WAVE_COME.duration / 2,
            move: WAVE_LEAVE,
            fade: WAVE_LEAVE,
            z: -1,
          }
        : {
            from: { x: from.x, y: from.y, w: from.w, h: from.h, o: from.o },
            to: { ...about(from, LEAVE_SCALE), o: 0 },
            wait: 0,
            move: LEAVE,
            fade: LEAVE,
            z: -1,
          },
    );
  const after = going.length > 0 ? COME_AFTER_MS : ways.size > 0 ? COME_AFTER_MS / 2 : 0;
  for (const [id, to] of coming)
    ways.set(
      id,
      c.wave
        ? {
            from: { ...to, y: to.y + WAVE_RISE, o: 0 },
            to: { ...to, o: 1 },
            wait: waveAt(to.y),
            move: WAVE_COME,
            fade: WAVE_FADE,
          }
        : {
            from: { ...about(to, COME_SCALE, COME_RISE), o: 0 },
            to: { ...to, o: 1 },
            wait: after + SPREAD_MS * turn(to),
            move: SPRING,
            fade: COME_FADE,
          },
    );
  return ways;
}

/** So many points draw a way that began with a speed, which no easing can say. */
const POINTS = 24;

/** A way as the browser takes it, for a card whose own place is `at`; `draw` says where it stands. */
export function framesOf(way: Way, at: Rect, draw: (r: Rect) => string): Keyframe[] {
  const length = lengthOf(way);
  const { from, to, wait, move, fade, z } = way;
  const frames: Keyframe[] = [];
  /** One property: it waits, goes by its own easing, and stays. */
  const go = (a: Keyframe, b: Keyframe, by: SampledEasing, wait: number, on: Keyframe[] = []) => {
    const over = Math.min(1, (wait + by.duration) / length);
    if (wait > 0) frames.push({ ...a, offset: 0 });
    frames.push({ ...a, offset: wait / length, easing: on.length > 0 ? "linear" : by.easing });
    frames.push(...on, { ...b, offset: over });
    if (over < 1) frames.push({ ...b, offset: 1 });
  };
  const points: Keyframe[] = [];
  if (from.v && way.kick)
    for (let i = 1; i < POINTS; i++) {
      const t = wait + (i / POINTS) * move.duration;
      points.push({ offset: t / length, transform: draw(poseAt(way, t)) });
    }
  if (moves(way) || !samePlace(to, at))
    go({ transform: draw(from) }, { transform: draw(to) }, move, wait, points);
  if (from.o < 1 || to.o < 1)
    go({ opacity: from.o }, { opacity: to.o }, fade, way.fadesAtOnce ? 0 : wait);
  if (z) frames.push({ offset: 0, zIndex: z }, { offset: 1, zIndex: z });
  return frames.sort((a, b) => (a.offset as number) - (b.offset as number));
}

interface Run {
  way: Way;
  /** The layout y the way is measured from. */
  top: number;
  anim: Animation;
}

/** The cards of one grid on their ways. */
export class Travels<Id> {
  private runs = new Map<Id, Run>();
  /** What the next commit sets going. */
  private pending: { was: Scene<Id>; wave: boolean } | { ways: Map<Id, Way> } | null = null;
  /** Cards whose rows are gone and that are still seen going: where each stands, at its own size. */
  leaving: ReadonlyMap<Id, Rect> = new Map();
  /** Cards that stay mounted wherever their new place is, for they are seen on their way there. */
  pins: ReadonlySet<Id> = new Set();
  private timer = 0;
  private entering = 0;
  private busyUntil = 0;

  constructor(private readonly ground: Ground<Id>) {}

  /** Some card is on its way to another place. */
  get moving(): boolean {
    for (const { way } of this.runs.values()) if (moves(way)) return true;
    return false;
  }

  /** What comes now comes once, whole: rows that change meanwhile wait for its end. */
  get busy(): boolean {
    return performance.now() < this.busyUntil;
  }

  /** Cards come in from outside the grid (`enter`). */
  get inEntrance(): boolean {
    return this.entering !== 0;
  }

  private now({ way, anim }: Run): Pose {
    return movingAt(way, typeof anim.currentTime === "number" ? anim.currentTime : 0);
  }

  /**
   * Where a card is drawn just now, in the layout's coordinates; its place when nothing moves it, and
   * when what is seen of it is only on its way out.
   */
  rectOf(id: Id, place: Rect): Rect {
    const run = this.runs.get(id);
    if (!run || run.way.to.o === 0) return place;
    const { x, y, w, h } = this.now(run);
    return { x, y: y + run.top, w, h };
  }

  /** What is seen now. `moved`: how far the grid's box has gone from under its cards. */
  scene(moved = { x: 0, y: 0 }): Scene<Id> {
    const { viewTop } = this.ground;
    const poses = new Map<Id, Pose>();
    const cards = new Set<Id>();
    const seen = (id: Id, place: Rect): Pose => {
      const run = this.runs.get(id);
      const now = run ? this.now(run) : { ...place, o: 1 };
      return { ...now, x: now.x + moved.x, y: now.y + (run?.top ?? 0) - viewTop + moved.y };
    };
    for (const { id, all, place } of this.ground.mounted()) {
      const pose = seen(id, place);
      for (const each of all) if (!poses.has(each)) poses.set(each, pose);
      poses.set(id, pose);
      cards.add(id);
    }
    for (const [id, place] of this.leaving) {
      if (cards.has(id) || !this.runs.has(id)) continue;
      const pose = seen(id, place);
      if (pose.o < 0.02) continue;
      poses.set(id, pose);
      cards.add(id);
    }
    return { poses, cards };
  }

  /**
   * The rows or their places are others now, and the next commit draws them: the cards go there from
   * what was seen. Called before the commit, which has to keep what is still seen.
   */
  turn(was: Scene<Id>, wave = false): void {
    this.stop();
    const { ground } = this;
    const { viewTop, viewportH, still, scroller } = ground;
    this.pending = { was, wave };
    const pins = new Set<Id>();
    const leaving = new Map<Id, Rect>();
    if (!still)
      for (const id of was.cards) {
        const pose = was.poses.get(id) as Pose;
        if (pose.y + pose.h <= 0 || pose.y >= viewportH) continue;
        if (ground.whereIs(id)?.shows) pins.add(id);
        else leaving.set(id, { x: pose.x, y: pose.y + viewTop, w: pose.w, h: pose.h });
      }
    this.pins = pins;
    this.leaving = leaving;
    // Before the new cards are drawn: none of their pictures sharpens out of a blur (grid.css).
    if (scroller) {
      scroller.dataset.turned = "";
      if (wave) scroller.dataset.wave = "";
    }
  }

  /**
   * The mounted cards come to their places from where something else showed them: `from` gives a
   * card's rectangle, measured from the window of the grid, and a card it names none for fades in
   * where it is. With Reduce Motion every card fades in.
   */
  enter(from: ReadonlyMap<Id, Rect>, { spring, delay = 0, fade, whole }: Entrance): void {
    const { ground } = this;
    const { scroller, viewTop } = ground;
    if (!scroller) return;
    this.stop();
    const move = springEasing(spring);
    const ways = new Map<Id, Way>();
    for (const { id, place } of ground.mounted()) {
      const to = { ...place, y: place.y - viewTop, o: 1 };
      const start = ground.still ? undefined : from.get(id);
      const fades = ground.still ? STILL_FADE : ENTRANCE_FADE;
      ways.set(id, {
        from: { ...(start ?? to), o: start && !fade ? 1 : 0 },
        to,
        wait: start ? delay : 0,
        move: start ? move : fades,
        fade: fades,
        fadesAtOnce: true,
      });
    }
    // Cards from outside the grid's box are not cut at its edge as they come. Nor can it scroll
    // meanwhile: a wheel ends the entrance.
    if (from.size > 0 && !ground.still && scroller.scrollTop === 0) {
      scroller.dataset.entering = "";
      scroller.addEventListener("wheel", this.endEntrance, { passive: true });
    }
    clearTimeout(this.entering);
    this.entering = window.setTimeout(
      () => this.endEntrance(),
      delay + move.duration + 50, // the timer starts a frame before they do
    );
    if (whole) this.busyUntil = performance.now() + delay + move.duration;
    this.pending = { ways };
  }

  /** Cards still coming in are at once in their places. */
  endEntrance = (): void => {
    if (!this.entering) return;
    clearTimeout(this.entering);
    this.entering = 0;
    this.busyUntil = 0;
    this.stop();
    const { scroller } = this.ground;
    scroller?.removeEventListener("wheel", this.endEntrance);
    delete scroller?.dataset.entering;
  };

  /** The commit is in the page: the cards set off, before it is painted. Writes only. */
  begin(): void {
    const { pending, ground } = this;
    if (!pending) return;
    this.pending = null;
    const top = ground.viewTop;
    const size = new Map<Id, Rect>(this.leaving);
    const is = new Map<Id, Rect>();
    for (const { id, place } of ground.mounted()) {
      size.set(id, place);
      is.set(id, { ...place, y: place.y - top });
    }
    const under = (id: Id) => {
      const at = ground.whereIs(id)?.place;
      return at ? { ...at, y: at.y - top } : null;
    };
    const { viewportW: w, viewportH: h, still, foremost, hiddenId } = ground;
    const ways =
      "ways" in pending ? pending.ways : waysOf({ ...pending, is, under, w, h, still, foremost });
    if (hiddenId !== null) ways.delete(hiddenId);
    let longest = 0;
    for (const [id, way] of ways) {
      const el = ground.elementOf(id);
      const own = size.get(id);
      if (!el || !own) continue;
      const draw = (r: Rect) => {
        const at = `translate(${ground.domX(r.x)}px, ${ground.domY(r.y + top)}px)`;
        return r.w === own.w && r.h === own.h ? at : `${at} scale(${r.w / own.w}, ${r.h / own.h})`;
      };
      const duration = lengthOf(way);
      longest = Math.max(longest, duration);
      // Held at its end until the page hears of it: WebKit else says for a frame that the card is back
      // where it set off.
      const frames = framesOf(way, { ...own, y: own.y - top }, draw);
      const anim = el.animate(frames, { duration, fill: "forwards" });
      // One that was on its way goes on from the frame that showed it, not from the next, which a busy
      // page draws late: meanwhile it went on.
      const last = way.from.under ? document.timeline?.currentTime : null;
      if (last) anim.startTime = last;
      const run: Run = { way, top, anim };
      this.runs.set(id, run);
      anim.finished.then(
        () => {
          if (this.runs.get(id) === run) this.runs.delete(id);
          anim.cancel();
        },
        () => {},
      );
    }
    const wave = "wave" in pending && pending.wave;
    if (wave) this.busyUntil = performance.now() + longest;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.rest(), longest + 32);
  }

  /** All are in their places: only cards in and near the window stay mounted. */
  private rest(): void {
    this.timer = 0;
    delete this.ground.scroller?.dataset.wave;
    if (this.pins.size === 0 && this.leaving.size === 0) return;
    this.pins = new Set();
    this.leaving = new Map();
    this.ground.changed();
  }

  /** A card is no longer in the page. */
  gone(id: Id): void {
    this.runs.get(id)?.anim.cancel();
    this.runs.delete(id);
  }

  /** Every card is in its place at once. What was leaving is not seen without its way (grid.css). */
  stop(): void {
    for (const { anim } of this.runs.values()) anim.cancel();
    this.runs.clear();
    this.pending = null;
  }

  dispose(): void {
    this.stop();
    clearTimeout(this.timer);
    this.endEntrance();
  }
}
