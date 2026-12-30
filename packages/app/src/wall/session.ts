// See Everything while it is open: its rows, its drawing, the way in and out, and the hand, the keys
// and the pointer on it. The grid stays under it as it was, so that going back is going back. No
// React: `Everything.tsx` gives it its elements and hears what it says.
import type { Item, ItemID } from "@squurl/api/types";
import { screenPixels } from "@squurl/canvas/density";
import type { CoreClient } from "@squurl/core-client";
import { type ItemChange, ItemQuery, type ViewQuery } from "@squurl/data";
import type { GridController } from "../grid/controller.ts";
import type { LayoutRow, Rect } from "../grid/layout.ts";
import { RecordCache } from "../grid/source.ts";
import { isTextField } from "../shell/keys.ts";
import { WALL_SORTS, type WallOrder } from "../shell/views.ts";
import { FAINT, WallDrawing } from "./draw.ts";
import { askFamilies, familyStarts, wallThings } from "./families.ts";
import { keepWhole } from "./keep.ts";
import {
  cornerFor,
  layPicture,
  litMove,
  litNear,
  type Wall,
  type WallMove,
  type WallThings,
  wallAt,
  wallMove,
  wallOrder,
  wallRect,
} from "./layout.ts";
import { byLikeness, byTime } from "./orders.ts";
import type { CellMaker } from "./pictures.ts";
import { type End, Ride } from "./ride.ts";
import { askWhen, type Stretch, stretchesOf, yearEnds } from "./times.ts";
import { type Room, WallView } from "./view.ts";
import { wholeSize } from "./whole.ts";
import { letGo, pinched } from "./zoom.ts";

type Grid = GridController<ItemID, Item>;

/** The thing the pointer or the keys are on. */
export interface Pointed {
  thing: number;
  id: ItemID;
  /** Its tile, in the wall's own points. */
  tile: Rect;
  /** Undefined until its record is here. */
  item: Item | undefined;
  /** Reached with the keys, which keep it until they go on. */
  byKey: boolean;
  /** Which it is of those one can go to, from the first column's top to the last one's foot, from 1. */
  place: number;
}

export interface SessionHost {
  client: CoreClient;
  /** Everything of the view in an order, whatever is searched for in it: what stands here. */
  whole(order: WallOrder): ViewQuery;
  /** The order it is opened in. */
  order: WallOrder;
  /** The list the grid shows, in its own order and narrowed by a search. */
  items(): ItemQuery | null;
  /** What a search found, null without one: that stays lit. */
  found(): ReadonlySet<ItemID> | null;
  /** More things than this are not drawn. */
  most: number;
  grid(): Grid | null;
  /** Hears what changes in the library, until the function it gives is called. */
  changes(hear: (change: ItemChange) => void): () => void;
  /** The page's own element: it says what shows by its attributes (wall.css). */
  area: HTMLElement;
  canvas: HTMLCanvasElement;
  room(): Room;
  make: CellMaker;
  look(): { words: number; radius: number; ground: string };
  get(ids: readonly ItemID[]): Promise<readonly Item[]>;
  urlOf(item: Item, side: number): string | undefined;
  reducedMotion(): boolean;
  /** The grid is to keep this order while the view is looked at, or null for its own again. */
  visit(order: WallOrder | null): void;
  /** Another order is being made ready; null once that is over, with the one that stands. */
  turns(to: WallOrder | null, stands: WallOrder): void;
  /** What stands here in the order by time, for the names over it; null in any other. */
  times(at: Times | null): void;
  /** It is open or closed from now on; the way there may still be going. */
  turned(open: boolean): void;
  /** It stands there, and takes the keys. */
  stands(): void;
  /** So many things can be gone to. */
  counts(things: number): void;
  /** Whether any of what stands here has a picture. */
  pictured(any: boolean): void;
  pointed(at: Pointed | null): void;
  /** It has gone for good. */
  gone(): void;
}

/** Where everything stands by time, and when what stands there was saved. */
export interface Times {
  wall: Wall;
  by: "day" | "month";
  stretches: readonly Stretch[];
}
/** The room for their names over the columns, in points. */
export const TIMES_HIGH = 24;

/** What one order goes by: its rows, and what was asked about them. */
interface Reading {
  query: ItemQuery;
  /** Where each family of color begins in them. */
  starts?: Int32Array;
  /** When they were saved. */
  times?: { by: "day" | "month"; stretches: Stretch[] };
  /** They changed since that was asked. */
  changed: boolean;
  /** All rows are being read, or have been: false where there are more than are drawn. */
  all?: Promise<boolean>;
  deaf(): void;
}

/** A note, or a link without a picture: about the shape of its card. */
const WORDS_SHAPE = 1.25;
/** The shape of a thing's picture; 0 for one that has none. */
const shapeOf = ([, w, h]: LayoutRow<ItemID>) => (w > 0 && h > 0 ? w / h : 0);
/** Under Reduce Motion one shows in place of the other in this time (--sq-dur-reduced). */
const FADE_MS = 120;
/** From this many on, the things are laid out anew only when the window has been still for so long. */
const MANY = 4000;
const STILL_MS = 90;
/** Most who go in come out again: it waits this long for them, with all its pictures. */
const SLEEP_MS = 120_000;
/** So many records are asked for at a time. */
const ASK = 200;
/** The rows of the grid in the new order are waited for this long. */
const ORDER_MS = 1500;

/** Pictures that become ready within this time are asked for together. */
const CAME_MS = 300;

function sameThings(a: ReadonlySet<number> | null, b: ReadonlySet<number> | null): boolean {
  return a === b || (!!a && !!b && a.size === b.size && [...a].every((thing) => b.has(thing)));
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export class WallSession {
  /** The order that stands here, and what it goes by; the others that were looked at wait beside it. */
  private order: WallOrder;
  private readonly readings = new Map<WallOrder, Reading>();
  /** What a search found, null without one; and the things one can go to, in reading order. */
  private lit: ReadonlySet<ItemID> | null = null;
  private stops: Int32Array = new Int32Array(0);
  private records: RecordCache<ItemID, Item>;
  private readonly over = new AbortController();
  private view: WallView | null = null;
  private rows: readonly LayoutRow<ItemID>[] = [];
  private things: WallThings | null = null;
  private ride: Ride | null = null;
  /** Where the zoom stood when the hand took it. */
  private taken: { p: number; from: End } | null = null;
  private readonly ready: Promise<boolean>;
  private on: Pointed | null = null;
  private stale = false;
  /** Set while the grid is the page and this only waits; it goes when the time is up. */
  private asleep: ReturnType<typeof setTimeout> | null = null;
  /** The room and the look the things were last laid out for. */
  private laidFor = "";
  /** The card the grid showed when it was left, and how far down; and whether its order is ours. */
  private left: { id: ItemID; y: number } | null = null;
  private visits = false;

  constructor(private readonly host: SessionHost) {
    this.order = host.order;
    this.records = new RecordCache(this.reading(host.order).query, () => this.say());
    const deaf = host.changes((change) => {
      const asleep = this.asleep !== null;
      for (const [order, one] of this.readings) {
        if (!change.truncated && !one.query.affectedBy(change.entities)) continue;
        // Nothing is read for what nobody looks at: it is made anew when it is wanted.
        if (asleep) return this.end();
        // The one that stands here and the one it is on its way to go on with what changed.
        if (order === this.order || order === this.wanted) one.query.changed(change);
        else this.forget(order);
      }
      if (asleep) return;
      this.records.invalidate(change.truncated ? "all" : change.itemIds);
      if (change.media) this.askAgain(change.itemIds, change.truncated);
    });
    this.signal.addEventListener("abort", deaf);
    this.ready = this.make();
  }

  private get query(): ItemQuery {
    return (this.readings.get(this.order) as Reading).query;
  }

  /** The rows in an order, which may be still to be read. */
  private reading(order: WallOrder): Reading {
    const known = this.readings.get(order);
    if (known) return known;
    const whole = this.host.whole(order);
    // What the grid holds is not read again where it is the same.
    const grid = this.host.items();
    const same = JSON.stringify(grid?.query) === JSON.stringify(whole);
    const query = (same ? grid?.copy() : null) ?? new ItemQuery(this.host.client, whole);
    const made: Reading = {
      query,
      changed: false,
      deaf: query.subscribe(() => {
        made.changed = true;
        if (order !== this.order) return;
        this.stale = true;
        void this.renew();
      }),
    };
    this.readings.set(order, made);
    return made;
  }

  private forget(order: WallOrder): void {
    const one = this.readings.get(order);
    this.readings.delete(order);
    one?.deaf();
    one?.query.dispose();
  }

  /** Reads all rows of an order, once however often it is asked for; false where there are too many. */
  private read(order: WallOrder): Promise<boolean> {
    const one = this.reading(order);
    const { query } = one;
    if (query.complete) return Promise.resolve(true);
    const all = async () => {
      for (let cursor: string | null = null; ; ) {
        const page = await query.page(cursor, this.signal);
        if (page.total > this.host.most) return false;
        cursor = page.nextCursor;
        if (cursor === null) return true;
      }
    };
    one.all ??= all().finally(() => {
      delete one.all;
    });
    return one.all;
  }

  /** Whose pictures became ready, for the next time that is asked: with many saves they come in runs. */
  private came: { ids: Set<ItemID>; more: boolean } | null = null;
  private askAgain(ids: readonly ItemID[], more: boolean): void {
    if (!this.came) {
      const came = { ids: new Set<ItemID>(), more: false };
      this.came = came;
      setTimeout(() => {
        this.came = null;
        if (!this.signal.aborted) this.view?.again(came.ids, came.more);
      }, CAME_MS);
    }
    for (const id of ids) this.came.ids.add(id);
    this.came.more ||= more;
  }

  /** Open, or on its way to be: what its button says. */
  isOpen = false;

  private turn(open: boolean): void {
    this.isOpen = open;
    this.host.turned(open);
  }

  private get signal(): AbortSignal {
    return this.over.signal;
  }

  /** Reads the rows, and draws them where nobody sees it yet. */
  private async make(): Promise<boolean> {
    try {
      if (!(await this.read(this.order))) return false;
      const drawing = WallDrawing.on(this.host.canvas);
      if (!drawing || this.signal.aborted) return false;
      this.view = new WallView(drawing, this.host.make, screenPixels);
      this.host.canvas.addEventListener("webglcontextlost", () => this.end(), {
        signal: this.signal,
      });
      this.view.light(this.host.found());
      await this.lay();
      return this.rows.length > 0 && !this.signal.aborted;
    } catch {
      return false;
    }
  }

  /** The rows of an order and where they belong, with what has to be asked about them. */
  private async placed(
    order: WallOrder,
  ): Promise<{ rows: readonly LayoutRow<ItemID>[]; things: WallThings } | null> {
    const one = this.reading(order);
    const rows = one.query.rows();
    if (one.changed) {
      delete one.starts;
      delete one.times;
    }
    one.changed = false;
    const idAt = (r: number) => (rows[r] as LayoutRow<ItemID>)[0];
    const aspectOf = (row: LayoutRow<ItemID>) => shapeOf(row) || WORDS_SHAPE;
    if (order === "likeness")
      return { rows, things: byLikeness(rows, (row) => shapeOf(row) > 0, aspectOf) };
    if (order === "time") {
      one.times ??= await stretchesOf(rows.length, askWhen(idAt, this.host.get));
      if (this.signal.aborted) return null;
      return { rows, things: byTime(rows, yearEnds(one.times.stretches, rows.length), aspectOf) };
    }
    one.starts ??= await familyStarts(rows.length, askFamilies(idAt, this.host.get));
    return this.signal.aborted ? null : { rows, things: wallThings(rows, one.starts, aspectOf) };
  }

  /** Lays out the rows as they are now; `flies` where they go there from another order. */
  private async lay(
    flies = false,
    given?: Awaited<ReturnType<WallSession["placed"]>>,
  ): Promise<void> {
    this.stale = false;
    const order = this.order;
    const placed = given ?? (await this.placed(order));
    if (!placed || !this.view || order !== this.order) return;
    const { rows, things } = placed;
    this.rows = rows;
    this.things = things;
    this.host.pictured(rows.some((row) => shapeOf(row) > 0));
    const { words, radius } = this.host.look();
    this.laidFor = this.wantedFor();
    this.view.lay(rows, things, this.host.room(), {
      grounds: { words },
      radius,
      first: this.inGrid(),
      top: order === "time" ? TIMES_HIGH : 0,
      // What changes while they fly turns them in the air.
      flies: flies || this.view.isFlying,
    });
    this.host.canvas.dataset.order = order;
    const { times } = this.reading(order);
    this.host.times(order === "time" && times ? { wall: this.wall, ...times } : null);
    this.arrange();
  }

  // ---- from one order to another

  /** The order asked for last, while it is made ready. */
  private wanted: WallOrder | null = null;

  /** Everything goes to its place in another order, also from halfway to one. */
  async turnTo(order: WallOrder): Promise<void> {
    if (order === (this.wanted ?? this.order)) return;
    if (order === this.order) {
      this.want(null);
      return;
    }
    this.want(order);
    try {
      if (!(await this.ready) || !(await this.read(order))) return;
      // What has to be asked is asked while the old order still stands.
      const placed = await this.placed(order);
      if (!placed || this.wanted !== order || this.order === order || this.signal.aborted) return;
      const id = this.on?.id;
      const byKey = this.on?.byKey ?? false;
      this.point(-1);
      this.order = order;
      this.records.dispose();
      this.records = new RecordCache(this.query, () => this.say());
      const still = this.host.reducedMotion() || !this.stands;
      await this.lay(!still, placed);
      if (still && this.stands) this.fadeIn();
      // What the keys were on is still theirs, wherever it is now.
      if (byKey) {
        await this.view?.landed();
        const thing = this.order === order ? this.rows.findIndex((row) => row[0] === id) : -1;
        if (thing >= 0 && !this.on && !this.ride) this.point(thing, true);
      }
    } catch (error) {
      if (!this.signal.aborted) throw error;
    } finally {
      if (this.wanted === order) this.want(null);
    }
  }

  private want(order: WallOrder | null): void {
    this.wanted = order;
    this.host.turns(order, this.order);
  }

  /** The search goes on, or has ended: what it found is lit, and the rest falls back. */
  light(): void {
    if (this.asleep !== null) return;
    this.view?.light(this.host.found());
    // The grid is another under it, and what was left there is not in it.
    this.left = null;
    if (this.view?.wall) this.arrange();
    const { on } = this;
    if (on && this.placeOf(on.thing) === 0) this.point(-1);
    else if (on) this.point(on.thing, on.byKey);
  }

  /** Works out what can be gone to. */
  private arrange(): void {
    const lit = this.host.found();
    this.lit = lit;
    const things = lit && new Set(this.rows.flatMap((row, i) => (lit.has(row[0]) ? [i] : [])));
    this.stops = wallOrder(this.wall, things);
    this.host.counts(this.stops.length);
    const { was } = this;
    if (was.wall === this.wall && sameThings(was.things, things)) return;
    this.was = { wall: this.wall, things };
    for (const tell of this.heard) tell();
  }

  private was: { wall: Wall | null; things: ReadonlySet<number> | null } = {
    wall: null,
    things: null,
  };
  /** Told each time that something else stands here: other things or places, or others lit. */
  readonly heard = new Set<() => void>();

  /** From 1; 0 for what cannot be gone to. */
  private placeOf(thing: number): number {
    return this.stops.indexOf(thing) + 1;
  }

  private still: ReturnType<typeof setTimeout> | undefined;

  private wantedFor(): string {
    return JSON.stringify([this.host.room(), this.host.look()]);
  }

  /** Ready to be seen, as the library and the window are now; false where there is nothing to see. */
  private async wake(): Promise<boolean> {
    if (!(await this.ready)) return false;
    if (this.asleep !== null) {
      clearTimeout(this.asleep);
      this.asleep = null;
      if (this.view) this.view.asleep = false;
      if (this.stale || this.laidFor !== this.wantedFor()) await this.lay();
      this.light();
    }
    return !this.signal.aborted;
  }

  /** The library changed: what stands here is laid out anew, once nothing is on its way. */
  private async renew(): Promise<void> {
    if (!this.stale || !this.view || this.ride || this.asleep !== null) return;
    const id = this.on?.id;
    await this.lay();
    if (this.rows.length === 0) return this.end();
    const thing = id === undefined ? -1 : this.rows.findIndex((row) => row[0] === id);
    this.point(thing, this.on?.byKey ?? false);
  }

  /** The room or the colors of the window are others. */
  measure(): void {
    this.stale = true;
    // Many are laid out anew once the window is still; until then the drawing goes along with it.
    clearTimeout(this.still);
    const wait = this.rows.length > MANY ? STILL_MS : 0;
    this.still = setTimeout(() => void this.renew(), wait);
  }

  /** The things whose cards are in view, whose pictures are wanted first. */
  private inGrid(): number[] {
    const grid = this.host.grid();
    if (!grid) return [];
    const shown = new Set(grid.visible.map((i) => grid.rows.idAt(i)));
    return this.rows.flatMap((row, i) => (shown.has(row[0]) ? [i] : []));
  }

  // ---- the way out of the grid, and back into it

  /** From the grid to the wall, about the card at a point of the window, or the one in the middle. */
  async open(at?: { x: number; y: number }): Promise<void> {
    this.isOpen = true;
    if (!(await this.wake())) return this.end();
    const grid = this.host.grid();
    if (!grid) return this.end();
    // Closed again before there was anything to see.
    if (!this.isOpen && !this.ride && !this.stands) this.rest();
    if (!this.isOpen || this.stands) return;
    this.turn(true);
    if (this.ride) {
      this.into = null;
      (this.ride as Ride).goTo(0);
      return;
    }
    if (this.host.reducedMotion() || !this.setOut(this.cardAt(grid, at), 1)) return this.fade(0);
    (this.ride as Ride | null)?.goTo(0);
  }

  /** From the wall back to the grid as it was left. */
  async back(): Promise<void> {
    this.want(null);
    // Those in the air come down at once, for it is from their places that the way back begins.
    await this.view?.landed(true);
    const grid = this.host.grid();
    if (!grid || !this.view) {
      this.end();
      return;
    }
    this.turn(false);
    if (!this.ride && !this.stands) return;
    if (!this.ride && this.visits && this.left) {
      // It was gone into and out again: the grid is put back as it was first.
      this.visits = false;
      this.host.visit(null);
      void this.putBack(grid, this.left);
      return;
    }
    if (!this.ride) {
      this.point(-1);
      const goes = !this.host.reducedMotion() && this.setOut(this.cardAt(grid), 0);
      if (!goes) this.fade(1);
    }
    (this.ride as Ride | null)?.goTo(1);
  }

  /** The grid in its own order again, with the card that was in the middle where it was. */
  private async putBack(grid: Grid, left: { id: ItemID; y: number }): Promise<void> {
    // The page asks its list for the other order as it draws; then every row is here in it.
    await frame();
    await frame();
    await this.host.items()?.refresh();
    if (this.signal.aborted) return;
    grid.bringTo(grid.rows.indexOf(left.id), left.y);
    void this.back();
  }

  /** Into the grid at a thing: it comes there in this order, at this place. */
  async goIn(thing: number, byHand = false): Promise<void> {
    if (this.ride || this.goes) return;
    this.goes = true;
    this.want(null);
    await this.view?.landed(true);
    const there = await this.bring(thing);
    this.goes = false;
    if (!there || this.ride) return;
    this.point(-1);
    if (!byHand) this.turn(false);
    this.into = (this.rows[thing] as LayoutRow<ItemID>)[0];
    if (this.host.reducedMotion() || !this.setOut(thing, 0)) return this.fade(1);
    if (!byHand) (this.ride as Ride | null)?.goTo(1);
  }
  /** What was gone into, and whether the grid is being made ready for it. */
  private into: ItemID | null = null;
  private goes = false;

  /** Puts the grid under the wall in this order, with the thing where its tile is. */
  private async bring(thing: number): Promise<boolean> {
    const grid = this.host.grid();
    const row = this.rows[thing];
    if (!grid || !row || !this.view) return false;
    const items = this.host.items();
    if (items && items.query.sort !== WALL_SORTS[this.order]) {
      // At once where these are the same; else the page reads them, as it does for any other order.
      items.takeOrder(this.query);
      this.host.visit(this.order);
      this.visits = true;
    }
    // The grid takes the rows as it can: not while it is still loading.
    const { lit } = this;
    const second = this.rows.find(([id], i) => i > thing && (!lit || lit.has(id)))?.[0];
    await this.ordered((rows) => {
      const i = rows.indexOf(row[0]);
      return i >= 0 && (second === undefined || rows.indexOf(second) === i + 1);
    });
    if (this.signal.aborted || grid.rows.indexOf(row[0]) < 0) return false;
    grid.measureBox();
    const tile = this.view.rectOf(thing);
    grid.bringTo(grid.rows.indexOf(row[0]), tile.y + tile.h / 2 - grid.box.top);
    return true;
  }

  /** Waits until the grid's rows are as they should be, though not without end. */
  private async ordered(are: (rows: Grid["rows"]) => boolean): Promise<void> {
    const until = performance.now() + ORDER_MS;
    for (;;) {
      const grid = this.host.grid();
      if (!grid || are(grid.rows) || this.signal.aborted || performance.now() > until) return;
      await frame();
    }
  }

  /** The thing whose card is at a point of the window, or nearest to the middle of the page. */
  private cardAt(grid: Grid, at?: { x: number; y: number }): number {
    grid.measureBox();
    const to = at ?? {
      x: grid.box.left + grid.viewportW / 2,
      y: grid.box.top + grid.viewportH / 2,
    };
    let best = -1;
    let least = Number.POSITIVE_INFINITY;
    for (const i of grid.visible) {
      const r = grid.viewportRect(i);
      if (!r) continue;
      const away = Math.hypot(
        Math.max(r.x - to.x, to.x - r.x - r.w, 0),
        Math.max(r.y - to.y, to.y - r.y - r.h, 0),
      );
      if (away < least) [best, least] = [i, away];
    }
    const id = best < 0 ? undefined : grid.rows.idAt(best);
    const card = grid.viewportRect(best);
    if (id && card && !this.left) this.left = { id, y: card.y + card.h / 2 - grid.box.top };
    return this.rows.findIndex((row) => row[0] === id);
  }

  /** Stands at one end of the way, ready to go to the other. */
  private setOut(thing: number, from: End): boolean {
    const grid = this.host.grid();
    if (!grid || !this.view) return false;
    grid.measureBox();
    grid.covered = true;
    if (!this.view.setOut(thing, grid, from)) return false;
    this.show("zooming");
    this.ride = new Ride(
      from,
      (p) => {
        this.host.area.style.setProperty("--sq-wall-near", String(Math.max(0, p * 4 - 3)));
        this.view?.stand(p);
      },
      (end) => this.arrive(end),
    );
    this.anchor = thing;
    return true;
  }
  private anchor = -1;

  private arrive(end: End): void {
    this.ride = null;
    this.taken = null;
    if (end === 0) {
      const under = this.host.grid();
      if (under) under.covered = true;
      this.view?.arrive();
      this.show("everything");
      this.into = null;
      this.host.stands();
      void this.renew();
      return;
    }
    this.show(null);
    const grid = this.host.grid();
    if (grid) {
      grid.covered = false;
      // Not out of a field one may be typing in.
      if (isTextField(document.activeElement)) this.into = null;
      else if (this.into) grid.startAt(this.into);
      else grid.focus(true);
    }
    // Where it is opened from next is another place.
    [this.left, this.visits] = [null, false];
    this.view?.arrive();
    this.rest();
  }

  private rest(): void {
    if (this.view) this.view.asleep = true;
    if (this.asleep === null) this.asleep = setTimeout(() => this.end(), SLEEP_MS);
  }

  /** The way without motion: one shows in place of the other. */
  private fade(end: End): void {
    this.fadeIn(end === 0 ? this.host.canvas : this.host.area);
    this.arrive(end);
  }

  private fadeIn(shown: HTMLElement = this.host.canvas): void {
    shown.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" });
  }

  private show(what: "zooming" | "everything" | null): void {
    const { area } = this.host;
    if (what === null) delete area.dataset.wall;
    else area.dataset.wall = what;
  }

  // ---- a hand that pinches

  private get stands(): boolean {
    return this.host.area.dataset.wall === "everything";
  }

  /** How far apart the fingers are, against when they took it; null with no hand on it. */
  private hand: number | null = null;

  /** A pinch begins at a point of the window. It has hold of the zoom as soon as that is there. */
  async take(at: { x: number; y: number }): Promise<void> {
    this.hand = 1;
    this.last = 1;
    if (!(await this.wake())) return this.end();
    const from: End = this.stands ? 0 : 1;
    if (this.host.reducedMotion()) {
      // Nothing follows the fingers then: that they moved is enough.
      const { x, y } = this.host.room();
      if (from === 1) await this.open();
      else await this.goIn(this.under(at.x - x, at.y - y));
      return;
    }
    if (!this.ride) {
      const { x, y } = this.host.room();
      const grid = this.host.grid();
      if (from === 0) await this.goIn(this.under(at.x - x, at.y - y), true);
      else if (grid) this.setOut(this.cardAt(grid, at), 1);
    }
    const ride = this.ride as Ride | null;
    if (!ride) return from === 1 ? this.end() : undefined;
    const p = from === 0 || ride.p < 0.5 ? 0 : 1;
    this.taken = { p: ride.p, from: p };
    if (this.hand !== null) this.pinch(this.hand);
    // Let go before there was anything to hold: a pinch all the same.
    else this.release();
  }

  /** The fingers are `scale` times as far apart as when they took it. */
  pinch(scale: number): void {
    this.hand = scale;
    this.last = scale;
    const { ride, taken, view } = this;
    if (ride && taken && view) ride.follow(pinched(view.zoom, taken.p, scale));
  }
  private last = 1;

  release(): void {
    this.hand = null;
    const { ride, taken, view } = this;
    if (!ride || !taken || !view) return;
    const at = pinched(view.zoom, taken.p, this.last);
    const end = letGo(ride.moving ? at : ride.p, ride.speed, taken.from, this.last);
    this.taken = null;
    if (end === 0) this.into = null;
    this.turn(end === 0);
    ride.goTo(end);
  }

  // ---- what is pointed at

  private get wall() {
    return (this.view as WallView).wall as NonNullable<WallView["wall"]>;
  }

  /** The thing at a point of the wall, in its own points. */
  thingAt(x: number, y: number): number {
    // Nothing is under the pointer that flies past it.
    const thing = this.view?.wall && !this.view.isFlying ? wallAt(this.wall, x, y) : -1;
    if (this.view) this.view.near = { x, y };
    return this.isLit(thing) ? thing : -1;
  }

  move(way: WallMove): void {
    if (!this.view?.wall || this.ride || this.view.isFlying) return;
    const from = this.on?.thing ?? this.anchor;
    const to = this.lit
      ? litMove(this.wall, this.stops, from, way)
      : wallMove(this.wall, from, way);
    this.point(to, true);
  }

  /** The thing at a point of the wall, or under a search the nearest that it found. */
  private under(x: number, y: number): number {
    return this.lit ? litNear(this.wall, this.stops, x, y) : wallAt(this.wall, x, y);
  }

  private isLit(thing: number): boolean {
    const row = this.rows[thing];
    return row !== undefined && (!this.lit || this.lit.has(row[0]));
  }

  point(thing: number, byKey = false): void {
    const row = this.rows[thing];
    if (!row || !this.view?.wall || !this.isLit(thing)) {
      this.on = null;
      this.say();
      return;
    }
    const [id] = row;
    const { wall } = this;
    const place = this.placeOf(thing);
    this.on = { thing, id, tile: wallRect(wall, thing), item: undefined, byKey, place };
    this.records.request([id]);
    this.say();
  }

  private say(): void {
    const { on } = this;
    if (on) on.item = this.records.get(on.id);
    this.host.pointed(on && { ...on });
  }

  get pointedAt(): Pointed | null {
    return this.on;
  }

  // ---- all of it as a picture

  /**
   * Draws all that has a picture as one, about in the shape of the room it stands in. `tell` hears how
   * many are in it.
   */
  async keep(
    tell: (done: number, of: number) => void,
    signal: AbortSignal,
  ): Promise<{ picture: Blob; width: number; height: number }> {
    if (!(await this.ready) || !this.view || !this.things) throw new Error("nothing stands here");
    const { rows, things, host } = this;
    const { box: room } = this.wall;
    const looks = this.view.looks(FAINT);
    const { ground, radius } = host.look();
    const pictured = rows.flatMap((row, i) => (shapeOf(row) > 0 ? [i] : []));
    // The previews are chosen by the size things have in the picture, not by that in the window.
    const about = wholeSize(room);
    const side = Math.sqrt((about.width * about.height) / Math.max(1, pictured.length));
    const shown: number[] = [];
    const urls: string[] = [];
    for (let from = 0; from < pictured.length; from += ASK) {
      signal.throwIfAborted();
      const some = pictured.slice(from, from + ASK);
      const ids = some.map((i) => (rows[i] as LayoutRow<ItemID>)[0]);
      const items = new Map((await host.get(ids)).map((item) => [item.id, item]));
      some.forEach((i, k) => {
        const item = items.get(ids[k] as ItemID);
        const url = item && host.urlOf(item, side);
        if (!url) return;
        shown.push(i);
        urls.push(url);
      });
    }
    if (shown.length === 0) throw new Error("nothing here has a picture");
    const laid = layPicture(things, shown, room);
    const { width, height, scale } = wholeSize(laid.box);
    const ask = {
      width,
      height,
      ground,
      urls,
      rects: laid.rects.map((v) => v * scale),
      radius: cornerFor(laid.side, radius) * scale,
      colors: Uint8Array.from(shown.flatMap((i) => [...looks.colors.subarray(i * 4, i * 4 + 4)])),
      shows: Float32Array.from(shown, (i) => looks.shows[i] as number),
    };
    const picture = await keepWhole(ask, (done) => tell(done, shown.length), signal);
    return { picture, width, height };
  }

  // ---- the end

  private ended = false;
  /** It goes, at once if need be: the grid is the page again. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.over.abort();
    clearTimeout(this.still);
    if (this.asleep !== null) clearTimeout(this.asleep);
    this.ride?.stop();
    this.ride = null;
    this.show(null);
    this.host.area.style.removeProperty("--sq-wall-near");
    const grid = this.host.grid();
    if (grid) grid.covered = false;
    this.view?.dispose();
    this.view = null;
    this.records.dispose();
    for (const order of [...this.readings.keys()]) this.forget(order);
    this.host.times(null);
    this.host.pointed(null);
    this.turn(false);
    this.host.gone();
  }
}
