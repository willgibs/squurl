// Procedural, original demo art shared by the image server (Node) and the
// mock source (browser): gradients, discs and bands at the aspect ratios of a
// design library (desktop and phone screenshots, posters, squares, full-page
// captures, banners). No external images.

export const POOL = 48;
export const THUMB_WIDTH = 540;

const SHAPES: readonly (readonly [number, number])[] = [
  [1440, 900],
  [1280, 800],
  [390, 844],
  [600, 900],
  [1000, 1000],
  [1440, 3600],
  [1500, 500],
  [800, 1000],
];

/** Which pool image an item index uses. */
export const poolOf = (i: number): number => (i * 7919) % POOL;

export function artSize(k: number): readonly [number, number] {
  return SHAPES[k % SHAPES.length] as readonly [number, number];
}

type RGB = [number, number, number];

function hsl(h: number, s: number, l: number): RGB {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

function palette(k: number): { a: RGB; b: RGB; c: RGB } {
  const hue = (k * 137.5) % 360;
  return {
    a: hsl(hue, 0.55, 0.38),
    b: hsl((hue + 40) % 360, 0.6, 0.62),
    c: hsl((hue + 180) % 360, 0.5, 0.75),
  };
}

/** Placeholder colour: the mean of the gradient ends, as 0xRRGGBB. */
export function artColour(k: number): number {
  const { a, b } = palette(k);
  const m = (i: 0 | 1 | 2) => Math.round((a[i] + b[i]) / 2);
  return (m(0) << 16) | (m(1) << 8) | m(2);
}

/** RGB pixels for pool image k at the thumbnail width. */
export function renderArt(
  k: number,
  width = THUMB_WIDTH,
): { w: number; h: number; rgb: Uint8Array } {
  const [nw, nh] = artSize(k);
  const w = width;
  const h = Math.round((w * nh) / nw);
  const { a, b, c } = palette(k);
  const rgb = new Uint8Array(w * h * 3);
  const discs = Array.from({ length: 3 + (k % 4) }, (_, j) => ({
    x: ((k * 31 + j * 97) % 100) / 100,
    y: ((k * 17 + j * 53) % 100) / 100,
    r: 0.08 + ((k + j * 7) % 10) / 50,
  }));
  const bands = k % 3 === 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      let r = a[0] + (b[0] - a[0]) * t;
      let g = a[1] + (b[1] - a[1]) * t;
      let bl = a[2] + (b[2] - a[2]) * t;
      for (const d of discs) {
        const dx = x / w - d.x;
        const dy = (y / h - d.y) * (h / w);
        if (dx * dx + dy * dy < d.r * d.r) {
          r = (r + c[0]) / 2;
          g = (g + c[1]) / 2;
          bl = (bl + c[2]) / 2;
        }
      }
      if (bands && Math.floor(y / 24) % 5 === 0) {
        r *= 0.9;
        g *= 0.9;
        bl *= 0.9;
      }
      const o = (y * w + x) * 3;
      rgb[o] = r;
      rgb[o + 1] = g;
      rgb[o + 2] = bl;
    }
  }
  return { w, h, rgb };
}
