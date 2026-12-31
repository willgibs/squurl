/**
 * A movie of a board (movie.ts) as whoever makes the file puts it together: still pieces of the board,
 * each drawn once by the page and large enough for how near the camera comes, and over them what
 * plays. A piece lies on the board like a tile; where two lie over each other they show the same, so
 * the sharpest goes on top. What lies over something that plays is a clear piece of its own.
 *
 * There are two kinds of scenes: the whole board, and a place as it is with the mat closed around it.
 * Between the two is only how far it is closed: the one is seen through the other.
 */

import type { BoardCrop } from "@squurl/api/types";
import { shownPart } from "./crop.ts";
import { type Corner, squareCorners } from "./framing.ts";
import {
  boxToScreen,
  containsBox,
  inflate,
  intersects,
  union,
  type Viewport,
  visible,
} from "./geometry.ts";
import { type BoardNode, type Box, boxOf, type NodeID } from "./model.ts";
import type { Movie, MovieLeg, MovieLook, MoviePlace } from "./movie.ts";
import { drawnBox } from "./nodes.ts";

export type SceneID = number | "board";

/** A picture of part of a scene. */
export interface FilmPiece {
  scene: SceneID;
  /** The leg whose things it is drawn with; a place's are the same in all. */
  leg: number;
  /** The first and the last frame of the movie it is seen in. */
  frames: [number, number];
  /** Its pixels, and how the page looks at the board to draw them. */
  width: number;
  height: number;
  view: Viewport;
  /** Only these, on nothing: what lies over something that plays. */
  only?: readonly NodeID[];
}

/** Something that plays, in its place. */
export interface FilmPlayer {
  id: NodeID;
  box: Box;
  /** The part of its picture that fills the box. */
  crop: BoardCrop;
  /** Its corners in the board's px: the top left, then clockwise. */
  corners: readonly [number, number, number, number];
  /** The frame of the movie it began at. */
  begins: number;
  /** The zoom it is seen at from nearest, for as long as it plays without a break. */
  near: number;
  /** The piece that lies over it. */
  over?: number;
}

export interface FilmLayer {
  scene: SceneID;
  /** From the roughest to the sharpest. */
  pieces: number[];
  /** From back to front. */
  players: FilmPlayer[];
}

export interface FilmLeg {
  first: number;
  frames: number;
  under: FilmLayer | null;
  over: FilmLayer[];
}

export interface Film {
  /** In the order they are seen. */
  pieces: FilmPiece[];
  legs: FilmLeg[];
}

/** The corners of a picture (`--sq-radius-card`), in the board's px. */
const CORNER = 10;
/**
 * A piece's side in pixels, and how far its neighbors reach over its edge: 1280 in all. Every piece
 * takes the page about as long, small or large; larger ones hold more that nobody sees.
 */
const SIDE = 1276;
const SEAM = 2;
/** How far a shadow falls around a thing, in the board's px. */
const SHADOW = 64;
/** The longest side of what lies over something that plays, in pixels. */
const OVER_MOST = 2048;

/** What is in a scene, in the order it is painted, and with `z` by it. */
export function sceneNodes(movie: Movie, scene: SceneID): readonly BoardNode[] {
  const { doc } = movie;
  if (scene === "board") return doc.paint.flatMap((id) => doc.get(id) ?? []);
  const { stop, step, things } = movie.places[scene] as MoviePlace;
  const shown = new Set(things);
  for (const n of doc.nodes.values()) {
    if (!n.frame || n.id === stop.id || stop.kind !== "frame" || !containsBox(stop.box, n))
      continue;
    if (!step || step.things.includes(n.id)) shown.add(n.id);
  }
  // None is in the frame any more: that one is the ground.
  return doc.paint.flatMap((id, z) => {
    const n = shown.has(id) && doc.get(id);
    if (!n) return [];
    const { frameId: _, ...free } = n;
    return [{ ...free, z }];
  });
}

export function filmOf(movie: Movie): Film {
  const { size, doc } = movie;
  const pieces: FilmPiece[] = [];
  const known = new Map<string, number>();
  /** One that is seen from one of these frames to the other: the same as before if it still is. */
  const piece = (
    key: string,
    leg: number,
    [first, last]: readonly [number, number],
    make: () => Omit<FilmPiece, "frames" | "leg">,
  ): number => {
    const had = known.get(key);
    const was = had === undefined ? undefined : pieces[had];
    if (had !== undefined && was && was.frames[1] >= first - 1) {
      was.frames = [Math.min(was.frames[0], first), Math.max(was.frames[1], last)];
      return had;
    }
    pieces.push({ ...make(), leg, frames: [first, last] });
    known.set(key, pieces.length - 1);
    return pieces.length - 1;
  };
  const nodesOf = new Map<SceneID, readonly BoardNode[]>();
  const nodesIn = (scene: SceneID) => {
    let nodes = nodesOf.get(scene);
    if (!nodes) {
      nodes = sceneNodes(movie, scene);
      nodesOf.set(scene, nodes);
    }
    return nodes;
  };
  const begins = movie.begins();
  const nearest = new Map<string, number>();
  for (const [i, leg] of movie.legs.entries()) {
    const zoom = Math.max(
      ...[leg.from, leg.to].map((p) => (movie.places[p] as MoviePlace).view.zoom),
    );
    for (const [id, from] of begins[i] ?? []) {
      const key = `${id} ${from}`;
      nearest.set(key, Math.max(zoom, nearest.get(key) ?? 0));
    }
  }

  const layer = (leg: MovieLeg, at: number, scene: SceneID, looks: readonly Seen[]): FilmLayer => {
    const nodes = nodesIn(scene);
    const views = looks.map((l) => l.view);
    const always = framesOf(looks);
    const seen = new Set<number>();
    /** The view it rests in, whose piece is there before and after as well. */
    const rests = [leg.from, leg.to].filter((p) => p === scene || restsOnBoard(movie, p, scene));
    const covered: Box[] = [];
    for (const p of new Set(rests)) {
      const { view } = movie.places[p] as MoviePlace;
      if (!views.some((v) => v.zoom > view.zoom / 4)) continue;
      const make = () => ({ scene, view, width: size.w, height: size.h });
      seen.add(piece(`${scene} rest ${p}`, at, always, make));
      covered.push(visible(view, size));
    }
    const all = union(nodes.map(drawnBox));
    const near = Math.max(...views.map((v) => v.zoom));
    if (all && leg.way) {
      const things = inflate(all, SHADOW);
      for (const look of looks) {
        const { view: v } = look;
        const level = Math.max(0, Math.round(Math.log2(near / v.zoom)));
        const zoom = near / 2 ** level;
        const part = overlap(visible(v, size), things);
        if (!part) continue;
        const side = SIDE / zoom;
        for (let x = Math.floor(part.x / side); x * side < part.x + part.w; x++)
          for (let y = Math.floor(part.y / side); y * side < part.y + part.h; y++) {
            const box = { x: x * side, y: y * side, w: side, h: side };
            const need = overlap(box, things);
            if (!need || covered.some((c) => containsBox(c, need))) continue;
            const key = `${scene} ${at} ${zoom} ${x} ${y}`;
            seen.add(
              piece(key, at, framesOf([look]), () => ({
                scene,
                view: { zoom, x: SEAM - box.x * zoom, y: SEAM - box.y * zoom },
                width: SIDE + 2 * SEAM,
                height: SIDE + 2 * SEAM,
              })),
            );
          }
      }
    }
    const players = nodes.flatMap((n, i): FilmPlayer[] => {
      // What is lifted out of its picture stands still.
      const item = n.item?.lift ? undefined : doc.itemOf(n);
      const from = (begins[at] as ReadonlyMap<NodeID, number>).get(n.id);
      if (!item || from === undefined || !views.some((v) => intersects(visible(v, size), n)))
        return [];
      const above = nodes.slice(i + 1).filter((t) => intersects(drawnBox(t), n));
      const box = boxOf(n);
      const place = scene === "board" ? null : (movie.places[scene] as MoviePlace);
      const page = place && pageOf(place);
      const isPage = place?.stop.kind === "item" && place.stop.id === n.id;
      const player: FilmPlayer = {
        id: n.id,
        box,
        crop: shownPart(box, n.item?.crop, item.width / Math.max(1, item.height)),
        corners: cornersOf(isPage ? CORNER / place.view.zoom : CORNER, page, box),
        begins: from,
        near: nearest.get(`${n.id} ${from}`) ?? near,
      };
      if (above.length > 0) {
        const zoom = Math.min(place?.view.zoom ?? near, OVER_MOST / Math.max(box.w, box.h));
        const rest = place?.view ?? { x: 0, y: 0, zoom };
        player.over = piece(`${scene} over ${n.id} ${zoom}`, at, always, () => {
          // On whole pixels of the view it rests in, so that it is as sharp there as all else.
          const b = boxToScreen({ ...rest, zoom }, box);
          const [x, y] = [Math.floor(b.x), Math.floor(b.y)];
          return {
            scene,
            view: { zoom, x: rest.x - x, y: rest.y - y },
            width: Math.ceil(b.x + b.w) - x,
            height: Math.ceil(b.y + b.h) - y,
            only: above.map((t) => t.id),
          };
        });
      }
      return [player];
    });
    const sorted = [...seen].sort((p, q) => zoomOf(pieces, p) - zoomOf(pieces, q));
    return { scene, pieces: sorted, players };
  };

  const legs = movie.legs.map((leg, at): FilmLeg => {
    const looks = looksIn(movie, leg).map((look, i) => ({
      ...look,
      first: leg.first + i,
      last: leg.way ? leg.first + i : leg.first + leg.frames - 1,
    }));
    const under = looks.filter((l) => l.closed < 1);
    const over = [...new Set(looks.flatMap((l) => l.over ?? []))];
    return {
      first: leg.first,
      frames: leg.frames,
      under: under[0] ? layer(leg, at, under[0].under, under) : null,
      over: over.map((scene) =>
        layer(
          leg,
          at,
          scene,
          looks.filter((l) => l.over === scene),
        ),
      ),
    };
  });
  return inOrder({ pieces, legs });
}

/** A view, and the frames of the movie that have it. */
interface Seen {
  view: Viewport;
  first: number;
  last: number;
}
const framesOf = (looks: readonly Seen[]): [number, number] => [
  Math.min(...looks.map((l) => l.first)),
  Math.max(...looks.map((l) => l.last)),
];

/** With its pieces in the order they are seen, so that each can be made just before it is. */
function inOrder({ pieces, legs }: Film): Film {
  const order = pieces.map((_, i) => i);
  order.sort((a, b) => (pieces[a] as FilmPiece).frames[0] - (pieces[b] as FilmPiece).frames[0]);
  const now = new Map(order.map((was, i) => [was, i]));
  const at = (was: number) => now.get(was) as number;
  const layer = (l: FilmLayer): FilmLayer => ({
    ...l,
    pieces: l.pieces.map(at),
    players: l.players.map((p) => (p.over === undefined ? p : { ...p, over: at(p.over) })),
  });
  return {
    pieces: order.map((was) => pieces[was] as FilmPiece),
    legs: legs.map((leg) => ({
      ...leg,
      under: leg.under && layer(leg.under),
      over: leg.over.map(layer),
    })),
  };
}

/** The frame a place shows, whose corners are the picture's own. */
export const pageOf = ({ stop }: MoviePlace): Box | undefined =>
  stop.kind === "frame" ? stop.box : undefined;

function cornersOf(round: number, page: Box | null | undefined, box: Box): FilmPlayer["corners"] {
  const square = new Set(page ? squareCorners(page, box) : []);
  const at = (corner: Corner) => (square.has(corner) ? 0 : round);
  return [at("tl"), at("tr"), at("br"), at("bl")];
}

/** Every look of a leg; at rest they are all one. */
export function looksIn(movie: Movie, leg: MovieLeg): MovieLook[] {
  return Array.from({ length: leg.way ? leg.frames : 1 }, (_, i) =>
    movie.lookIn(leg, leg.first + i),
  );
}

/** The whole board is a stop of its own: there it rests as it is, without a mat. */
const restsOnBoard = (movie: Movie, place: number, scene: SceneID): boolean =>
  scene === "board" && movie.places[place]?.stop.kind === "board";

const zoomOf = (pieces: readonly FilmPiece[], at: number) => (pieces[at] as FilmPiece).view.zoom;

function overlap(a: Box, b: Box): Box | null {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [w, h] = [Math.min(a.x + a.w, b.x + b.w) - x, Math.min(a.y + a.h, b.y + b.h) - y];
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
