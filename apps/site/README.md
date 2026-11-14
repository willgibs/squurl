# apps/site

squurl.com: static files on Cloudflare Workers static assets. Decision: `docs/adr/0010-site-vite-prerender.md`.

## What deploys today

`wrangler.jsonc` publishes **`dist/`**, the built site (live on squurl.com since 2026-11-14). Build, then deploy from this folder: `pnpm --filter @squurl/site build`, then `pnpm dlx wrangler@latest deploy`. `wrangler rollback` returns to the previous upload. `www-redirect/` is a separate Worker and is not touched by any of this.

## Layout

- `src/*.html`: one tiny template per page (`index`, `privacy`, `agents`, `iphone`, `download`, `404`), plus `demo.html`.
- `src/content/`: the pages as React, rendered to HTML at build time (`pages.tsx`, `home.tsx`, `chrome.tsx`, `fragments.tsx`, `icons.tsx`). Nothing here ships as script. The design is round 7, `docs/design/handoff/site.md`.
- `src/site.config.ts`: the appearance (always light, or follow the system) and the footer credit.
- `src/static/still/`: the hero still, the app's first frame, made by `scripts/stills.ts` (Playwright's Chromium only); rerun it after a build when the app's first frame changes.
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

Strings the handoff marks as invented, the menu panel, the hint wording and the footer credit are marked `STAND-IN` for the owner. Search the code for `STAND-IN`.
