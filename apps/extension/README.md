# apps/extension

The Squurl Chrome extension (WXT, Manifest V3). First feature: right-click save of an image, a link or the page, sent through Chrome native messaging to `SquurlNativeHost` (`docs/protocols/native-host.md`).

- Permissions: `contextMenus`, `nativeMessaging`. No host permissions, no content scripts, no `externally_connectable`, no web-accessible resources. The menu items appear only for http and https targets.
- Images and links go in as `url` inputs, with the page as the source; the app fetches them. The extension fetches nothing. A link has no title of its own (Chrome gives no link text). Without the `tabs` permission Chrome gives no tab title either, so in practice saves carry no page title.
- The image "must be an image" marker, when the core adds it, goes in `imageInput` in `src/request.ts`.
- The toolbar button: no badge at rest (app open or closed); a check mark for about two seconds after a save; `!` for a problem, until the next save or a click on the button. Every string is in `TITLES` in `src/state.ts`.
- `src/request.ts` builds and limits requests, `src/state.ts` validates host replies and maps them to states, `src/indicator.ts` orders overlapping results, `src/save.ts` ties them to a send function (with a 30 s reply timeout), `src/entrypoints/background.ts` is the Chrome glue.

## Development id

Development and end-to-end builds (`wxt`, `wxt build --mode e2e`) set the manifest `key` from `dev-public-key.txt`, which pins the unpacked extension's id to `kgeiakilgojlhohfecjofdodmhpgbmaf`. The id is the first 128 bits of the SHA-256 of the DER public key, each hex digit `0`-`f` written as `a`-`p` (`extensionIdFromKey` in `src/build-check.ts`; a unit test checks it). Only the public key is committed; the private key was discarded, as it is not needed to load an unpacked extension. The production build has no `key`: the Web Store assigns the id.

## Checks

- Unit tests: `pnpm test` at the root.
- `pnpm --filter @squurl/extension build` (part of `just build`) runs `scripts/check-build.ts` after `wxt build`, which fails if the production manifest asks for more than the two permissions, has a `key`, or any file contains the end-to-end hook `__squurlTest*`.
- End to end (Playwright Chromium, stub host, temporary user-data directory): `pnpm --filter @squurl/extension test:e2e`. It is not part of `just verify`.
