// The picture a saved page comes with: what its tab shows, taken by the browser at the moment of the
// save and made small here before it is sent. It is an extra: whatever goes wrong with it, the page
// is saved without it.
import { base64Of, type CaptureFn, decode, drawJpeg, fromDataUrl } from "./capture.ts";
import type { Picture } from "./request.ts";

/** What it may weigh. As base64 it then also fits the `entry.json` of a host that knows no picture. */
export const PAGE_PICTURE_BYTES = 512 * 1024;
/** Its longer side, in pixels: the second only where the first weighs too much at any quality. */
export const PAGE_PICTURE_SIDES = [2048, 1536] as const;
export const PAGE_PICTURE_QUALITIES = [0.85, 0.7, 0.5] as const;
/** What the browser is asked for: made small and written again, more than this shows nowhere. */
const TAKEN_QUALITY = 95;
/** A save waits this long for its picture and then goes without it. */
export const PAGE_PICTURE_MS = 5_000;

/** How one page's picture is taken. */
export interface PageCamera {
  capture: CaptureFn;
  /** The address the page's own tab shows, or undefined when another tab is in front by now. */
  shown(): Promise<string | undefined>;
}

/** The first of the sizes and qualities that is light enough, or undefined when none is. */
export async function lightest(
  draw: (side: number, quality: number) => Promise<Blob | undefined>,
): Promise<Blob | undefined> {
  for (const side of PAGE_PICTURE_SIDES) {
    for (const quality of PAGE_PICTURE_QUALITIES) {
      const blob = await draw(side, quality);
      if (blob === undefined || blob.size === 0) return undefined;
      if (blob.size <= PAGE_PICTURE_BYTES) return blob;
    }
  }
  return undefined;
}

async function shrink(taken: Picture): Promise<Picture | undefined> {
  const bitmap = await decode(taken);
  try {
    const blob = await lightest((side, quality) => drawJpeg(bitmap, side, quality));
    return blob && { mime: "image/jpeg", base64: await base64Of(blob) };
  } finally {
    bitmap.close();
  }
}

/**
 * The picture of the page at `address`, or undefined. The tab must show that address before the
 * picture is taken and still after it, so a quick switch to another tab, or a page that moved on,
 * never puts one page's picture on another's link. Never rejects.
 */
export async function pagePicture(
  address: string | undefined,
  { capture, shown }: PageCamera,
  small: (taken: Picture) => Promise<Picture | undefined> = shrink,
  timeoutMs: number = PAGE_PICTURE_MS,
): Promise<Picture | undefined> {
  if (address === undefined) return undefined;
  const take = async () => {
    if ((await shown()) !== address) return undefined;
    const url = await capture({ format: "jpeg", quality: TAKEN_QUALITY });
    const base64 = fromDataUrl(url, "image/jpeg");
    if (base64 === undefined || (await shown()) !== address) return undefined;
    return small({ mime: "image/jpeg", base64 });
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => {
    timer = setTimeout(() => done(undefined), timeoutMs);
  });
  return Promise.race([take().catch(() => undefined), late]).finally(() => clearTimeout(timer));
}
