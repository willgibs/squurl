// Everything as one large picture ("Keep as Picture"), as it stands in the window and nothing around
// it. Drawn from the items' own previews at the size it has there, not from the wall's small ones. It
// runs in a worker (whole.worker.ts), or in the page where there is none.
import { readPicture } from "./cells.ts";
import { shownPart } from "./sheets.ts";

export interface WholeAsk {
  /** In pixels. */
  width: number;
  height: number;
  /** What the gaps show, as a color of CSS. */
  ground: string;
  /** x, y, w, h of each thing, and its corner. */
  rects: Float32Array;
  radius: number;
  /** Red, green, blue and 255 of each. */
  colors: Uint8Array;
  /** Undefined for a thing without a picture. */
  urls: readonly (string | undefined)[];
  /** How much of each shows, 0 to 1: less for what a search has not found. */
  shows: Float32Array;
}

/** So many pictures are read at once; more would only lie in memory. */
const AT_ONCE = 64;
/** What the host takes, and how good the picture is until it fits. */
export const WHOLE_BYTES = 20 * 1024 * 1024;
const QUALITIES = [0.92, 0.8, 0.6];

/** The size of the picture: as wide as asked, unless a side or the whole would be past what is taken. */
export function wholeSize(
  box: { w: number; h: number },
  wide = 4096,
  most = { side: 8192, pixels: 32 * 1024 * 1024 },
): { width: number; height: number; scale: number } {
  const scale = Math.min(
    wide / box.w,
    most.side / Math.max(box.w, box.h),
    Math.sqrt(most.pixels / (box.w * box.h)),
  );
  // Whole pixels, of which the sum may miss the last by a hair.
  const whole = (v: number) => Math.max(1, Math.floor(v + 1e-6));
  return { width: whole(box.w * scale), height: whole(box.h * scale), scale };
}

export async function drawWhole(
  ask: WholeAsk,
  tell: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { width, height, rects, urls, colors, shows, radius } = ask;
  const canvas = new OffscreenCanvas(width, height);
  const at = canvas.getContext("2d", { alpha: false });
  if (!at) throw new Error("no canvas to draw on");
  at.imageSmoothingQuality = "high";
  at.fillStyle = ask.ground;
  at.fillRect(0, 0, width, height);
  for (let from = 0; from < urls.length; from += AT_ONCE) {
    const pictures = await Promise.all(urls.slice(from, from + AT_ONCE).map(readPicture));
    if (signal?.aborted) {
      for (const picture of pictures) picture?.close();
      throw signal.reason;
    }
    pictures.forEach((picture, k) => {
      const i = from + k;
      const [x, y, w, h] = rects.subarray(i * 4, i * 4 + 4) as unknown as number[] as [
        number,
        number,
        number,
        number,
      ];
      at.save();
      at.globalAlpha = shows[i] as number;
      if (radius > 0.5) {
        at.beginPath();
        at.roundRect(x, y, w, h, radius);
        at.clip();
      }
      at.fillStyle = `rgb(${colors[i * 4]} ${colors[i * 4 + 1]} ${colors[i * 4 + 2]})`;
      at.fillRect(x, y, w, h);
      if (picture) {
        const page = picture.height > picture.width * 2;
        const p = shownPart({ w: picture.width, h: picture.height }, w / h, page);
        at.drawImage(picture, p.x, p.y, p.w, p.h, x, y, w, h);
        picture.close();
      }
      at.restore();
    });
    tell(Math.min(urls.length, from + AT_ONCE));
  }
  let blob: Blob | null = null;
  for (const quality of QUALITIES) {
    blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (blob.size <= WHOLE_BYTES) break;
  }
  return blob as Blob;
}
