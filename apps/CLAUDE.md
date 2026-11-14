# apps/

Deployable surfaces. Libraries live in `packages/`.

| App                 | State                                                             | Lane      |
| ------------------- | ----------------------------------------------------------------- | --------- |
| `mac-ui`            | Vite + React 19 app, builds to `dist/`, bundled into `Squurl.app` | ui        |
| `workbench`         | Storybook, screenshot matrix, filmstrips, interaction tests       | ui        |
| `site`              | Vite, pages prerendered to static HTML; live demo in a frame      | site      |
| `extension`         | WXT, Manifest V3; right-click save                                | extension |
| `extension-sources` | README stub; optional social-sources extension, later phase       | extension |

## Rules

- Apps compose packages; they hold no product logic. Put logic in `packages/*` so every host shares it.
- Nothing in `ui` or `app` imports a transport. The host passes in a `CoreClient`. In the Mac app, `mac-ui` uses the real core through `bridgeTransport` (whole envelopes over `core.request`); the mock core runs only in a browser, the workbench and with `--sample-library`.
- `mac-ui` must build with a relative `base` so the bundle loads inside the app shell. Keep the initial JavaScript under 300 KB gzipped.
- Do not install a stub app's framework (Storybook, Next.js, WXT) outside its own lane.
- Workspace packages are consumed as TypeScript source through `exports`; there is no per-package build step.

## Commands

- `just dev` serves `mac-ui` in the browser against the mock core.
- `pnpm --filter @squurl/mac-ui build` writes `apps/mac-ui/dist`.
