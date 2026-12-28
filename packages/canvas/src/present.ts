/**
 * A board shown to someone, one stop at a time (stops.ts). The camera goes from one to the next as
 * a hand goes over a table, and once it has come down only what was made is there: a mat in the
 * frame's own color closes over everything around it, so that the frame is the whole window. What
 * runs out over the frame's edge runs on over the mat, to the window's.
 *
 * A frame so long that it is small as a whole is then gone along in steps (along.ts). It stays the
 * room meanwhile: the mat stays closed, and of what is in it only what belongs to a step is shown.
 *
 * Nothing of it is on the board. Whoever presents has the keys and the pointer (the host's); what
 * others change meanwhile is followed, and a stop that is gone is passed over.
 */

import { duration, lerp, prefersReducedMotion } from "@squurl/tokens";
import { type Step, type Walk, walkAlong } from "./along.ts";
import { type Camera, sameView } from "./camera.ts";
import { along, flightTime } from "./flight.ts";
import { CLOSE_FROM, closes, fitStop, opens, squaredOn, thingsSeen } from "./framing.ts";
import {
  boxToScreen,
  center,
  clamp,
  intersects,
  MAX_ZOOM,
  type Size,
  sameBox,
  type Viewport,
  zoomTo,
} from "./geometry.ts";
import {
  type BoardDoc,
  type BoardNode,
  type Box,
  boxOf,
  canPlay,
  type NodeID,
  type Point,
} from "./model.ts";
import { div } from "./stage.ts";
import { looseOn, type Stop, type StopsBy, stopOf, stopsOf, titleOf } from "./stops.ts";

/** What the controls around it show. A new object whenever any of it changes. */
export interface PresentingState {
  /** The stop it is at or on its way to, from 1. */
  at: number;
  of: number;
  /** Null for a frame without a title. */
  title: string | null;
  /** The frame or the picture that is shown; null for the whole board. */
  id: NodeID | null;
  /** What fills the window, on the board, and how large it is there. */
  box: Box;
  zoom: number;
  /** It is a frame, or a step along one: the ground around it is the frame's own. */
  framed: boolean;
  /** What is seen there, as it is read. */
  things: readonly NodeID[];
  /** Where it is along a very long frame: 0 at the whole of it, then the step, from 1. */
  step: number;
  /** How many steps there are along it: 0 for a stop that is shown whole and no more. */
  steps: number;
  /** The camera has come down. */
  there: boolean;
}

export type PresentStep = "next" | "back" | "first" | "last";

export interface PresentHost {
  readonly root: HTMLElement;
  readonly camera: Camera;
  doc(): BoardDoc;
  boxOf(n: BoardNode): Box;
  nameOf(n: BoardNode): string | undefined;
  /** How far the words of these texts go, in the board's px. */
  wide(texts: readonly BoardNode[]): ReadonlyMap<NodeID, number>;
  /** Another frame is to be drawn. */
  wake(): void;
  /** `state` is another one. */
  changed(): void;
  /** The element of a thing, when it has one now. */
  elementOf(id: NodeID): HTMLElement | undefined;
}

/** At either end the camera leans this far, in px, and comes back. */
const LEAN = 28;
const LEAN_MS = 420;
/** The corners of a picture (`--sq-radius-card`), in the board's px. */
const CORNER = 10;
/** Past anything on the mat, in px. */
const FAR_OFF = 1e5;
/** So many that play are seen past the frame's edge at most; the others as pictures of them. */
const GAPS_MOST = 8;
/** What the next stop holds is made ready while this one is looked at, up to so many things. */
const AHEAD_MOST = 120;

/** What the mat leaves open. */
interface Hole {
  box: Box;
  ground: "page" | "board";
  /** What runs out over it. */
  over: readonly NodeID[];
}

/** A stop, and how far along it. */
interface Place {
  stop: Stop;
  step: number;
}

/** The curtain on its way: down from how far it is, then `change`, then up. */
interface Curtain {
  t0: number;
  from: number;
  change: (() => void) | null;
}

/** What is to be ready for the next step, and how large it will be seen. */
interface Ahead {
  ids: ReadonlySet<NodeID>;
  zoomOf(id: NodeID): number | undefined;
}

export class Presenting {
  readonly mat = div("sq-board__mat");
  readonly #sides = [0, 1, 2, 3].map(() => new Side());
  readonly #curtain = div("sq-board__curtain");
  readonly #host: PresentHost;
  #by: StopsBy = "frames";
  #stops: readonly Stop[] = [];
  #at = -1;
  /** Along a very long frame: 0 at the whole of it, then the step, from 1. */
  #step = 0;
  /** The steps along each stop, in a window of this size. */
  #walks: { size: Size | null; of: WeakMap<Stop, Walk | null> } = { size: null, of: new WeakMap() };
  #state: PresentingState | null = null;
  /** Where the person was looking before, and once it is over the view it goes back to. */
  #before: { at: Viewport; fitted: boolean } | null = null;
  #back: Viewport | null = null;
  /** The mat: what it was closed around as the camera set off, how far, and what it goes to. */
  #from: { hole: Hole | null; closed: number } = OPEN;
  #to: Hole | null = null;
  #closed = 0;
  /** It goes from one step to the next of the frame that is shown: the mat stays closed. */
  #along = false;
  #drawn = "";
  /** What the sides show running out over them, and whether it was taken once all was sharp. */
  #laid: { hole: Hole; sharp: boolean } | null = null;
  /** Under Reduce Motion: the curtain falls, the view is another one, and it rises. */
  #falls: Curtain | null = null;
  /** The element of the frame or the picture that is shown. */
  #page: HTMLElement | undefined;
  /** What reaches a corner of that frame, by its corners there, and the elements told so. */
  #square: ReadonlyMap<NodeID, string> | null = null;
  readonly #squared = new Set<HTMLElement>();
  /** Hidden for as long as a stop is shown that they only reach into, or a step without them. */
  readonly #away = new Set<HTMLElement>();
  /** What is to be hidden where it is, once worked out. */
  #others: readonly NodeID[] | null = null;
  /** What lies on none of the frames that are shown, and for as long as it is on what is hidden of it. */
  #loose: ReadonlySet<NodeID> = NONE;
  #unseen: ReadonlySet<NodeID> = NONE;
  readonly #aside = new Set<HTMLElement>();
  /** The camera moves about one stop, and the mat stays as it is. */
  #steady = false;
  #ahead: Ahead | null = null;
  /** Where the camera comes from, which is in sight for the first of its way. */
  #leaving: Place | null = null;

  constructor(host: PresentHost) {
    this.#host = host;
    this.mat.append(...this.#sides.map((s) => s.root), this.#curtain);
    this.mat.setAttribute("aria-hidden", "true");
  }

  /** Whether it is on. On its way back to where the person was, it no longer is. */
  get on(): boolean {
    return this.#at >= 0;
  }
  get state(): PresentingState | null {
    return this.#state;
  }
  /** What is on the board and not for whoever is shown it: seen at no stop, nor on the way. */
  get unseen(): ReadonlySet<NodeID> {
    return this.#unseen;
  }
  get #stop(): Stop | undefined {
    return this.#stops[this.#at];
  }
  get #place(): Place | null {
    const stop = this.#stop;
    return stop ? { stop, step: this.#step } : null;
  }

  /** Begins at the first stop where any of `from` is seen, else at the first. False with none. */
  start(from: Iterable<NodeID> = []): boolean {
    if (this.on) return true;
    const { camera, root } = this.#host;
    const doc = this.#host.doc();
    const { by, stops } = stopsOf(doc, this.#host.boxOf, { wide: this.#host.wide });
    if (stops.length === 0) return false;
    this.#by = by;
    this.#stops = stops;
    this.#loose = looseOn(doc, stops);
    // Begun again on the way back: it is still that place it will go back to.
    this.#before ??= { at: { ...camera.soon }, fitted: camera.fitted };
    this.#back = null;
    const chosen = [...from].flatMap((id) => {
      const n = doc.get(id);
      const at = n ? stopOf(stops, n) : -1;
      return at === -1 ? [] : [at];
    });
    root.dataset.presenting = "";
    root.inert = true;
    this.#go(chosen.length > 0 ? Math.min(...chosen) : 0);
    return true;
  }

  /**
   * On to the next stop, or along a long one first, and back the same way. False at an end, where
   * it stays.
   */
  step(step: PresentStep): boolean {
    const stop = this.#stop;
    if (!stop) return false;
    const by = { next: 1, back: -1, first: 0, last: 0 }[step];
    const further = this.#step + by;
    if (by !== 0 && further >= 0 && further <= this.#stepsOf(stop).length) {
      this.#go(this.#at, further);
      return true;
    }
    const last = this.#stops.length - 1;
    const to = { next: this.#at + 1, back: this.#at - 1, first: 0, last }[step];
    const next = this.#stops[to];
    if (!next) {
      this.#lean(step === "next" ? 1 : -1);
      return false;
    }
    if (to !== this.#at || this.#step > 0 || this.closer)
      this.#go(to, step === "back" ? this.#stepsOf(next).length : 0);
    return true;
  }

  /** To a stop that was shown before, and as far along it. False when it is no longer there. */
  goTo(id: NodeID | null, step: number): boolean {
    const at = this.#stops.findIndex((s) => s.id === id);
    const stop = this.#stops[at];
    if (!stop) return false;
    this.#go(at, Math.min(step, this.#stepsOf(stop).length));
    return true;
  }

  /** The camera goes back to where it was, and the board is worked on again. */
  end(): void {
    if (!this.on) return;
    const { camera, root } = this.#host;
    this.#leaving = this.#place;
    this.#ahead = null;
    this.#at = -1;
    this.#step = 0;
    this.#stops = [];
    this.#setState(null);
    root.inert = false;
    delete root.dataset.presenting;
    this.#leave(null);
    if (!this.#before) return;
    const { at, fitted } = this.#before;
    let back = at;
    if (fitted) {
      // Where all of it shows now: it may have grown meanwhile.
      const now = { ...camera.at };
      camera.fit(false);
      back = { ...camera.at };
      camera.look(now, false);
    }
    this.#back = back;
    if (prefersReducedMotion()) this.#drop(() => camera.look(back, false));
    else camera.fly(back);
  }

  /** The board is another one. */
  boardChanged(): void {
    if (!this.on) return;
    const was = this.#stops;
    const now = this.#stop as Stop;
    const here = this.#stepAt(now, this.#step);
    const view = this.#viewOf(now, this.#step);
    this.#ahead = null;
    const { by, stops } = stopsOf(this.#host.doc(), this.#host.boxOf, {
      by: this.#by,
      keep: now.id,
      wide: this.#host.wide,
    });
    this.#by = by;
    this.#stops = stops;
    this.#loose = looseOn(this.#host.doc(), stops);
    if (stops.length === 0) {
      this.end();
      return;
    }
    const find = (id: NodeID | null) => stops.findIndex((s) => s.id === id);
    const at = find(now.id);
    if (at !== -1) {
      this.#at = at;
      const stop = stops[at] as Stop;
      const { box, over } = stop;
      // Along a long frame it stays where it was, whatever number that has now.
      const step = here ? this.#nearest(stop, here) : 0;
      if (!sameBox(box, now.box) || !sameView(view, this.#viewOf(stop, step))) this.#go(at, step);
      else {
        this.#step = step;
        this.#others = null;
        // The mat stays as it is, with what is new in what runs out over it.
        if (this.#to) this.#to = { ...this.#to, over };
        this.#drawn = "";
        this.#host.wake();
        this.#say();
      }
      return;
    }
    // It is gone: on to the next that is still there, or back to the last.
    const next = was.slice(this.#at + 1).find((s) => find(s.id) !== -1);
    this.#go(next ? find(next.id) : stops.length - 1);
  }

  /** The window has another size. */
  resized(): void {
    const stop = this.#stop;
    if (!stop) return;
    // What stood in the middle still does, in a window with room for more or less beside it.
    const here = this.#walks.of.get(stop)?.steps[this.#step - 1];
    this.#step = here ? this.#nearest(stop, here) : 0;
    this.#others = null;
    this.#ahead = null;
    this.#host.camera.look(this.#viewOf(stop, this.#step), false);
    this.#from = OPEN;
    this.#say();
  }

  // --- along a very long frame ---

  #walkOf(stop: Stop): Walk | null {
    if (!stop.along) return null;
    const { size } = this.#host.camera;
    if (this.#walks.size !== size) this.#walks = { size, of: new WeakMap() };
    let walk = this.#walks.of.get(stop);
    if (walk === undefined) {
      walk = walkAlong(stop.box, stop.along, size);
      this.#walks.of.set(stop, walk);
    }
    return walk;
  }
  #stepsOf(stop: Stop): readonly Step[] {
    return this.#walkOf(stop)?.steps ?? [];
  }
  #stepAt(stop: Stop, step: number): Step | undefined {
    return this.#stepsOf(stop)[step - 1];
  }
  /** The step whose middle is nearest to that of another one, which was there before. */
  #nearest(stop: Stop, { box }: Step): number {
    const at = center(box);
    const off = this.#stepsOf(stop).map((s) => {
      const c = center(s.box);
      return Math.hypot(c.x - at.x, c.y - at.y);
    });
    return off.indexOf(Math.min(...off)) + 1;
  }
  /** What is seen there, as it is read: at a step also what a frame in it holds. */
  #thingsAt(stop: Stop, step: number): readonly NodeID[] {
    return thingsSeen(stop, this.#stepAt(stop, step), this.#host.doc());
  }
  #viewOf(stop: Stop, step: number): Viewport {
    return (
      this.#stepAt(stop, step)?.view ?? fitStop(stop, this.#host.camera.size, this.#host.doc())
    );
  }

  // --- a closer look ---

  /** Part of the stop fills the window, for what is too small to read. */
  get closer(): boolean {
    const stop = this.#stop;
    if (!stop) return false;
    return this.#host.camera.soon.zoom > this.#viewOf(stop, this.#step).zoom * 1.001;
  }
  /** Nearer to the point `at`, or further, never further than the whole of the stop. */
  zoomBy(times: number, at: Point = this.#middle, animate = false): void {
    const { camera } = this.#host;
    const v = animate ? camera.soon : camera.at;
    this.#look(zoomTo(v, at, v.zoom * times), animate);
  }
  pan(dx: number, dy: number): void {
    const v = this.#host.camera.at;
    if (this.closer) this.#look({ ...v, x: v.x + dx, y: v.y + dy }, false);
  }
  whole(): void {
    if (this.closer) this.#go(this.#at, this.#step);
  }
  get #middle(): Point {
    const { size } = this.#host.camera;
    return { x: size.w / 2, y: size.h / 2 };
  }
  #look(v: Viewport, animate: boolean): void {
    const stop = this.#stop;
    const { camera } = this.#host;
    // Not while it is on its way to another stop.
    if (!stop || !this.#state?.there) return;
    this.#steady = true;
    const fit = this.#viewOf(stop, this.#step);
    const { box } = this.#stepAt(stop, this.#step) ?? stop;
    if (v.zoom <= fit.zoom * 1.001) camera.look(fit, animate);
    else camera.look(held(v, box, camera.size, fit), animate);
  }

  // --- the way ---

  #go(to: number, step = 0): void {
    const { camera } = this.#host;
    const [was, before] = [this.#at, this.#step];
    this.#leaving = this.#place;
    this.#at = to;
    this.#step = step;
    this.#ahead = null;
    const stop = this.#stop as Stop;
    const { box, over } = stop;
    const view = this.#viewOf(stop, step);
    const closed = this.#closing;
    // It is closed around it, and stays so.
    const inside = to === was && before + step > 0 && closed !== null && sameBox(closed.box, box);
    const leave = () => {
      if (inside) this.#leave(closed, true);
      else if (stop.kind === "board") this.#leave(null);
      else this.#leave({ box, ground: stop.kind === "frame" ? "page" : "board", over });
    };
    if (prefersReducedMotion()) {
      this.#drop(() => {
        leave();
        camera.look(view, false);
        this.#from = OPEN;
      });
      this.#say();
      return;
    }
    leave();
    if (inside && before > 0 && step > 0) {
      // Straight on, as the eye goes along a shelf: lifted, it would leave the frame.
      const way = along(camera.at, view, camera.size);
      camera.fly(view, way, flightTime(way));
    } else camera.fly(view);
    this.#say();
  }

  /** The first of a way: what is seen is still what was shown before. */
  get #opening(): boolean {
    return this.#host.camera.share < CLOSE_FROM && !this.#steady;
  }
  /** What the mat is closed around, or was last. */
  get #closing(): Hole | null {
    return this.#opening && !this.#along ? this.#from.hole : this.#to;
  }

  /** The mat opens as the camera sets off, to close around `hole`; `inside`, it stays closed. */
  #leave(hole: Hole | null, inside = false): void {
    this.#from = { hole: this.#closing, closed: this.#closed };
    this.#to = hole;
    this.#along = inside;
    this.#steady = false;
    const { stop } = this.#leaving ?? {};
    this.#others = null;
    if (!inside) this.#setPage(undefined);
    // Still in it: what only reaches into it stays away.
    this.#putBack(this.#elementsOf(inside && stop ? stop.besides : []));
  }

  /**
   * What only reaches into the stop goes as the mat closes around it, and along a long frame what is
   * part of another step. Again whenever things may have been put in the page.
   */
  drawn(): void {
    this.#setAside();
    const stop = this.#stop;
    if (!stop || this.#falls?.change || this.#opening) return;
    // A frame's corners go once the mat is there to be them.
    if (stop.id && (stop.kind === "item" || this.#closed === 1))
      this.#setPage(this.#host.elementOf(stop.id));
    if (this.#page && stop.kind === "frame") this.#setSquare(stop);
    this.#others ??= [...stop.besides, ...this.#leftOut(stop, this.#step)];
    if (this.#others.length === 0 && this.#away.size === 0) return;
    const others = this.#elementsOf(this.#others);
    this.#putBack(others);
    for (const el of others) {
      if (this.#away.has(el)) continue;
      el.dataset.beside = "";
      this.#away.add(el);
    }
  }
  /** Hides the elements of what is not to be seen, and shows them again. */
  #setAside(): void {
    if (this.#unseen.size === 0 && this.#aside.size === 0) return;
    const now = new Set([...this.#unseen].flatMap((id) => this.#host.elementOf(id) ?? []));
    for (const el of this.#aside) if (!now.has(el)) delete el.dataset.loose;
    for (const el of now) if (!this.#aside.has(el)) el.dataset.loose = "";
    this.#aside.clear();
    for (const el of now) this.#aside.add(el);
  }
  /** What of a long frame is not seen at a step. */
  #leftOut(stop: Stop, step: number): readonly NodeID[] {
    const s = this.#stepAt(stop, step);
    if (!s) return [];
    const seen = new Set([...s.things, ...this.#thingsAt(stop, step)]);
    const all = [...stop.things, ...(stop.along ?? []).map((t) => t.id)];
    return all.filter((id) => !seen.has(id));
  }
  /** The elements of things, and the pictures of them on the mat. */
  #elementsOf(ids: readonly NodeID[]): Set<HTMLElement> {
    const all = [(id: NodeID) => this.#host.elementOf(id), ...this.#sides.map((s) => s.pictureOf)];
    return new Set(ids.flatMap((id) => all.flatMap((of) => of(id) ?? [])));
  }
  #putBack(but: ReadonlySet<HTMLElement>): void {
    for (const el of this.#away) {
      if (but.has(el)) continue;
      delete el.dataset.beside;
      this.#away.delete(el);
    }
  }

  #lean(dir: 1 | -1): void {
    const { camera } = this.#host;
    if (prefersReducedMotion() || camera.share < 1 || this.closer) return;
    const at = { ...camera.at };
    this.#steady = true;
    const side = this.#stop && this.#step > 0 && this.#walkOf(this.#stop)?.down ? "y" : "x";
    camera.fly(
      at,
      { length: 0, at: (k) => ({ ...at, [side]: at[side] - dir * LEAN * Math.sin(Math.PI * k) }) },
      LEAN_MS,
    );
  }

  // --- what is drawn ---

  /** One frame, after the camera's own. */
  frame(now: number): void {
    if (this.#falls) this.#curtains(this.#falls, now);
    if (!this.#falls?.change) this.#unseen = this.on ? this.#loose : NONE;
    // Behind the curtain as it falls everything is as it was.
    if (this.#falls?.change || (!this.on && !this.#back)) return;
    const { camera } = this.#host;
    const { share } = camera;
    const opening = this.#opening;
    if (this.#along) this.#closed = opening ? lerp(this.#from.closed, 1, share / CLOSE_FROM) : 1;
    else if (opening) this.#closed = this.#from.closed * opens(share);
    else if (!this.#to) this.#closed = 0;
    else if (!this.#steady) this.#closed = closes(share);
    this.#draw(this.#closing);
    if (share < 1 || this.#falls) return;
    this.#steady = false;
    this.#along = false;
    if (this.#leaving) {
      this.#leaving = null;
      this.#ahead = null;
    }
    if (this.#to && this.#laid && !this.#laid.sharp) this.#lay(this.#to, true);
    if (this.on) this.#landed();
    else this.#home();
  }

  #landed(): void {
    if (this.#state && !this.#state.there) this.#setState({ ...this.#state, there: true });
  }
  #setPage(page: HTMLElement | undefined): void {
    if (page === this.#page) return;
    this.#page?.removeAttribute("data-page");
    for (const el of this.#squared) delete el.dataset.square;
    this.#squared.clear();
    this.#square = null;
    this.#page = page;
    page?.setAttribute("data-page", "");
    page?.style.setProperty("--sq-page-zoom", String(this.#host.camera.soon.zoom));
  }
  #setSquare(stop: Stop): void {
    this.#square ??= squaredOn(stop.box, stop.things, this.#host.doc());
    for (const [id, corners] of this.#square) {
      const el = this.#host.elementOf(id);
      if (!el || this.#squared.has(el)) continue;
      el.dataset.square = corners;
      this.#squared.add(el);
    }
  }
  /** Back where the person was, unless they took hold of the board on the way. */
  #home(): void {
    const { camera } = this.#host;
    if (this.#before?.fitted && this.#back && sameView(camera.at, this.#back)) camera.fit(false);
    this.#before = null;
    this.#back = null;
  }

  #draw(hole: Hole | null): void {
    const { at, size } = this.#host.camera;
    const b = hole && this.#closed > 0 ? boxToScreen(at, hole.box) : null;
    const said = b ? [b.x, b.y, b.w, b.h, size.w, size.h, hole?.ground].join(" ") : "";
    if (said !== this.#drawn) {
      this.#drawn = said;
      this.mat.toggleAttribute("data-shown", b !== null);
      if (!b || this.#laid?.hole !== hole) this.#lay(b && hole, false);
      if (b && hole) {
        this.mat.dataset.ground = hole.ground;
        const { w, h } = size;
        // On whole px and a little over its edge, or a line of what is behind both shows there.
        const [x0, y0] = [clamp(Math.ceil(b.x - 0.01), 0, w), clamp(Math.ceil(b.y - 0.01), 0, h)];
        const x1 = clamp(Math.floor(b.x + b.w + 0.01), x0, w);
        const y1 = clamp(Math.floor(b.y + b.h + 0.01), y0, h);
        const sides = [
          [0, 0, w, y0],
          [0, y1, w, h - y1],
          [0, y0, x0, y1 - y0],
          [x1, y0, w - x1, y1 - y0],
        ] as const;
        for (const [i, [x, y, sw, sh]] of sides.entries())
          this.#sides[i]?.place({ x, y, w: sw, h: sh }, at);
      }
    }
    const opacity = String(Math.round(this.#closed * 1000) / 1000);
    for (const { ground } of this.#sides)
      if (ground.style.opacity !== opacity) ground.style.opacity = opacity;
  }

  /**
   * Lays what runs out over the hole on the sides: pictures of the things, exactly over them. A
   * picture of one that plays would stand still: for that one the sides leave a gap, and it is seen
   * itself.
   */
  #lay(hole: Hole | null, sharp: boolean): void {
    this.#laid = hole && { hole, sharp };
    const doc = this.#host.doc();
    let playing = 0;
    const things = (hole?.over ?? []).flatMap((id): Over[] => {
      const [el, n] = [this.#host.elementOf(id), doc.get(id)];
      if (!el || !n) return [];
      const plays = canPlay(doc.itemOf(n)) && playing < GAPS_MOST;
      if (plays) playing += 1;
      return [{ id, el, box: boxOf(n), plays }];
    });
    for (const side of this.#sides) side.lay(things);
  }

  #drop(change: () => void): void {
    const from = this.#falls ? Number(this.#curtain.style.opacity) : 0;
    this.#falls = { t0: -1, from, change };
    this.mat.toggleAttribute("data-cut", true);
    this.#host.wake();
  }
  #curtains(cut: Curtain, now: number): void {
    if (cut.t0 < 0) cut.t0 = now;
    const k = Math.min(1, (now - cut.t0) / duration.reduced);
    this.#curtain.style.opacity = String(cut.change ? lerp(cut.from, 1, k) : 1 - k);
    if (k >= 1 && !cut.change) {
      this.#falls = null;
      this.mat.toggleAttribute("data-cut", false);
      return;
    }
    if (k >= 1) {
      cut.change?.();
      this.#falls = { t0: -1, from: 1, change: null };
    }
    this.#host.wake();
  }

  /**
   * What this stop and the next hold, to be in the page and sharp before the next step, and what
   * the one that is left held, for as long as it can be seen.
   */
  get ahead(): Ahead | null {
    const place = this.#place;
    if (!place && !this.#leaving) return null;
    if (this.#ahead) return this.#ahead;
    const zooms = new Map<NodeID, number>();
    for (const p of [place, place && this.#after(place), this.#leaving]) {
      const things = p ? this.#thingsAt(p.stop, p.step) : [];
      if (!p || things.length > AHEAD_MOST) continue;
      const { zoom } = this.#viewOf(p.stop, p.step);
      for (const id of things) zooms.set(id, Math.max(zoom, zooms.get(id) ?? 0));
    }
    this.#ahead = { ids: new Set(zooms.keys()), zoomOf: (id) => zooms.get(id) };
    return this.#ahead;
  }

  /** Where the next step goes. */
  #after({ stop, step }: Place): Place | null {
    if (step < this.#stepsOf(stop).length) return { stop, step: step + 1 };
    const next = this.#stops[this.#at + 1];
    return next ? { stop: next, step: 0 } : null;
  }

  #say(): void {
    const stop = this.#stop as Stop;
    const doc = this.#host.doc();
    const title = titleOf(stop, doc, (n) => this.#host.nameOf(n));
    this.#setState({
      at: this.#at + 1,
      of: this.#stops.length,
      title,
      id: stop.id,
      box: this.#stepAt(stop, this.#step)?.box ?? stop.box,
      zoom: this.#viewOf(stop, this.#step).zoom,
      framed: stop.kind === "frame",
      things: this.#thingsAt(stop, this.#step),
      step: this.#step,
      steps: this.#stepsOf(stop).length,
      there: this.#host.camera.share >= 1 && !this.#falls,
    });
  }
  #setState(next: PresentingState | null): void {
    const now = this.#state;
    if (
      next &&
      now &&
      next.at === now.at &&
      next.of === now.of &&
      next.title === now.title &&
      next.id === now.id &&
      sameBox(next.box, now.box) &&
      next.zoom === now.zoom &&
      next.step === now.step &&
      next.steps === now.steps &&
      next.there === now.there &&
      next.things.join() === now.things.join()
    )
      return;
    this.#state = next;
    this.#host.changed();
  }
}

const NONE: ReadonlySet<NodeID> = new Set();
/** The mat, closed around nothing. */
const OPEN = { hole: null, closed: 0 };

/** What runs out over the frame's edge. */
interface Over {
  id: NodeID;
  el: HTMLElement;
  box: Box;
  plays: boolean;
}

/** One side of the mat: its ground, and over it what runs out of the frame there. */
class Side {
  readonly root = div("sq-board__mat-side");
  readonly ground = div("sq-board__mat-ground");
  readonly #things = div("sq-board__mat-things");
  #pictures: ReadonlyMap<NodeID, HTMLElement> = new Map();
  /** Where the ground is left out, for what is seen itself there. */
  #gaps: readonly Box[] = [];

  constructor() {
    this.root.append(this.ground, this.#things);
  }

  place(b: Box, v: Viewport): void {
    const { style } = this.root;
    style.transform = `translate(${b.x}px, ${b.y}px)`;
    style.width = `${b.w}px`;
    style.height = `${b.h}px`;
    this.#things.style.transform = `translate(${v.x - b.x}px, ${v.y - b.y}px) scale(${v.zoom})`;
    const from = { zoom: v.zoom, x: v.x - b.x, y: v.y - b.y };
    const gaps = this.#gaps.map((g) => boxToScreen(from, g));
    const clip = without(gaps, CORNER * v.zoom);
    if (clip || this.ground.style.clipPath) this.ground.style.clipPath = clip;
  }

  pictureOf = (id: NodeID): HTMLElement | undefined => this.#pictures.get(id);

  lay(things: readonly Over[]): void {
    this.#gaps = things.filter((t) => t.plays).map((t) => t.box);
    this.#pictures = new Map(
      things.map(({ id, el, box, plays }, i) => {
        const copy = el.cloneNode(true) as HTMLElement;
        for (const name of ["id", "role", "data-node-id", "aria-label"]) copy.removeAttribute(name);
        for (const img of copy.querySelectorAll("img")) img.decoding = "sync";
        // Only its shadow is laid here.
        if (plays) copy.replaceChildren();
        // Nor does what lies under one that plays lie over it here.
        const above = things.slice(i + 1).filter((t) => t.plays && intersects(t.box, box));
        const gaps = above.map((t) => ({ ...t.box, x: t.box.x - box.x, y: t.box.y - box.y }));
        copy.style.clipPath = without(gaps, CORNER);
        return [id, copy] as const;
      }),
    );
    this.#things.replaceChildren(...this.#pictures.values());
  }
}

/** Everything but these boxes, as a path to clip by: "" for no gap. */
function without(gaps: readonly Box[], corner: number): string {
  if (gaps.length === 0) return "";
  const path = ({ x, y, w, h }: Box, most: number) => {
    const r = Math.min(most, w / 2, h / 2);
    const turn = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
    const [across, down] = [w - 2 * r, h - 2 * r];
    const there = `M${x + r} ${y}h${across}${turn(r, r)}v${down}${turn(-r, r)}`;
    return `${there}h${-across}${turn(-r, -r)}v${-down}${turn(r, -r)}z`;
  };
  // Whether a spot is left out goes by how many of these hold it, odd or even: where two gaps lie
  // over each other, what they share counts once more.
  const cuts: { box: Box; r: number }[] = [];
  for (const box of gaps) {
    const shared = cuts.flatMap((c) => (intersects(c.box, box) ? [both(c.box, box)] : []));
    cuts.push({ box, r: corner }, ...shared.map((b) => ({ box: b, r: 0 })));
  }
  const all = `M${-FAR_OFF} ${-FAR_OFF}h${2 * FAR_OFF}v${2 * FAR_OFF}h${-2 * FAR_OFF}z`;
  return `path(evenodd, "${all}${cuts.map((c) => path(c.box, c.r)).join("")}")`;
}
function both(a: Box, b: Box): Box {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return {
    x,
    y,
    w: Math.min(a.x + a.w, b.x + b.w) - x,
    h: Math.min(a.y + a.h, b.y + b.h) - y,
  };
}

/** Keeps what is looked at closer over the window: no way past the edges of the stop. */
function held(v: Viewport, box: Box, size: Size, fit: Viewport): Viewport {
  const zoom = Math.min(MAX_ZOOM * 2, v.zoom);
  const b = boxToScreen({ ...v, zoom }, box);
  const [x, y] = [
    b.w <= size.w ? (size.w - b.w) / 2 : clamp(b.x, size.w - b.w, 0),
    b.h <= size.h ? (size.h - b.h) / 2 : clamp(b.y, size.h - b.h, 0),
  ];
  const at = { zoom, x: x - box.x * zoom, y: y - box.y * zoom };
  return sameView(at, fit) ? fit : at;
}
