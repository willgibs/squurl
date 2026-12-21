# apps/workbench

Storybook 10 (React, Vite) plus the visual gate: a screenshot matrix, motion filmstrips and interaction tests, all in Playwright. Telemetry is off.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm --filter @squurl/workbench storybook` | Dev server on port 6006 |
| `just ui-snap` | Builds Storybook and diffs every story against `baselines/` (macOS only) |
| `just ui-snap update` | Rewrites the baselines |
| `just ui-snap film` | Writes motion filmstrips to `.ui-out/filmstrips/` |
| `just ui-test` | Interaction tests in Playwright WebKit and Chromium (any OS) |

Baselines are generated on macOS only, because font rasterization differs per OS. On Linux `just ui-snap` skips, and the CI step runs only the interaction tests. Do not commit baselines made anywhere else.

## Add a story

Put `Thing.stories.tsx` next to the component in `packages/<pkg>/src/`. Stories under `apps/workbench/src/` also load (the examples live in `src/examples/`). Use `satisfies Meta<typeof Thing>` and name a story with a noun, not a sentence; its id (`title--name`, lower-cased) becomes the file name. Colours come from `var(--sq-*)` (stand-ins in `.storybook/preview.css` until `packages/tokens` ships CSS). Tag a story `no-snap` to leave it out of the matrix. Run `just ui-snap update`, look at the new images, commit them. Keep each baseline under 200 KB.

The toolbar has Scheme (light, dark) and Motion (system, reduced). The decorator sets `data-scheme` and `data-motion` (`reduce` or `full`) on `<html>`; `data-motion` follows `prefers-reduced-motion` unless the toolbar forces `reduce`. In the URL: `?globals=scheme:dark;motion:reduce`.

## How the matrix names files

`baselines/<story-id>--<scheme>--<motion>.png`, for example `examples-disclosure--closed--dark--full.png`. Scheme is `light` or `dark`. Motion is `full` (no preference) or `reduced` (the browser emulates `prefers-reduced-motion: reduce`). Every story is drawn both ways, but a `reduced` baseline exists only where reduced motion draws a different picture; elsewhere the reduced picture is compared with the `full` baseline, and `just ui-snap update` records or drops `reduced` baselines to match, comparing pixels as the check does (`tests/helpers/same-picture.ts`), so it records one exactly when the check would fail without it. Each story runs in headless Playwright WebKit at 400 x 300 CSS px and device pixel ratio 2, with CSS animations settled to their end state.

## Review a diff

`just ui-snap` fails on any pixel change. For each failure, `.ui-out/results/<test>/` (git-ignored) holds `<name>-expected.png` (before), `<name>-actual.png` (after) and `<name>-diff.png`; a reduced picture that no longer matches the `full` baseline it is compared with shows as `<story-id>--<scheme>--full-1-*.png`. If the change is intended, run `just ui-snap update`, open the new baselines, and commit them with the code. If not, fix the code.

## Filmstrips

`captureFilmstrip(page, { trigger, save })` in `tests/helpers/filmstrip.ts` pauses every running animation and transition, seeks them to 0, 25, 50, 75 and 100 percent of their duration through `document.getAnimations()`, and captures five frames plus a labelled `--strip.png`. Animations that finish before it looks are gone, so start the motion in `trigger`. It throws if nothing is animating. To film a story, add it to `tests/film/filmstrips.spec.ts` and run `just ui-snap film`.

## Interaction tests

`tests/interaction/*.spec.ts` run in WebKit and Chromium. Open a story with `openStory(page, id, scheme)`, drive it with real keyboard and pointer events, assert on roles and ARIA state. `disclosure.spec.ts` is the pattern. Safari does not Tab to buttons by default, so in WebKit focus the control with `locator.focus()` before pressing keys.

## For an orchestrator

After an interface change, run `just ui-snap`. Pass means no story moved. On failure, read the `-expected`, `-actual` and `-diff` images in `.ui-out/results/` to judge the change, then update baselines only if it is intended. For a new or changed transition run `just ui-snap film` and read the `--strip.png` files; the five stills show whether the motion starts, passes through and lands correctly. Run `just ui-test` for behaviour. None of these is in `just verify` yet.
