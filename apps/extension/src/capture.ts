// "Capture Visible Page": a picture of what the tab shows, taken by the browser
// (`chrome.tabs.captureVisibleTab`, allowed by the `activeTab` grant the popup's opening gives).
// And the drawing it shares with the picture of a saved page (page-picture.ts).
// The bytes go only to the native host; the popup shows a small copy made here, never fetched.
import type { Picture } from "./request.ts";

/** The contract's limit on a data input's base64 (`items.add`, "Keep it under about 20 MB"). */
export const MAX_BASE64 = 28_000_000;
/** The JPEG quality used when the PNG is over the limit (decided 8 December). */
export const JPEG_QUALITY = 92;

/** Takes the picture: resolves with a `data:` URL, or rejects when the browser refuses. */
export type CaptureFn = (options: { format: "png" | "jpeg"; quality?: number }) => Promise<string>;

export type Taken = { ok: true; picture: Picture } | { ok: false; reason: "refused" | "too_large" };

/** The bytes of a `data:<mime>;base64,` URL of the given type, or undefined. */
export function fromDataUrl(url: unknown, mime: Picture["mime"]): string | undefined {
  const prefix = `data:${mime};base64,`;
  if (typeof url !== "string" || !url.startsWith(prefix)) return undefined;
  const base64 = url.slice(prefix.length);
  return base64.length > 0 ? base64 : undefined;
}

/** A PNG; a JPEG when the PNG is over the limit; "too_large" when that is over too. */
export async function takePicture(capture: CaptureFn): Promise<Taken> {
  let png: string | undefined;
  try {
    png = fromDataUrl(await capture({ format: "png" }), "image/png");
  } catch {
    return { ok: false, reason: "refused" };
  }
  if (png === undefined) return { ok: false, reason: "refused" };
  if (png.length <= MAX_BASE64) return { ok: true, picture: { mime: "image/png", base64: png } };
  let jpeg: string | undefined;
  try {
    jpeg = fromDataUrl(await capture({ format: "jpeg", quality: JPEG_QUALITY }), "image/jpeg");
  } catch {
    return { ok: false, reason: "refused" };
  }
  if (jpeg === undefined) return { ok: false, reason: "refused" };
  if (jpeg.length > MAX_BASE64) return { ok: false, reason: "too_large" };
  return { ok: true, picture: { mime: "image/jpeg", base64: jpeg } };
}

/** The small picture the popup shows, at most this many pixels on its longer side. */
export const THUMB_SIDE = 96;
/** Longest small picture kept in session storage, as a `data:` URL. */
export const THUMB_MAX = 64_000;

/** The picture's pixels, from the bytes the extension holds (no request). Rejects when it cannot. */
export async function decode(picture: Picture): Promise<ImageBitmap> {
  const bytes = Uint8Array.from(atob(picture.base64), (c) => c.charCodeAt(0));
  return createImageBitmap(new Blob([bytes], { type: picture.mime }));
}

/** Drawn as a JPEG, its longer side at most `side`; never larger than it is. */
export async function drawJpeg(
  bitmap: ImageBitmap,
  side: number,
  quality: number,
): Promise<Blob | undefined> {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext("2d");
  if (g === null) return undefined;
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, w, h);
  return canvas.convertToBlob({ type: "image/jpeg", quality });
}

export async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  // In pieces: a call takes only so many arguments.
  for (let at = 0; at < bytes.length; at += 8192) {
    text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return btoa(text);
}

/**
 * A small JPEG of the picture as a `data:` URL, made in the worker. Undefined when the browser
 * cannot make one; the popup then shows the glyph.
 */
export async function makeThumb(picture: Picture): Promise<string | undefined> {
  try {
    const bitmap = await decode(picture);
    const blob = await drawJpeg(bitmap, THUMB_SIDE, 0.85);
    bitmap.close();
    if (blob === undefined) return undefined;
    const url = `data:image/jpeg;base64,${await base64Of(blob)}`;
    return url.length <= THUMB_MAX ? url : undefined;
  } catch {
    return undefined;
  }
}

/** A small picture as read back from storage: a JPEG `data:` URL within the limit, else none. */
export function validThumb(raw: unknown): string | undefined {
  return typeof raw === "string" &&
    raw.length <= THUMB_MAX &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(raw)
    ? raw
    : undefined;
}
