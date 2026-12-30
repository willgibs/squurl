// The wall as it stands in the window: its things laid out in the room there is, the canvas that draws
// them, and the way between it and the grid's cards. No React; `session.ts` gives it its canvas.
import type { ItemID } from "@squurl/api/types";
import type { GridController } from "../grid/controller.ts";
import type { GridColor, LayoutRow, Rect } from "../grid/layout.ts";
import type { Flying, WallDrawing } from "./draw.ts";
import {
  type Box,
  cornerFor,
  layWall,
  type Wall,
  type WallThings,
  wallParts,
  wallRect,
} from "./layout.ts";
import { bringPictures, type CellMaker, takeNearest } from "./pictures.ts";
import { Cells, runsOf, type Sheets, sheetsFor } from "./sheets.ts";
import type { WholeAsk } from "./whole.ts";
import { between, camera, reach, wallShows, type Zoom, zoomOn } from "./zoom.ts";

/** The room of the wall in the window, in points. */
export interface Room extends Box {
  x: number;
  y: number;
}

/** What a thing without a color is drawn in: the ground of a card with words. */
export interface Grounds {
  words: number;
}

/** Red, green, blue and 255 for each row, as the drawing takes them. */
export function colorsOf(
  rows: ArrayLike<LayoutRow<ItemID>>,
  grounds: Grounds,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(rows.length * 4);
  const number = (c: GridColor): number =>
    typeof c === "number"
      ? c
      : typeof c === "string" && /^#[\da-f]{6}$/i.test(c)
        ? Number.parseInt(c.slice(1), 16)
        : grounds.words;
  for (let i = 0; i < rows.length; i++) {
    const c = number((rows[i] as LayoutRow<ItemID>)[3]);
    out[i * 4] = c >> 16;
    out[i * 4 + 1] = (c >> 8) & 255;
    out[i * 4 + 2] = c & 255;
    out[i * 4 + 3] = 255;
  }
  return out;
}

const capacity = (s: Sheets) => s.sheets * s.along ** 2;

export class WallView {
  wall: Wall | null = null;
  private sheets: Sheets | null = null;
  private room: Room = { x: 0, y: 0, w: 1, h: 1 };
  private rows: readonly LayoutRow<ItemID>[] = [];
  private colors = new Uint8Array(0);
  private cells = new Cells<ItemID>();
  /** Saves whose picture has not come yet. */
  private waited = new Set<ItemID>();
  private loading: AbortController | null = null;
  private frame = 0;
  /** What a search found; null without one. */
  private lit: ReadonlySet<ItemID> | null = null;
  private corner = 0;
  private cardCorner = 0;
  /** The zoom that stands between the wall and the grid, and where: 0 on the wall, 1 in the grid. */
  private way: { zoom: Zoom; p: number; cards: Card[] } | null = null;

  constructor(
    private readonly drawing: WallDrawing,
    private readonly make: CellMaker,
    private readonly density: () => number,
  ) {}

  /**
   * Lays the rows out in the room and draws them in their colors; the pictures that are not there yet
   * come after, those of `first` before the others.
   */
  lay(
    rows: readonly LayoutRow<ItemID>[],
    things: WallThings,
    room: Room,
    o: {
      grounds: Grounds;
      radius: number;
      first?: readonly number[];
      /** Kept free above everything. */
      top?: number;
      /** Everything flies there from where it stands. */
      flies?: boolean;
    },
  ): void {
    this.arrive();
    const from = o.flies ? this.placesOf(rows) : null;
    const inAir = this.drawing.inTheAir !== null;
    this.drawing.land();
    this.rows = rows;
    this.places = null;
    this.room = room;
    this.wall = layWall(things, room, o.top);
    const count = Math.max(1, things.count);
    const area = (room.w * room.h) / count;
    // Some room to spare, so that what is saved meanwhile finds a cell.
    const wanted = sheetsFor(Math.ceil(count * 1.05), area, this.density());
    let given = this.give(wanted.along);
    const same = this.sheets?.cell === wanted.cell && this.cells.most <= capacity(this.sheets);
    if (!same || !this.sheets) {
      this.sheets = wanted;
      this.cells = new Cells();
      given = this.give(wanted.along);
    }
    const side = Math.sqrt(area);
    this.corner = cornerFor(side, o.radius);
    this.cardCorner = o.radius;
    this.colors = colorsOf(rows, o.grounds);
    this.drawing.lay(
      this.wall,
      this.colors,
      given.cells,
      this.sheets,
      this.corner,
      this.litThings(),
      given.gone,
    );
    if (from) {
      this.flies = true;
      this.drawing.fly(from(this.wall), this.wall, inAir, () => {
        this.flies = false;
        for (const tell of this.landings.splice(0)) tell();
      });
      this.soon();
    }
    this.draw();
    // What was on its way when the rows changed is asked for again.
    const wants = [...given.fresh, ...this.missing()];
    this.given = given.cells;
    this.load(wants, given.cells, new Set(o.first));
  }
  private given = new Float32Array(0);

  // ---- from one order to another

  private flies = false;
  get isFlying(): boolean {
    return this.flies;
  }
  private readonly landings: (() => void)[] = [];

  /** Resolves once nothing flies any more; at once where nothing does. `soon`: they hurry. */
  landed(soon = false): Promise<void> {
    if (soon) this.drawing.hurry();
    return this.flies ? new Promise((r) => this.landings.push(r)) : Promise.resolve();
  }

  /**
   * Where each of the rows stands now, or is in the air, as the places they fly from. One that was not
   * here comes up where it goes.
   */
  private placesOf(
    rows: readonly LayoutRow<ItemID>[],
  ): ((to: Wall) => Float32Array<ArrayBuffer>) | null {
    const { wall } = this;
    if (!wall) return null;
    const at = this.drawing.inTheAir ?? wall.rects;
    const were = rows.map((row) => this.indexOf(row[0]));
    return (to) => {
      const from = new Float32Array(rows.length * 4);
      were.forEach((was, i) => {
        const { x, y, w, h } = wallRect(to, i);
        const own = was < 0 ? [x + w / 2, y + h / 2, 0, 0] : at.subarray(was * 4, was * 4 + 4);
        from.set(own, i * 4);
      });
      return from;
    };
  }

  /** Those that were asked for and had none. */
  private bare = new Set<ItemID>();

  /**
   * The pictures of these are there now, or are others: one was just saved, or its file replaced.
   * With `more` that is not all of them, and every one without a picture is asked for again.
   */
  again(ids: Iterable<ItemID>, more: boolean): void {
    const known = [...ids, ...(more ? this.bare : [])].map((id) => this.indexOf(id));
    const things = known.filter((i) => i >= 0);
    if (things.length > 0) this.load([...things, ...this.missing()], this.given, new Set());
  }

  /**
   * A cell for each thing, those of one part of the wall side by side; which are new; and the cells of
   * those that have gone.
   */
  private give(along: number): ReturnType<Cells<ItemID>["give"]> {
    const order = wallParts(this.wall as Wall, along);
    const got = this.cells.give(Array.from(order, (i) => (this.rows[i] as LayoutRow<ItemID>)[0]));
    const cells = new Float32Array(order.length);
    order.forEach((i, k) => {
      cells[i] = got.cells[k] as number;
    });
    return { cells, fresh: got.fresh.map((k) => order[k] as number), gone: got.gone };
  }

  /** Things whose picture was asked for and has not come. */
  private missing(): number[] {
    if (this.waited.size === 0) return [];
    return this.rows.flatMap((row, i) => (this.waited.has(row[0]) ? [i] : []));
  }

  /** Where somebody looks, in the wall's own points: pictures come there first. Null for its middle. */
  near: { x: number; y: number } | null = null;

  private load(wants: readonly number[], cells: Float32Array, first: ReadonlySet<number>): void {
    this.loading?.abort();
    const { sheets, rows } = this;
    const idAt = (i: number) => (rows[i] as LayoutRow<ItemID>)[0];
    const things = [...new Set(wants)];
    this.waited = new Set(things.map(idAt));
    if (!sheets || things.length === 0) return;
    const gone = new AbortController();
    this.loading = gone;
    const middle = (i: number) => {
      const rect = wallRect(this.wall as Wall, i);
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    };
    // Those of the cards in sight each by itself and before all others: they fly there now.
    const soon = things.filter((i) => first.has(i));
    const rest = things.filter((i) => !first.has(i));
    const waiting = runsOf(rest, cells, sheets.along).map((run) => ({
      run,
      ...middle(run[run.length >> 1] as number),
    }));
    const next = () => {
      const i = soon.shift();
      if (i !== undefined) return [i];
      const { x, y } = this.near ?? { x: this.room.w / 2, y: this.room.h / 2 };
      return takeNearest(waiting, x, y);
    };
    bringPictures({
      next,
      cell: sheets.cell,
      idAt,
      aspectAt: (i) => this.shapeOf(i),
      groundAt: (i) => this.colorOf(i),
      shapeAt: (i) => {
        const [, w, h] = rows[i] as LayoutRow<ItemID>;
        return w > 0 && h > 0 ? w / h : 0;
      },
      heightAt: (i) => wallRect(this.wall as Wall, i).h,
      make: this.make.row,
      bring: (run, { picture, there, worded }) => {
        this.drawing.bring(run, picture, there);
        run.forEach((i, k) => {
          this.waited.delete(idAt(i));
          // One with words may have a picture yet.
          if (there[k] && !worded?.[k]) this.bare.delete(idAt(i));
          else this.bare.add(idAt(i));
        });
        picture.close();
        this.soon();
      },
      calm: () => this.calm(),
      signal: gone.signal,
    }).catch(() => {});
  }

  private colorOf(i: number): number {
    const [r = 0, g = 0, b = 0] = this.colors.subarray(i * 4, i * 4 + 3);
    return (r << 16) | (g << 8) | b;
  }

  /** The shape a thing is drawn in. */
  private shapeOf(i: number): number {
    const r = wallRect(this.wall as Wall, i);
    return r.w / Math.max(0.01, r.h);
  }

  /** Where a thing stands in the window. */
  rectOf(i: number): Rect {
    const r = wallRect(this.wall as Wall, i);
    return { ...r, x: r.x + this.room.x, y: r.y + this.room.y };
  }

  /** What a search found stays, and the rest falls back; null for no search. */
  light(found: ReadonlySet<ItemID> | null): void {
    this.lit = found;
    if (!this.wall) return;
    this.drawing.light(this.litThings());
    this.soon();
  }

  private litThings(): Set<number> | null {
    const { lit } = this;
    if (!lit) return null;
    return new Set(this.rows.flatMap((row, i) => (lit.has(row[0]) ? [i] : [])));
  }

  // ---- the way in and out

  /**
   * Sets out between the wall and the grid, about the row `on`: the grid stands under the wall in the
   * place it is to have, and its cards take the place of their own tiles.
   */
  setOut<R>(on: number, grid: GridController<ItemID, R>, p: 0 | 1): boolean {
    this.arrive();
    const cards: Card[] = [];
    for (const idx of grid.visible) {
      const i = this.indexOf(grid.rows.idAt(idx));
      const el = grid.elementAt(idx);
      const place = grid.viewportRect(idx);
      if (i < 0 || !el || !place) continue;
      const tile = this.rectOf(i);
      const own = { x: grid.domX(place.x - grid.box.left - grid.opts.padding), y: grid.cardY(idx) };
      cards.push({ i, tile, place, way: flight(el, own, tile, place) });
    }
    const card = cards.find((c) => c.i === on) ?? cards[0];
    if (!card) return false;
    this.drawing.away(
      cards.map((c) => c.i),
      true,
    );
    this.way = { zoom: zoomOn(card.tile, card.place), p, cards };
    this.stand(p);
    return true;
  }

  private moved = 0;
  /** Nobody sees it: what has not come yet waits until somebody does. */
  asleep = false;
  /** A zoom that is held still is as good a time for pictures as any. */
  private async calm(): Promise<void> {
    while (this.asleep || this.flies || (this.way && performance.now() - this.moved < 120)) {
      if (this.loading?.signal.aborted) return;
      await new Promise((r) => setTimeout(r, this.asleep ? 250 : 50));
    }
  }

  /** Shows the zoom at `p`. */
  stand(p: number): void {
    const { way } = this;
    if (!way) return;
    this.moved = performance.now();
    way.p = p;
    const u = reach(way.zoom.times, p);
    for (const c of way.cards) c.way.currentTime = u * WHOLE;
    this.draw();
  }

  /** The way is over: the cards are the grid's again, and the wall's things its own. */
  arrive(): void {
    const { way } = this;
    if (!way) return;
    this.way = null;
    for (const c of way.cards) c.way.cancel();
    this.drawing.away(
      way.cards.map((c) => c.i),
      false,
    );
    this.draw();
  }

  /** The zoom that is being gone; without one, no way at all. */
  get zoom(): Zoom {
    const none = { x: 0, y: 0, w: 1, h: 1 };
    return this.way?.zoom ?? zoomOn(none, none);
  }

  private places: Map<ItemID, number> | null = null;
  private indexOf(id: ItemID): number {
    this.places ??= new Map(this.rows.map((row, i) => [row[0], i]));
    return this.places.get(id) ?? -1;
  }

  // ---- drawing

  /** Draws with the next frame, and goes on while pictures come in. */
  soon(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      if (this.draw()) this.soon();
    });
  }

  draw(): boolean {
    const { way, room } = this;
    let look = { k: 1, dx: 0, dy: 0, shows: 1 };
    let flying: Flying | null = null;
    if (way) {
      const u = reach(way.zoom.times, way.p);
      const c = camera(way.zoom, u);
      // The zoom is in the window's points, the canvas in its own.
      look = {
        ...look,
        k: c.k,
        dx: room.x * c.k + c.dx - room.x,
        dy: room.y * c.k + c.dy - room.y,
        shows: wallShows(way.p),
      };
      // Under each card its small picture goes the same way: the card's own comes over it.
      const places = new Float32Array(way.cards.length * 4);
      way.cards.forEach((card, k) => {
        const r = between(card.tile, card.place, u);
        places.set([r.x - room.x, r.y - room.y, r.w, r.h], k * 4);
      });
      const radius = this.corner + (this.cardCorner - this.corner) * u;
      flying = { things: way.cards.map((card) => card.i), places, radius };
    }
    return this.drawing.draw(look, room, this.density(), flying);
  }

  /** The color of each thing as it stands here, and how much of it shows. */
  looks(faint: number): Pick<WholeAsk, "colors" | "shows"> {
    const { lit, rows } = this;
    return {
      colors: this.colors,
      shows: Float32Array.from(rows, (row) => (!lit || lit.has(row[0]) ? 1 : faint)),
    };
  }

  dispose(): void {
    this.arrive();
    this.loading?.abort();
    this.make.close();
    cancelAnimationFrame(this.frame);
    this.drawing.dispose();
  }
}

interface Card {
  i: number;
  tile: Rect;
  place: Rect;
  way: Animation;
}

/** How long a card's way is on its own clock, which only the zoom moves. */
const WHOLE = 1000;

/** A card from its tile to its own place, `own` in its layer, held where the zoom stands. */
function flight(
  el: HTMLElement,
  own: { x: number; y: number },
  tile: Rect,
  place: Rect,
): Animation {
  const at = (r: Rect) =>
    `translate(${own.x + r.x - place.x}px, ${own.y + r.y - place.y}px) scale(${r.w / place.w}, ${r.h / place.h})`;
  const way = el.animate([{ transform: at(tile) }, { transform: at(place) }], {
    duration: WHOLE,
    fill: "both",
  });
  way.pause();
  return way;
}
