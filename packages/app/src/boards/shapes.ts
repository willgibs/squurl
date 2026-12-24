// The shapes of files before they are saved, read by the browser, so that each has its right place
// on a board at once.
import type { IngestFile } from "@squurl/data";

export interface Shape {
  width: number;
  height: number;
}

/** Of a shape nobody knows yet. */
export const UNKNOWN: Shape = { width: 0, height: 0 };
/** More files than this are not looked at: their places take their shapes as they are saved. */
const MOST = 60;
/** A file that has not said its size by then keeps a place of the usual shape until it is saved. */
const WAIT_MS = 500;

/** The shape of each file, in order; `UNKNOWN` for one the browser cannot read in time. */
export function shapesOf(files: readonly IngestFile[]): Promise<Shape[]> {
  if (files.length > MOST) return Promise.resolve(files.map(() => UNKNOWN));
  return Promise.all(files.map((f) => (f instanceof Blob ? shapeOf(f) : UNKNOWN)));
}

function shapeOf(file: Blob): Promise<Shape> {
  const video = file.type.startsWith("video/");
  // An SVG is a program for a drawing: the window never runs one, not to measure it either. Its place
  // takes its shape once the core has drawn it.
  if ((!video && !file.type.startsWith("image/")) || file.type.startsWith("image/svg"))
    return Promise.resolve(UNKNOWN);
  const url = URL.createObjectURL(file);
  return new Promise<Shape>((done) => {
    const late = setTimeout(() => done(UNKNOWN), WAIT_MS);
    const end = (shape: Shape) => {
      clearTimeout(late);
      done(shape);
    };
    if (video) {
      const el = document.createElement("video");
      el.preload = "metadata";
      el.onloadedmetadata = () => end({ width: el.videoWidth, height: el.videoHeight });
      el.onerror = () => end(UNKNOWN);
      el.src = url;
    } else {
      const el = new Image();
      el.onload = () => end({ width: el.naturalWidth, height: el.naturalHeight });
      el.onerror = () => end(UNKNOWN);
      el.src = url;
    }
  }).finally(() => URL.revokeObjectURL(url));
}
