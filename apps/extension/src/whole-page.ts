// "Capture Whole Page": the page is brought up one window's height at a time, the browser takes a
// picture of each, and they are joined into one. What runs in the page is in-page.ts; this is the
// worker's side, independent of Chrome.
import { base64Of, drawJpeg, JPEG_QUALITY, MAX_BASE64, THUMB_MAX, THUMB_SIDE } from "./capture.ts";
import { READS, STEP } from "./in-page.ts";
import type { Picture } from "./request.ts";

/**
 * How large a picture may be. A canvas can hold 2^28 pixels and 65,535 on a side, but it takes four
 * bytes for each, and a JPEG taller than 65,500 comes out empty.
 */
export const MAX_PIXELS = 100_000_000;
export const MAX_SIDE = 65_000;
/** The bytes that fit the contract's limit on base64. */
export const MAX_BYTES = (MAX_BASE64 / 4) * 3;
/** A page that grows while it is read is followed this many windows down. */
export const GROWING_SCREENS = 20;
/** Rows of a strip that the next one covers again, so that no edge of one is ever seen. */
const OVERLAP = 16;
/** Chrome takes two pictures a second, refused ones included. */
export const BETWEEN_PICTURES_MS = 520;
/** How long one strip is tried for while the page keeps moving, as when a person scrolls it. */
const MOVING_MS = 10_000;
/** Below this, a PNG of it all weighs little enough to keep every edge as it is. */
const PNG_BYTES = 10_000_000;
/** Else a JPEG, first at the only quality at which the browser keeps the color of every pixel: at
 * any other, small type in a color goes dark and has a halo. */
const JPEG_QUALITIES = [1, JPEG_QUALITY / 100];

export type WholeFailure =
  | "capture_refused" // the browser gave no picture, or let nothing run there (the Web Store)
  | "capture_too_large"
  | "page_left" // another tab, another page or none before the end
  | "page_moved"; // it never stood still for a picture

export class Ended extends Error {
  constructor(readonly why: WholeFailure | "stopped") {
    super(why);
  }
}

/** What reading a page needs of the browser. */
export interface PageReader {
  /** One step of `inPage`; rejects when nothing may run in the tab. */
  run(step: number, at: number): Promise<number[]>;
  /** A PNG of what the window shows. */
  capture(): Promise<Blob>;
  /** Whether the tab is still the one its window shows. */
  inFront(): Promise<boolean>;
  progress(done: number, of: number, first: Blob, box: Box): void;
  signal: AbortSignal;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

/** The part of the window that is read, in the page's own points. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  windowWidth: number;
  windowHeight: number;
  /** Pixels to the point, as the page says it. */
  density: number;
}

export interface Strip {
  /** Where its first row stands in the content, in points. */
  at: number;
  picture: Blob;
}

/** What the panel says about a picture beyond that it was taken. */
export interface Extent {
  /** Windows' heights that were kept, where the page goes on below them. */
  screens?: number;
  /** One part of the page that scrolls by itself, or only what the window showed. */
  only?: "part" | "window";
  /** The page goes on to the right of the window. */
  wide?: true;
}

export interface Read {
  box: Box;
  strips: Strip[];
  /** Where the picture ends, in points. */
  end: number;
  extent: Extent;
}

/** How far down a page of this width can be kept at one pixel to the point (or its own less). */
export function deepest({ width, density }: Pick<Box, "width" | "density">): number {
  const least = Math.min(1, density);
  return Math.min(MAX_PIXELS / (width * least * least), MAX_SIDE / least);
}

/** Reads the tab's page from top to bottom. Rejects with `Ended`; the page is put back in every case. */
export async function readPage(reader: PageReader): Promise<Read> {
  const {
    signal,
    now = Date.now,
    wait = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = reader;
  const check = async () => {
    if (signal.aborted) throw new Ended("stopped");
    if (!(await reader.inFront())) throw new Ended("page_left");
  };
  const run = async (step: number, at: number, numbers: number) => {
    let answer: number[];
    try {
      answer = await reader.run(step, at);
    } catch {
      await check();
      throw new Ended(step === STEP.begin ? "capture_refused" : "page_left");
    }
    if (answer.length !== numbers) throw new Ended("page_left");
    return answer;
  };
  let last = Number.NEGATIVE_INFINITY;
  const turn = () => wait(Math.max(0, last + BETWEEN_PICTURES_MS - now()));
  const capture = async () => {
    for (let tries = 0; ; tries += 1) {
      await turn();
      await check();
      last = now();
      try {
        return await reader.capture();
      } catch {
        // Refused for being the third in a second, or for good.
        await check();
        if (tries === 2) throw new Ended("capture_refused");
      }
    }
  };

  await check();
  const [what, left, top, width, height, windowWidth, windowHeight, density, tall, wide] =
    (await run(STEP.begin, 0, 10)) as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
  try {
    if (!(width > 0 && height > 0 && windowWidth > 0 && windowHeight > 0 && density > 0)) {
      throw new Ended("capture_refused");
    }
    const box: Box = { left, top, width, height, windowWidth, windowHeight, density };
    const extent: Extent = {};
    if (what === READS.part) extent.only = "part";
    if (what === READS.window) extent.only = "window";
    if (wide === 1 && what !== READS.window) extent.wide = true;
    const step = height - OVERLAP / density;
    if (step <= 0) throw new Ended("capture_refused");
    const most = deepest(box);
    const strips: Strip[] = [];
    let limit = most;
    let next = 0;
    for (;;) {
      let at = 0;
      let end = height;
      let done = true;
      let picture: Blob | undefined;
      const began = now();
      while (picture === undefined) {
        if (now() - began > MOVING_MS) throw new Ended("page_moved");
        await check();
        const stands = await run(STEP.go, next, 3);
        [at, end, done] = [stands[0] as number, stands[1] as number, stands[2] === 1];
        // It can stand higher than asked for only at its end; elsewhere something moved it.
        const placed = Math.abs(at - next) <= 1 || (done && at < next);
        // The wait comes before the last look, so that a scroll has little time to come between.
        await turn();
        if (!placed || (await run(STEP.stands, at, 1))[0] !== 1) {
          await wait(50);
          continue;
        }
        const taken = await capture();
        if ((await run(STEP.taken, at, 1))[0] === 1) picture = taken;
      }
      await check();
      strips.push({ at, picture });
      // A page that grows is followed so far and no further, but never less than it was at first.
      if (end > tall + height / 2) {
        limit = Math.min(most, Math.max(tall, GROWING_SCREENS * height));
      }
      const upTo = Math.min(end, limit);
      const all = Math.max(strips.length, Math.ceil((upTo - height) / step - 0.01) + 1);
      reader.progress(strips.length, all, (strips[0] as Strip).picture, box);
      if (what === READS.window) return { box, strips, end: height, extent };
      if (done || at + height >= limit) {
        // At its end a page stands a part of a point above it.
        const reached = Math.min(done ? Math.max(end, at + height) : at + height, limit);
        if (!done || end - reached > 1) extent.screens = Math.max(1, Math.floor(reached / height));
        return { box, strips, end: reached, extent };
      }
      next = at + step;
    }
  } finally {
    await reader.run(STEP.end, 0).catch(() => undefined);
  }
}

/** How sharp the picture can be: pixels to the point, stepped down only as far as one. */
export function sharpness(width: number, height: number, density: number): number {
  const fits = Math.min(Math.sqrt(MAX_PIXELS / (width * height)), MAX_SIDE / height);
  return Math.min(density, Math.max(fits, Math.min(1, density)));
}

/** The pixels to the point of a strip as it really is: some windows are drawn at another density. */
function densityOf(bitmap: ImageBitmap, box: Box): number {
  const real = bitmap.width / box.windowWidth;
  // The page's own number is the finer one; the window's width is rounded.
  return Math.abs(real / box.density - 1) < 0.01 ? box.density : real;
}

/** The strips drawn under each other at `sharp` pixels to the point, at most `rows` pixels tall. */
async function draw(read: Read, sharp: number, rows: number): Promise<OffscreenCanvas> {
  const { box, strips } = read;
  let canvas: OffscreenCanvas | undefined;
  for (const [i, strip] of strips.entries()) {
    const bitmap = await createImageBitmap(strip.picture);
    const density = densityOf(bitmap, box);
    const by = sharp / density;
    // Whole pixels of the strip: its box, and its place under the ones before.
    const left = Math.round(box.left * density);
    const top = Math.round(box.top * density);
    // The page rounds its own width and height, the picture has them to the pixel.
    const across = box.left === 0 && box.width === box.windowWidth;
    const wide = across
      ? bitmap.width
      : Math.min(Math.floor(box.width * density + 0.01), bitmap.width - left);
    const fills = box.top === 0 && box.height === box.windowHeight;
    const tall = fills
      ? bitmap.height
      : Math.min(Math.floor(box.height * density), bitmap.height - top);
    const at = Math.round(strip.at * density);
    if (canvas === undefined) {
      const last = Math.round((strips.at(-1) as Strip).at * density) + tall;
      const height = Math.max(1, Math.min(rows, Math.floor(last * by + 0.01)));
      canvas = new OffscreenCanvas(Math.max(1, Math.round(wide * by)), height);
    }
    const g = canvas.getContext("2d");
    if (g === null) throw new Ended("capture_too_large");
    g.imageSmoothingEnabled = by !== 1;
    g.imageSmoothingQuality = "high";
    // From a few rows into the strip, so that the row above its edge is never made up.
    const from = i === 0 ? 0 : Math.round((at + OVERLAP / 2) * by);
    g.save();
    g.beginPath();
    g.rect(0, from, canvas.width, Math.round((at + tall) * by) - from);
    g.clip();
    g.drawImage(bitmap, left, top, wide, tall, 0, at * by, wide * by, tall * by);
    g.restore();
    bitmap.close();
  }
  if (canvas === undefined) throw new Ended("capture_refused");
  return canvas;
}

/** One picture of what was read: as sharp as the limits allow, and cut off only below one pixel to
 * the point. A page that is light as a PNG stays one, so that small type keeps its edges. */
export async function join(read: Read): Promise<{ picture: Picture; extent: Extent }> {
  const { box, strips } = read;
  const extent = { ...read.extent };
  const least = Math.min(1, box.density);
  let end = read.end;
  let sharp = sharpness(box.width, end, box.density);
  const weight = strips.reduce((sum, strip) => sum + strip.picture.size, 0);
  for (let turn = 0; turn < 12; turn += 1) {
    // Uncut, it ends where the last strip does: the page gives its own height only rounded.
    const cut = extent.screens !== undefined;
    const rows = cut ? Math.min(MAX_SIDE, Math.max(1, Math.round(end * sharp))) : MAX_SIDE;
    const canvas = await draw({ ...read, end }, sharp, rows);
    const types: [Picture["mime"], number?][] = JPEG_QUALITIES.map((q) => ["image/jpeg", q]);
    if (weight * (sharp / box.density) ** 2 <= PNG_BYTES) types.unshift(["image/png"]);
    for (const [type, quality] of types) {
      const blob = await canvas.convertToBlob({ type, ...(quality !== undefined && { quality }) });
      if (blob.size > 0 && blob.size <= MAX_BYTES && blob.type === type) {
        return { picture: { mime: type, base64: await base64Of(blob) }, extent };
      }
    }
    if (sharp > least) sharp = Math.max(least, sharp * 0.8);
    else {
      end *= 0.8;
      extent.screens = Math.max(1, Math.floor(end / box.height));
    }
  }
  throw new Ended("capture_too_large");
}

/** The top of what was read, cut to a square, as a small JPEG `data:` URL for the panel. */
export async function topThumb(first: Blob, box: Box): Promise<string | undefined> {
  try {
    const whole = await createImageBitmap(first);
    const density = whole.width / box.windowWidth;
    const side = Math.floor(Math.min(box.width, box.height) * density);
    const middle = Math.floor((box.width * density - side) / 2 + box.left * density);
    const square = await createImageBitmap(
      whole,
      middle,
      Math.round(box.top * density),
      side,
      side,
    );
    whole.close();
    const blob = await drawJpeg(square, THUMB_SIDE, 0.85);
    square.close();
    if (blob === undefined) return undefined;
    const url = `data:image/jpeg;base64,${await base64Of(blob)}`;
    return url.length <= THUMB_MAX ? url : undefined;
  } catch {
    return undefined;
  }
}
