# apps/site

squurl.com: static files on Cloudflare Workers static assets. Decision: `docs/adr/0010-site-vite-prerender.md`.

## What deploys today

`wrangler.jsonc` publishes **`dist/`**, the built site (live on squurl.com since 2026-11-14). Build, then deploy from this folder: `pnpm --filter @squurl/site build`, then `pnpm dlx wrangler@latest deploy`. `wrangler rollback` returns to the previous upload. `www-redirect/` is a separate Worker and is not touched by any of this.

## Layout

- `src/*.html`: one tiny template per page (`index`, `privacy`, `agents`, `iphone`, `download`, `changes`, `404`), plus `demo.html`.
- `src/content/`: the pages as React, rendered to HTML at build time (`pages.tsx`, `home.tsx`, `chrome.tsx`, `fragments.tsx`, `icons.tsx`). Nothing here ships as script. The design is round 7, `docs/design/handoff/site.md`.
- `src/site.config.ts`: the appearance (always light, or follow the system) and the footer credit.
- `release/release.json` and `release/changes.json` (at the repository's root, not here): the release facts behind `/download` (`null` until the first release) and the versions `/changes` lists, from the released one down (none before the first release). `src/build/release.ts` checks both with Zod at build time.
- `src/static/first-open/`: the picture behind "Save these steps as a picture" on `/download`, made by `scripts/stills.ts` (`node scripts/stills.ts steps` after a build).
- `src/static/still/`: the hero still, the app's first frame, made by `scripts/stills.ts` (Playwright's Chromium only); rerun it after a build when the app's first frame changes.
- `src/client/`: what runs in the browser. `shell.ts` (every content page, budget 5 KB gzipped), `site.css`, and the demo page (`demo.tsx`, `demo.css`), whose library and worker are `@squurl/core-mock/sample`.
- `src/build/`: the prerender plugin and the `_headers` reader.
- `src/static/_headers`: response headers, copied to `dist/`.
- `scripts/serve.ts`: local static server that imitates Cloudflare's routing and `_headers`. `scripts/measure.ts`: LCP, CLS and script sizes.
- `tests/`: Playwright, Chromium and WebKit, against `dist/`.

## Commands

Two environment variables build the site as it will be, for tests only (Playwright's second server builds it so, into `node_modules/.site-fixture`; never deploy such a build):

- `SQUURL_RELEASE_FILE`: a release file to use instead of `release/release.json`, relative to `apps/site` (the tests use `tests/fixtures/release.json`).
- `SQUURL_CHROME_STORE_URL`: a Chrome Web Store address to use instead of `CHROME_STORE_URL` in `src/site.config.ts` (the tests use an address ending in `/fixture`).
- `SQUURL_SHORTCUT_URL`: an iPhone Shortcut address to use instead of `SHORTCUT_URL` in `src/site.config.ts` (the tests use an address ending in `/fixture`); /iphone then shows its QR code and "Add the Shortcut".

- `just site-dev`: development server (pages render on request).
- `just site-build`: `dist/`.
- `just site-test`: build, then the Playwright tests and the measurement script. The tests run through `scripts/e2e.sh`, which stops every server they started however the run ends, and stops a server an earlier run left.

## Stand-ins

Strings the handoff marks as invented, the menu panel, the hint wording and the footer credit are marked `STAND-IN` for the owner. Search the code for `STAND-IN`.
