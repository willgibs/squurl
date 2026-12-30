// A row of the wall's small pictures, read and laid side by side. It runs in a worker (cells.worker.ts),
// for reading thousands of pictures would hold the page, or in the page where there is no worker.
import { tileOf } from "@squurl/data";
import { wholeOn } from "../grid/tile.ts";
import { shownPart } from "./sheets.ts";
import { drawWords, type TileWords } from "./words.ts";

export interface RowAsk {
  /** Undefined for a thing without a picture, or one that is not to be read here. */
  urls: readonly (string | undefined)[];
  /** One address for all of them in place of theirs (`HostServices.smallPictures`), and the shape of
      each picture, as width over height; 0 where nobody knows it, and its own picture has to say. */
  small?: { url: string; side: number; shapes: readonly number[] };
  /** The shape each is shown in, as width over height: a picture fills its cell, which the wall draws in that shape. */
  aspects: readonly number[];
  /** The color each stands on, 0xRRGGBB: a logo on nothing is seen on it, as on its card. */
  grounds: readonly number[];
  /** A cell's side in pixels. */
  cell: number;
  /** What is said in the place of a picture, and how high each thing stands on the wall, in points. */
  words?: readonly (TileWords | null)[];
  heights?: readonly number[];
}

export interface CellRow {
  picture: ImageBitmap;
  /** Which of the things have something to show: a picture, or words in its place. */
  there: readonly boolean[];
  /** Which of those have words; absent where none has. */
  worded?: readonly boolean[];
}

/** A picture by its address; null for one that is not there. */
export async function readPicture(url: string | undefined): Promise<ImageBitmap | null> {
  if (!url) return null;
  try {
    const answer = await fetch(url);
    return answer.ok ? await createImageBitmap(await answer.blob()) : null;
  } catch {
    // One that cannot be read keeps its color.
    return null;
  }
}

/**
 * Draws a thing in its place, `aspect` being the shape it is seen in: its color, and its picture over
 * that. A logo stands whole on its tile, as on its card; every other picture fills the place, and a
 * page shows its top.
 */
export function drawThing(
  at: OffscreenCanvasRenderingContext2D,
  picture: ImageBitmap | null,
  color: number,
  { x, y, w, h }: { x: number; y: number; w: number; h: number },
  aspect: number,
): void {
  at.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  at.fillRect(x, y, w, h);
  if (!picture) return;
  const own = { w: picture.width, h: picture.height };
  if (tileOf(color)) {
    const p = wholeOn(own, aspect);
    at.drawImage(picture, x + p.x * w, y + p.y * h, p.w * w, p.h * h);
  } else {
    const p = shownPart(own, aspect, own.h > own.w * 2);
    at.drawImage(picture, p.x, p.y, p.w, p.h, x, y, w, h);
  }
}

/** What the address of many small pictures answers: which are there, and all of them on one canvas, one
    under the other. */
async function readSmall({ url, side, shapes }: NonNullable<RowAsk["small"]>) {
  const count = shapes.length;
  const answer = await fetch(url);
  const bytes = answer.ok ? await answer.arrayBuffer() : new ArrayBuffer(0);
  if (bytes.byteLength !== count * (1 + side * side * 4)) throw new Error("no small pictures");
  const there = Array.from(
    new Uint8Array(bytes, 0, count),
    (one, i) => one === 1 && (shapes[i] as number) > 0,
  );
  const pixels = new Uint8ClampedArray(bytes.slice(count));
  // The fourth byte of each pixel says nothing.
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const canvas = new OffscreenCanvas(side, side * count);
  canvas.getContext("2d")?.putImageData(new ImageData(pixels, side, side * count), 0, 0);
  return { canvas, there };
}

async function laySmall({ small, aspects, cell }: RowAsk): Promise<CellRow> {
  if (!small) throw new Error("no small pictures");
  const { side, shapes } = small;
  const { canvas: all, there } = await readSmall(small);
  const canvas = new OffscreenCanvas(aspects.length * cell, cell);
  const at = canvas.getContext("2d");
  if (!at) throw new Error("no canvas to lay pictures out on");
  at.imageSmoothingQuality = "high";
  there.forEach((is, i) => {
    if (!is) return;
    const shape = shapes[i] as number;
    const p = shownPart({ w: shape, h: 1 }, aspects[i] as number, shape < 0.5);
    const wide = side / shape;
    at.drawImage(
      all,
      p.x * wide,
      (i + p.y) * side,
      p.w * wide,
      p.h * side,
      i * cell,
      0,
      cell,
      cell,
    );
  });
  return { picture: canvas.transferToImageBitmap(), there };
}

export async function layRow(ask: RowAsk): Promise<CellRow> {
  if (ask.small) return laySmall(ask);
  const { urls, aspects, grounds, cell, words, heights } = ask;
  const pictures = await Promise.all(urls.map(readPicture));
  const canvas = new OffscreenCanvas(urls.length * cell, cell);
  const at = canvas.getContext("2d");
  if (!at) throw new Error("no canvas to lay pictures out on");
  at.imageSmoothingQuality = "high";
  const says = pictures.map((picture, i) => (picture ? null : (words?.[i] ?? null)));
  says.forEach((tile, i) => {
    if (!tile) return;
    // A cell is square and is drawn in the thing's shape: the type is set in that, so it comes out true.
    const h = heights?.[i] ?? cell;
    const w = h * (aspects[i] as number);
    at.save();
    at.beginPath();
    at.rect(i * cell, 0, cell, cell);
    at.clip();
    at.translate(i * cell, 0);
    at.scale(cell / w, cell / h);
    drawWords(at, tile, w, h);
    at.restore();
  });
  pictures.forEach((picture, i) => {
    if (!picture) return;
    const place = { x: i * cell, y: 0, w: cell, h: cell };
    drawThing(at, picture, grounds[i] as number, place, aspects[i] as number);
    picture.close();
  });
  const worded = says.map((tile) => tile !== null);
  return {
    picture: canvas.transferToImageBitmap(),
    there: pictures.map((p, i) => p !== null || (worded[i] as boolean)),
    ...(worded.includes(true) ? { worded } : {}),
  };
}
