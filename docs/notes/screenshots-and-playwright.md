# Screenshots and Playwright

## Running
- Workbench specs run against the built `storybook-static`: run `pnpm --filter @squurl/workbench build` after every source change, or the test passes on the old bundle.
- `playwright test <file>` without `--project` also runs the whole snapshot matrix: pass `--project=interaction-webkit --project=interaction-chromium`.
- Every run writes to the same `.ui-out/results`: run a picture diff last.
- The site's tests read `dist/`: rebuild before every probe, and do not build the site while `just site-test` runs (`emptyOutDir` turns pages into 404s).

## Pictures
- The matrix compares with `threshold: 0.1`, and `--update-snapshots` rewrites only pictures that fail. A change below the threshold (a faint scrim, an opaque stage) needs `--update-snapshots=all -g <story>`; then diff old and new and keep only the pictures you meant to move.
- `just ui-snap update` never removes a renamed story's baselines (`git rm` them) and can rewrite an unrelated picture (`git checkout` it).
- Tags: `snap-wide` (1280 by 800), `snap-width-<px>`, `snap-height-<px>`, `no-snap` for test-only stories. The window's smallest is 720 by 500.
- The matrix pins `locale: "en-US"` and `America/New_York`: times are 12-hour. Stories that list saves or date chips drift with the wall clock unless they pin `now`.
- Shots use `animations: "disabled"`: full and reduced-motion pictures are identical, so prove a reduced-motion rule with computed styles.
- Headless WebKit draws no `backdrop-filter`: judge glass in Chromium or the real app.
- A rail change moves hundreds of pictures; diff each to a changed-pixel box to prove they moved only in the rail.

## Engines
- Playwright's WebKit does not Tab to buttons or links (Safari default): press `Alt+Tab` there, or check Tab order in Chromium only.
- WebKit does not focus a button on click: focus it again before pressing a key, and prove "focus went to the grid" with Return.
- Chromium's touch tap sends `click` a task after `pointerup`; two taps on one point are a double tap.
- `keyboard.down(key)` on a key already down sends `repeat: true`: three downs and one up is a held key.
- Synthetic `PointerEvent`s with `pointerId: 1` drive a drag in both engines (send every move to the pressed card); `setPointerCapture` throws for other synthetic ids.
- Playwright's WebKit floors pointer coordinates: aim at whole pixels.
- Replacing `navigator.clipboard.writeText` from `page.evaluate` makes WebKit pointer actions wait forever: press by keyboard in those tests.
- `getByRole` names match as substrings unless `exact: true`; inert elements leave the accessibility tree, so find them by CSS.

## Time
- `page.clock.install()` lets time run with the wall clock and freezes rAF until `runFor`: pause (`pauseAt` a little ahead), step, then `resume()` before anything waiting on frames.
- Step a paused clock with `expect.poll(..., { intervals: [0] })`.
- Treat Playwright's 30 s and 5 s defaults as hang bounds; wait on conditions, never `waitForTimeout`.
- A story's remount lands after `page.evaluate` returns: wait for the old element to disconnect.
- To make a race fail on demand, dispatch the key from a MutationObserver in the mutation that adds the overlay.
