// The ink of the corners around a detail: the light or the dark one, by what lies under each. It is
// read once from a small copy of the picture, laid on the ground it stands on, so that a clear logo's
// corners are read on what shows through it.
import { labOfRgb } from "@squurl/canvas/colors";
import { type Ink, judge } from "@squurl/canvas/ink";
import type { Rect } from "../shell/zoom.ts";
import { type Frame, OUT } from "./places.ts";

/** A small copy of a picture, to read how light it is. */
export interface Copy {
  readonly pixels: Uint8ClampedArray;
  readonly w: number;
  readonly h: number;
  /** How light the ground beside the picture is, from 0 to 1. */
  readonly ground: number;
}
export interface CornerInk {
  readonly ink: Ink;
  /** It is light and dark by turns there: the corner needs a soft edge to stand off from it. */
  readonly soft: boolean;
}

/** The copy's longer side, in px. */
const SIDE = 320;
/** Each stroke of a corner is looked at in so many places. */
const LOOKS = 5;
/** So many of them may read poorly before it needs help. */
const POOR = 0.24;

const lightOf = (pixels: Uint8ClampedArray, i: number) =>
  labOfRgb(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0).light;

/** Reads the picture at `src` on a ground of `color`; null where the page may not read it. */
export async function copyOf(src: string, color: string): Promise<Copy | null> {
  const img = new Image();
  // The app serves pictures from an address of their own, whose pixels a page may read only so.
  img.crossOrigin = "anonymous";
  img.src = src;
  try {
    await img.decode();
    const { naturalWidth: nw, naturalHeight: nh } = img;
    if (!(nw > 0 && nh > 0)) return null;
    const by = Math.min(1, SIDE / Math.max(nw, nh));
    const canvas = document.createElement("canvas");
    // A pixel more is the ground alone.
    canvas.width = Math.max(1, Math.round(nw * by)) + 1;
    canvas.height = Math.max(1, Math.round(nh * by));
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.fillStyle = color;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width - 1, canvas.height);
    const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
    return {
      pixels: data,
      w: canvas.width,
      h: canvas.height,
      ground: lightOf(data, (canvas.width - 1) * 4),
    };
  } catch {
    return null;
  }
}

/** Nothing is known yet: light, with an edge that holds on anything. */
const UNREAD: CornerInk = { ink: "light", soft: true };

/**
 * The ink of each corner, from the top left with the clock. `on` is where the picture is drawn, and
 * `long` how long a corner's strokes are, in px.
 */
export function inksOf(f: Frame, copy: Copy | null, on: Rect, long: number): readonly CornerInk[] {
  if (!copy) return [UNREAD, UNREAD, UNREAD, UNREAD];
  const { pixels, w, h, ground } = copy;
  // In fractions of the picture, from here on.
  const [ow, oh] = [OUT / on.w, OUT / on.h];
  const [lw, lh] = [long / on.w, long / on.h];
  const light = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= 1 || y >= 1) return ground;
    return lightOf(pixels, (Math.floor(y * h) * w + Math.floor(x * (w - 1))) * 4);
  };
  return (
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const
  ).map(([right, foot]) => {
    const inward = { x: right ? -1 : 1, y: foot ? -1 : 1 };
    const x = f.x + right * f.width - inward.x * ow;
    const y = f.y + foot * f.height - inward.y * oh;
    const places: number[] = [];
    for (let i = 0; i < LOOKS; i++) {
      const t = i / (LOOKS - 1);
      places.push(light(x + inward.x * t * lw, y), light(x, y + inward.y * t * lh));
    }
    // Where either would do it is the light one, in both appearances: a picture is the same in both.
    return judge(places, "light", POOR);
  });
}
