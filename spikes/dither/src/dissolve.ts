import { ART_PX, type BayerSize, kitSettings, type TileEncoding } from "./bayer.ts";
import { steppedMaskKeyframes } from "./reveal.ts";

export type DissolveMode = "view-transition" | "overlay" | "instant";

export interface DissolveOptions extends TileEncoding {
  duration?: number;
  n?: BayerSize;
  frames?: number;
  artPx?: number;
  /** Force a technique. "auto" picks view-transition, then overlay. Default "auto". */
  mode?: DissolveMode | "auto";
}

export interface DissolveResult {
  mode: DissolveMode;
  /** Resolves when the animation is running (the view transition's `ready`). */
  ready: Promise<void>;
  /** Resolves when the dissolve has finished and all temporary DOM is gone. */
  finished: Promise<void>;
}

const STYLE_ID = "sq-dissolve-style";

/**
 * CSS for both paths. The view-transition path masks the NEW snapshot with the
 * stepped threshold keyframes over an unanimated old snapshot; the overlay path
 * masks a clone of the OLD page with the complementary tiles. Either way, the
 * cell that flips at step k is the same, so the two look identical.
 */
export function dissolveCss(o: DissolveOptions = {}): string {
  const n = o.n ?? 4;
  const artPx = o.artPx ?? ART_PX;
  const duration = o.duration ?? 480;
  const size = `${n * artPx}px ${n * artPx}px`;
  const steps = { n, frames: o.frames ?? 16, artPx, format: o.format, deviceScale: o.deviceScale };
  return `${steppedMaskKeyframes("sq-dissolve-in", steps)}
${steppedMaskKeyframes("sq-dissolve-out", { ...steps, invert: true })}
html[data-sq-dissolve]::view-transition-group(root){animation:none}
html[data-sq-dissolve]::view-transition-image-pair(root){isolation:auto}
html[data-sq-dissolve]::view-transition-old(root){animation:none;mix-blend-mode:normal}
html[data-sq-dissolve]::view-transition-new(root){animation:sq-dissolve-in ${duration}ms steps(1,end) both;mix-blend-mode:normal;mask-size:${size};mask-repeat:repeat;mask-position:0 0}
.sq-dissolve-overlay{position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden;contain:strict;mask-size:${size};mask-repeat:repeat;mask-position:0 0;animation:sq-dissolve-out ${duration}ms steps(1,end) both}`;
}

export function installDissolve(o: DissolveOptions = {}, doc: Document = document): void {
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.append(style);
  }
  style.textContent = dissolveCss(o);
}

export function supportsViewTransitions(doc: Document = document): boolean {
  return typeof (doc as Document & { startViewTransition?: unknown }).startViewTransition === "function";
}

/**
 * Switches theme through an ordered-dither dissolve.
 * `update` must apply the new theme synchronously (e.g. set data-scheme on <html>).
 * Reduced motion swaps instantly.
 */
export function dissolve(update: () => void, o: DissolveOptions = {}, doc: Document = document): DissolveResult {
  const win = doc.defaultView ?? window;
  const reduced = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let mode: DissolveMode;
  if (o.mode && o.mode !== "auto") mode = o.mode;
  else if (reduced) mode = "instant";
  else if (supportsViewTransitions(doc)) mode = "view-transition";
  else mode = "overlay";

  if (mode === "instant") {
    update();
    return { mode, ready: Promise.resolve(), finished: Promise.resolve() };
  }
  const root = doc.documentElement;
  // Follow whatever installKit() chose (art pixel, tile format, device scale).
  installDissolve({ ...kitSettings, ...o }, doc);

  if (mode === "view-transition") {
    root.setAttribute("data-sq-dissolve", "");
    type VT = { ready: Promise<void>; finished: Promise<void> };
    const vt = (doc as Document & { startViewTransition: (cb: () => void) => VT }).startViewTransition(update);
    const finished = vt.finished.finally(() => root.removeAttribute("data-sq-dissolve"));
    // `ready` rejects if the transition is skipped; the theme still applies.
    return { mode, ready: vt.ready.catch(() => {}), finished };
  }

  // Overlay fallback: clone the old page into a fixed layer carrying the old
  // root attributes, apply the new theme underneath, then dissolve the clone away.
  const overlay = doc.createElement("div");
  overlay.className = "sq-dissolve-overlay";
  for (const attr of Array.from(root.attributes)) {
    if (attr.name.startsWith("data-") || attr.name === "class") overlay.setAttribute(attr.name, attr.value);
  }
  overlay.classList.add("sq-dissolve-overlay");
  const cs = win.getComputedStyle(doc.body);
  const rootBg = win.getComputedStyle(root).backgroundColor;
  overlay.style.background = cs.backgroundColor !== "rgba(0, 0, 0, 0)" ? cs.backgroundColor : rootBg;
  overlay.style.color = cs.color;
  const bodyRect = doc.body.getBoundingClientRect();
  const clone = doc.createElement("div");
  for (const attr of Array.from(doc.body.attributes)) if (attr.name !== "id") clone.setAttribute(attr.name, attr.value);
  for (const child of Array.from(doc.body.children)) {
    if (child.tagName !== "SCRIPT" && !child.classList.contains("sq-dissolve-overlay")) clone.append(child.cloneNode(true));
  }
  clone.style.position = "absolute";
  clone.style.margin = "0";
  clone.style.padding = cs.padding;
  clone.style.left = `${bodyRect.left}px`;
  clone.style.top = `${bodyRect.top}px`;
  clone.style.width = `${bodyRect.width}px`;
  // Copy canvas pixels, which cloneNode drops.
  const srcCanvases = doc.body.querySelectorAll("canvas");
  const dstCanvases = clone.querySelectorAll("canvas");
  srcCanvases.forEach((c, i) => dstCanvases[i]?.getContext("2d")?.drawImage(c, 0, 0));
  // Keep scroll positions of inner scrollers.
  const srcScroll = doc.body.querySelectorAll<HTMLElement>("*");
  const dstScroll = clone.querySelectorAll<HTMLElement>("*");
  overlay.append(clone);
  update();
  doc.body.append(overlay);
  srcScroll.forEach((s, i) => {
    if (s.scrollTop || s.scrollLeft) {
      const d = dstScroll[i];
      if (d) {
        d.scrollTop = s.scrollTop;
        d.scrollLeft = s.scrollLeft;
      }
    }
  });
  const finished = new Promise<void>((resolve) => {
    const onEnd = (e: AnimationEvent) => {
      if (e.target !== overlay) return;
      overlay.removeEventListener("animationend", onEnd);
      overlay.remove();
      resolve();
    };
    overlay.addEventListener("animationend", onEnd);
  });
  return { mode, ready: Promise.resolve(), finished };
}
