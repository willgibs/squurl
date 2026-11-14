# 0010. The site: Vite with build-time prerendering and the live demo in a same-origin frame

Status: accepted (2026-11-13). Replaces "Next.js static export" in docs/plan.md section 5.8.

## Context

squurl.com is static files on Cloudflare: no server code, no Worker script, no analytics, no request to another origin. Its home page must read fully with JavaScript off, paint with almost no script (5 KB gzipped for the site's own shell) and reach Largest Contentful Paint within 1.5 s, yet show the real interface (`@squurl/app` against the mock core) live in the hero. The workspace already runs Vite 8, React 19 and Tailwind v4; `@squurl/app` is consumed as TypeScript source and its sample art is a Vite plugin. `@squurl/app` listens for keys on `window` and focuses its grid, so it cannot share a document with the page around it.

## Decision

- Vite, not Next.js. Each content page is a small HTML file whose head and body are rendered from React (`src/content/pages.tsx`) at build time by a Vite plugin (`src/build/prerender.ts`, `runnerImport` in the build, `ssrLoadModule` in development). The output is flat `name.html` files, which Cloudflare's default `auto-trailing-slash` serves at `/name`. Next.js would add a second React toolchain and its own runtime script to every page for features the site does not use, and would not consume the app's Vite plugins or source-only packages as they are.
- The demo is a second page (`/demo`) that mounts the app full-frame. The shell frames it in a same-origin `<iframe>` only on a Mac-sized screen with a fine pointer, after the `load` event, when the browser is idle and the hero is in view. The frame is inert (out of the tab order, the pointer's reach and the accessibility tree) until the visitor clicks the window or presses Return on it, and is handed back on Escape or when the pointer or focus leaves it, so the page's keys, wheel and text selection are never taken.
- The window's box is fixed by aspect ratio; a still (inline SVG for now) fills it and the frame fades in over it once the app reports it has drawn, so the swap shifts nothing. The demo is laid out at 1280 x 800 and scaled to the frame.
- Headers come from `_headers`: a strict policy everywhere (`script-src 'self'`, no inline script or style, `frame-ancestors 'none'`); `/demo` detaches it and sets its own (`frame-ancestors 'self'`, inline styles, a same-origin worker).
- The build writes `dist/`. `wrangler.jsonc` kept publishing `public/` (the placeholder) until the cutover on 2026-11-14 pointed `assets.directory` at `./dist`.

## Consequences

- No new dependencies; the site uses the workspace's pinned Vite, React and Playwright.
- `apps/CLAUDE.md` and docs/plan.md still say "Next.js static export" and need updating by their owners.
- Tests run against `dist/` through `scripts/serve.ts`, a local imitation of Cloudflare's asset routing and `_headers`; Cloudflare itself is verified only at cutover.
- Content pages need a rebuild to change; there is no client-side routing.
