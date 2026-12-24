/**
 * A board shown to someone, one stop at a time (stops.ts). The camera goes from one to the next as
 * a hand goes over a table, and once it has come down only what was made is there: a mat in the
 * frame's own color closes over everything around it, so that the frame is the whole window. What
 * runs out over the frame's edge runs on over the mat, to the window's.
 *
 * Nothing of it is on the board. Whoever presents has the keys and the pointer (the host's); what
 * others change meanwhile is followed, and a stop that is gone is passed over.
 */

import { duration, lerp, prefersReducedMotion } from "@squurl/tokens";
import { type Camera, sameView } from "./camera.ts";
import {
  boxToScreen,
  clamp,
  fitBox,
  type Insets,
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
  canCrop,
  type NodeID,
  type Point,
} from "./model.ts";
import { div } from "./stage.ts";
import { type Stop, type StopsBy, stopOf, stopsOf, titleOf } from "./stops.ts";

/** What the controls around it show. A new object whenever any of it changes. */
export interface PresentingState {
  /** The stop it is at or on its way to, from 1. */
  at: number;
  of: number;
  /** Null for a frame without a title. */
  title: string | null;
  /** What is seen there, as it is read. */
  things: readonly NodeID[];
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
  /** Another frame is to be drawn. */
  wake(): void;
  /** `state` is another one. */
  changed(): void;
  /** The element of a thing, when it has one now. */
  elementOf(id: NodeID): HTMLElement | undefined;
}

/** The mat opens over the first of the way, and closes over the last of it. */
const OPEN_BY = 0.3;
const CLOSE_FROM = 0.55;
/** Room around what is not a frame, as a share of the window's shorter side. */
const ROOM = { board: 0.06, item: 0.1 };
/** The whole of a small board is not blown up past this. */
const BOARD_MOST = 2;
/** Nor a note or a page past this. */
const CARD_MOST = 3;
/** At either end the camera leans this far, in px, and comes back. */
const LEAN = 28;
const LEAN_MS = 420;
/** What the next stop holds is made ready while this one is looked at, up to so many things. */
const AHEAD_MOST = 120;

/** What the mat leaves open. */
interface Hole {
  box: Box;
  ground: "page" | "board";
  /** What runs out over it. */
  over: readonly NodeID[];
}

/** The curtain on its way: down from how far it is, then `change`, then up. */
interface Cut {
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
  #state: PresentingState | null = null;
  /** Where the person was looking before, and once it is over the view it goes back to. */
  #before: { at: Viewport; fitted: boolean } | null = null;
  #back: Viewport | null = null;
  /** The mat: what it was closed around as the camera set off, how far, and what it goes to. */
  #from: { hole: Hole | null; closed: number } = { hole: null, closed: 0 };
  #to: Hole | null = null;
  #closed = 0;
  #drawn = "";
  /** What the sides show running out over them, and whether it was taken once all was sharp. */
  #laid: { hole: Hole; sharp: boolean } | null = null;
  /** Under Reduce Motion: the curtain falls, the view is another one, and it rises. */
  #cut: Cut | null = null;
  /** The element of the frame or the picture that is shown. */
  #page: HTMLElement | undefined;
  /** Hidden for as long as the stop is shown that they only reach into. */
  readonly #away = new Set<HTMLElement>();
  /** The camera moves about one stop, and the mat stays as it is. */
  #steady = false;
  #ahead: Ahead | null = null;
  /** The stop the camera comes from, which is in sight for the first of its way. */
  #leaving: Stop | null = null;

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
  get #stop(): Stop | undefined {
    return this.#stops[this.#at];
  }

  /** Begins at the first stop where any of `from` is seen, else at the first. False with none. */
  start(from: Iterable<NodeID> = []): boolean {
    if (this.on) return true;
    const { camera, root } = this.#host;
    const doc = this.#host.doc();
    const { by, stops } = stopsOf(doc, this.#host.boxOf);
    if (stops.length === 0) return false;
    this.#by = by;
    this.#stops = stops;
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

  /** False at an end, where it stays. */
  step(step: PresentStep): boolean {
    if (!this.on) return false;
    const last = this.#stops.length - 1;
    const to = { next: this.#at + 1, back: this.#at - 1, first: 0, last }[step];
    if (to < 0 || to > last) {
      this.#lean(step === "next" ? 1 : -1);
      return false;
    }
    if (to !== this.#at || this.closer) this.#go(to);
    return true;
  }

  /** The camera goes back to where it was, and the board is worked on again. */
  end(): void {
    if (!this.on) return;
    const { camera, root } = this.#host;
    this.#leaving = this.#stop ?? null;
    this.#ahead = null;
    this.#at = -1;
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
    this.#ahead = null;
    const { by, stops } = stopsOf(this.#host.doc(), this.#host.boxOf, {
      by: this.#by,
      keep: now.id,
    });
    this.#by = by;
    this.#stops = stops;
    if (stops.length === 0) {
      this.end();
      return;
    }
    const find = (id: NodeID | null) => stops.findIndex((s) => s.id === id);
    const at = find(now.id);
    if (at !== -1) {
      this.#at = at;
      const { box, over } = stops[at] as Stop;
      if (!sameBox(box, now.box)) this.#go(at);
      else {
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
    this.#ahead = null;
    this.#host.camera.look(this.#fit(stop), false);
    this.#from = { hole: null, closed: 0 };
  }

  // --- a closer look ---

  /** Part of the stop fills the window, for what is too small to read. */
  get closer(): boolean {
    const stop = this.#stop;
    return stop !== undefined && this.#host.camera.soon.zoom > this.#fit(stop).zoom * 1.001;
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
    if (this.closer) this.#go(this.#at);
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
    const fit = this.#fit(stop);
    if (v.zoom <= fit.zoom * 1.001) camera.look(fit, animate);
    else camera.look(held(v, stop.box, camera.size, fit), animate);
  }

  // --- the way ---

  #go(to: number): void {
    const { camera } = this.#host;
    this.#leaving = this.#stop ?? null;
    this.#at = to;
    this.#ahead = null;
    const stop = this.#stop as Stop;
    const hole: Hole | null =
      stop.kind === "board"
        ? null
        : { box: stop.box, ground: stop.kind === "frame" ? "page" : "board", over: stop.over };
    const view = this.#fit(stop);
    this.#leave(hole);
    if (prefersReducedMotion()) {
      this.#drop(() => {
        camera.look(view, false);
        this.#from = { hole: null, closed: 0 };
      });
    } else camera.fly(view);
    this.#say();
  }

  /** The mat opens as the camera sets off, to close around `hole`. */
  #leave(hole: Hole | null): void {
    const now = this.#host.camera.share < CLOSE_FROM ? this.#from.hole : this.#to;
    this.#from = { hole: now, closed: this.#closed };
    this.#to = hole;
    this.#steady = false;
    this.#setPage(undefined);
    this.#putBack(new Set());
  }

  /** What only reaches into the stop goes as the mat closes around it. */
  #clear(): void {
    const { id, kind } = this.#stop ?? {};
    // A frame's corners go once the mat is there to be them.
    if (id && (kind === "item" || this.#closed === 1)) this.#setPage(this.#host.elementOf(id));
    const others = (this.#stop?.besides ?? []).flatMap((id) => this.#host.elementOf(id) ?? []);
    if (others.length === 0 && this.#away.size === 0) return;
    this.#putBack(new Set(others));
    for (const el of others) {
      el.dataset.beside = "";
      this.#away.add(el);
    }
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
    camera.fly(
      at,
      { length: 0, at: (k) => ({ ...at, x: at.x - dir * LEAN * Math.sin(Math.PI * k) }) },
      LEAN_MS,
    );
  }

  /** The whole of a stop, as large as the window lets it be. */
  #fit({ id, kind, box }: Stop): Viewport {
    const { size } = this.#host.camera;
    if (kind === "frame") return fitBox(box, size, all(0), MAX_ZOOM);
    const room = all(Math.round(Math.min(size.w, size.h) * ROOM[kind]));
    if (kind === "board") return fitBox(box, size, room, BOARD_MOST);
    const doc = this.#host.doc();
    const n = id && doc.get(id);
    const item = n ? doc.itemOf(n) : undefined;
    // A picture no larger than its file, as in the focused view; a card of words can grow.
    const most = n && canCrop(item) ? (item.width * (n.item?.crop?.w ?? 1)) / n.w : CARD_MOST;
    return fitBox(box, size, room, clamp(most, 1, MAX_ZOOM));
  }

  // --- what is drawn ---

  /** One frame, after the camera's own. */
  frame(now: number): void {
    if (this.#cut) this.#curtains(this.#cut, now);
    // Behind the curtain as it falls everything is as it was.
    if (this.#cut?.change || (!this.on && !this.#back)) return;
    const { camera } = this.#host;
    const { share } = camera;
    const opening = share < CLOSE_FROM && !this.#steady;
    if (opening) this.#closed = this.#from.closed * Math.max(0, 1 - share / OPEN_BY);
    else if (!this.#to) this.#closed = 0;
    else if (!this.#steady) this.#closed = soft((share - CLOSE_FROM) / (1 - CLOSE_FROM));
    this.#draw(opening ? this.#from.hole : this.#to);
    if (!opening) this.#clear();
    if (share < 1 || this.#cut) return;
    this.#steady = false;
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
    this.#page = page;
    page?.setAttribute("data-page", "");
    page?.style.setProperty("--sq-page-zoom", String(this.#host.camera.soon.zoom));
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

  /** Lays what runs out over the hole on the sides: pictures of the things, exactly over them. */
  #lay(hole: Hole | null, sharp: boolean): void {
    this.#laid = hole && { hole, sharp };
    const things = (hole?.over ?? []).flatMap((id) => this.#host.elementOf(id) ?? []);
    for (const side of this.#sides) side.lay(things);
  }

  #drop(change: () => void): void {
    const from = this.#cut ? Number(this.#curtain.style.opacity) : 0;
    this.#cut = { t0: -1, from, change };
    this.mat.toggleAttribute("data-cut", true);
    this.#host.wake();
  }
  #curtains(cut: Cut, now: number): void {
    if (cut.t0 < 0) cut.t0 = now;
    const k = Math.min(1, (now - cut.t0) / duration.reduced);
    this.#curtain.style.opacity = String(cut.change ? lerp(cut.from, 1, k) : 1 - k);
    if (k >= 1 && !cut.change) {
      this.#cut = null;
      this.mat.toggleAttribute("data-cut", false);
      return;
    }
    if (k >= 1) {
      cut.change?.();
      this.#cut = { t0: -1, from: 1, change: null };
    }
    this.#host.wake();
  }

  /**
   * What this stop and the next hold, to be in the page and sharp before the next step, and what
   * the one that is left held, for as long as it can be seen.
   */
  get ahead(): Ahead | null {
    const stop = this.#stop;
    if (!stop && !this.#leaving) return null;
    if (this.#ahead) return this.#ahead;
    const zooms = new Map<NodeID, number>();
    for (const s of [stop, stop && this.#stops[this.#at + 1], this.#leaving]) {
      if (!s || s.things.length > AHEAD_MOST) continue;
      const { zoom } = this.#fit(s);
      for (const id of s.things) zooms.set(id, Math.max(zoom, zooms.get(id) ?? 0));
    }
    this.#ahead = { ids: new Set(zooms.keys()), zoomOf: (id) => zooms.get(id) };
    return this.#ahead;
  }

  #say(): void {
    const stop = this.#stop as Stop;
    const doc = this.#host.doc();
    const title = titleOf(stop, doc, (n) => this.#host.nameOf(n));
    const there = this.#host.camera.share >= 1 && !this.#cut;
    this.#setState({ at: this.#at + 1, of: this.#stops.length, title, things: stop.things, there });
  }
  #setState(next: PresentingState | null): void {
    const now = this.#state;
    if (
      next &&
      now &&
      next.at === now.at &&
      next.of === now.of &&
      next.title === now.title &&
      next.there === now.there &&
      next.things.join() === now.things.join()
    )
      return;
    this.#state = next;
    this.#host.changed();
  }
}

const all = (v: number): Insets => ({ top: v, right: v, bottom: v, left: v });
const soft = (k: number) => k * k * (3 - 2 * k);

/** One side of the mat: its ground, and over it what runs out of the frame there. */
class Side {
  readonly root = div("sq-board__mat-side");
  readonly ground = div("sq-board__mat-ground");
  readonly #things = div("sq-board__mat-things");

  constructor() {
    this.root.append(this.ground, this.#things);
  }

  place(b: Box, v: Viewport): void {
    const { style } = this.root;
    style.transform = `translate(${b.x}px, ${b.y}px)`;
    style.width = `${b.w}px`;
    style.height = `${b.h}px`;
    this.#things.style.transform = `translate(${v.x - b.x}px, ${v.y - b.y}px) scale(${v.zoom})`;
  }

  lay(things: readonly HTMLElement[]): void {
    this.#things.replaceChildren(
      ...things.flatMap((el) => {
        // One that plays would stand still here: it ends at the edge.
        if (el.querySelector(".sq-board-moving")) return [];
        const copy = el.cloneNode(true) as HTMLElement;
        for (const name of ["id", "role", "data-node-id", "aria-label"]) copy.removeAttribute(name);
        for (const img of copy.querySelectorAll("img")) img.decoding = "sync";
        return [copy];
      }),
    );
  }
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
