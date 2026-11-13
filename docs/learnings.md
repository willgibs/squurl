# Learnings

Append-only. Dated, one line each, five lines or fewer per task. Things the next agent would otherwise rediscover.

- 2026-11-13 Apple's MobileCLIP and MobileCLIP2 weights are research-only (`apple-amlr`), so they cannot ship. SigLIP 2 (Apache-2.0) is the chosen embedding model.
- 2026-11-13 tldraw needs a license key for production use (paid, or free with a watermark), so the Boards canvas is our own engine.
- 2026-11-13 WKWebView has historically capped `requestAnimationFrame` at 60 fps through the `PreferPageRenderingUpdatesNear60FPSEnabled` preference. Reports conflict on macOS 26: measure before assuming either way.
- 2026-11-13 WKWebView has no `-webkit-app-region`; window dragging needs native drag regions.
- 2026-11-13 Dev machine is Apple Silicon on macOS 26 with Xcode 26, Swift 6.3, Node 22 and pnpm 9. The built-in display is 120 Hz and the external one is 60 Hz, so frame-rate tests must run on the built-in display.
