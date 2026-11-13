import { ART_PX } from "./bayer.ts";
import { bitmap, bitmapPath, svgDataUrl } from "./bitmap.ts";

// ---------------------------------------------------------------------------
// Pixel numerals: a 3 by 5 tabular face, 4 cells advance. A stand-in for very
// small sizes and for studies; the plan names Geist Pixel for set type.

const GLYPHS: Record<string, string> = {
  "0": "111101101101111",
  "1": "010110010010111",
  "2": "111001111100111",
  "3": "111001011001111",
  "4": "101101111001001",
  "5": "111100111001111",
  "6": "111100111101111",
  "7": "111001001010010",
  "8": "111101111101111",
  "9": "111101111001111",
  ".": "000000000000010",
  ",": "000000000010100",
  ":": "000010000010000",
  "-": "000000111000000",
  "+": "000010111010000",
  "/": "001001010100100",
  "%": "101001010100101",
  " ": "000000000000000",
};

export const NUMERAL_ADVANCE = 4;
export const NUMERAL_HEIGHT = 5;

export function numeralPath(text: string, scale = ART_PX): string {
  const chars = [...text];
  const b = bitmap(chars.length * NUMERAL_ADVANCE, NUMERAL_HEIGHT);
  chars.forEach((ch, i) => {
    const g = GLYPHS[ch] ?? GLYPHS[" "] ?? "";
    for (let k = 0; k < 15; k++) {
      if (g[k] === "1") b.bits[Math.floor(k / 3) * b.w + i * NUMERAL_ADVANCE + (k % 3)] = 1;
    }
  });
  return bitmapPath(b, scale);
}

export function numeralSvg(text: string, scale = ART_PX, fill = "currentColor"): string {
  const w = ([...text].length * NUMERAL_ADVANCE - 1) * scale;
  const h = NUMERAL_HEIGHT * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges" role="img" aria-label="${text}"><path fill="${fill}" d="${numeralPath(text, scale)}"/></svg>`;
}

// ---------------------------------------------------------------------------
// Stepped-corner selection outline: a ring `thickness` art pixels wide whose
// corners are staircases of `radius` cells. Returned as one evenodd path in CSS
// pixels; sizes are snapped down to whole art pixels.

function staircaseRect(x0: number, y0: number, x1: number, y1: number, r: number): [number, number][] {
  // Clockwise from the top-left corner's left end.
  const pts: [number, number][] = [];
  for (let i = 0; i < r; i++) pts.push([x0 + i, y0 + r - i], [x0 + i + 1, y0 + r - i]);
  if (r === 0) pts.push([x0, y0]);
  pts.push([x0 + r, y0]);
  for (let i = 0; i < r; i++) pts.push([x1 - r + i, y0 + i], [x1 - r + i, y0 + i + 1]);
  if (r === 0) pts.push([x1, y0]);
  else pts.push([x1, y0 + r]);
  for (let i = 0; i < r; i++) pts.push([x1 - i, y1 - r + i], [x1 - i - 1, y1 - r + i]);
  if (r === 0) pts.push([x1, y1]);
  else pts.push([x1 - r, y1]);
  for (let i = 0; i < r; i++) pts.push([x0 + r - i, y1 - i], [x0 + r - i, y1 - i - 1]);
  if (r === 0) pts.push([x0, y1]);
  else pts.push([x0, y1 - r]);
  return pts;
}

export interface OutlineOptions {
  /** Corner staircase in art pixels. Default 2. */
  radius?: number;
  /** Ring width in art pixels. Default 1. */
  thickness?: number;
  artPx?: number;
}

export function steppedOutlinePath(widthPx: number, heightPx: number, o: OutlineOptions = {}): string {
  const px = o.artPx ?? ART_PX;
  const W = Math.floor(widthPx / px);
  const H = Math.floor(heightPx / px);
  const r = o.radius ?? 2;
  const t = o.thickness ?? 1;
  const toPath = (pts: [number, number][]) =>
    `M${pts.map(([x, y]) => `${x * px} ${y * px}`).join("L")}z`;
  const outer = staircaseRect(0, 0, W, H, r);
  const inner = staircaseRect(t, t, W - t, H - t, Math.max(0, r - t));
  return toPath(outer) + toPath(inner);
}

export function steppedOutlineSvg(widthPx: number, heightPx: number, o: OutlineOptions & { fill?: string } = {}): string {
  const px = o.artPx ?? ART_PX;
  const W = Math.floor(widthPx / px) * px;
  const H = Math.floor(heightPx / px) * px;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges" aria-hidden="true"><path fill="${o.fill ?? "currentColor"}" fill-rule="evenodd" d="${steppedOutlinePath(W, H, o)}"/></svg>`;
}

// ---------------------------------------------------------------------------
// Marching-checker lasso: a one-art-pixel border of alternating 2-cell runs in
// two token colours, marching clockwise one art pixel per step. Pure CSS.

export function lassoCss(o: { artPx?: number; run?: number; stepMs?: number; className?: string } = {}): string {
  const px = o.artPx ?? ART_PX;
  const run = (o.run ?? 2) * px; // CSS px per dash
  const period = run * 2;
  const steps = period / px;
  const dur = (o.stepMs ?? 120) * steps;
  const cls = o.className ?? "sq-lasso";
  // Dash tiles are square (period by period) with the dash on the tile's top or
  // left edge; bottom and right reuse them, pushed out past the box edge.
  // (Tried while chasing a blended row in WebKit at DPR 3; the real cause was the
  // box sitting at a fractional CSS y. The box must land on whole CSS pixels.)
  const tile = (w: number, h: number) =>
    `url("${svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${period}" height="${period}" shape-rendering="crispEdges"><rect width="${w}" height="${h}"/></svg>`)}")`;
  const top = tile(run, px);
  const left = tile(px, run);
  const right = left;
  const bottom = top;
  const out = period - px;
  const solid = "linear-gradient(#000 0 0)";
  return `.${cls}{position:absolute;pointer-events:none}
.${cls}::before,.${cls}::after{content:"";position:absolute;inset:0}
.${cls}::before{background:var(--sq-lasso-off,var(--sq-bg));mask:${solid} 0 0/100% ${px}px no-repeat,${solid} 100% 0/${px}px 100% no-repeat,${solid} 0 100%/100% ${px}px no-repeat,${solid} 0 0/${px}px 100% no-repeat}
.${cls}::after{background:var(--sq-lasso-on,var(--sq-fg));mask-image:${top},${right},${bottom},${left};mask-size:${period}px ${period}px;mask-repeat:repeat-x,repeat-y,repeat-x,repeat-y;mask-position:0 0,calc(100% + ${out}px) 0,0 calc(100% + ${out}px),0 0;animation:${cls}-march ${dur}ms steps(${steps},end) infinite}
@keyframes ${cls}-march{from{mask-position:0 0,calc(100% + ${out}px) 0,0 calc(100% + ${out}px),0 0}to{mask-position:${period}px 0,calc(100% + ${out}px) ${period}px,${-period}px calc(100% + ${out}px),0 ${-period}px}}
@media (prefers-reduced-motion: reduce){.${cls}::after{animation:none}}`;
}
