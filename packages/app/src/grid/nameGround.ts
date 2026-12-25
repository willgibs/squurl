// The ground of the line that says what a picture is: what lies at the picture's own foot, out of
// focus. The still's foot becomes a few cells, each the average of what lies there. Between them the
// colors flow, and each pixel is made lighter or darker only as far as the words on it need.
import { screenPixels } from "@squurl/canvas/density";

/** The ink on it is the light or the dark one. */
export type NameInk = "light" | "dark";
type RGB = readonly [number, number, number];

/** The line's height with the room it fades in, and what of it lies behind the words (grid.css). */
export const LINE = 64;
const WORDS = 34;
/** A cell is so many px of the card: how soft the ground is. */
const CELL = 14;
/** One color in so many px is judged for the words on it: far finer than the cells change. */
const FINE = 3;

/** --sq-ref-grey-dark-text and --sq-ref-grey-900. */
const INKS: Record<NameInk, RGB> = { light: [242, 242, 243], dark: [22, 22, 22] };
/** How much of the ink there is in the site's words (grid.css). */
const INK = 0.85;
/** 4.5, and what the flow from one judged color to the next can take of it. */
const AIM = 4.62;

/** How much light a channel gives, for each value a screen can show. */
const LIGHT = Float64Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const channel = (v: number) => LIGHT[Math.round(v)] as number;
/** WCAG's relative luminance. */
const luminance = (r: number, g: number, b: number): number =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const mix = (a: RGB, b: RGB, share: number): RGB => [
  a[0] * share + b[0] * (1 - share),
  a[1] * share + b[1] * (1 - share),
  a[2] * share + b[2] * (1 - share),
];
/** The contrast of the site's words, the faintest, on a color as a screen shows it. */
export function readsAt([r, g, b]: RGB, ink: NameInk): number {
  const [x, y, z] = INKS[ink];
  const under = 1 - INK;
  const words = luminance(x * INK + r * under, y * INK + g * under, z * INK + b * under);
  const ground = luminance(r, g, b);
  return (Math.max(words, ground) + 0.05) / (Math.min(words, ground) + 0.05);
}

/**
 * A color, and so much of `to` as it needs under an ink: `share` 0 is none, 1 is all. Toward the
 * light no channel of it gets darker: on a way that does, one color could need nothing and the next,
 * hardly another, all.
 */
function veiled(color: RGB, ink: NameInk, to: RGB): { color: RGB; share: number } {
  if (readsAt(color, ink) >= AIM) return { color, share: 0 };
  const end: RGB =
    ink === "light"
      ? to
      : [Math.max(to[0], color[0]), Math.max(to[1], color[1]), Math.max(to[2], color[2])];
  let [poor, enough] = [0, 1];
  for (let i = 0; i < 8; i++) {
    const half = (poor + enough) / 2;
    if (readsAt(mix(end, color, half), ink) >= AIM) enough = half;
    else poor = half;
  }
  return { color: mix(end, color, enough), share: enough };
}

/**
 * What the colors under an ink are taken toward. Black over a light color is a shade. White over a
 * dark one glows: where the foot has light of its own, enough to be seen, they go toward that.
 */
function towardOf(cells: readonly RGB[], ink: NameInk): RGB {
  if (ink === "light") return [0, 0, 0];
  const own = cells.filter((c) => readsAt(c, ink) >= AIM);
  const tone = ([0, 1, 2] as const).map((k) => own.reduce((n, c) => n + c[k], 0) / own.length);
  const [r = 255, g = 255, b = 255] = own.length * 5 >= cells.length ? tone : [];
  return readsAt([r, g, b], ink) >= AIM ? [r, g, b] : [255, 255, 255];
}
/** So much more the dark ink has to spare where its ground would go toward plain white. */
const GLOW = 1.6;

/** The ink that leaves more of these colors as they are. */
export function inkOn(cells: readonly RGB[]): NameInk {
  const sum = (ink: NameInk) => {
    const to = towardOf(cells, ink);
    const all = cells.reduce((n, c) => n + veiled(c, ink, to).share, 0);
    return Math.min(...to) === 255 ? all * GLOW : all;
  };
  return sum("dark") <= sum("light") ? "dark" : "light";
}

/**
 * For each of `count` pixels over `cells` cells: the four cells about it, and how much of each it
 * has. A cubic B-spline: it goes past none of the colors, and has no edge where a cell ends.
 */
function flow(count: number, cells: number): [cell: number, share: number][][] {
  return Array.from({ length: count }, (_, i) => {
    const at = ((i + 0.5) * cells) / count - 0.5;
    const t = at - Math.floor(at);
    return [
      (1 - t) ** 3 / 6,
      (3 * t ** 3 - 6 * t ** 2 + 4) / 6,
      (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6,
      t ** 3 / 6,
    ].map((share, k) => [Math.min(cells - 1, Math.max(0, Math.floor(at) - 1 + k)), share]);
  });
}

/** Colors one after another, three numbers each, in rows of `width`. */
interface Field {
  colors: Float32Array;
  width: number;
  height: number;
}

/** A field made larger, one color flowing into the next. */
function flowing({ colors, width: w, height: h }: Field, width: number, height: number): Field {
  const wide = new Float32Array(width * h * 3);
  for (const [x, shares] of flow(width, w).entries())
    for (const [cell, share] of shares)
      for (let y = 0; y < h; y++)
        for (let k = 0; k < 3; k++)
          (wide[(y * width + x) * 3 + k] as number) +=
            (colors[(y * w + cell) * 3 + k] as number) * share;
  const all = new Float32Array(width * height * 3);
  for (const [y, shares] of flow(height, h).entries())
    for (const [cell, share] of shares)
      for (let i = 0; i < width * 3; i++)
        (all[y * width * 3 + i] as number) += (wide[cell * width * 3 + i] as number) * share;
  return { colors: all, width, height };
}

/** Where a pixel of `count` lies between two of `few`: the first of them, and how far past it. */
function between(i: number, count: number, few: number): [first: number, past: number] {
  const at = Math.min(few - 1, Math.max(0, ((i + 0.5) * few) / count - 0.5));
  const first = Math.min(few - 2, Math.floor(at));
  return [first, at - first];
}

/** A field as the pixels of a screen, in straight lines from one color to the next. */
function pixelsOf(
  { colors, width: w, height: h }: Field,
  width: number,
  height: number,
): Uint8ClampedArray<ArrayBuffer> {
  const wide = new Float32Array(width * h * 4).fill(255);
  for (let x = 0; x < width; x++) {
    const [first, past] = between(x, width, w);
    for (let y = 0; y < h; y++)
      for (let k = 0; k < 3; k++) {
        const at = (y * w + first) * 3 + k;
        wide[(y * width + x) * 4 + k] =
          (colors[at] as number) * (1 - past) + (colors[at + 3] as number) * past;
      }
  }
  const row = width * 4;
  const pixels = new Uint8ClampedArray(row * height);
  for (let y = 0; y < height; y++) {
    const [first, past] = between(y, height, h);
    for (let i = 0; i < row; i++)
      pixels[y * row + i] =
        (wide[first * row + i] as number) * (1 - past) +
        (wide[(first + 1) * row + i] as number) * past;
  }
  return pixels;
}

/**
 * The ground as it is drawn, `width` by `height` of the screen's own pixels, `dpr` to a px of the
 * card: rows of `cols` cells flow into each other, and each color is changed only as far as the
 * words on it need. The page has nothing to add, as what it makes larger stands in steps in WebKit.
 */
export function groundOf(
  cells: readonly RGB[],
  cols: number,
  ink: NameInk,
  width: number,
  height: number,
  dpr = 1,
): Uint8ClampedArray<ArrayBuffer> {
  const to = towardOf(cells, ink);
  const few = {
    colors: Float32Array.from(cells.flat()),
    width: cols,
    height: cells.length / cols,
  };
  const judged = flowing(few, Math.ceil(width / dpr / FINE), Math.ceil(height / dpr / FINE));
  const { colors } = judged;
  for (let i = 0; i < colors.length; i += 3) {
    const color = [colors[i], colors[i + 1], colors[i + 2]] as [number, number, number];
    colors.set(veiled(color, ink, to).color, i);
  }
  return pixelsOf(judged, width, height);
}

/**
 * The average color of each of `cols` by `rows` cells of a picture. Not left to the page, whose own
 * way of making a picture so small differs: WebKit leaves out most pixels, and a fine pattern then
 * has another color, and another ink on it.
 */
export function cellsOf(
  { data, width, height }: Pick<ImageData, "data" | "width" | "height">,
  cols: number,
  rows: number,
): RGB[] {
  const sums = Array.from({ length: cols * rows }, () => [0, 0, 0, 0] as [...RGB, number]);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const row = Math.floor((y * rows) / height);
      const sum = sums[row * cols + Math.floor((x * cols) / width)] as number[];
      for (let k = 0; k < 3; k++) (sum[k] as number) += data[(y * width + x) * 4 + k] as number;
      (sum[3] as number) += 1;
    }
  return sums.map(([r, g, b, n]) => [r / n, g / n, b / n]);
}

/**
 * Draws the ground of a card `w` by `h`. `img` is its picture, which covers the card; without one,
 * and where a picture may not be read, it is the plain `color`.
 */
export function drawGround(
  canvas: HTMLCanvasElement,
  { w, h }: { w: number; h: number },
  color: string,
  img: HTMLImageElement | null,
): NameInk {
  const [cols, rows] = [Math.max(2, Math.round(w / CELL)), Math.round(LINE / CELL)];
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return "light";
  const paint = (picture: HTMLImageElement | null) => {
    canvas.width = Math.max(cols, Math.round(w));
    canvas.height = LINE;
    g.fillStyle = color;
    g.fillRect(0, 0, canvas.width, LINE);
    if (picture) {
      const scale = Math.max(w / picture.naturalWidth, h / picture.naturalHeight);
      const [pw, ph] = [w / scale, LINE / scale];
      const x = (picture.naturalWidth - pw) / 2;
      const y = (picture.naturalHeight + h / scale) / 2 - ph;
      g.imageSmoothingQuality = "medium";
      g.drawImage(picture, x, y, pw, ph, 0, 0, canvas.width, LINE);
    }
    return cellsOf(g.getImageData(0, 0, canvas.width, LINE), cols, rows);
  };
  let cells: RGB[];
  try {
    cells = paint(img);
  } catch {
    cells = paint(null);
  }
  const ink = inkOn(cells.slice((rows - Math.ceil((WORDS / LINE) * rows)) * cols));
  const dpr = screenPixels();
  const [width, height] = [Math.round(w * dpr), Math.round(LINE * dpr)];
  canvas.width = width;
  canvas.height = height;
  const ground = groundOf(cells, cols, ink, width, height, dpr);
  g.putImageData(new ImageData(ground, width, height), 0, 0);
  return ink;
}
