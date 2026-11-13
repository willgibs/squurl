export * from "./bitmap.ts";
export * from "./bayer.ts";
export * from "./preview.ts";
export * from "./reveal.ts";
export * from "./dissolve.ts";
export * from "./acorn.ts";
export * from "./pieces.ts";
export * from "./png.ts";
export * from "./base64.ts";

import { ART_PX, kitSettings, type TileEncoding, thresholdCustomProperties } from "./bayer.ts";
import { dissolveCss } from "./dissolve.ts";
import { lassoCss } from "./pieces.ts";
import { revealCss } from "./reveal.ts";

/**
 * Crispness guard for mask tiles. At an integer devicePixelRatio this is the
 * brand's 2 CSS px. At a fractional ratio (browser zoom) it returns the art
 * pixel for the smallest n-cell tile that is a whole number of BOTH CSS and
 * device pixels (e.g. 2.5 CSS px at 110%: a 10 CSS px tile = 11 device px).
 * Cells inside the tile are then uneven by a device pixel but there is no grey.
 * Measured: fixes Chromium completely; WebKit still blends (see the findings).
 */
export function artPxFor(scale: number, artPx = ART_PX, n = 4): number {
  const base = n * artPx;
  for (let T = base; T <= base * 3; T++) {
    if (Math.abs(T * scale - Math.round(T * scale)) < 1e-4) return T / n;
  }
  return artPx;
}

/**
 * Device pixels per CSS pixel for an element: devicePixelRatio times any CSS
 * zoom on its ancestors (`currentCSSZoom`).
 */
export function deviceScale(el: Element = document.documentElement): number {
  const win = el.ownerDocument.defaultView ?? window;
  const zoom = (el as Element & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
  return win.devicePixelRatio * zoom;
}

/** Calls back whenever devicePixelRatio changes (zoom, moving between displays). */
export function watchDevicePixelRatio(cb: (dpr: number) => void, win: Window = window): () => void {
  let mq: MediaQueryList | null = null;
  const listen = () => {
    mq = win.matchMedia(`(resolution: ${win.devicePixelRatio}dppx)`);
    mq.addEventListener("change", onChange, { once: true });
  };
  const onChange = () => {
    cb(win.devicePixelRatio);
    listen();
  };
  listen();
  return () => mq?.removeEventListener("change", onChange);
}

export interface KitOptions extends TileEncoding {
  artPx?: number;
}

/** Everything the kit needs as one stylesheet: tile variables, reveal, dissolve, lasso. */
export function kitCss(o: KitOptions = {}): string {
  const artPx = o.artPx ?? ART_PX;
  const enc: TileEncoding = { format: o.format, deviceScale: o.deviceScale };
  return [
    `:root{${thresholdCustomProperties(4, artPx, "--sq-dither", enc)}${thresholdCustomProperties(8, artPx, "--sq-dither", enc)}}`,
    revealCss({ artPx, ...enc }),
    dissolveCss({ artPx, ...enc }),
    lassoCss({ artPx }),
  ].join("\n");
}

/**
 * Installs (or re-installs) the kit stylesheet. PNG tiles are rendered at the
 * current device scale, so the sheet is rebuilt whenever devicePixelRatio
 * changes (moving the window between a 1x and a 2x display). With `guard: true`
 * the art pixel is also adjusted at fractional ratios (see artPxFor).
 */
export function installKit(doc: Document = document, o: KitOptions & { guard?: boolean } = {}): () => void {
  let style = doc.getElementById("sq-dither-kit") as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = "sq-dither-kit";
    doc.head.append(style);
  }
  const win = doc.defaultView ?? window;
  const apply = () => {
    const scale = deviceScale(doc.documentElement);
    const artPx = o.guard ? artPxFor(scale, o.artPx) : (o.artPx ?? ART_PX);
    Object.assign(kitSettings, { artPx, format: o.format ?? "svg", deviceScale: scale });
    doc.documentElement.style.setProperty("--sq-art-px", `${artPx}px`);
    if (style) style.textContent = kitCss({ artPx, format: o.format, deviceScale: scale });
  };
  apply();
  return o.guard || o.format === "png" ? watchDevicePixelRatio(apply, win) : () => {};
}
