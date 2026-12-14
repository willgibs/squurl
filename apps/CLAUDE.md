# apps/

Deployable surfaces. Libraries live in `packages/`.

| App                 | What it is                                                         |
| ------------------- | ------------------------------------------------------------------ |
| `mac-ui`            | Vite + React 19 app, builds to `dist/`, bundled into `Squurl.app`  |
| `workbench`         | Storybook, screenshot matrix, filmstrips, interaction tests        |
| `site`              | Vite, pages prerendered to static HTML; live demo in a frame       |
| `extension`         | WXT, Manifest V3; right-click save, capture panel                  |
| `extension-sources` | Placeholder for an optional social-sources extension; not built    |

## Rules

- Apps compose packages and hold no product logic, so every host shares the same behavior: logic goes in `packages/*`.
- In the Mac app, `mac-ui` reaches the real core through core-client's `bridgeTransport` (whole envelopes over `core.request`); the mock core runs only in a browser, the workbench and the sample library.
- `mac-ui` builds with a relative `base` so the bundle loads inside the app shell. Keep its initial JavaScript under 300 KB gzipped.
- Workspace packages are consumed as TypeScript source through `exports`; there is no per-package build step.

## Commands

- `pnpm --filter @squurl/mac-ui build` writes `apps/mac-ui/dist`.
- Workbench interaction specs run against the built `storybook-static`: `pnpm --filter @squurl/workbench build` after a source change.
