// A board laid out for its movie (packages/canvas, movie.ts and film.ts): everything that is seen at
// every moment, and the still pieces it is made of, one after another. Whoever makes the file (the
// Mac app's shell) takes a picture of each piece once it is laid out, and puts them together with
// what plays.
import type { Item, ItemID } from "@squurl/api/types";
import {
  BoardDoc,
  type BoardNode,
  BoardPicture,
  type Box,
  boxOf,
  type FilmLayer,
  type FilmPiece,
  filmOf,
  intersects,
  looksIn,
  MOVIE_RATE,
  Movie,
  type MoviePace,
  type NodeID,
  pageOf,
  pixelsFor,
  type SceneID,
  type Size,
  sceneNodes,
  visible,
  wordHeights,
  wordWidths,
} from "@squurl/canvas";
import type { LiftedUrl, MediaUse } from "../host.ts";
import { boardDrawing } from "./draw.tsx";
import { cutPictures } from "./pages.ts";
import {
  addressesOf,
  itemsAtRest,
  loadLifted,
  loadPictures,
  type StillBoard,
  setGround,
} from "./still.ts";

export interface MovieBoard
  extends Pick<StillBoard, "nodes" | "items" | "records" | "missing" | "background"> {
  size: Size;
  pace: MoviePace;
  /** How many seconds each item runs that can be played; the others stand. */
  loops: Readonly<Record<ItemID, number>>;
}

/** A player as the shell needs it: its file is the item's. */
interface PlayerOut {
  item: ItemID;
  box: Box;
  crop: Box;
  corners: readonly number[];
  begins: number;
  /** How wide its whole picture is where it is seen from nearest, in pixels. */
  across: number;
  over?: number;
}
interface LayerOut {
  /** Red, green and blue in sRGB, up to 255. */
  ground: number[];
  pieces: number[];
  players: PlayerOut[];
}
export interface FilmOut extends Size {
  rate: number;
  ratio: number;
  frames: number;
  pieces: {
    width: number;
    height: number;
    zoom: number;
    x: number;
    y: number;
    clear: boolean;
    /** The first and the last frame it is seen in. */
    frames: [number, number];
  }[];
  legs: {
    frames: number;
    /** `zoom`, `x` and `y` of each frame, one after another; of a single one where nothing moves. */
    views: number[];
    /** For each of those frames which of `over` is seen (-1 for none), and how far it is closed. */
    over: number[];
    closed: number[];
    layers: { under: LayerOut | null; over: LayerOut[] };
  }[];
}

export interface FilmLaid {
  film: FilmOut;
  /** Lays out this piece in place of the one before. */
  lay(at: number): Promise<void>;
}

/** The most pixels a picture needs on its longer side where the camera does not rest. */
const PASSING = 1200;

/** Pictures are drawn in the movie's own colors, and in the page's memory: they are drawn once. */
const INK = { colorSpace: "srgb", willReadFrequently: true } as const;
/** So many scenes stay in the page: what is seen on the way, and the place it leads to. */
const SCENES = 2;

/** The movie of a board, whose pieces are laid out one by one at the top left of `host`. */
export function layFilm(
  host: HTMLElement,
  board: MovieBoard,
  mediaUrl: (item: Item, use: MediaUse) => string | undefined,
  /** An original no larger than so many pixels on its longer side. */
  fittedUrl: (item: Item, most: number) => string,
  liftedUrl?: LiftedUrl,
): FilmLaid | null {
  const items = itemsAtRest(board.items);
  const byID = new Map(items.map((i) => [i.id, i]));
  const records = new Map(board.records.map((r) => [r.id, r]));
  const missing = new Set(board.missing);
  const doc = BoardDoc.of(board.nodes, items);
  const tall = wordHeights(host, board.nodes);
  const movie = new Movie(doc, {
    size: board.size,
    pace: board.pace,
    boxOf: (n) => ({ ...boxOf(n), h: tall.get(n.id) ?? n.h }),
    wide: (texts) => wordWidths(host, texts),
    loopOf: (item) => board.loops[item.id],
  });
  if (movie.frames === 0) return null;
  const film = filmOf(movie);

  const groundOf = (el: HTMLElement, scene: SceneID) =>
    setGround(
      el,
      board.background,
      scene !== "board" && movie.places[scene]?.stop.kind === "frame",
    );
  const stage = () => {
    const el = document.createElement("div");
    el.className = "sq-still";
    host.append(el);
    return el;
  };
  const swatch = stage();
  const colorOf = (scene: SceneID): number[] => {
    groundOf(swatch, scene);
    return inSRGB(getComputedStyle(swatch).backgroundColor);
  };

  /** What pieces are drawn with, the latest last. All of a scene in a leg are drawn with the same. */
  let shown: { key: string; el: HTMLElement; picture: BoardPicture }[] = [];
  const show = async ({ scene, leg }: FilmPiece): Promise<(typeof shown)[number]> => {
    const key = `${scene} ${scene === "board" ? leg : ""}`;
    const had = shown.find((s) => s.key === key);
    if (had) {
      shown = [...shown.filter((s) => s !== had), had];
      return had;
    }
    for (const old of shown.splice(0, shown.length - SCENES + 1)) {
      // Their memory goes now, and not once WebKit has a moment to look for what nobody holds.
      for (const cut of old.el.querySelectorAll("canvas")) cut.width = 0;
      old.picture.destroy();
      old.el.remove();
    }
    const el = stage();
    groundOf(el, scene);
    // Not to be painted before its pictures are cut to what shows of them.
    el.style.visibility = "hidden";
    const near = nearest(movie, scene, leg);
    const nodes = sceneNodes(movie, scene).filter((n) => near(n) > 0);
    const pixels = new Map(
      nodes.map((n) => {
        const all = pixelsFor(n, n.item?.itemId && byID.get(n.item.itemId), near(n));
        // The board only passes by: a preview will do, and an original may be a hundred times as large.
        return [n.id, scene === "board" ? Math.min(all, PASSING) : all];
      }),
    );
    const addresses = (id: ItemID, needed: number) => {
      const record = records.get(id);
      if (!record) return [];
      const most = Math.ceil((2 * needed) / 256) * 256;
      const isLarge = needed > PASSING && Math.max(record.width, record.height) > 1.5 * most;
      const less = isLarge && !missing.has(id) ? [fittedUrl(record, most)] : [];
      return [...less, ...addressesOf(record, needed, missing.has(id), mediaUrl)];
    };
    // Laid out with the smallest there are: what is seen of the others is cut out of them below.
    const loaded = await loadPictures(nodes, () => 1, addresses);
    const cut = await loadLifted(
      nodes,
      (n) => pixels.get(n.id) ?? 1,
      (id) => records.get(id),
      liftedUrl,
    );
    const drawing = boardDrawing({
      records: { get: (id) => records.get(id), subscribe: () => () => {} },
      mediaOf: (item) => loaded.get(item.id)?.src,
      liftedOf: cut,
      size: () => "large",
      isMissing: (id) => missing.has(id),
      atOnce: true,
    });
    const place = scene === "board" ? undefined : movie.places[scene];
    const page = place && pageOf(place);
    const picture = new BoardPicture(el, {
      draw: drawing.draw,
      size: board.size,
      viewport: { x: 0, y: 0, zoom: 1 },
      density: 1,
      words: true,
      presented: true,
      whole: true,
      ...(page && { page }),
      small: (item) => loaded.get(item.id)?.src ?? null,
      lifted: drawing.lifted,
    });
    picture.show(nodes, items);
    await picture.inked();
    const inPage = new Map(nodes.map((n) => [n.id, n]));
    for (const node of picture.root.querySelectorAll<HTMLElement>("[data-node-id]")) {
      const n = inPage.get(node.dataset.nodeId as NodeID);
      if (!n) continue;
      const needed = pixels.get(n.id) ?? 1;
      const id = n.item?.itemId;
      await cutPictures(node, near(n), INK, async (img) =>
        id && img.classList.contains("sq-picture") && !img.closest("[data-cutout]")
          ? decode(addresses(id, needed))
          : null,
      );
    }
    el.style.visibility = "";
    const now = { key, el, picture };
    shown.push(now);
    return now;
  };

  const lay = async (at: number): Promise<void> => {
    const piece = film.pieces[at];
    if (!piece) throw new Error(`no piece ${at}`);
    const { el, picture } = await show(piece);
    const size = { w: piece.width, h: piece.height };
    swatch.style.display = "none";
    for (const other of shown) other.el.style.display = other.el === el ? "" : "none";
    if (piece.only) el.dataset.ground = "none";
    else groundOf(el, piece.scene);
    el.style.width = `${size.w}px`;
    el.style.height = `${size.h}px`;
    picture.look(piece.view, size);
    const only = piece.only && new Set(piece.only);
    for (const node of picture.root.querySelectorAll<HTMLElement>("[data-node-id]"))
      node.style.visibility = only && !only.has(node.dataset.nodeId as NodeID) ? "hidden" : "";
  };

  const layerOut = (layer: FilmLayer): LayerOut => ({
    ground: colorOf(layer.scene),
    pieces: layer.pieces,
    players: layer.players.flatMap(({ id, box, crop, corners, begins, near, over }) => {
      const item = doc.get(id)?.item?.itemId;
      if (!item) return [];
      const across = (box.w / crop.w) * near;
      return [{ item, box, crop, corners, begins, across, ...(over !== undefined && { over }) }];
    }),
  });
  const legs = film.legs.map((leg, i): FilmOut["legs"][number] => {
    const looks = looksIn(movie, movie.legs[i] as Movie["legs"][number]);
    return {
      frames: leg.frames,
      views: looks.flatMap(({ view }) => [view.zoom, view.x, view.y]),
      over: looks.map((l) => leg.over.findIndex((o) => o.scene === l.over)),
      closed: looks.map((l) => l.closed),
      layers: { under: leg.under && layerOut(leg.under), over: leg.over.map(layerOut) },
    };
  });
  return {
    film: {
      ...board.size,
      rate: MOVIE_RATE,
      ratio: window.devicePixelRatio || 1,
      frames: movie.frames,
      pieces: film.pieces.map(({ width, height, view, only, frames }) => ({
        width,
        height,
        ...view,
        clear: only !== undefined,
        frames,
      })),
      legs,
    },
    lay,
  };
}

/**
 * The first of these that is a picture. An `<img>` would keep all of its pixels in memory for as long as
 * WebKit likes; this goes when it is told to.
 */
async function decode(addresses: readonly string[]): Promise<ImageBitmap | null> {
  for (const address of addresses) {
    try {
      const answer = await fetch(address);
      if (answer.ok) return await createImageBitmap(await answer.blob());
    } catch {
      // Not one the page can read: the next may be.
    }
  }
  return null;
}

/** What a color of the page's is, whatever way it is written there. */
function inSRGB(css: string): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!context) return [255, 255, 255];
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}

/** The zoom each thing of a scene is seen at from nearest in a leg; 0 where it is not seen. */
function nearest(movie: Movie, scene: SceneID, at: number): (n: BoardNode) => number {
  if (scene !== "board") {
    const zoom = movie.places[scene]?.view.zoom ?? 1;
    return () => zoom;
  }
  const views = looksIn(movie, movie.legs[at] as Movie["legs"][number])
    .filter((l, i, all) => l.closed < 1 && (i % 4 === 0 || i === all.length - 1))
    .map((l) => ({ zoom: l.view.zoom, box: visible(l.view, movie.size) }))
    .sort((a, b) => b.zoom - a.zoom);
  return (n) => views.find((v) => intersects(v.box, n))?.zoom ?? 0;
}
