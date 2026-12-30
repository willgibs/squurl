# apps/workbench

Storybook 10 (React, Vite) plus the visual gate: a screenshot matrix and interaction tests, all in Playwright. Telemetry is off.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm --filter @squurl/workbench storybook` | Dev server on port 6006 |
| `just ui-snap` | Builds Storybook and diffs every story against `baselines/` (macOS only) |
| `just ui-snap update` | Rewrites the baselines |
| `just ui-test webkit` | Interaction tests in Playwright WebKit, the app's engine: enough while you work |
| `just ui-test` | The same in Chromium too, and every story's names (any OS; those tagged `@mac` need a Mac) |

Baselines are generated on macOS only, because font rasterization differs per OS. On Linux `just ui-snap` skips. Do not commit baselines made anywhere else. [`docs/testing.md`](../../docs/testing.md) says when to run these suites.

## Add a story

Put `Thing.stories.tsx` next to the component in `packages/<pkg>/src/`. Stories under `apps/workbench/src/` also load (the examples live in `src/examples/`). Use `satisfies Meta<typeof Thing>` and name a story with a noun, not a sentence; its id (`title--name`, lower-cased) becomes the file name. Colors come from `var(--sq-*)`, the tokens in `packages/tokens`. Tag a story `no-snap` to leave it out of the matrix: one that only a test opens, or that looks like another at first. Two stories with the same picture fail a unit test, since one of them does not show what it is named for. Run `just ui-snap update`, look at the new images, commit them. Keep each baseline under 200 KB.

Stories that need real pictures use `museum/`: public-domain works from three museums, served at `/samples`. They are fixed test data and ship in nothing, so a new sample set in the app changes no baseline.

The toolbar has Scheme (light, dark) and Motion (system, reduced). The decorator sets `data-scheme` and `data-motion` (`reduce` or `full`) on `<html>`; `data-motion` follows `prefers-reduced-motion` unless the toolbar forces `reduce`. In the URL: `?globals=scheme:dark;motion:reduce`.

## How the matrix names files

`baselines/<story-id>--<scheme>--<motion>.png`, for example `examples-disclosure--closed--dark--full.png`. Scheme is `light` or `dark`. Motion is `full` (no preference) or `reduced` (the browser emulates `prefers-reduced-motion: reduce`). Every story is drawn in light. In dark the components (`ui-`), the board (`canvas-`) and the window (`app-shell-`) are, and a story tagged `snap-dark`: dark comes from the tokens alone, so those show it for the rest. In light every story is drawn both ways, in dark a second time only if it has a `reduced` baseline: motion knows nothing of the scheme. A `reduced` baseline exists only where reduced motion draws a different picture; elsewhere the reduced picture is compared with the `full` baseline, and `just ui-snap update` records or drops `reduced` baselines to match, comparing pixels as the check does (`tests/helpers/same-picture.ts`), so it records one exactly when the check would fail without it. Each story runs in headless Playwright WebKit at device pixel ratio 2, in a window of 400 x 300 CSS px, or 1280 x 800 for a story tagged `snap-wide`, with CSS animations settled to their end state.

## Review a diff

`just ui-snap` fails on any pixel change. For each failure, `.ui-out/results/<test>/` (git-ignored) holds `<name>-expected.png` (before), `<name>-actual.png` (after) and `<name>-diff.png`; a reduced picture that no longer matches the `full` baseline it is compared with shows as `<story-id>--<scheme>--full-1-*.png`. If the change is intended, run `just ui-snap update`, open the new baselines, and commit them with the code. If not, fix the code.

## Interaction tests

`tests/interaction/*.spec.ts` run in WebKit and Chromium. Open a story with `openStory(page, id, scheme)`, drive it with real keyboard and pointer events, assert on roles and ARIA state. `disclosure.spec.ts` is the pattern. Safari does not Tab to buttons by default, so in WebKit focus the control with `locator.focus()` before pressing keys. GitHub runs Chromium on Linux at night: tag a test `@mac` when it is about widths in the Mac's own font or about the Mac's keys, and it runs in Chromium on a Mac instead.
