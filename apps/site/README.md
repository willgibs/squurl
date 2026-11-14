# apps/site

squurl.com: static files on Cloudflare Workers static assets. Decision: `docs/adr/0010-site-vite-prerender.md`.

## What deploys today

`wrangler.jsonc` publishes **`public/`**, the one-page placeholder, and nothing else. The new site builds to `dist/` (git-ignored) and is never referenced by `wrangler.jsonc`, so an accidental `wrangler deploy` still publishes only the placeholder. Cutover is one change: point `assets.directory` at `./dist` (after `pnpm --filter @squurl/site build`). `www-redirect/` is a separate Worker and is not touched by any of this.

## Layout

- `src/*.html`: one tiny template per page (`index`, `privacy`, `agents`, `iphone`, `download`, `404`), plus `demo.html`.
- `src/content/`: the pages as React, rendered to HTML at build time (`pages.tsx`, `still.tsx`). Nothing here ships as script.
- `src/client/`: what runs in the browser. `shell.ts` (every content page, budget 5 KB gzipped), `site.css`, and the demo page (`demo.tsx`, `demo-worker.ts`, `demo.css`).
- `src/build/`: the prerender plugin and the `_headers` reader.
- `src/static/_headers`: response headers, copied to `dist/`.
- `scripts/serve.ts`: local static server that imitates Cloudflare's routing and `_headers`. `scripts/measure.ts`: LCP, CLS and script sizes.
- `tests/`: Playwright, Chromium and WebKit, against `dist/`.

## Commands

- `just site-dev`: development server (pages render on request).
- `just site-build`: `dist/`.
- `just site-test`: build, then the Playwright tests and the measurement script.

## Stand-ins

The layout, section copy, the still (an SVG outline), the "Try it" and "Send this page to your Mac" wording are placeholders until the design lane and the owner decide them. Search the code for `STAND-IN`.
