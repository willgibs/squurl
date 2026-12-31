/**
 * A board as a movie: what Present shows (present.ts), from stop to stop, with its times laid down
 * beforehand. The camera goes the same ways at the same pace, the mat opens and closes with it, and
 * what plays runs in its place. Nothing here draws: `look` says what is seen at each of its frames.
 */

import type { Step } from "./along.ts";
import { walkAlong } from "./along.ts";
import { flyEase } from "./camera.ts";
import { along, type Flight, flight, flightTime } from "./flight.ts";
import { closes, fitStop, OPEN_BY, opens, thingsSeen } from "./framing.ts";
import { boxToScreen, containsBox, intersects, type Size, type Viewport } from "./geometry.ts";
import {
  BoardDoc,
  type BoardItem,
  type BoardNode,
  type Box,
  boxOf,
  type NodeID,
  playsOn,
} from "./model.ts";
import { looseOn, type Stop, stopsOf } from "./stops.ts";

/** Pictures a second: at half of it what passes on a flight stutters. */
export const MOVIE_RATE = 60;

export type MoviePace = "calm" | "quick";
interface Pace {
  /** A stop, one step along a long one, and the whole of that before its first step. */
  stop: number;
  step: number;
  whole: number;
  /** For every picture after the first, and for every letter to read. */
  picture: number;
  letter: number;
  /** No longer than this for looking, nor than that for what plays. */
  most: number;
  loop: number;
}
/** How long the camera rests, in seconds. */
const PACES: Record<MoviePace, Pace> = {
  calm: { stop: 3, step: 2.5, whole: 2, picture: 0.4, letter: 1 / 18, most: 8, loop: 12 },
  quick: { stop: 1.5, step: 1.25, whole: 1, picture: 0.2, letter: 1 / 36, most: 4, loop: 6 },
};
/** Bytes for a second of it, as measured on boards of pictures and of videos. */
const COSTS = { way: 1_700_000, plays: 300_000, stands: 25_000 };
/** So many play at once at most, as while a board is presented: the largest. */
const PLAY_MOST = 12;
/** On its way past, one smaller than this on its longer side stands. */
const PLAY_LEAST = 48;

export interface MovieWanted {
  size: Size;
  pace: MoviePace;
  /** Words are as tall as they are drawn, whatever their box says. */
  boxOf?(n: BoardNode): Box;
  wide?(texts: readonly BoardNode[]): ReadonlyMap<NodeID, number>;
  /** How many seconds it runs before it begins again; none for one that stands. */
  loopOf(item: BoardItem): number | undefined;
}

/** Where the camera rests: a stop, or a step along a long one. */
export interface MoviePlace {
  stop: Stop;
  step: Step | undefined;
  view: Viewport;
  /** What is seen there, as it is read. */
  things: readonly NodeID[];
  /** Which place shows the whole of its stop: itself, but for a step. */
  whole: number;
  /** What plays there. */
  plays: readonly NodeID[];
}

/** A stretch of the movie: at rest at a place, or on the way from one to the next. */
export interface MovieLeg {
  first: number;
  frames: number;
  from: number;
  to: number;
  way: Flight | null;
  plays: readonly NodeID[];
}

export interface MovieLook {
  view: Viewport;
  /** What lies below: the board, or the place whose frame it stays in. */
  under: number | "board";
  /** The place whose mat is closed over it, and how far. */
  over: number | null;
  closed: number;
}

export class Movie {
  readonly size: Size;
  readonly places: readonly MoviePlace[];
  readonly legs: readonly MovieLeg[];
  readonly frames: number;
  /** What is seen in it: the board without what lies on none of its frames, also on the way. */
  readonly doc: BoardDoc;

  constructor(board: BoardDoc, want: MovieWanted) {
    const { size } = want;
    this.size = size;
    const { stops } = stopsOf(board, want.boxOf ?? boxOf, want.wide ? { wide: want.wide } : {});
    const loose = looseOn(board, stops);
    const doc =
      loose.size === 0
        ? board
        : new BoardDoc(new Map([...board.nodes].filter(([id]) => !loose.has(id))), board.items);
    this.doc = doc;
    const places: Omit<MoviePlace, "plays">[] = [];
    for (const stop of stops) {
      const whole = places.length;
      const steps = stop.along ? (walkAlong(stop.box, stop.along, size)?.steps ?? []) : [];
      for (const step of [undefined, ...steps])
        places.push({
          stop,
          step,
          view: step?.view ?? fitStop(stop, size, doc),
          things: thingsSeen(stop, step, doc),
          whole,
        });
    }
    const loopOf = (id: NodeID) => {
      const n = doc.get(id);
      const item = n && doc.itemOf(n);
      return item && playsOn(doc, n) ? (want.loopOf(item) ?? 0) : 0;
    };
    const moves = [...doc.nodes.values()].filter((n) => loopOf(n.id) > 0);
    const largest = (nodes: BoardNode[], view: Viewport, least = 0) =>
      nodes
        .map((n) => ({ id: n.id, b: boxToScreen(view, n) }))
        .filter(({ b }) => Math.max(b.w, b.h) >= least && intersects(b, { x: 0, y: 0, ...size }))
        .sort((p, q) => q.b.w * q.b.h - p.b.w * p.b.h)
        .map(({ id }) => id);
    this.places = places.map((p) => {
      const seen = new Set(p.things);
      const there = moves.filter((n) => seen.has(n.id));
      return { ...p, plays: largest(there, p.view).slice(0, PLAY_MOST) };
    });

    const legs: MovieLeg[] = [];
    let first = 0;
    const add = (leg: Omit<MovieLeg, "first">) => {
      if (leg.frames <= 0) return;
      legs.push({ ...leg, first });
      first += leg.frames;
    };
    for (const [i, place] of this.places.entries()) {
      const before = this.places[i - 1];
      if (before) {
        const inside = before.whole === place.whole;
        const way = (inside && before.step ? along : flight)(before.view, place.view, size);
        // The board goes by on the way: of what plays there the largest, at its highest point.
        const ends = new Set([...before.plays, ...place.plays]);
        const others = inside ? [] : largest(moves, way.at(0.5), PLAY_LEAST);
        const more = others.filter((id) => !ends.has(id)).slice(0, PLAY_MOST - ends.size);
        const frames = Math.round((flightTime(way) / 1000) * MOVIE_RATE) - 1;
        add({
          frames,
          from: i - 1,
          to: i,
          way,
          plays: [...ends, ...(ends.size < PLAY_MOST ? more : [])],
        });
      }
      const frames = Math.round(this.#stay(i, PACES[want.pace], loopOf) * MOVIE_RATE);
      add({ frames, from: i, to: i, way: null, plays: place.plays });
    }
    this.legs = legs;
    this.frames = first;
  }

  get seconds(): number {
    return this.frames / MOVIE_RATE;
  }

  /**
   * About how large its file is, in bytes: nearly all of it is the ways, where every pixel changes, and
   * what plays. What stands costs next to nothing.
   */
  get bytes(): number {
    const pixels = (this.size.w * this.size.h) / (1920 * 1080);
    return this.legs.reduce((sum, { way, plays, frames }) => {
      const each = way ? COSTS.way : plays.length > 0 ? COSTS.plays : COSTS.stands;
      return sum + (frames / MOVIE_RATE) * each * pixels;
    }, 0);
  }

  /** About as long as it takes to look at it, and once through what plays there. */
  #stay(at: number, pace: Pace, loopOf: (id: NodeID) => number): number {
    const { stop, step, things, plays } = this.places[at] as MoviePlace;
    // What a later stop shows from nearer is looked at there.
    const later = this.places.slice(at + 1).filter((p) => {
      if (p.stop === stop) return !step;
      return stop.kind === "board" || containsBox(stop.box, p.stop.box);
    });
    const nearer = new Set(later.flatMap((p) => p.things));
    const own = things.flatMap((id) => (nearer.has(id) ? [] : (this.doc.get(id) ?? [])));
    const pictures = own.filter((n) => n.item).length;
    const letters = own.reduce((sum, n) => sum + (n.text?.text.length ?? 0), 0);
    const isLong = this.places[at + 1]?.whole === this.places[at]?.whole;
    const least = step ? pace.step : isLong ? pace.whole : pace.stop;
    const look = least + Math.max(0, pictures - 1) * pace.picture + letters * pace.letter;
    const loops = plays.filter((id) => !nearer.has(id)).map(loopOf);
    return Math.max(Math.min(look, pace.most), Math.min(Math.max(0, ...loops), pace.loop));
  }

  legAt(frame: number): MovieLeg {
    const { legs } = this;
    let [low, high] = [0, legs.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((legs[mid] as MovieLeg).first <= frame) low = mid;
      else high = mid - 1;
    }
    return legs[low] as MovieLeg;
  }

  look(frame: number): MovieLook {
    return this.lookIn(this.legAt(frame), frame);
  }

  lookIn({ first, frames, from, to, way }: MovieLeg, frame: number): MovieLook {
    const [a, b] = [this.places[from] as MoviePlace, this.places[to] as MoviePlace];
    const mat = (at: number) => ((this.places[at] as MoviePlace).stop.kind === "board" ? null : at);
    if (!way)
      return { view: b.view, under: "board", over: mat(to), closed: mat(to) === null ? 0 : 1 };
    const share = flyEase((frame - first + 1) / (frames + 1));
    const under = a.whole === b.whole ? a.whole : "board";
    const opening = share < OPEN_BY;
    const over = opening ? mat(from) : mat(to);
    const closed = over === null || over === under ? 0 : opening ? opens(share) : closes(share);
    return { view: way.at(share), under, over: closed > 0 ? over : null, closed };
  }

  /**
   * The frame each thing that plays began at, for every leg it plays in: when it came into sight.
   * It goes on for as long as it is.
   */
  begins(): ReadonlyMap<NodeID, number>[] {
    let before: ReadonlyMap<NodeID, number> = new Map();
    return this.legs.map((leg) => {
      before = new Map(leg.plays.map((id) => [id, before.get(id) ?? leg.first]));
      return before;
    });
  }
}
