# Spike: dither kit

Lane `spike/dither`, branch `lane/spike/dither`, 2026-11-13. Code in `spikes/dither/` (standalone TypeScript, zero runtime dependencies, no framework). This page is the findings; the code is throwaway.

## Verdict

Every motif works, stays exactly two colours at device pixel ratios 1, 2 and 3 in WebKit and Chromium, and the theme dissolve can mask a view-transition snapshot in the real Safari 26 engine. Two things were not what the plan assumed:

- **Tile format matters in WebKit.** SVG mask tiles are re-rasterised per element per change. Stepped masks built from tiny PNG tiles (rendered at device resolution) cost roughly half as much. They also took the full-window dissolve from 29 dropped frames to none.
- **Fractional zoom cannot be made crisp.** At 110% or 125% browser zoom both engines put grey into the dither. The guard I built (snap tile sizes to whole device pixels) barely helps. The real guard is policy: the app never zooms fractionally, and every dither surface sits on whole CSS pixels with no fractional transforms at rest.

| Motif | Technique chosen | Why |
|---|---|---|
| Dithered shadows, scroll-edge fades | CSS `mask-image` with a pre-generated threshold tile or fade strip over a token colour (`background: var(--sq-fg)`) | Static, so it costs nothing per frame. The colour comes from the theme token, so the tiles need no theme variants. A fade is a bg-coloured overlay over the content edge, not a mask on the scroller. |
| Dither-in image loading | 1-bit preview as a mask on an ink-coloured layer. The reveal is CSS `mask-image` keyframes stepping through 16 nested 4×4 levels with `steps(1, end)` over 240 ms, using PNG tiles, with the card image on its own compositing layer. | No script per frame, and it is removed at `animationend`, so a revealed card costs nothing. Canvas was about as fast in the real WKWebView but costs a canvas per card (about 300 KB each at 2x), loses `<img>` behaviour (drag-out, context menu, Live Text) and dropped frames at 240 cards in Chromium. SVG filters were the slowest in WebKit. |
| Theme dissolve | View Transitions: `::view-transition-new(root)` gets the same stepped mask keyframes (PNG tiles) over 480 ms, with the old snapshot unanimated. Fallback: a clone of the old page in a fixed overlay, masked with the complementary tiles. Reduced motion swaps instantly. | Works in both engines, including the system WKWebView. With PNG tiles there were zero dropped frames at 1440×900@2x. The fallback produces pixel-identical frames (both are exactly 50/50 at frame 8). |
| Acorn and bloom | One SVG `<path>` built from merged pixel runs, at an integer scale, with `shape-rendering="crispEdges"`. Bloom is a second path, the 8-neighbour halo, at 30% opacity. | Two colours at any integer DPR (three with bloom, by design). The whole SVG is 0.8 KB at 32×, 1.4 KB with bloom. |
| Pixel numerals | 3×5 bitmap glyphs as one SVG path, 4-cell tabular advance | A stand-in until Geist Pixel is chosen (see "Needs Will"). |
| Selection outline | One evenodd SVG path: a ring with staircase corners, radius and thickness in art pixels | Crisp, cheap, any size snapped to art pixels. |
| Lasso | Pure CSS: a paper-coloured ring (`::before`) and ink dashes (`::after`, four square mask tiles) marching clockwise one art pixel per step, `steps(4)` per 480 ms | No script, so it survives main-thread stalls. Reduced motion stops the march. |

## How to run

```
cd spikes/dither
npm install && npx playwright install webkit chromium
npm test                 # typecheck, build, 13 unit checks, crispness gate (10 configs × 2 engines)
npm run test:crisp:all   # plus fractional DPR, zoom and offset cases (informational)
npm run test:cost        # frame times, headless Playwright, both engines
npm run shots            # regenerates the images in docs/spikes/assets/
npm run serve            # http://127.0.0.1:5178/demo/  (also dissolve.html, bench.html)
# Real WKWebView (system WebKit), with `npm run serve` running:
swift native/wkprobe.swift "http://127.0.0.1:5178/demo/bench.html?tech=css&layer=img" file:native/bench-body.js
```

The demo shows every piece in both themes side by side. `?format=svg` switches tiles to SVG, and `?guard` turns on the fractional-zoom guard.

## Numbers

### Preview payload (`encodePreview`)

At most 48 cells wide, at most 2200 cells, 4×4 ordered dither after a 2–98% contrast stretch. The JSON is `{"v":1,"w":48,"h":27,"b":"<base64>"}`.

| Source | Preview | JSON bytes |
|---|---|---|
| 1600×900 | 48×27 | 244 |
| 1200×1200 | 46×46 | 384 |
| 1080×1920 | 35×62 | 392 |
| 800×1200 | 38×57 | 392 |
| 600×1800 | 27×81 | 396 |
| 3000×400 | 48×6 | 75 |

Encoding takes 5.8 ms for a 1600×900 RGBA buffer, or 0.65 ms from a 480×270 thumbnail (Node, M-series). Turning a payload into a mask URL takes 0.17 ms.

### Crispness: distinct colours in screenshots of 27 dither regions per config

Gate: every region exactly 2 colours (3 for the bloom).

| Config | WebKit (Playwright 27.2) | Chromium 158 |
|---|---|---|
| DPR 1, 2, 3 (PNG tiles) | 27/27 | 27/27 |
| DPR 1, 2 (SVG tiles) | 27/27 | 27/27 |
| DPR 2, layout offset 0.25 px (half a device px) | 25/25 | 25/25 |
| DPR 3, layout offset ⅓ px | **17/25** | 25/25 |
| DPR 2, `transform: translate(0.25px)` | **8/25** | **7/25** |
| DPR 1.1 (110% zoom) | 0/27 (guard 0) | 0/27 (guard 1) |
| DPR 1.25 | 4/27 (guard 7) | 2/27 (guard 5) |
| DPR 1.5 | 18/27 (guard 18) | 18/27 (guard 18) |
| DPR 2.2 (110% on Retina) | 2/27 (guard 2) | 2/27 (guard 0) |
| DPR 2 + CSS `zoom: 1.1` | 15/25 | 13/25 |

The theme dissolve frozen at frame 8 is exactly two colours, 50/50, in both engines and both techniques at DPR 1, 2 and 3. It was also checked in the real system WKWebView (Safari 26.5.2) at DPR 2.

**Where crispness breaks**

1. **Fractional device scale** (browser zoom, or `zoom` on an ancestor). Art pixels become 2.2 or 2.5 device pixels and masks get resampled. Inline SVG with `crispEdges` stayed two colours at every fractional scale in a small probe (`tests/probe-frac.ts`), though the demo's acorns and numerals still picked up a third colour at 1.25 and 1.5. CSS masks fare worse. The guard (`artPxFor`: pick a tile that is a whole number of both CSS and device pixels) helps in only a few cases. Snapping element origins with `translate` made Chromium worse, so it was dropped.
2. **Fractional transforms.** Anything translated by a sub-pixel amount goes grey in both engines. Springs and the card morph will shimmer mid-flight, which is acceptable, but they must come to rest on whole device pixels.
3. **Fractional layout positions in WebKit.** Chromium snaps a masked box to device pixels and WebKit does not always do so. The lasso at DPR 3 had one blended device row until the demo's line-heights became whole pixels (`13px/18px` instead of `1.4`).

**Guard (proposed for production)**

- The app keeps `WKWebView.pageZoom = 1` and offers UI scale as whole art-pixel steps. macOS backing scale is only ever 1 or 2; "scaled" display modes are downsampled by the window server outside the web view, so the dither is exact in our buffer.
- Dither surfaces sit on whole CSS pixels: masonry rects are integers, and line-heights and paddings near dither are whole px.
- Transforms at rest are rounded to device pixels (`Math.round(x * dpr) / dpr`).
- The crispness test (`tests/crisp.ts`) runs in CI in WebKit at DPR 1 and 2 against Storybook stories of each dither surface.
- On the website at fractional zoom we accept some grey. It still reads as dither.

### Cost

**Real WKWebView** (system WebKit, macOS 26.5.2, Safari 26.5.2 engine): a transparent click-through window at 1440×900, DPR 2. Its `requestAnimationFrame` ran at 60 Hz (the harness used `NSScreen.main`; whether that is the display or the WebKit cap was not separated). Each row is 60 simultaneous reveals of 160×120 cards: 5 runs after a warm-up, repeated 3–4 times, shown as ranges. Times are frame deltas in ms.

| Reveal technique (×60) | mean | p95 |
|---|---|---|
| Baseline: just un-hide 60 images | 16.8–19.2 | 18–22 |
| CSS mask, SVG tiles | 44.3 | 109 |
| CSS mask, PNG tiles | 24.5–34.9 | 36–83 |
| **CSS mask, PNG tiles, image on its own layer** | **18.6–31.1** (typ. ~20) | **27–72** (typ. ~30) |
| CSS mask, PNG tiles, layer only during the reveal | 19.5–22.1 | 26–65 |
| Canvas, one shared ticker | 16.8–25.9 | 21–49 |
| SVG filters (`feImage` + `feTile` + `feComposite`) | 30.1 | 79 |

| ×240 reveals | mean | p95 |
|---|---|---|
| Baseline (one set) | 23.4 | 101 |
| CSS mask, PNG, own layer (one set) | 17.2 | 27 |
| Canvas (one set) | 34.9 | 144 |

| Dissolve, full window 1440×900@2x | mean | p95 | max | dropped (>1.5× median) |
|---|---|---|---|---|
| View transition, PNG tiles | 16.6 | 18–19 | 21–23 | 0 |
| View transition, SVG tiles | 23.2 | 51 | 81 | 29 |
| Overlay fallback, PNG tiles | 16.6 | 18–19 | 26–31 | 0–1 |
| Overlay fallback, SVG tiles | 16.8 | 21 | 37 | 4 |

**Headless Playwright** (`npm run test:cost`, DPR 2, 1440×900, 5 runs). Headless WebKit is noisier and more pessimistic than the real WKWebView. Headless Chromium reports a flat 16.7 ms under every load here, so it tells us only that nothing blocks the main thread. Script time for the canvas ticker was 1–2 ms per reveal burst in WebKit and 5–10 ms in Chromium.

| ×60 reveals (mean / p95 ms) | WebKit 27.2 | Chromium 158 |
|---|---|---|
| Baseline | 17.1 / 21 | 16.7 / 16.8 |
| CSS, SVG tiles | 55.3 / 88 | 16.7 / 16.8 |
| CSS, PNG tiles | 25.6 / 48 | 16.7 / 16.7 |
| CSS, PNG, own layer | 20.7 / 35 | 16.7 / 16.7 |
| Canvas | 21.0 / 37 | 16.8 / 16.7 |
| SVG filters | 32.0 / 80 | 16.8 / 16.8 |
| ×240 canvas | 74.9 / 109 | 27.0 / 33.4 (30 dropped) |
| Dissolve, view transition PNG | 17.2 / 19 | 16.7 / 16.7 |
| Dissolve, view transition SVG | 18.4 / 33 | 16.7 / 16.7 |

**What the numbers say**

- 60 reveals starting on the same frame cost a 60 Hz frame budget a few dropped frames in WebKit with any technique. In the grid, reveals start as each image finishes decoding, so they are naturally staggered. The production grid should still cap starts at about 16 per frame.
- The 8.3 ms budget at 120 Hz was not measured: this harness ran at 60 Hz. The shell-smoothness spike should repeat `native/wkprobe.swift` on the built-in display.
- The library is 43 KB unminified and 13 KB gzipped, including the canvas and filter comparison code. The full kit stylesheet is 45 KB with PNG tiles at 2x (47 KB with SVG). Most of that is the 8×8 tile variables, which production can drop.

## WebKit-specific findings

1. **Masking a view-transition pseudo-element works.** `::view-transition-new(root)` accepts `mask-image`, `mask-size` and `mask-repeat`, plus a stepped `@keyframes` on `mask-image`. This was verified by pixels in Playwright WebKit and in the system WKWebView (Safari 26.5.2): exactly two colours, 50/50, at frame 8. The pseudo's animation appears in `document.getAnimations()` with `effect.pseudoElement === "::view-transition-new(root)"`, so tests can seek and pause it. `::view-transition-group(root)` and `-old(root)` need `animation: none`, and the new snapshot needs `mix-blend-mode: normal` to beat the UA cross-fade.
2. **SVG mask images are expensive when they change.** Every step of a stepped SVG mask is re-rasterised for every element. The same frames as 1-bit PNGs at device resolution are 2–3× cheaper in WebKit (Chromium does not care). The kit writes these PNGs itself with no dependencies: indexed colour, bit depth 1, stored deflate, 113 bytes for a 4×4 tile at 2x. Because PNG tiles are device-resolution, the stylesheet is rebuilt when `devicePixelRatio` changes (a window moving between a 1x and a 2x display).
3. **Give the revealing image its own compositing layer, and keep it.** `will-change: transform` on visible card images helped in WebKit. Toggling it on only for the reveal added a layer-creation hitch on the first frame.
4. **Fractional positions are not snapped for masks** (see crispness above). Chromium snaps them.
5. **Snapshot colour drift:** headless Playwright WebKit rendered the new view-transition snapshot as `#0d100f` against `#0e100f` live (off by one in red). The system WKWebView was exact. It is invisible, but a pixel test must allow it or use the system engine.
6. `mask-image` keyframes animate discretely (no cross-fade) in both engines (`tests/probe-crossfade.ts`). Under a smooth timing function the flip happens halfway through each interval, so the kit uses `steps(1, end)`.
7. Playwright's WebKit build reports "WebKit 27.2", which is newer than the Safari 26 engine we ship on. The two checks that matter (masked view transition and frame cost) were repeated in the system WKWebView with `native/wkprobe.swift`.

## Proposed public API for `@squurl/dither`

Zero runtime dependencies, ES module, side-effect free except `install*`. The names below are what the spike uses.

```ts
// Constants and matrices
export const ART_PX = 2;
export type BayerSize = 2 | 4 | 8;
export function bayer(n: BayerSize): Uint8Array;                    // indices 0..n²-1
export function thresholdBitmap(n: BayerSize, level: number): Bitmap;
export interface Bitmap { w: number; h: number; bits: Uint8Array }

// Tiles and fades (masks over any token colour)
export type TileFormat = "png" | "svg";                              // png default in the app
export interface MaskTile { url: string; width: number; height: number; repeat: string; position: string }
export function thresholdTile(n: BayerSize, level: number, artPx?: number, enc?: { format?: TileFormat; deviceScale?: number }): MaskTile;
export function fadeStrip(o: { length: number; direction: "up" | "down" | "left" | "right"; n?: BayerSize; from?: number; to?: number; artPx?: number }): MaskTile;
export function maskDeclarations(t: MaskTile): Record<string, string>;

// Stylesheet: --sq-dither-4-0..16 variables, .sq-reveal, the dissolve, .sq-lasso
export function installKit(doc?: Document, o?: { format?: TileFormat; artPx?: number }): () => void;

// Previews (pure; the Swift core can port encodePreview line for line)
export interface Preview { v: 1; w: number; h: number; b: string }
export function encodePreview(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, o?: { maxWidth?: number; maxCells?: number }): Preview;
export function previewMaskUrl(p: Preview, invert?: boolean): string;
export function previewLayout(p: Preview, boxW: number, boxH: number): { cell: number; width: number; height: number; left: number; top: number };

// Motion
export function revealWithCss(el: HTMLElement): Promise<void>;     // adds .sq-reveal, resolves at animationend
export function dissolve(update: () => void, o?: { duration?: number; mode?: "auto" | "view-transition" | "overlay" | "instant" }): { mode: string; ready: Promise<void>; finished: Promise<void> };

// Marks
export function acornSvg(o?: { scale?: number; fill?: string; bloom?: { fill?: string; opacity?: number } | false; title?: string }): string;
export function acornPath(scale?: number): string;
export function numeralSvg(text: string, scale?: number, fill?: string): string;
export function steppedOutlineSvg(w: number, h: number, o?: { radius?: number; thickness?: number; fill?: string }): string;
```

Left out on purpose: the canvas and SVG-filter reveals (comparison only), `artPxFor` and the `guard` option (they do not work well enough), and `snapToDevicePixels` (it made Chromium worse). React wrappers belong in `packages/ui` (for example `<Dither level>`, `<Acorn>`, `useReveal()`), not here.

**Core API impact:** the core should store `preview` per media item as the JSON above (at most about 400 bytes) and return it with list results, so the grid can paint previews before any thumbnail request. `encodePreview` is about 60 lines and should be ported to Swift (Accelerate for the downsample) so the core computes it at ingest. This is a contract change for the orchestrator to schedule.

## Needs Will (visual decisions, not made here)

- **Preview polarity in dark theme.** In the spike the dark theme inverts the bits, so text-coloured dots sit where the image is light and the preview stays a positive. Without the inversion it reads as a negative. Screenshot: `dither-reveal-frames.png`, bottom row.
- **Bloom strength** (30% here) and whether the halo should be 4- or 8-neighbour.
- **Lasso look:** dashes of 2 art pixels, ink on paper, marching 120 ms per step. "Checker" could instead mean a 2-row checkerboard border.
- **Numerals:** the 3×5 bitmap face in the spike, or Geist Pixel. The plan names Geist Pixel; it was not vendored here.
- **Dissolve grain:** 4×4 over 16 frames as built. 8×8 over 32 frames is one option change and looks finer.

## Screenshots

- `assets/dither-tiles.png`: threshold tiles (2, 4, 8), shadows and fades in both themes.
- `assets/dither-reveal-frames.png`: preview only, then reveal frames 1, 4, 8 and 12, then loaded, light over dark.
- `assets/dither-pieces.png`: acorn at 1–6×, bloom, numerals, selection outlines, lasso.
- `assets/dither-dissolve-midway.png`: the view-transition dissolve frozen at frame 8 of 16 (WebKit).

![tiles](assets/dither-tiles.png)
![reveal](assets/dither-reveal-frames.png)
![pieces](assets/dither-pieces.png)
![dissolve](assets/dither-dissolve-midway.png)
