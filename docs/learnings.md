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
