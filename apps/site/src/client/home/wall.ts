// All of the library at once, edge to edge: See Everything, laid out and drawn by the app's own code
// over the sample library's pictures. It waits as one line of color, a sliver for each picture. Looked
// at, the line comes apart into the wall, the pictures come over their colors, and once everything
// goes on to Likeness. Its switch is the visitor's at any time. With Reduce Motion the wall stands
// there finished; without WebGL, or a script, a still of it does.
import {
  type Box,
  byLikeness,
  byTime,
  cornerFor,
  layWall,
  type Rect,
  type Stretch,
  sheetsFor,
  timeNames,
  type Wall,
  WallDrawing,
  type WallThings,
  wallRect,
  wallThings,
  yearEnds,
} from "@squurl/app/wall";
import type { WallFacts } from "../../build/parts/facts.ts";
import { quiet, scene, wait } from "./scenes.ts";

type Order = "color" | "likeness" | "time";
type Row = Parameters<typeof wallThings>[0][number];
type Places = Float32Array<ArrayBuffer>;

const DAY = 86_400_000;
/** So far the wall goes on past the window's sides and foot, in points: it is cut and not framed. */
const PAST = 28;
/** A page taller than this many times its width shows its upper part: it would be a thread here. */
const TALLEST = 2;
/** The app's corner on a card, which small things have less of. */
const CORNER = 10;
/** Over the columns by time, for the months. */
const NAMES_HIGH = 32;
/** How high the line of colors is, and how far down: under the words, where it is seen first. */
const LINE = 5;
const LINE_AT = 92;
/** The line comes apart more slowly than an order goes over into another. */
const PACE = 0.72;
/** The pictures come over their colors from left to right in this time, in ms. */
const DEVELOP_MS = 620;
/** With so much of it in view it begins: one screen down from the top of the page. */
const SEEN = 0.38;
/** They are fetched once the wall is so many windows away. */
const NEAR = 1.2;

/** What the page knows of all the pictures at once. */
export interface Everything {
  /** Where the app has a picture in See Everything, by color, in a room of that size. */
  placeOf(file: string, room: Box): Rect | null;
}

/** The pictures and their orders, and how the app lays them out. */
function read(section: HTMLElement) {
  const facts = JSON.parse(section.dataset.wall ?? "") as WallFacts;
  const { pictures, starts, likeness, time } = facts;
  const rows: Record<Order, readonly number[]> = {
    color: pictures.map((_, i) => i),
    likeness,
    time,
  };
  /** The months the pictures were saved in, for whoever looks today. */
  function months(): Stretch[] {
    const out: Stretch[] = [];
    time.forEach((i, row) => {
      const at = new Date(Date.now() - (pictures[i]?.[3] ?? 0) * DAY);
      const last = out.at(-1)?.at;
      if (last?.getMonth() !== at.getMonth()) out.push({ row, at });
    });
    return out;
  }
  /** What the layout goes by in an order; `shapeOf` gives a picture's width over its height. */
  function thingsBy(order: Order, shapeOf: (i: number) => number): WallThings {
    const list = rows[order].map((i) => [i, shapeOf(i), 1, pictures[i]?.[2]] as unknown as Row);
    const shape = ([, w]: Row) => w;
    if (order === "likeness") return byLikeness(list, () => true, shape);
    if (order === "time") return byTime(list, yearEnds(months(), list.length), shape);
    return wallThings(list, Int32Array.from(starts), shape);
  }
  return { pictures, rows, months, thingsBy };
}

export function runWall(section: HTMLElement): Everything {
  const known = read(section);
  draw(section, known);
  return {
    placeOf(file, room) {
      const i = known.pictures.findIndex(([name]) => name === file);
      if (i < 0) return null;
      const things = known.thingsBy("color", (n) => known.pictures[n]?.[1] ?? 1);
      return wallRect(layWall(things, room), i);
    },
  };
}

function draw(section: HTMLElement, known: ReturnType<typeof read>): void {
  const { pictures, rows, months, thingsBy } = known;
  const field = section.querySelector(".all") as HTMLElement;
  const canvas = document.createElement("canvas");
  const drawing = WallDrawing.on(canvas);
  const still = () => {
    canvas.remove();
    section.dataset.still = "";
    field.insertAdjacentHTML("afterbegin", field.querySelector("noscript")?.textContent ?? "");
  };
  if (!drawing) {
    still();
    return;
  }
  canvas.addEventListener("webglcontextlost", still);
  canvas.setAttribute("aria-hidden", "true");
  field.prepend(canvas);

  const count = pictures.length;
  const names = section.querySelector(".months") as HTMLElement;
  const switches = [...section.querySelectorAll<HTMLButtonElement>("[data-order]")];

  // ---- where everything stands: `rects` by the pictures' own numbers, whatever the order

  const shapeOf = (i: number) => Math.max(1 / TALLEST, pictures[i]?.[1] ?? 1);
  let order: Order = "color";
  let room = { w: 1, h: 1 };
  let side = 1;
  let rects: Places = new Float32Array(count * 4);

  function lay(): void {
    const box = { w: field.clientWidth + 2 * PAST, h: field.clientHeight + PAST };
    if (box.w !== room.w || box.h !== room.h) {
      room = box;
      Object.assign(canvas.style, { width: `${box.w}px`, height: `${box.h}px` });
    }
    side = Math.sqrt((box.w * box.h) / count);
    const wall = layWall(thingsBy(order, shapeOf), box, order === "time" ? NAMES_HIGH : 0);
    rects = new Float32Array(count * 4);
    rows[order].forEach((i, row) => {
      rects.set(wall.rects.subarray(row * 4, row * 4 + 4), i * 4);
    });
    name(order === "time" ? wall : null);
  }

  function name(wall: Wall | null): void {
    names.replaceChildren();
    if (!wall) return;
    const span = (words: string, first: boolean) => {
      const el = document.createElement("span");
      el.textContent = words;
      el.toggleAttribute("data-first", first);
      names.append(el);
      return el;
    };
    const wide = (words: string, first: boolean) => {
      const el = span(words, first);
      const { width } = el.getBoundingClientRect();
      el.remove();
      return width;
    };
    // The first column begins outside the window.
    for (const { words, x, first } of timeNames(wall, { by: "month", stretches: months() }, wide))
      span(words, first).style.left = `${Math.max(x - PAST, 12)}px`;
  }

  // ---- the drawing

  const colors = Uint8Array.from(
    pictures.flatMap(([, , c]) => [c >> 16, (c >> 8) & 255, c & 255, 255]),
  );
  const cells = Float32Array.from({ length: count }, (_, i) => i);
  /** Finer than two pixels to a point nobody sees. */
  const density = () => Math.min(2, devicePixelRatio);
  let sheets = sheetsFor(count, 1, 1);
  let asked = false;
  const soon = () => {
    if (asked) return;
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      if (drawing.draw({ k: 1, dx: 0, dy: 0, shows: 1 }, room, density())) soon();
    });
  };

  /** Puts everything where it was just laid; the pictures that are there stay on. */
  function stand(): void {
    const wanted = sheetsFor(count, side * side, density());
    const same = wanted.cell === sheets.cell && wanted.side === sheets.side;
    if (!same) sheets = wanted;
    (drawing as WallDrawing).lay(
      { count, rects },
      colors,
      cells,
      sheets,
      cornerFor(side, CORNER),
      null,
      [],
    );
    if (!same && developed) bringAll();
    soon();
  }

  function fly(from: Places, inAir: boolean, pace?: number): Promise<void> {
    return new Promise((landed) => {
      (drawing as WallDrawing).fly(from, { rects, box: room }, inAir, landed, pace);
      soon();
    });
  }

  // ---- the pictures

  const images: (HTMLImageElement | undefined)[] = [];
  let developed = false;
  const cell = document.createElement("canvas");
  const bring = (i: number) => {
    const image = images[i];
    const at = cell.getContext("2d");
    if (!image || !at) return;
    if (cell.width !== sheets.cell) cell.width = cell.height = sheets.cell;
    const { naturalWidth: w, naturalHeight: h } = image;
    at.imageSmoothingQuality = "high";
    at.drawImage(image, 0, 0, w, Math.min(h, w / shapeOf(i)), 0, 0, cell.width, cell.height);
    (drawing as WallDrawing).bring([i], cell, [true]);
  };
  const bringAll = () => {
    for (const i of rows.color) bring(i);
  };

  let fetched: Promise<unknown> | undefined;
  /** All of them; one that cannot be had stays its color. */
  const fetchAll = () => {
    fetched ??= Promise.all(
      pictures.map(async ([file], i) => {
        const image = new Image();
        image.src = `/samples/small/${file}.webp`;
        await image.decode().catch(() => {});
        if (image.naturalWidth > 0) images[i] = image;
        // Late: the others are there already.
        if (developed) {
          bring(i);
          soon();
        }
      }),
    );
    return fetched;
  };

  /** From left to right, the pictures come over their colors. */
  async function develop(): Promise<void> {
    if (developed) return;
    const from = Float32Array.from(cells, (i) => (rects[i * 4] as number) / room.w);
    const waits = [...cells].sort((a, b) => (from[a] as number) - (from[b] as number));
    const t0 = performance.now();
    while (waits.length > 0) {
      const gone = quiet ? 1 : (performance.now() - t0) / DEVELOP_MS;
      while (waits.length > 0 && (from[waits[0] as number] as number) <= gone)
        bring(waits.shift() as number);
      soon();
      await new Promise(requestAnimationFrame);
    }
    developed = true;
  }

  // ---- the line, the wall and the switch

  /** A sliver for each picture, side by side. */
  const line = (): Places => {
    const wide = room.w / count;
    const from = new Float32Array(count * 4);
    // Each a little over the next, or the ground shines through between them.
    for (let i = 0; i < count; i++) from.set([i * wide, LINE_AT, wide + 0.5, LINE], i * 4);
    return from;
  };

  /** How far it is: a line, on its way or there. */
  let whole = false;
  async function assemble(): Promise<void> {
    if (whole) return;
    whole = true;
    section.dataset.whole = "";
    lay();
    stand();
    if (!quiet) await fly(line(), false, PACE);
    await Promise.race([fetchAll(), wait(2500)]);
    await develop();
  }

  async function turnTo(next: Order): Promise<void> {
    for (const b of switches) {
      const on = b.dataset.order === next;
      b.setAttribute("aria-pressed", String(on));
      // What the app's own rules go by.
      b.toggleAttribute("data-pressed", on);
    }
    if (next === order) return;
    order = next;
    canvas.dataset.order = next;
    if (!whole) return assemble();
    const air = (drawing as WallDrawing).inTheAir;
    const from = Float32Array.from(air ?? rects);
    lay();
    (drawing as WallDrawing).land();
    stand();
    if (!quiet) return fly(from, air !== null);
    canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
  }

  const begin = () => {
    lay();
    if (whole) return stand();
    // The line itself: what stands there before the wall does.
    rects = line();
    stand();
  };
  canvas.dataset.order = order;
  begin();
  addEventListener("resize", begin, { passive: true });

  let taken = false;
  switches.forEach((button, at) => {
    button.addEventListener("click", () => {
      taken = true;
      void turnTo(button.dataset.order as Order);
    });
    // One stop for the keyboard, as in the app: the arrows go from one to the next.
    button.addEventListener("keydown", (e) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      const next = by && switches[(at + by + switches.length) % switches.length];
      if (!next) return;
      e.preventDefault();
      for (const b of switches) b.tabIndex = b === next ? 0 : -1;
      next.focus();
    });
  });

  const near = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      void fetchAll();
      if (quiet) void assemble();
    },
    { rootMargin: `${NEAR * 100}% 0px` },
  );
  near.observe(field);

  scene(
    field,
    async ({ pause }) => {
      if (!whole) {
        await pause(250);
        if (!whole) await assemble();
      }
      if (taken || order !== "color") return;
      await pause(2600);
      if (!taken) await turnTo("likeness");
    },
    { seen: SEEN },
  );
}
