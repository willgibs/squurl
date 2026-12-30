# Screenshots and Playwright

## Running
- `playwright test <file>` without `--project` also runs the whole snapshot matrix: pass `--project=interaction-webkit --project=interaction-chromium`.
- Every run writes to the same `.ui-out/results`: run a picture diff last.
- The site's tests read `dist/`: rebuild before every probe, and do not build the site while `just site-test` runs (`emptyOutDir` turns pages into 404s).

## Pictures
- The matrix compares with `threshold: 0.1`, and `--update-snapshots` rewrites only pictures that fail. A change below the threshold (a faint scrim, an opaque stage) needs `--update-snapshots=all -g <story>`; then diff old and new and keep only the pictures you meant to move.
- `just ui-snap update` never removes a renamed story's baselines (`just ui-snap` names them: `git rm` them) and can rewrite an unrelated picture (`git checkout` it).
- Tags: `snap-wide` (1280 by 800), `snap-width-<px>`, `snap-height-<px>`, `no-snap` for test-only stories, `snap-dark` for one that is about Dark (else only `ui-`, `canvas-` and `app-shell-` are drawn in it), `snap-slow` for one that takes long to open (the matrix runs it first). The window's smallest is 720 by 500.
- The matrix pins `locale: "en-US"` and `America/New_York`: times are 12-hour. Stories that list saves or date chips drift with the wall clock unless they pin `now`.
- Shots use `animations: "disabled"`, so reduced motion mostly draws the full-motion picture: a `--reduced` baseline exists only where it differs (`ui-snap update` keeps or drops it with the check's own pixel comparison; bytes differ between two encodings of one picture), and a reduced-motion rule is proven with computed styles.
- `just pictures` (`WKWebView.takeSnapshot`) and headless WebKit leave `backdrop-filter` out: what lies behind a toolbar, a menu or a panel shows sharp through it there. The app's real window draws it (seen on 25 December 2026). Judge glass there or in Chromium.
- Chromium takes Reduce Transparency from the Mac, and GitHub's Macs have it on: glass is opaque in pictures made there. Set `prefers-reduced-transparency` over CDP, together with every other media feature, since the command replaces them all (`apps/site/tests/seen.ts`).
- A rail change moves hundreds of pictures; diff each to a changed-pixel box to prove they moved only in the rail.

## Engines
- WebKit does not focus a button on click: focus it again before pressing a key, and prove "focus went to the grid" with Return.
- Chromium's touch tap sends `click` a task after `pointerup`; two taps on one point are a double tap.
- `keyboard.down(key)` on a key already down sends `repeat: true`: three downs and one up is a held key.
- Synthetic `PointerEvent`s with `pointerId: 1` drive a drag in both engines (send every move to the pressed card); `setPointerCapture` throws for other synthetic ids.
- Playwright's WebKit floors pointer coordinates: aim at whole pixels.
- Replacing `navigator.clipboard.writeText` from `page.evaluate` makes WebKit pointer actions wait forever: press by keyboard in those tests.
- `getByRole` names match as substrings unless `exact: true`; inert elements leave the accessibility tree, so find them by CSS.

## Time
- `page.clock.install()` lets time run with the wall clock and freezes rAF until `runFor`: pause (`pauseAt` a little ahead), step, then `resume()` before anything waiting on frames.
- Neither `page.clock` nor `addInitScript` reaches a worker: to fake its date, fulfill the route of its script with the stand-in `Date` in front (`openedAt` in the site's `samples.spec.ts`).
- Step a paused clock with `expect.poll(..., { intervals: [0] })`.
- Treat Playwright's 30 s and 5 s defaults as hang bounds; wait on conditions, never `waitForTimeout`.
- A story's remount lands after `page.evaluate` returns: wait for the old element to disconnect.
- To make a race fail on demand, dispatch the key from a MutationObserver in the mutation that adds the overlay.

## Waiting without a timer
- Under heavy load a page that works every frame (the grid's lasso autoscroll) answers `page.evaluate` slowly, so `expect.poll` may get a single sample in its 5 s; watch such a state inside the page with `page.waitForFunction`, which polls on rAF without round trips.
- `pauseAhead` (`page.clock.pauseAt(now + 1000)`) leaves the page's clock running until it pauses: a loaded machine can spend a timer's whole delay opening the story, so wake what you test on the paused clock before checking it.
- Escape sent right after a click opens a menu can reach the dialog behind it before focus moves into the menu: wait for focus inside the menu first.
- A short CSS animation can finish before the test looks: catch it with an `animationstart` listener installed before the action, and hold it there.
- The grid ignores a click within 1 s of pointer input by event timestamp, which `page.clock` cannot move: record the last pointer timestamp and wait until `performance.now()` is past it.
- Asked right after a key, "where is the focus" can name a control that is on its way out and takes the focus with it: ask `focusAtRest` (`tests/helpers/focus.ts`), which waits until nothing moves.
- After the focused view closes (or the window is resized) the grid has scrolled to the item it showed last: a card position read before it lands on the grid or off the page; read positions again (`tests/bench/clicks.spec.ts` scrolls to the top first).
- The palette's `role="dialog"` stays in the page once it has opened; "is the palette open" is `[data-palette][data-open]`.
- Between a task and the frame that follows, the page can hold what nobody is shown: a board writes new places at once and fits its view in the frame after. To assert what is seen, read in a `ResizeObserver` on a probe whose size changes each frame; it runs after the frame's own callbacks (`drawn` in `boards-agent.spec.ts`).
- To test what happens while a popup leaves, lengthen its fade and `finish()` it when ready (`menu-after-menu.spec.ts`). One that has not come in yet (`atRest`) has nothing to fade from and goes at once.
- A video's frame has the colors of the machine that decodes it: GitHub's Macs have no hardware decoder, and one frame of `dusk.mp4` differed there in 440,652 pixels, two of them past the check's threshold. A story shows a still from a file.
- When a picture differs, the test's own message names the place and the colors (`whereDifferent`): read it in the log first.
