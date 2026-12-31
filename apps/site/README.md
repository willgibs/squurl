# apps/site

squurl.com: static files on Cloudflare Workers static assets. Decision: `docs/adr/0010-site-vite-prerender.md`.

## What deploys today

`wrangler.jsonc` publishes **`dist/`**, the built site (live on squurl.com since 2026-11-14). Build with `pnpm --filter @squurl/site build`, then deploy from this folder with `pnpm dlx wrangler@latest deploy`, twice: first the pages that are live with the old and the new `assets/`, and once every new file is served, the new pages with both (docs/notes/site-and-extension.md says why). `wrangler rollback` returns to the previous upload. `www-redirect/` is a separate Worker and is not touched by any of this.

## Layout

- `src/*.html`: one tiny template per page (`index`, `privacy`, `agents`, `iphone`, `work`, `guides`, `download`, `changes`, `404`), plus `demo.html`.
- `src/content/`: the pages as React, rendered to HTML at build time (`pages.tsx`, `home.tsx`, `chrome.tsx`, `guides.tsx`, `icons.tsx`). Nothing here ships as script. The design is in `docs/design/site.md`.
- `src/build/`: the prerender plugin and the `_headers` reader. `parts/` draws the app's own components, over the sample library and the mock core, for the home page, `/agents` and `/work` (in a thread with a document made by linkedom); `page-styles.ts` turns their inline styles into classes and keeps only the app's rules they use.
- `src/site.config.ts`: the addresses of the store listing and the iPhone Shortcut.
- `release/release.json` and `release/changes.json` (at the repository's root, not here): the release facts behind `/download` (`null` until the first release) and the versions `/changes` lists, from the released one down (none before the first release). `src/build/release.ts` checks both with Zod at build time.
- `src/static/first-open/`: the picture behind "Save these steps as a picture" on `/download`, made by `scripts/stills.ts` (`node scripts/stills.ts steps` after a build).
- `src/static/still/`: the stills under the live app, its first frame for a Mac and for a phone, made by `scripts/stills.ts` in Playwright's Chromium and never by hand. When the app's first frame changes, so do all six, in one run from the repository's root: `pnpm --filter @squurl/site build && node apps/site/scripts/stills.ts hero`. Otherwise the page blinks as the live app takes the still's place. No test sees that: the page's own test pictures have a flat tone there.
- `src/static/still/everything*.webp`: everything at once, for a phone and for a browser without WebGL or a script. `node apps/site/scripts/stills.ts wall` after a build; `just samples` makes them with the rest.
- `src/static/still/wall-*.webp`: the extension's Choose Pictures on `/download`, made by the extension's own picture test and never by hand: `SQUURL_WALL_OUT=<folder> pnpm --filter @squurl/extension exec playwright test e2e/wall-pictures` after its `build:e2e`, then the two WebP files copied here.
- `src/static/grounds/`: what the home page's panels lie on, made by `scripts/grounds.sh` from three pictures of the sample library's own folder.
- `src/static/samples/`: the sample library's pictures in three sizes, made by `just samples` (`brand/samples/README.md`).
- `src/client/`: what runs in the browser. `shell.ts` (every content page, budget 5 KB gzipped), `home/` (the home page's own script: the search and the scenes, and what comes by itself: the wall, the live app with its film, and a visitor's own pictures), `own.ts` (which files of a drop are taken), `base.css` with `home.css` or `pages.css`, `parts.css` (the app's rules, cut down in the build), and the demo page (`demo.tsx`, `demo.css`), whose library and worker are `@squurl/core-mock/sample`; the worker also reads a visitor's own pictures, in the tab. `/demo?cards=small` opens it with small cards.
- `src/static/_headers`: response headers, copied to `dist/`.
- `scripts/serve.ts`: local static server that imitates Cloudflare's routing and `_headers`. `scripts/measure.ts`: LCP, CLS and script sizes.
- `tests/`: Playwright, Chromium and WebKit, against `dist/`.

## Commands

Three environment variables build the site as it will be, for tests only (Playwright's second server builds it so, into `node_modules/.site-fixture`; never deploy such a build):

- `SQUURL_RELEASE_FILE`: a release file to use instead of `release/release.json`, relative to `apps/site` (the tests use `tests/fixtures/release.json`).
- `SQUURL_CHROME_STORE_URL`: a Chrome Web Store address to use instead of `CHROME_STORE_URL` in `src/site.config.ts` (the tests use an address ending in `/fixture`).
- `SQUURL_SHORTCUT_URL`: an iPhone Shortcut address to use instead of `SHORTCUT_URL` in `src/site.config.ts` (the tests use an address ending in `/fixture`); /iphone then shows its QR code and "Add the Shortcut".

- `just site-dev`: development server (pages render on request).
- `just site-build`: `dist/`.
- `just site-test`: build, then the Playwright tests and the measurement script. The tests run through `scripts/e2e.sh`, which stops every server they started however the run ends, and stops a server an earlier run left.
