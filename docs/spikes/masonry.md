# Spike: 50k masonry grid, interactions and the card morph

Date: 2026-11-13 · Branch: `lane/spike/masonry` · Code: `spikes/masonry/` (standalone Vite + React 19 + TypeScript, throwaway)

## Recommendation

1. **Our own layout model, not a library.** The layout model is a pure function from compact rows `[id, w, h]` to whole-pixel rectangles stored in typed arrays, using shortest-column placement. It also keeps a per-column index list, so every query is a binary search per column. It handles 50,000 items in about 1 ms in both engines. Every interaction reads this model, never the DOM: windowing, lasso hit-testing, arrow keys, the anchor during relayout and the morph's source rectangle.
2. **Windowing with keyed cards.** Only cards in the viewport plus 600 px overscan are mounted (25–90 cards depending on column count). Cards are absolutely positioned with `transform`, keyed by item id, `memo`ised, and rendered from an external store (`useSyncExternalStore`). The scroll handler commits with `flushSync`, so the work lands in the same frame. The grid's own JS costs 0.3–0.8 ms per frame at p50, under 2.5 ms at p95.
3. **A fast-scroll gate.** Above about 4 px/ms, newly mounted cards show their placeholder colour and do not request an image. Images load when the scroll settles (90 ms idle). Without the gate, a 6000 px/s flick in WebKit dropped noticeably more frames, and the content process held about 300 MB more decoded image memory (numbers below).
4. **The morph is a hand-rolled FLIP using the Web Animations API (WAAPI), not Motion.** The source card is pinned and hidden. The flying image lives in a fixed overlay layer for the whole flight and runs a compositor `transform` animation whose spring is sampled into a CSS `linear()` easing. A reversal mid-flight reads the current computed transform and starts from there. Reasons are in the Morph section.
5. **Data contract: fetch every compact layout page eagerly and in order, then fetch records lazily for visible ids, one batch per frame.** Masonry placement only depends on earlier items, so appending page k never moves anything before it. The pages are tiny: 50k rows are about 1 MB of JSON and parse in 2–3 ms. The scrollbar uses an estimated height until every page has arrived.

## How to run

```
cd spikes/masonry
npm install
npx playwright install webkit chromium     # browsers for measurement
npm run images                             # 600 procedural JPEG thumbnails into public/img (gitignored)
npm run build && npm run preview           # http://localhost:4317  (?morph=motion, ?gate=0, ?n=, ?latency=, ?cols=)
npm run bench:layout                       # Node: correctness checks + layout timings
node scripts/smoke.mjs                     # functional checks of every interaction, both engines, both morphs
node scripts/measure.mjs webkit chromium   # frame/mount/memory numbers -> results/*.json
node scripts/probe-relayout.mjs            # relayout cost breakdown
node scripts/shots.mjs                     # screenshots
```

The images are original procedural art (gradients, shapes and a number), 540 px wide, 53 KB on average, generated locally. Their aspect ratios mimic a design library: desktop and phone screenshots, posters, squares, full-page captures and banners. Each item URL is unique (`?i=<id>`), so 50k items mean 50k distinct image resources that each get decoded. That makes decoding cost real rather than cached. Nothing is fetched from the network.

## What was built

| Piece | File | Notes |
|---|---|---|
| Layout | `src/layout.ts` | `computeLayout`, `createLayout` + `appendRows` (prefix-stable), `queryRect`, `neighbor`, `indexOfId`. Checked against brute force in `scripts/bench-layout.ts`. |
| Store + windowing | `src/controller.ts` | State outside React, overscan, pins, fast-scroll gate, record batching, relayout with FLIP. |
| Grid | `src/Grid.tsx` | Keyed cards, focus ring, lasso overlay, pointer + keyboard handling. |
| Selection | `src/selection.ts` | Select-all is a flag plus an exception set, so Cmd-A on 50k allocates nothing. |
| Morph (WAAPI) | `src/morphWaapi.tsx` | Overlay FLIP, interruptible, `go(id)` for arrow keys in the focused view. |
| Morph (Motion) | `src/morphMotion.tsx` | `layoutId` shared-element version, lazy chunk. |
| Mock core | `src/source.ts` | `query → {queryId,total,pageSize}`, `page(q,k) → Row[]`, `records(ids)`; JSON string boundary; adjustable latency. |
| Probe | `src/perf.ts`, `src/testApi.ts` | rAF intervals, grid work per frame, mounts per frame, long tasks, scripted scenarios. |

Smoke test (`scripts/smoke.mjs`) passes in WebKit and Chromium for both morph variants. It checks:

- 50k laid out, and scrollHeight equals the layout height
- fewer than 200 cards in the DOM, each with a real `<img>`
- arrow-key focus moves and the focus ring is drawn
- Cmd-A selects 50,000
- click plus Cmd-click selects 2
- the lasso selects by hit-testing the model, autoscrolls at the bottom edge, and grows the selection while scrolling
- 2 and 8 columns both work, including the bottom of a 21 M px tall 2-column layout
- the morph (open, close, two mid-flight reversals, navigate while focused, close onto a card that had to be scrolled into view) settles with no pins and no hidden card left behind
- no page errors

Screenshots (headless WebKit, 1280×800):

| Grid | Lasso + focus ring | Relayout 5 → 3 mid-animation |
|---|---|---|
| ![grid](assets/masonry-grid.jpg) | ![lasso](assets/masonry-lasso.jpg) | ![relayout](assets/masonry-relayout-mid.jpg) |

| WAAPI morph mid-flight | Motion morph closing (clipped, under the backdrop) |
|---|---|
| ![morph](assets/masonry-morph-mid.jpg) | ![motion](assets/masonry-motion-close-mid.jpg) |

Styling is neutral spike styling; it implies no visual decision.

## Numbers

**Read this first.**
- These come from headless Playwright WebKit 27.2 (Playwright build 2388) and Chromium 158 on an M3 Max, at 1440×900 @2x.
- **Headless WebKit approximates Safari's engine but is not WKWebView.** It has a different process host, no real display link and no threaded UI-process scrolling. Its rAF runs on a 60 Hz timer, so 120 Hz cannot be observed at all.
- **The machine was heavily loaded by other lanes during the 3-run pass** (load average 135–176). Treat absolute frame times as pessimistic, especially WebKit's, which spans more processes. Treat the relative comparisons (gate vs no gate, WAAPI vs Motion) and the in-JS work numbers as the signal.
- An earlier single run under lighter load is shown where it differs.

Probe definitions:

- **rAF interval:** time between animation frames (60 Hz = 16.7 ms).
- **dropped:** frames longer than 1.5 × the median interval.
- **work:** the grid's own JS per frame (window query + React render/commit, from `performance.now()` with cross-origin isolation on, so it is not clamped to 1 ms).
- **mounts:** new cards per frame.
- **Long tasks:** Chromium only, because WebKit has no Long Tasks API.

### Layout function (50,000 items)

| | Node 22 | WebKit | Chromium |
|---|---|---|---|
| `computeLayout`, 2 / 5 / 8 cols (median) | 1.9 / 2.1–2.7 / 1.9 ms | 0.5–1.4 / 0.7–0.9 / 1.0 ms | 0.7 / 0.8–0.9 / 1.1–1.2 ms |
| `appendRows`, one 1,000-row page | 0.13 ms | n/a | n/a |
| `JSON.parse` of 50k compact rows (~1 MB) | 5.3 ms | 2.0–2.5 ms | 2.1–3.3 ms |
| 1,000 viewport `queryRect` calls | 0.4 ms total | n/a | n/a |

Layout is never the bottleneck. Recomputing all 50k on every column change is cheaper than any caching scheme would be worth.

### Scrolling 50,000 items (5 cols, scripted `scrollTop` per rAF, 5 s each)

| Scenario | Engine | rAF p50 / p95 / worst | dropped | work p50 / p95 / worst | mounts/frame p50 / p95 / worst | image coverage |
|---|---|---|---|---|---|---|
| Flick 6,000 px/s, gate on | WebKit (light load, 1 run) | 16.7 / 19.8 / 80 ms | 8 / 292 | 0.6 / 1.5 / 8.1 ms | 2 / 3 / 5 | 12% |
| | WebKit (loaded, median of 3) | 16.6 / 53 / 263 ms | 36 / 237 | 0.6 / 2.3 / 14 ms | – / 5 / 25 | 12% |
| | Chromium (median of 3) | 16.7 / 16.7 / 900* ms | 0 / 300 | 0.5 / 0.7 / 1.9 ms | – / 3 / 38 | 2% |
| Flick 6,000 px/s, **gate off** | WebKit (light load) | 16.7 / 39 / 159 ms | **45** / 253 | 0.8 / 1.7 / 6.3 ms | 2 / 4 / 14 | 91% |
| | WebKit (loaded) | 17.3 / 46 / 188 ms | 45 / 221 | 0.8 / 1.7 / 5.3 ms | – / 6 / 17 | 94% |
| | Chromium | 16.7 / 16.7 / 500 ms | 5 / 285 | 0.6 / 1.2 / 24 ms | – / 3 / 35 | 75% |
| Flick 2,000 px/s | WebKit (light load) | 16.7 / 18.0 / 28 ms | 4 / 300 | 0.3 / 0.8 / 1.6 ms | 0 / 2 / 3 | 100% |
| | Chromium | 16.7 / 16.7 / 50 ms | 1 / 299 | 0.3 / 0.5 / 11.5 ms | – / 2 / 4 | 100% |
| Scrollbar sweep through all 50k (3.37 M px) in 5 s | WebKit (light load) | 16.7 / 17.8 / 65 ms | 2 / 297 | 0.6 / 0.8 / 2.5 ms | 36 / 40 / 42 | 1% |
| | WebKit (loaded) | 16.7 / 33 / 183 ms | 34 / 280 | 0.8 / 1.8 / 15 ms | – / 40 / 44 | 2% |
| | Chromium | 16.7 / 16.7 / 33 ms | 0 / 300 | 0.4 / 0.6 / 11.7 ms | – / 41 / 43 | 1% |

\* A single first-frame stall in one of three runs. The other two runs had a worst frame of 16.7 ms.

What this says:

- The grid's JS is cheap even at the extreme. In the full sweep, every frame mounts about 40 brand-new cards, and the React commit still costs 0.4–0.8 ms at p50.
- What hurts in WebKit is image work. Turning the gate off multiplies dropped frames by roughly 5 at 6,000 px/s under light load, and raises the WebContent footprint (below).
- Chromium holds 60 Hz in every scroll scenario.
- The 8.3 ms (120 Hz) budget cannot be checked headless. The JS share of it is comfortably inside budget; raster and decode are the unknowns.

### Morph (4 open/close cycles, 2 mid-flight reversals, 3 navigations while focused, close onto a revealed card)

| Variant | Engine | rAF p50 / p95 / p99 / worst | dropped | JS work worst |
|---|---|---|---|---|
| WAAPI FLIP | WebKit (light load) | 16.7 / 17.7 / 18.0 / 70 ms | **2** / 509 | 2.0 ms |
| | WebKit (loaded, 3 runs) | 16.7 / 17.7 / – / 93 ms | **4** / 504 | 10 ms |
| | Chromium | 16.7 / 16.7 / – / 16.7 ms | 0 / 511 | 1.9 ms |
| Motion `layoutId` | WebKit (light load) | 16.7 / 18.0 / 63 / 79 ms | **19** / 492 | 5.9 ms |
| | WebKit (loaded, 3 runs) | 16.7 / 18.7 / – / 612 ms | **9** / 509 | 258 ms |
| | Chromium | 16.7 / 16.7 / – / 16.7 ms | 0 / 512 | 2.6 ms |

The morph runs 37 mounts in its worst frame because closing onto a card reveals it, which scrolls the grid behind the overlay.

### Animated relayout (column slider: 3, 8, 2, 6, 4, 7, 5, then an interruption 80 ms in)

A synchronous `relayout()` costs 3.5–9 ms in WebKit and 4–16 ms in Chromium in the best probe runs (`probe-relayout.mjs`). That covers capturing in-flight transforms, recomputing all 50k, committing, writing the anchored scroll position, and starting about 40 WAAPI animations. A typical split is capture ≤3 ms, layout about 1 ms, commit about 1.5–2.5 ms, scroll write about 1.5 ms, and animation start about 1 ms. Under contention, single calls reached 44 ms in the probe and 118 ms in the loaded `measure.mjs` pass. At 120 Hz this is one dropped frame at the moment of the change, which is acceptable for a slider step but worth re-checking in the shell. The first version took **35–56 ms in WebKit**; see the first pitfall.

### Data contract under latency (re-query, then scroll at 3,000 px/s while pages arrive)

| Latency per call | First page visible | All 50 pages laid out | dropped (WebKit / Chromium) | JS work worst |
|---|---|---|---|---|
| 40 ms | 86 ms | 0.7 s | 0 / 0 | 1.6 ms |
| 400 ms | 0.83 s | 7.7 s | 7–12 / 5 | 1.7 ms (WebKit), 28 ms (Chromium, one frame) |

Appending a page costs about 0.1 ms. Pages arriving never cause a visible jump: earlier items never move, and the scrollbar height is an estimate that converges.

### Memory (resident size of the whole browser process tree, MB)

| | WebKit total (WebContent) | Chromium total (renderer) |
|---|---|---|
| Idle after load, 50k laid out | 487–573 (268–342) | 414–529 (199–302) |
| After the scroll scenarios, gate on | 416–716 (190–461) | 358–446 (200–283) |
| After 3 × 5 s flicks, **gate off** | 687 (485) | 944 (719) |
| JS heap (Chromium only) | n/a | 97–103 MB, of which roughly 20 MB is 50k rows plus layout arrays; the rest is React, the mock and the test harness |

The headless numbers include Playwright's own browser and GPU processes, so they are not comparable to the 250 MB idle budget. The real figure to check is WKWebView's WebContent footprint plus the app process. The useful signal here is the gate-off growth: decoded images are the memory risk, not the layout.

### Bundle

- App plus React 19: 65.6 KB gzipped, plus a 5.8 KB shared chunk.
- **Motion adds 42.3 KB gzipped** (its lazy chunk with `AnimatePresence` and layout projection). That is 14% of the 300 KB initial-JS budget, for one animation.

## Morph: WAAPI FLIP vs Motion

**Pick: the hand-rolled WAAPI FLIP**, for these reasons:

1. **It was smoother in WebKit.** It dropped 2–4 frames over the scenario; Motion dropped 9–19. Motion's p99 was 63 ms against 18 ms. Motion measures with `getBoundingClientRect` and runs its projection on the main thread every frame. The WAAPI `transform` animation runs on the compositor once started. Chromium could not tell the two apart.
2. **There is no clipping or stacking problem.** With `layoutId`, the returning image animates *inside the grid card*, so it is clipped by the scroller's `overflow`, sits under the fading backdrop and the toolbar, and can't escape the card's rounded clip without special-casing (see the screenshot). The FLIP image lives in a fixed overlay for the whole flight and hands off to the card only when it lands.
3. **The model already knows the rectangles.** The source rect comes from the layout model, so nothing needs measuring. Motion re-measures the DOM, and its card side must be a `motion.*` component that exists before the open starts. That costs a render of the pinned card in its morph mode one frame earlier.
4. **It is cheaper:** 0 KB versus 42 KB gzipped, and no React re-render per animation frame.
5. **Interruptibility is equal in practice.** Both reverse mid-flight from the current visual position, and the smoke test exercises reversal both ways. Motion keeps velocity on reversal; WAAPI restarts from zero velocity, because a sampled `linear()` spring has no velocity input. With these stiff springs (380/36, settling in about 400 ms) the difference is hard to see. If Will wants momentum-perfect reversals or gesture-driven drags, a small velocity-aware spring driver (rAF on the transform only) can replace `linear()` without changing the architecture.

Motion remains reasonable for small, contained UI motion such as toolbars, menus and toasts, if the stack wants it. It should not own the grid or the morph.

## Pitfalls found

1. **Interleaved style reads and writes during relayout.** Reading `getComputedStyle(el).transform` and then cancelling each card's animation forced one style recalc per card: 35–56 ms per relayout in WebKit and 5 ms in Chromium. Reading all transforms first and cancelling afterwards brought it to about 1 ms. Production rule: animation capture is always two-phase.
2. **The masonry scroll height gets very large.** 50k items at 2 columns in a 1,400 px window is 21–23 M px tall. Both engines honoured it, and the smoke test checks the bottom renders. Engines cap layout around 33.5 M px (2^25, from 1/64 px layout units). 100k items at 2 columns would overflow, so production needs either a minimum column count by library size or scaled virtual scroll coordinates.
3. **Pages must be appended in order.** A masonry item's position depends on every item before it, so you cannot jump to page 40 and lay it out. Fetch all compact pages eagerly; they are cheap. Do not try to window the layout rows themselves.
4. **Images, not React, are the frame-time and memory cost in WebKit.** Gate image requests by scroll speed. Use `decoding="async"`, fade the image in on load, and keep a placeholder colour per item. Serve thumbnails sized to about twice the column width, never originals.
5. **Pinned cards must survive windowing.** The morph source and the cards leaving during a relayout are pinned explicitly (`pin`/`unpin`, plus transient pins for the animation's duration). Otherwise windowing unmounts the element mid-flight.
6. **Anchor on relayout.** Without an anchor, changing columns throws the user to a random place. Anchor to the focused card if it is on screen, else to the card nearest the top edge, and write the new `scrollTop` after committing the new spacer height. Writing it before the commit gets clamped.
7. **Overlays must ride the same animation as their card.** The focus ring snaps to the final rectangle while cards are still in flight (visible in the relayout screenshot). Give rings and selection outlines the same FLIP, or draw them inside the card.
8. **Timers and APIs differ in WebKit.** `performance.now()` is clamped to 1 ms unless the page is cross-origin isolated (COOP plus COEP). WebKit has no Long Tasks API. Headless rAF is a 60 Hz timer. The production frame probe needs the app's `squurl-app://` scheme handler to send COOP/COEP, or native signposts.
9. **Synthetic selection must stay symbolic.** Select-all and a lasso across thousands of items must not materialise per-item state in React. The `Selection` value is passed down as a boolean per mounted card only.
10. **The compact row has no placeholder colour.** Placeholders currently come from the record, which arrives one round trip later, so a card first shows grey. The contract question is below.

## Proposed API for the production grid

The grid has three layers, so the layout and queries can be tested without React and reused by Boards and the site demo.

```ts
// packages/ui/masonry/layout.ts — pure, no DOM, no React (the spike's layout.ts, hardened)
export type Row = readonly [id: number, width: number, height: number];
export interface Layout { /* typed arrays: ids, rects, columns, colOf, posInCol */ }
export function createLayout(cols: number, gap: number, width: number, capacity?: number): Layout;
export function appendRows(l: Layout, rows: ArrayLike<Row>): void;      // prefix-stable
export function queryRect(l: Layout, x0: number, y0: number, x1: number, y1: number, out?: number[]): number[];
export function neighbor(l: Layout, index: number, dir: 'up' | 'down' | 'left' | 'right'): number;
export function rectOf(l: Layout, index: number): Rect;
export function indexOfId(l: Layout, id: number): number;

// packages/ui/masonry/MasonryGrid.tsx
export interface MasonryGridProps<R> {
  /** From packages/data: the windowed query (queryId, total, ordered pages of Row). */
  query: LayoutQuery;
  /** Full records for visible ids; the grid calls requestRecords once per frame. */
  getRecord(id: number): R | undefined;
  requestRecords(ids: number[]): void;
  columns: number;                       // 2..8; changes animate visible cards only
  gap?: number;
  padding?: number;
  overscanPx?: number;                   // default 600
  fastScrollPxPerMs?: number;            // default 4; above it, no image requests
  selection: Selection;                  // { all, set } value object
  onSelectionChange(next: Selection, reason: 'click' | 'toggle' | 'lasso' | 'all' | 'keyboard'): void;
  focusedId: number | null;
  onFocusChange(id: number | null): void;
  onOpen(id: number): void;              // double-click, Space or Enter
  renderCard(rec: R | undefined, state: CardState): React.ReactNode;   // cheap, memo-friendly
}
export interface CardState { selected: boolean; focused: boolean; imageAllowed: boolean; width: number; height: number }

export interface MasonryHandle {
  rectOf(id: number): Rect | null;       // viewport rect from the model, for morphs and context menus
  scrollToId(id: number, align?: 'nearest' | 'center'): void;
  pin(id: number): () => void;           // returns unpin; pinned cards are always mounted
  setHidden(id: number | null): void;
}

// packages/ui/masonry/FocusMorph.tsx — the WAAPI shared-element transition
export interface FocusMorphHandle { open(id: number): void; close(): void; go(id: number): void; readonly openId: number }
export function FocusMorph(props: { grid: React.RefObject<MasonryHandle>; getSrc(id: number): string; spring?: Spring;
  reducedMotion?: boolean; children?: React.ReactNode /* focused-view chrome */ }): JSX.Element;
```

Rules that go with it:

- State lives in a small external store, not React state.
- The scroll handler runs the window query and commits with `flushSync`.
- Cards are keyed by id and positioned by `transform`.
- Only `transform` and `opacity` animate.
- Reduced motion turns the morph into a 160 ms crossfade and the relayout into an instant jump.

**Contract question for the orchestrator** (this is not a change made here): consider an optional fourth compact-row field for the placeholder, either the dominant colour as a 24-bit integer or a flag that a 1-bit dither preview exists. Then the first painted frame is never grey. Today it would arrive with the record, one round trip later. This is an API schema change, so it belongs in its own contract-first PR if wanted.

## Must be re-measured inside the real shell (WKWebView, macOS 26, built-in 120 Hz display)

1. **rAF rate.** Whether WKWebView delivers 120 Hz, or 60 because of `PreferPageRenderingUpdatesNear60FPSEnabled` (see `docs/notes/shell-and-webkit.md`). Every frame number above is at 60 Hz.
2. **Threaded scrolling.** WKWebView scrolls on the UI process's scrolling thread, and JS sees scroll events late. Fast trackpad flicks with momentum may show unmounted gaps that the headless synchronous `scrollTop` test cannot produce. Tune overscan (and possibly overscan in the scroll direction) with real trackpad input.
3. **Image path.** Throughput and decode of 50k distinct URLs through the `squurl-media://` `WKURLSchemeHandler`, at the real thumbnail sizes and at @2x, plus whether the gate threshold of 4 px/ms is right.
4. **Memory** of the WebContent process and the app, with Instruments or `footprint`, against the 250 MB idle budget, after a long scroll session.
5. **Morph and relayout pacing at 120 Hz**, including GPU-process cost of about 40 simultaneous transform animations at @2x with 8 columns.
6. **Bridge latency and parse cost** for `items.query` pages and record batches over the real IPC, instead of `setTimeout` plus `JSON.parse`.
7. **The relayout capture cost** (pitfall 1) in the real engine, and the 21 M px scroll height at 2 columns.

## Not done or uncertain

- Measurements ran while other lanes saturated the machine (load average above 130). Re-run `measure.mjs` on an idle machine before quoting absolute WebKit numbers.
- The focus ring does not ride the relayout animation (pitfall 7).
- Range selection with Shift-click, drag-out and context menus are out of scope.
- The lasso starts from any drag, card or gap. Whether a drag on a card should instead start drag-out is an interaction decision for Will.
