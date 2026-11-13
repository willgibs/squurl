# Learnings

Append-only. Dated, one line each, five lines or fewer per task. Things the next agent would otherwise rediscover.

- 2026-11-13 Apple's MobileCLIP and MobileCLIP2 weights are research-only (`apple-amlr`), so they cannot ship. SigLIP 2 (Apache-2.0) is the chosen embedding model.
- 2026-11-13 tldraw needs a license key for production use (paid, or free with a watermark), so the Boards canvas is our own engine.
- 2026-11-13 WKWebView has historically capped `requestAnimationFrame` at 60 fps through the `PreferPageRenderingUpdatesNear60FPSEnabled` preference. Reports conflict on macOS 26: measure before assuming either way.
- 2026-11-13 WKWebView has no `-webkit-app-region`; window dragging needs native drag regions.
- 2026-11-13 Dev machine is Apple Silicon on macOS 26 with Xcode 26, Swift 6.3, Node 22 and pnpm 9. The built-in display is 120 Hz and the external one is 60 Hz, so frame-rate tests must run on the built-in display.
- 2026-11-13 Vite module scripts do not load from a file:// URL in WKWebView unless the private `allowFileAccessFromFileURLs` preference is set (the app does so until the custom URL scheme lands). Verified by evaluating JS in the real app, since screencapture and System Events are not permitted here.
- 2026-11-13 Versions are pinned exactly: TypeScript 7.0.2 (native compiler, still `tsc`), Vite 8, Vitest 5, Biome 2.6; tests import `./index.ts` and rely on `allowImportingTsExtensions`.
- 2026-11-13 Measured on macOS 26.5: WKWebView rAF runs at 60 Hz on a 120 Hz display by default; `-[WKPreferences _setEnabled:forFeature:]` with `PreferPageRenderingUpdatesNear60FPSEnabled=false` gives ~120 Hz. Compositor (transform/opacity) CSS and Web Animations get CA frame-rate range 80-120 either way.
- 2026-11-13 WKURLSchemeHandler: never call didReceive/didFinish after `stop` (ObjC exception, crash); WebKit's video loader issues ~200 tiny Range requests per clip and seeks fine with 206 responses.
- 2026-11-13 Inserting ~500 <img> in one frame stalls the WKWebView page 100-400 ms; 25 per frame is clean. Big bridge replies are ~3x faster as a JSON string than as an object graph.
- 2026-11-13 COOP/COEP on a custom scheme does not make the page crossOriginIsolated; performance.now() stays at 1 ms. Use a native display link for frame probes.
- 2026-11-13 NSColorSampler runs in a system XPC service that stays on screen if the app quits mid-sample; NSDraggingItem file writers need absolute file URLs.
- 2026-11-13 Masonry: 50k-item shortest-column layout costs about 1 ms in WebKit and Chromium, so recompute it on every column change. Lay out compact pages strictly in order (placement depends on every earlier item), so fetch all layout pages eagerly; they total about 1 MB.
- 2026-11-13 WebKit: reading getComputedStyle(el).transform then cancelling animations card by card forces a style recalc per card (35-56 ms for about 40 cards). Read everything first, then cancel.
- 2026-11-13 WebKit clamps performance.now() to 1 ms unless the page is cross-origin isolated (COOP same-origin plus COEP require-corp) and has no Long Tasks API, so frame probes need the isolation headers or native signposts.
- 2026-11-13 Morph: Motion layoutId flies the returning image inside the scroller, where it is clipped and stacked under the overlay, and it dropped more frames in WebKit. A WAAPI FLIP from a fixed overlay with a linear() spring is the pick (docs/spikes/masonry.md).
- 2026-11-13 Several lanes running headless browsers at once pushed load average above 130 and inflated WebKit frame times by 2-5x. Note the load average next to any perf number.
- 2026-11-13 Masking `::view-transition-new(root)` with stepped `mask-image` keyframes works in the system WKWebView (Safari 26.5); its animation is in `document.getAnimations()` so tests can pause and seek it.
- 2026-11-13 In WebKit, changing SVG data-URL mask images is 2–3× costlier than 1-bit PNG tiles at device resolution (the dissolve went from 29 dropped frames to 0). Use PNG for any mask that animates.
- 2026-11-13 Dither is only crisp at integer device scale with boxes on whole CSS px: fractional zoom, sub-pixel transforms, and (in WebKit) fractional layout positions such as `line-height: 1.4` all add grey. Keep WKWebView `pageZoom` at 1.
- 2026-11-13 Headless Chromium reports a flat 16.7 ms rAF under any load and headless Playwright WebKit is noisy; measure frame cost in a real WKWebView (`spikes/dither/native/wkprobe.swift`, transparent window, runs at 60 Hz).
- 2026-11-13 The `swift` script driver treats `@arg` as a response file and splices its contents into argv; pass file paths with another prefix.
- 2026-11-13 Zod 4 counts string length in Unicode code points (as JSON Schema does). Swift must use `unicodeScalars.count`, not `count` or `utf16.count`, or emoji titles validate differently.
- 2026-11-13 `ISO8601DateFormatter` uses the Julian calendar before 1582 while JavaScript uses proleptic Gregorian; the API wire timestamp is exactly `yyyy-MM-ddTHH:mm:ss.SSSZ` with a hand-rolled Swift coder (`APICoders`).
- 2026-11-13 Zod 4 JSON Schema in the default output mode says `additionalProperties: false` although `z.object` strips unknown keys; generate with `io: "input"` so the schema matches Zod.
- 2026-11-13 quicktype flattens discriminated unions into structs of optionals and crashes on recursive types; swift-openapi-generator drops nullable fields and rejects tuples. The API uses its own generator (docs/spikes/api-codegen.md).
- 2026-11-13 `.brand<Name>()` with a still-generic `Name` widens to `unknown` through helpers; keep the generated `zod-parity.gen.ts` assertions, which catch it.
- 2026-11-13 GRDB 7.12.0 builds its system-SQLite target with `SQLITE_ENABLE_FTS5`; macOS 26 ships SQLite 3.51, so `concat_ws`, row-value keyset comparisons and FTS5 all work. A table with a TEXT primary key needs an explicit `INTEGER PRIMARY KEY` (items use `rid`) before its rowid can key an FTS index: VACUUM may renumber implicit rowids.
- 2026-11-13 Store writes go only through `WriteTx` (insert, update, delete), which records the change-feed row, stamps `rev` and captures the inverse; never write tables directly, or undo and sync silently break. Cascading deletes are done row by row in `Schema.dependents` so they are undoable.
- 2026-11-13 Swift Testing: a nested `try #require(... try #require(x) ...)` fails to compile ("recursive expansion of macro"); hoist the inner one into a `let`.
- 2026-11-13 A fresh worktree has no node_modules: run `pnpm install --frozen-lockfile` before `just verify`, or biome is "not found".
- 2026-11-13 Workbench: Playwright WebKit on macOS does not Tab to buttons (Safari default), so focus with `locator.focus()` before key presses; finished CSS animations vanish from `document.getAnimations()`, so start motion in the filmstrip `trigger`. Screenshot matrix of 16 images takes about 5 s.
- 2026-11-13 squurl-media error responses need the CORS headers too: a 404 without `Access-Control-Allow-Origin` reaches a cross-origin `fetch` as "TypeError: Load failed", not a status.
- 2026-11-13 Key live WKURLSchemeTasks by a never-reused counter, not `ObjectIdentifier`: a freed task's address can be reused, so a late chunk could land on the wrong request.
- 2026-11-13 With a transparent title bar, full-size content and an empty unified toolbar, clicks in the title-bar strip hit-test to the web view, so page drag regions and buttons there both work.
- 2026-11-13 A non-Swift file in a SwiftPM target folder (e.g. SquurlShell/BRIDGE.md) prints "found 1 file(s) which are unhandled" until Package.swift excludes it. In zsh, `log` is a builtin: use `/usr/bin/log show`.
