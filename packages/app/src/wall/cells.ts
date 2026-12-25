// A row of the wall's small pictures, read and laid side by side. It runs in a worker (cells.worker.ts),
// for reading thousands of pictures would hold the page, or in the page where there is no worker.
import { shownPart } from "./sheets.ts";

export interface RowAsk {
  /** Undefined for a thing without a picture. */
  urls: readonly (string | undefined)[];
  /** The shape each is shown in, as width over height: a picture fills its cell, which the wall draws in that shape. */
  aspects: readonly number[];
  /** The color each stands on, 0xRRGGBB: a logo on nothing is seen on it, as on its card. */
  grounds: readonly number[];
  /** A cell's side in pixels. */
  cell: number;
}

export interface CellRow {
  picture: ImageBitmap;
  /** Which of the things have a picture. */
  there: readonly boolean[];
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

export async function layRow({ urls, aspects, grounds, cell }: RowAsk): Promise<CellRow> {
  const pictures = await Promise.all(urls.map(readPicture));
  const canvas = new OffscreenCanvas(urls.length * cell, cell);
  const at = canvas.getContext("2d");
  if (!at) throw new Error("no canvas to lay pictures out on");
  at.imageSmoothingQuality = "high";
  pictures.forEach((picture, i) => {
    if (!picture) return;
    at.fillStyle = `#${(grounds[i] as number).toString(16).padStart(6, "0")}`;
    at.fillRect(i * cell, 0, cell, cell);
    // A page's card shows its top, and so does its tile.
    const page = picture.height > picture.width * 2;
    const p = shownPart({ w: picture.width, h: picture.height }, aspects[i] as number, page);
    at.drawImage(picture, p.x, p.y, p.w, p.h, i * cell, 0, cell, cell);
    picture.close();
  });
  return { picture: canvas.transferToImageBitmap(), there: pictures.map((p) => p !== null) };
}
