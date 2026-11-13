# apps/

Deployable surfaces. Libraries live in `packages/`.

| App                 | State                                                             | Lane      |
| ------------------- | ----------------------------------------------------------------- | --------- |
| `mac-ui`            | Vite + React 19 app, builds to `dist/`, bundled into `Squurl.app` | ui        |
| `workbench`         | README stub; Storybook comes later                                | ui        |
| `site`              | README stub; Next.js static export comes later                    | site      |
| `extension`         | README stub; WXT, Manifest V3 comes later                         | extension |
| `extension-sources` | README stub; optional social-sources extension, later phase       | extension |

## Rules

- Apps compose packages; they hold no product logic. Put logic in `packages/*` so every host shares it.
- Nothing in `ui` or `app` imports a transport. The host passes in a `CoreClient`. `mac-ui` uses the mock core until the shell lane provides the bridge transport.
- `mac-ui` must build with a relative `base` so the bundle loads inside the app shell. Keep the initial JavaScript under 300 KB gzipped.
- Do not install a stub app's framework (Storybook, Next.js, WXT) outside its own lane.
- Workspace packages are consumed as TypeScript source through `exports`; there is no per-package build step.

## Commands

- `just dev` serves `mac-ui` in the browser against the mock core.
- `pnpm --filter @squurl/mac-ui build` writes `apps/mac-ui/dist`.
