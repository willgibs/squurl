// A board's movie played small, in the panel it is saved from: the same scenes and the same frames as
// the file will have (packages/canvas, movie.ts), only that what plays in it stands.
import type { BoardBackground } from "@squurl/api/types";
import {
  type BoardItem,
  BoardPicture,
  type Movie,
  pageOf,
  type SceneID,
  sceneNodes,
} from "@squurl/canvas";
import { screenPixels } from "@squurl/canvas/density";
import type { BoardDrawing } from "./draw.tsx";
import { setGround } from "./still.ts";

/** So many places stay laid out: the one that is left, the one it goes to and the whole around them. */
const PLACES = 3;

interface Scene {
  el: HTMLElement;
  picture: BoardPicture;
}

export interface SmallMovieOptions {
  movie: Movie;
  items: readonly BoardItem[];
  drawing: BoardDrawing;
  background: BoardBackground;
  /** How much smaller than the file it is seen. */
  shrink: number;
}

export class SmallMovie {
  readonly #host: HTMLElement;
  readonly #o: SmallMovieOptions;
  #scenes = new Map<SceneID, Scene>();

  constructor(host: HTMLElement, o: SmallMovieOptions) {
    this.#host = host;
    this.#o = o;
  }

  /** Lays out what that frame shows, and while the camera rests what comes after. */
  show(frame: number): void {
    const { movie } = this.#o;
    const leg = movie.legAt(frame);
    const look = movie.lookIn(leg, frame);
    const under = look.closed < 1 ? this.#scene(look.under) : null;
    const over = look.over === null ? null : this.#scene(look.over);
    for (const scene of [under, over]) scene?.picture.look(look.view, movie.size);
    for (const { el } of this.#scenes.values()) {
      const shown = el === under?.el || el === over?.el;
      el.style.visibility = shown ? "" : "hidden";
      el.style.zIndex = el === over?.el ? "1" : "0";
      el.style.opacity = el === over?.el ? String(look.closed) : "";
    }
    const next = movie.legs[movie.legs.indexOf(leg) + 1];
    if (leg.way || !next) return;
    const ahead = movie.look(next.first);
    this.#scene(ahead.under);
    if (movie.places[next.to]?.stop.kind !== "board") this.#scene(next.to);
  }

  #scene(id: SceneID): Scene {
    const had = this.#scenes.get(id);
    if (had) {
      this.#scenes.delete(id);
      this.#scenes.set(id, had);
      return had;
    }
    const { movie, items, drawing, background, shrink } = this.#o;
    const place = id === "board" ? undefined : movie.places[id];
    const page = place && pageOf(place);
    const el = document.createElement("div");
    el.className = "sq-still";
    el.style.visibility = "hidden";
    setGround(el, background, page !== undefined);
    this.#host.append(el);
    const picture = new BoardPicture(el, {
      draw: drawing.draw,
      size: movie.size,
      viewport: place?.view ?? { x: 0, y: 0, zoom: 1 },
      density: shrink * screenPixels(),
      words: true,
      presented: true,
      whole: true,
      ...(page && { page }),
      far: { small: drawing.small, whole: drawing.whole, shown: shrink },
      lifted: drawing.lifted,
    });
    picture.show(sceneNodes(movie, id), items);
    const made = { el, picture };
    this.#scenes.set(id, made);
    const places = [...this.#scenes.keys()].filter((s) => s !== "board");
    for (const old of places.slice(0, Math.max(0, places.length - PLACES))) this.#drop(old);
    return made;
  }

  #drop(id: SceneID): void {
    const scene = this.#scenes.get(id);
    scene?.picture.destroy();
    scene?.el.remove();
    this.#scenes.delete(id);
  }

  destroy(): void {
    for (const id of [...this.#scenes.keys()]) this.#drop(id);
  }
}
