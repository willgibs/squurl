# AppKit shell and WKWebView

## WebKit inside the app
- WKWebView paints a document white until a stylesheet or `<meta name="color-scheme">` declares `color-scheme`, even under a dark app appearance. `underPageBackgroundColor` is resolved once when set; the shell sets it again in `viewDidChangeEffectiveAppearance`.
- `requestAnimationFrame` runs at 60 Hz on a 120 Hz display unless `PreferPageRenderingUpdatesNear60FPSEnabled` is switched off through the private feature call.
- The web view's display link stops when the window is ordered out, the app hidden, or the window on no screen at all, or covered (one point under an opaque menu bar is: Reduce Transparency, which GitHub's Macs have on); not at alpha 0, nor while one uncovered point of it is on a screen. AppKit pulls a titled window back onto a screen as it is ordered in (`ShellWindow`). An `--off-screen` copy lays the page out but never fires rAF and never delivers a `bridge.emit` to the page.
- At launch the window is ordered in at alpha 0 and made opaque on `shell.firstFrame`, a failed first load or 2 s (`WindowReveal`): a check must not take `isVisible` for seen, and an `--off-screen` copy logs `window shown: …` instead.
- A one-step resize (`setFrame(_:display: true)`, tiling, a zoom's end) returns in about 1 ms while the page needs several ms to lay out the new size: WebKit does not wait for that frame, so the window can show one frame of the page's old layers at the new size. The smoke check's detail prints both times.
- `takeSnapshot` with `afterScreenUpdates = false` works in a never-shown window: page pixels can be probed without the screen.
- A web view in no window is put to sleep and a call into its page never answers, unless `preferences.inactiveSchedulingPolicy` is `.none`. Then it loads, lays out and is drawn by `takeSnapshot`, also while the displays sleep; it still gets no `requestAnimationFrame`, no `ResizeObserver` and no transition.
- `WKSnapshotConfiguration.snapshotWidth` is in points: the image has as many pixels to a point as the screen, and an odd size loses its last row. Divide by the page's `devicePixelRatio`, ask for a little more than is wanted and cut it.
- Never let go of a `WKWebView` that owes an answer to `takeSnapshot` or `callAsyncJavaScript`. Closed and released, its page goes on for a minute, and if the web process ends meanwhile the app crashes in `WebPageProxy::resetStateAfterProcessTermination`. With the view still there the end of the process is told properly. Keep it until the callbacks have come (`BoardPainter.leave`). The names of WebKit's process ids are private, and `bench.sh` fails an app that has one.
- Ask `takeSnapshot` for whole points, in width and in height. WebKit cuts the size to whole points and draws at the scale that is left, so a picture of 530 px at 1.4771 comes out at 1.4755 and its far edge is a pixel off. AppKit then draws some of those again at a size of its own: 2,402 px at 1.0003 came back 4,806 px wide. `Easel.parts` keeps both sides whole and leaves the rest of the scale to the page. To see a screen with one pixel to a point on any Mac, put the view in a window that is never shown and overrides `backingScaleFactor` (`BoardPainterTests`).
- `CGImageDestinationFinalize` writes into a hidden file beside the target and leaves it there when the disk is full.
- `didFinish` can come before the page's module script has run: wait for the page's own `load`, inside the call.
- The interface's styles say some things only under `.sq-shell` (the white of a card of words, its inset). What draws a board outside the shell needs `.sq-still`, and `still.test.ts` holds the two together.
- WKURLSchemeHandler: never call `didReceive`/`didFinish` after `stop` (crash); key live tasks by a counter, not `ObjectIdentifier`. Media error responses need the CORS headers too, or `fetch` sees "Load failed".
- Inserting about 500 `<img>` in one frame stalls the page 100 to 400 ms; 25 a frame is clean.
- A WKWebView drop gives the page `File`s without paths: the shell reads the drag pasteboard in `performDragOperation`, before the DOM `drop`.
- The page must `preventDefault()` Cmd+Z outside text fields even with nothing to undo, or the menu's Undo reaches WebKit's text undo.
- A picture that looks rough or sparkling at rest: when an `<img>` is drawn at two sizes in quick succession, WebKit draws every picture on the page at low quality for a moment, and one that is not painted again after that stays so (a 44 px picture landed rough in 44 of 70 quick steps). `image-rendering: optimizeQuality` opts a picture out. In the screenshot matrix it shows as a story whose picture differs from run to run by scattered pixels.
- Thin lines in a soft `box-shadow` at a scale other than 1: WebKit puts the shadow of an upright box together from tiles whose edges show, and at some scales a sliver of what casts it appears one blur to the right. `rotate(0.0001deg)` on the box that has the shadow makes it draw the shadow whole; a `clip-path` between the shadow's end and one blur takes the sliver away (`.sq-node--item::before` in `packages/canvas/src/canvas.css`). Neither is a mistake. Look with the contrast turned up, and at 1 pixel per point, where the lines are darkest. Chromium has none, and there the turn itself leaves ripples.
- WebKit keeps, for each layer, the area in it that hears the pointer, and puts it together again box by box whenever the layer changes. The time grows with the square of the boxes: 2,000 texts on a board took 0.3 s a frame, nearly all of it in `Region::unite`. One box under everything that takes the pointer itself (`.sq-board__ground`, no `pointer-events: none`) makes it one rectangle.
- An element that comes or goes in a large layer costs a repaint of that layer longer than a frame. While something moves, change the layer as seldom as you can (`NodeLayer.cull`). `will-change: transform` on something that never moves is not free either: the layers of 20 board covers held 1.2 GB.
- `sample <pid>` works on the page's own process without rights or a window, and names WebKit's functions: `lsappinfo list` gives the pid as "Squurl Web Content". The drawing is in "Squurl Graphics and Media".

## AppKit
- Never call `NSApp.terminate` from a main-queue block when `applicationShouldTerminate` answers `terminateLater`: the quit's task never runs. Use `RunLoop.main.perform`.
- `application(_:open:)` can run before `applicationDidFinishLaunching` when an open launches the app.
- Send a test `odoc` event with `kAENoReply`; a sender awaiting a reply times out and resends.
- The menu bar's app name is `CFBundleName`, which a generated Info.plist always derives from `PRODUCT_NAME`; the app has a written `native/App/Info.plist`.
- A hidden `NSMenuItem` is not reliably validated: show or hide it in `menuNeedsUpdate`.
- A window never ordered on screen delivers no mouse events through `sendEvent`, and a drag session begun from it never ends: scripted checks never begin a drag session.
- A Debug Xcode app keeps its code in `Contents/MacOS/Squurl.debug.dylib`; Swift literals of 15 bytes or fewer are packed into instructions, so a binary grep needs a `StaticString`.

## Smoke and checks
- A run nobody asked to see must be invisible and never active: `--smoke` and `--pictures` order a clear window in past the screens' edge (`UnseenWindow`), an `--off-screen` copy never orders one in and is `.prohibited`. An accessory app still becomes active when `showWindow` (every menu action) or an opened file asks. To check from outside: `CGWindowListCopyWindowInfo` for its windows, `SETFRONT` lines of `launchservicesd` in the system log for the front app.
- The system records an app's kind (Dock icon or not) as AppKit starts, from the process's own copy of its Info.plist: `setActivationPolicy` alone leaves a Dock icon for a tenth of a second. `QuietLaunch` writes `LSUIElement` into that copy first. To see what was recorded: `lsappinfo listen +all wait 60`, `ApplicationType` in `kLSNotifyApplicationCreation`.
- A check that launches the app while a person works runs the Debug app with `--off-screen`; `--smoke` uses `ServicePaths.temporary`, never the real folders. Smoke's effects go through fake `HostEffects` installed before `host.start`.
- Distributed notifications reach every process of the user: compare support folders after `realpath`.
- A probe under `set -euo pipefail` dies on a failing `$(...)` or a `grep -q` SIGPIPE: add `|| true`.
- The first launch of a fresh build waits on the system's scan: key a launch check to something `main.swift` does, never a sleep.
- `just pictures` keeps the page fully alive without the screen: the window is ordered in (behind everything) at alpha 0, touching a screen by one point, so rAF and `bridge.emit` run; the page drives itself with `squurlBridge._deliver` (menu commands, `shell.showItem`, `shell.settings`). The toolbar's Add opens a real NSOpenPanel: never click it from a script.
- The start (`useStart.tsx`) goes only on a frame, once the cards behind it are drawn: in a window that gets no frames (covered, `--off-screen`) the grid stays `visibility: hidden` behind it, though its cards and images are in the page.
- The core sends `media.ready` for a new save more than once: first when its size is known, and on a busy Mac seconds before its thumbnail exists. A story that sends it only with the thumbnail hides cards that go blank in the app.

## Menu keys
- AppKit gives every standard-selector NSMenuItem (Cut, Hide, Quit, Minimize…) an `image` of its own on macOS 26; a test that expects `image == nil` must look only at the app's own items.
- `usePaletteCommands` re-registers only on id or label change: any new closure field of `PaletteCommand` (as `checked`) must be read through `latest`, as `available` and `run` are, or it goes stale.
- A page key the menu bar also has (⌘Z, ⌘A, ⌘⌫) reaches the menu item unless the page calls `preventDefault()`; inside a menu or popover the page takes them and does nothing (useShellKeys.ts).
- NSMenuItem symbols can be compared in a test by `tiffRepresentation` against `NSImage(systemSymbolName:)`; NSImage keeps no public symbol name.
