# Spike: native shell (AppKit + WKWebView)

Date: 2026-11-13. Machine: Apple M3 Max, macOS 26.5.2 (25F84), Xcode 26.6, Swift 6.3.3.
All frame-rate numbers were measured on the **Built-in Retina Display** (`maximumFramesPerSecond == 120`), with the window on that screen, visible, key and the app active. The harness checks and records this on every run. The 60 Hz Studio Display was never used.

**Verdict.** The foundation can be smooth, with one condition: **out of the box, WKWebView on macOS 26 still caps main-thread rendering at 60 Hz.** The private `PreferPageRenderingUpdatesNear60FPSEnabled` override removes the cap (measured 119–120 fps). Compositor animations (CSS or Web Animations on `transform`/`opacity`) already ask for 120 Hz without the override. Everything else asked for works: the schemes, Range/seek, HEIC, the bridge, the chrome, the menu, Quick Look, drag-out and the colour sampler. The real smoothness risk is not WebKit. It is how much work the page does in one frame (see Q3).

Caveat on timings: other agents were running builds while I measured (load average 30–250 on 16 cores). The frame-rate results are clean and repeatable. Latency and throughput numbers are upper bounds, so treat them as "at least this good".

## How to run

```
cd spikes/shell
swift build
.build/debug/ShellSpike gen generated          # 20 s 720p MP4 (20 MB) + 500 thumbnails as JPEG and HEIC (~1-2 min)
scripts/run.sh fps                              # -> results/fps.json   (add --no60 to apply the override)
scripts/run.sh fps-anim [--no60]                # CSS / Web Animations / main-thread animation + layer-tree probe
scripts/run.sh media                            # squurl-media:// Range + video seek check
scripts/run.sh images --format jpeg|heic [--batch 25] [--wait load] [--no60]
scripts/run.sh bridge --no60 [--coi]
scripts/run.sh chrome
scripts/run.sh islands --no60                   # menu (auto-picked), Quick Look, synthetic drag
scripts/run.sh sampler                          # starts NSColorSampler, quits after 1.2 s
.build/debug/ShellSpike --test demo --web web --media generated --no60   # interactive; Cmd-Q to quit
```

Each run is about 3–12 s. The app quits itself and the script `pkill`s anything left. Nothing needed a `.app` bundle: activation, WKWebView, custom schemes, Quick Look, the colour sampler and drag sessions all work from the bare SwiftPM executable. So there is no bundling script.

## 1. Frame rate

rAF deltas over 5 s, three runs each. rAF timestamps are clamped to whole milliseconds, so 8.33 ms reads as 8 or 9.

| Config | avg fps (3 runs) | ~120 Hz bucket (6–11 ms) | ~60 Hz bucket (15–19 ms) | other | p50 / p95 / max ms |
|---|---|---|---|---|---|
| Default | 60.1, 60.1, 60.1 | 1 / 0 / 0 | 298 / 289 / 293 | 2–12 | 17 / 18 / 19 (run 1) |
| `PreferPageRenderingUpdatesNear60FPSEnabled = false` | 119.1, 119.7, 118.6 | 586 / 592 / 545 | 2 / 0 / 7 | 7–48 | 8 / 9 / 21 (run 2) |

- Native baseline: an `NSView.displayLink` in the same window ticked at a median of 8.333 ms (121 ticks/s), so the display was really at 120 Hz.
- The flag reads `true` by default on macOS 26.5 (`+[WKPreferences _features]`). `-[WKPreferences _setEnabled:forFeature:]` on the configuration's preferences before the web view is created flips it, and reading it back confirms `false`.
- **CSS keyframes on `transform` and Web Animations on `transform`**: WebKit hands both to Core Animation in the UI process. On a `WKCompositingLayer` I found `CAAnimationGroup`s with `preferredFrameRateRange = {min 80, max 120, preferred 120}`, **with or without the override**. Sampled from a 120 Hz display link, their presentation layer changed 120 times a second.
- **Web Animations on `left`** (not composited, so it runs on the main thread): it updates once per rendering update. That is 241 distinct values in 4 s (60/s) by default and 466 in 4 s (~117/s) with the override.
- While compositor animations ran, rAF stayed at 59.9 fps by default and reached 117.2 fps with the override.
- Not verified: actual composited frames on glass. `screencapture` needs Screen Recording permission, which the harness doesn't have. The CA frame-rate range plus the 120/s presentation-layer changes are strong evidence, but they are not a capture.
- Also noted: `ThreadedTimeBasedAnimationsEnabled` is `false` and `ThreadedScrollingEnabled` is `true`. Scroll smoothness was not measured in this spike.

**Blunt:** without the override, anything React drives per frame (the masonry morph if it's JS-driven, lasso, board pan via rAF, Motion's JS animations) runs at 60 Hz on a 120 Hz screen. The override is required, and it is the one private API this spike depends on. If a future WebKit renames the key, `PrivatePrefs.set` returns `false` and we silently drop to 60 Hz. The real app should assert on that in debug builds and in `just bench`.

## 2. URL schemes

- `squurl-app://app/…` serves `web/` as the page origin. `isSecureContext` is `true`, and ES module imports, `fetch` and `<img>` all work.
- `squurl-media://media/…` serves files with single-range `Range` support (`bytes=a-b`, `a-`, `-n`). It returns 206, `Content-Range`, `Accept-Ranges` and `Content-Length`, and 416 on a bad range. File IO runs on a background queue, and WebKit callbacks are delivered on the main thread, in order.
- **Seeking works.** The test video is 20 s, 1280×720, 20.1 MB, and its colour changes every second. Seven seeks (2.5, 17.5, 0.5, 19.2, 4.1, 11.6, 8.3 s) all showed the right frame, checked by drawing the video to a canvas and reading pixels. `seeked` fired 8–51 ms after setting `currentTime`. `loadeddata` arrived after 141 ms, and playback advanced 0.68 s in 0.7 s.
- WebKit sent 192 small range requests (median 24 KB, max 178 KB, the first ones `bytes=0-1` and 8-byte atom reads). It read 4.76 MB of the 20.1 MB file for 0.7 s of playback plus 7 seeks. It never asked for the whole file.
- Cross-scheme from the page works with `Access-Control-Allow-Origin: *`. A `fetch` with a `Range` header returned 206. `Content-Range` is only visible to JS if the response also sends `Access-Control-Expose-Headers`. A `<video crossorigin="anonymous">` drawn to a canvas is not tainted, which matters for the dither and palette code.
- **Must keep:** the `TaskRegistry`. Calling `didReceive` or `didFinish` after WebKit's `stop` raises an Objective-C exception and crashes the app. WebKit cancels media requests all the time during seeks.
- COOP/COEP headers on `squurl-app://` do **not** make the page `crossOriginIsolated`. It stays `false`, and `performance.now()` stays at 1 ms granularity. So the in-app frame probe can't count on fine JS timers. Use the native display link, or accept 1 ms buckets.

## 3. Image throughput (500 thumbnails, 400 px wide, through squurl-media://)

The JPEGs total 18.1 MB and the HEICs 6.6 MB (2.8× smaller). Time is from creating the `<img>` elements until every `img.decode()` resolved, with the override on, on the busy machine.

| Load pattern | JPEG decoded (3 runs) | HEIC decoded (3 runs) | Page frames > 50 ms | Worst frame |
|---|---|---|---|---|
| All 500 inserted in one frame | 494, 1055, 108 ms | 589, 391, 512 ms | 1–2 per load | 90–380 ms |
| 25 per frame (rAF-batched) | 425, 282, 264 ms | 473, 367, 551 ms | 0 | 20–49 ms |

- **HEIC displays fine in WKWebView:** 500/500 decoded at the right natural size, and it is no slower than JPEG within noise. Use HEIC (or keep JPEG) for thumbnails on file-size grounds. Speed doesn't decide it.
- The scheme handler isn't the bottleneck. Its main-thread time was 7–58 ms in total across all 500 requests.
- **Blunt:** inserting hundreds of images in one frame stalls the web process's main thread for 100–400 ms, which is a visible hitch. That is layout and paint plus the image work, not IO. Waiting on `load` instead of `decode()` shows the same stall. Spreading inserts at 25 per frame removed every stall over 50 ms. The masonry has to window and stage inserts (it plans to cull already). Never let a query result dump its whole page into the DOM in one frame.

## 4. Bridge

One `WKScriptMessageHandlerWithReply` named `squurl` in `.page`, with commands `{cmd, args}` and replies through `replyHandler`.

| Measurement (1,000 calls) | p50 | p95 | p99 | max |
|---|---|---|---|---|
| Page → native → page round trip, sequential (native clock: gap between arrivals) | 0.10–0.11 ms | 0.16–0.36 ms | 0.34–1.0 ms | 5–7 ms |
| Same, page clock (1 ms granularity) | 0 ms | 1 ms | 1 ms | 5–13 ms |
| Native → page `callAsyncJavaScript`, awaited sequentially | 0.09–0.11 ms | 0.16–0.18 ms | 0.20–0.26 ms | 0.4–0.5 ms |

- Parallel: 1,000 calls in flight finished in 12–17 ms in total.
- Push burst: 1,000 `callAsyncJavaScript` calls fired without awaiting completed in 12–15 ms, arrived in order, and the page received them over 12 ms.
- **Large replies:** a 5,000-record page (`{id, w, h}`) returned as an object graph costs 18–22 ms. The same data encoded natively to a JSON string and `JSON.parse`d on the page costs 7–8 ms. **Send large replies as JSON strings.** In the real core, encode them off the main thread.
- `Date`/`timeOrigin` one-way timing between native and page was unusable: the clocks are offset by about 1 ms. Measure round trips only.

## 5. Window chrome

- `styleMask` is `[.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]`, with `titlebarAppearsTransparent = true` and `titleVisibility = .hidden`.
- The traffic lights sit at x = 16, 39, 62 and 18 pt from the top. They were reapplied on resize, key/resign key and full-screen exit, and they were identical before and after a programmatic resize. This works by resizing the title-bar container view and moving the standard buttons: the same approach Tauri uses. It relies on AppKit's private view layout, so it is **fragile**. The fallback is an empty `NSToolbar` with `.unified` or `.unifiedCompact` style, which moves the buttons to Apple's standard inset with no hacks. **Which position to use is a visual decision for Will.**
- Transparent web view over `NSVisualEffectView` (`.sidebar`, `.behindWindow`): `drawsBackground = false` (KVC; there's no public API on macOS) plus `underPageBackgroundColor = .clear`. A web-view snapshot showed alpha 0 in transparent areas and alpha 255 on an opaque panel. **Not visually verified:** that the vibrancy and traffic lights look right on screen, because `screencapture -l` failed without Screen Recording permission. Run the demo to see it.
- Drag regions: the page tags elements `data-drag-region` and `data-no-drag`. A `ResizeObserver`/`MutationObserver` batches their rects to native once per frame. `ShellWebView.mouseDown` calls `window.performDrag(with:)` when the point is inside a drag rect and outside every no-drag rect, and on a double-click it follows `AppleActionOnDoubleClick`. Routing was checked at 5 probe points (empty title bar → drag, button → no, search field → no, content panel → no, drag strip in content → drag), and all were correct. **Not verified:** a real pointer drag moving the window. That needs a human (`--test demo`).

## 6. Native islands

- **Context menu:** the page calls `menu.show {x, y, items}`, native pops a real `NSMenu` at that point, and the reply carries the chosen id (or `null` if dismissed). Unattended, a timer in `.eventTracking` mode chose item 2, and the page received `"copy-link"`. `popUp` holds the native main thread for as long as the menu is open (664 ms here). The page kept animating (rAF p50 8 ms, with one 61 ms frame as the menu opened). Bridge replies wait until the menu closes. **Not verified:** a human click on an item; it goes through the same action path.
- **File drag-out:** the page calls `drag.start {files}` from a `mousedown` + 4 px move, or from a `dragstart` it cancels. Native calls `beginDraggingSession` with the last `mouseDragged` event the web view saw and `NSURL` file pasteboard writers. Unattended, with a synthesized drag event, the session started, `willBegin` fired, AppKit asked for both the in-app and outside-app operation masks, and the session ended with operation 0 (no drop, as expected with no pointer). **Not verified:** an actual drop into Finder or another app with a real mouse, and which of the two triggers (`mousedown` or `dragstart`) feels right. Both are wired in `--test demo`. Found along the way: the pasteboard writers need absolute file URLs, or AppKit throws "0 items on the pasteboard".
- **`NSColorSampler`:** started from the page, the system's ColorSampler XPC service put up its loupe window. **Not verified:** picking a colour, which needs a click (`--test demo` → "Sample a colour"). **Gotcha:** if the app quits while sampling, the ColorSampler XPC service stayed alive with its window up. I had to kill it. There is no public cancel API, so the real app should never quit or reload mid-sample.
- **Quick Look:** the `QLPreviewPanel` is controlled by `ShellWebView` through the responder chain. The panel was visible after 1 s, with the current item `0007.jpg`, and it closed cleanly. Space-to-open is wired in the demo but not human-checked.

## Recommended WKWebView configuration

```swift
let config = WKWebViewConfiguration()
config.setURLSchemeHandler(AppSchemeHandler(root: bundledUI), forURLScheme: "squurl-app")
config.setURLSchemeHandler(MediaSchemeHandler(root: library), forURLScheme: "squurl-media")
config.mediaTypesRequiringUserActionForPlayback = []
config.preferences.isElementFullscreenEnabled = true
config.preferences.javaScriptCanOpenWindowsAutomatically = false
config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "squurl")
PrivatePrefs.set(config.preferences, key: "PreferPageRenderingUpdatesNear60FPSEnabled", enabled: false) // required for 120 Hz
// Persistent default data store in the app; .nonPersistent() only in tests.

let webView = ShellWebView(frame: .zero, configuration: config)
webView.setValue(false, forKey: "drawsBackground")
webView.underPageBackgroundColor = .clear
webView.allowsMagnification = false
webView.allowsBackForwardNavigationGestures = false
webView.isInspectable = isDebugBuild
```

Media responses also send `Access-Control-Allow-Origin: *`, `Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length`, `Cross-Origin-Resource-Policy: cross-origin` and `Cache-Control: max-age=31536000, immutable` (paths are content-addressed in the library). The page suppresses WebKit's context menu (`contextmenu` → `preventDefault`) and asks for native menus instead.

## What doesn't work, and the fallback

| Problem | Fallback |
|---|---|
| 60 Hz cap on main-thread rendering by default | Private override (works). Assert that it applied; keep heavy motion on compositor properties, which get 120 Hz regardless |
| Bulk DOM image insertion stalls 100–400 ms | Window and stage inserts (about 25 per frame measured clean) |
| Large object-graph replies (about 20 ms per 5k records) | JSON string replies, encoded off the main thread |
| `performance.now()` at 1 ms; COOP/COEP don't isolate custom schemes | Native display-link frame probe |
| Traffic-light inset relies on private title-bar layout | `NSToolbar` `.unified` style (Will decides the look) |
| No `-webkit-app-region` | Page-reported rects + `performDrag` (works) |
| ColorSampler outlives the app if it quits mid-sample | Don't quit or reload while sampling |

## Promote into `SquurlShell`

- `SchemeHandlers.swift`: `TaskRegistry`, `MediaSchemeHandler` (Range, background IO, cancellation-safe) and `AppSchemeHandler` (point it at a bundle-relative root; it already refuses path traversal).
- `PrivatePrefs.swift`: feature-flag access, plus a debug assertion that the 60 fps override applied.
- `ShellWindow.swift`: `ShellWebView` (drag regions, last-mouse-event capture, Quick Look controller, `NSDraggingSource`) and `ShellWindowController` (chrome; traffic-light code only if Will picks a custom inset).
- `NativeIslands.swift`: the menu, drag-out, sampler and Quick Look bodies. Drop `autoPickMenuIndex` (test only) or keep it behind a test flag.
- `web/bridge.js` `trackDragRegions()`: the rAF-batched rect reporting belongs in `core-client`'s Mac transport.
- The bridge dispatch shape (`{cmd, args}` → reply), but routed into the Core command bus rather than a `switch`.
- Leave behind: `AssetGen`, the test pages, `layers.sample`, `echo.stats` and the screencapture attempt (although `layers.sample` is a handy debug probe).

## Left for a human (`--test demo`, built-in display)

1. Drag the window by the empty title bar, and double-click it.
2. Drag a tile into Finder, from both a `mousedown` tile and a `dragstart` tile.
3. Right-click a tile and pick an item.
4. Sample a colour.
5. Press Space for Quick Look.
6. Look at the vibrancy and traffic-light placement.
