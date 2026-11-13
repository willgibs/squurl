import { ART_PX, type BayerSize, type TileEncoding, thresholdBitmap, thresholdTile, tileUrl } from "./bayer.ts";

export interface StepOptions extends TileEncoding {
  /** Matrix size. 4 gives 16 nested levels. */
  n?: BayerSize;
  /** Number of frames. Default 16. Must divide n*n. */
  frames?: number;
  artPx?: number;
}

/** The threshold levels a stepped animation passes through, ending fully solid. */
export function stepLevels(o: StepOptions = {}): number[] {
  const n = o.n ?? 4;
  const frames = o.frames ?? 16;
  const total = n * n;
  const out: number[] = [];
  for (let k = 1; k <= frames; k++) out.push(Math.round((k * total) / frames));
  return out;
}

/**
 * Stepped mask keyframes: one keyframe per level, held with steps(1, end).
 * mask-image animates discretely in both engines (tests/probe-crossfade.ts: no
 * cross-fade), but a discrete flip happens halfway through each interval under a
 * smooth timing function; steps(1, end) puts each flip on its keyframe instead.
 */
export function steppedMaskKeyframes(name: string, o: StepOptions & { invert?: boolean } = {}): string {
  const n = o.n ?? 4;
  const artPx = o.artPx ?? ART_PX;
  const levels = stepLevels(o);
  let css = `@keyframes ${name}{`;
  levels.forEach((level, k) => {
    const url = o.invert ? inverseTileUrl(n, level, artPx, o) : thresholdTile(n, level, artPx, o).url;
    css += `${((k * 100) / levels.length).toFixed(4)}%{mask-image:url("${url}")}`;
  });
  const last = levels[levels.length - 1] ?? n * n;
  const lastUrl = o.invert ? inverseTileUrl(n, last, artPx, o) : thresholdTile(n, last, artPx, o).url;
  css += `100%{mask-image:url("${lastUrl}")}}`;
  return css;
}

/** Complement of a threshold tile (cells at or above the level). */
export function inverseTileUrl(n: BayerSize, level: number, artPx = ART_PX, enc: TileEncoding = {}): string {
  const b = thresholdBitmap(n, level);
  for (let i = 0; i < b.bits.length; i++) b.bits[i] = (b.bits[i] ?? 0) ^ 1;
  // An empty path is valid; a fully transparent tile hides the layer.
  return tileUrl(b, artPx, enc);
}

export interface RevealCssOptions extends StepOptions {
  duration?: number;
  className?: string;
}

/** Stylesheet for the CSS-mask reveal (the chosen technique). */
export function revealCss(o: RevealCssOptions = {}): string {
  const n = o.n ?? 4;
  const artPx = o.artPx ?? ART_PX;
  const duration = o.duration ?? 240;
  const cls = o.className ?? "sq-reveal";
  const name = `${cls}-steps`;
  return `${steppedMaskKeyframes(name, o)}
.${cls}{mask-size:${n * artPx}px ${n * artPx}px;mask-repeat:repeat;mask-position:0 0;animation:${name} ${duration}ms steps(1,end) both}
@media (prefers-reduced-motion: reduce){.${cls}{animation:none;mask-image:none}}`;
}

/**
 * Runs the CSS reveal on an element that has just loaded. Resolves when done and
 * removes the mask so a revealed card costs nothing afterwards.
 */
export function revealWithCss(el: HTMLElement, className = "sq-reveal"): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      el.classList.remove(className);
      el.removeEventListener("animationend", done);
      el.removeEventListener("animationcancel", done);
      resolve();
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      resolve();
      return;
    }
    el.addEventListener("animationend", done);
    el.addEventListener("animationcancel", done);
    el.classList.add(className);
  });
}

// ---------------------------------------------------------------------------
// Comparison technique: canvas. One shared ticker redraws each canvas only when
// its level changes (16 redraws per reveal).

interface CanvasJob {
  ctx: CanvasRenderingContext2D;
  img: CanvasImageSource;
  w: number;
  h: number;
  start: number;
  lastLevel: number;
  resolve: () => void;
}

const jobs = new Set<CanvasJob>();
let ticking = false;
let canvasPatterns: { key: string; tiles: HTMLCanvasElement[] } | null = null;

function patternTiles(n: BayerSize, levels: number[], devicePx: number): HTMLCanvasElement[] {
  const key = `${n}:${levels.join(",")}:${devicePx}`;
  if (canvasPatterns?.key === key) return canvasPatterns.tiles;
  const tiles = levels.map((level) => {
    const b = thresholdBitmap(n, level);
    const c = document.createElement("canvas");
    c.width = c.height = n * devicePx;
    const g = c.getContext("2d");
    if (!g) throw new Error("2d context unavailable");
    g.fillStyle = "#000";
    for (let i = 0; i < b.bits.length; i++) {
      if (b.bits[i]) g.fillRect((i % n) * devicePx, Math.floor(i / n) * devicePx, devicePx, devicePx);
    }
    return c;
  });
  canvasPatterns = { key, tiles };
  return tiles;
}

export interface CanvasRevealOptions extends StepOptions {
  duration?: number;
  /** Timing stats sink: script time spent drawing, per tick. */
  onTick?: (ms: number) => void;
}

let canvasOpts: Required<Pick<CanvasRevealOptions, "duration" | "n">> & CanvasRevealOptions = { duration: 240, n: 4 };

function tick(now: number) {
  const t0 = performance.now();
  const levels = stepLevels(canvasOpts);
  const dpr = devicePixelRatio;
  const devicePx = Math.round(ART_PX * dpr);
  const tiles = patternTiles(canvasOpts.n, levels, devicePx);
  for (const job of jobs) {
    const p = Math.min(1, (now - job.start) / canvasOpts.duration);
    const idx = Math.min(levels.length - 1, Math.floor(p * levels.length));
    if (idx !== job.lastLevel) {
      job.lastLevel = idx;
      const { ctx, w, h } = job;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(job.img, 0, 0, w, h);
      const tile = tiles[idx];
      if (tile && idx < levels.length - 1) {
        const pat = ctx.createPattern(tile, "repeat");
        if (pat) {
          ctx.globalCompositeOperation = "destination-in";
          ctx.fillStyle = pat;
          ctx.fillRect(0, 0, w, h);
          ctx.globalCompositeOperation = "source-over";
        }
      }
    }
    if (p >= 1) {
      jobs.delete(job);
      job.resolve();
    }
  }
  canvasOpts.onTick?.(performance.now() - t0);
  if (jobs.size) requestAnimationFrame(tick);
  else ticking = false;
}

export function revealWithCanvas(canvas: HTMLCanvasElement, img: CanvasImageSource, o: CanvasRevealOptions = {}): Promise<void> {
  canvasOpts = { ...canvasOpts, ...o };
  const dpr = devicePixelRatio;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve();
  ctx.imageSmoothingEnabled = true;
  return new Promise((resolve) => {
    jobs.add({ ctx, img, w: canvas.width, h: canvas.height, start: performance.now(), lastLevel: -1, resolve });
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(tick);
    }
  });
}

// ---------------------------------------------------------------------------
// Comparison technique: SVG filters. One <filter> per level (feImage tile,
// feTile, feComposite in), stepped through with CSS `filter: url(#...)` keyframes.

export function revealSvgFilters(o: RevealCssOptions = {}): { svg: string; css: string } {
  const n = o.n ?? 4;
  const artPx = o.artPx ?? ART_PX;
  const levels = stepLevels(o);
  const duration = o.duration ?? 240;
  const cls = o.className ?? "sq-reveal-filter";
  const size = n * artPx;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true">`;
  let kf = `@keyframes ${cls}-steps{`;
  levels.forEach((level, k) => {
    const id = `${cls}-${k}`;
    const url = thresholdTile(n, level, artPx).url;
    svg += `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feImage href="${url}" x="0" y="0" width="${size}" height="${size}" result="t"/><feTile in="t" result="tt"/><feComposite in="SourceGraphic" in2="tt" operator="in"/></filter>`;
    kf += `${((k * 100) / levels.length).toFixed(4)}%{filter:url(#${id})}`;
  });
  kf += `100%{filter:none}}`;
  svg += `</svg>`;
  return { svg, css: `${kf}.${cls}{animation:${cls}-steps ${duration}ms steps(1,end) both}` };
}
