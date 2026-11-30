# apps/extension

The Squurl Chrome extension (WXT, Manifest V3). First feature: right-click save of an image, a link or the page, sent through Chrome native messaging to `SquurlNativeHost` (`docs/protocols/native-host.md`).

## Permissions

- `contextMenus`: the three "Save … to Squurl" items, shown only for http and https targets.
- `nativeMessaging`: talking to `SquurlNativeHost`.
- `activeTab`: the title of the tab where the person just used the menu, sent as the source title. It gives nothing for any other tab and shows no install warning.

Nothing else: no `tabs`, `scripting` or host permissions, no content scripts, no `externally_connectable`, no web-accessible resources. The extension cannot read page content; it sees only what Chrome's menu event gives it (the image, link and page addresses) and that tab's title.

## Saving

- Every save is a `url` input; the app fetches it. An image or a page save carries the page as its source (`sourceUrl`, `sourceTitle`); a link save carries no source, because the core keeps a link item's own address as its source only when none is sent. The extension fetches nothing. A page save also carries the title as its own title; an image or a link has no title of its own (Chrome gives no alt or link text).
- The image "must be an image" marker, when the core adds it, goes in `imageInput` in `src/request.ts`.
- The toolbar button: no badge at rest (app open or closed); a check mark for about two seconds after a save; `!` for a problem, until the next save or a click on the button. Every string is in `TITLES` in `src/state.ts`.
- `src/request.ts` builds and limits requests, `src/state.ts` validates host replies and maps them to states, `src/indicator.ts` orders overlapping results, `src/save.ts` ties them to a send function (with a 30 s reply timeout), `src/entrypoints/background.ts` is the Chrome glue.

## Development id

Development and end-to-end builds (`wxt`, `wxt build --mode e2e`) set the manifest `key` from `dev-public-key.txt`, which pins the unpacked extension's id to `kgeiakilgojlhohfecjofdodmhpgbmaf`. The id is the first 128 bits of the SHA-256 of the DER public key, each hex digit `0`-`f` written as `a`-`p` (`extensionIdFromKey` in `src/build-check.ts`; a unit test checks it). Only the public key is committed; the private key was discarded, as it is not needed to load an unpacked extension. The production build has no `key`: the Web Store assigns the id.

## Checks

- Unit tests: `pnpm test` at the root.
- `pnpm --filter @squurl/extension build` (part of `just build`) runs `scripts/check-build.ts` after `wxt build`, which fails if the production manifest asks for more than those three permissions, has a `key`, or any file contains the end-to-end hook `__squurlTest*`.
- End to end (Playwright Chromium, stub host, temporary user-data directory): `pnpm --filter @squurl/extension test:e2e`. It is not part of `just verify`.
