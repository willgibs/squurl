# apps/extension

The Squurl Chrome extension (WXT, Manifest V3). First feature: right-click save of an image, a link or the page, sent through Chrome native messaging to `SquurlNativeHost` (`docs/protocols/native-host.md`).

## Permissions

- `contextMenus`: the three "Save … to Squurl" items, shown only for http and https targets.
- `nativeMessaging`: talking to `SquurlNativeHost`.
- `activeTab`: the title of the tab where the person just used the menu, sent as the source title. It gives nothing for any other tab and shows no install warning.
- `storage`: only `chrome.storage.session`, which holds the last save's state for the popup (its name, site, kind, how it went and the addresses Try again needs) in memory and is gone when the browser closes; it shows no install warning, its access level stays at the default (this extension's own pages only), and the build fails if any file mentions `storage.local`, `storage.sync` or `storage.managed`.

Nothing else: no `tabs`, `scripting` or host permissions, no content scripts, no `externally_connectable`, no web-accessible resources. The extension cannot read page content; it sees only what Chrome's menu event gives it (the image, link and page addresses) and that tab's title.

## Saving

- Every save is a `url` input; the app fetches it. Every save carries the page it was made on as its source (`sourceUrl`, `sourceTitle`); a link item keeps its own address beside it, in `url` (contract 0.5.0). The extension fetches nothing. A page save also carries the title as its own title; an image or a link has no title of its own (Chrome gives no alt or link text).
- The image "must be an image" marker, when the core adds it, goes in `imageInput` in `src/request.ts`.
- The toolbar button: an ink badge (`#161616`, white text). None at rest (app open or closed); `…` from three seconds into a save with no answer yet; a check mark for about two seconds after a save; `!` for a problem, until the next save or until the popup opens. Its hover titles are in `TITLES` in `src/state.ts`.
- The popup (`src/entrypoints/popup/`, design round 12, board R12-3 A) opens on a click on the icon and explains the badge: the header says Connected, "Squurl is closed" or "Not connected" (from a status question it asks through the worker when it opens); the body says Saved, "Still saving…", "Saved for later", "Couldn’t save this image" (or link, or page) with a reason and Try again and Copy address, "Connect to Squurl" with three steps, or "Nothing saved yet". It needs no permission of its own, makes no network request and never shows the saved picture (the browser would fetch it again): an image's row has an image glyph, a link's or a page's the globe; names and sites are text only. Its words and the reason for each failure are in `src/popup-view.ts` (`REASONS`); the last save is kept by `src/last-save.ts`. Not built yet: "Show in Squurl", the count of waiting saves and "Open Squurl" (the app registers no address scheme the browser could open).
- `src/request.ts` builds and limits requests, `src/state.ts` validates host replies and maps them to states, `src/indicator.ts` orders overlapping results, `src/save.ts` ties them to a send function (with a 30 s reply timeout), `src/entrypoints/background.ts` is the Chrome glue; its one message listener takes only the popup's "opened" and "retry".

## Development id

Development and end-to-end builds (`wxt`, `wxt build --mode e2e`) set the manifest `key` from `dev-public-key.txt`, which pins the unpacked extension's id to `kgeiakilgojlhohfecjofdodmhpgbmaf`. The id is the first 128 bits of the SHA-256 of the DER public key, each hex digit `0`-`f` written as `a`-`p` (`extensionIdFromKey` in `src/build-check.ts`; a unit test checks it). Only the public key is committed; the private key was discarded, as it is not needed to load an unpacked extension. The production build has no `key`: the Web Store assigns the id.

## Checks

- Unit tests: `pnpm test` at the root.
- `pnpm --filter @squurl/extension build` (part of `just build`) runs `scripts/check-build.ts` after `wxt build`, which fails if the production manifest asks for more than those four permissions, has no popup, has a `key`, or any file contains the end-to-end hook `__squurlTest*` or local, sync or managed storage.
- End to end (Playwright Chromium, stub host, temporary user-data directory): `pnpm --filter @squurl/extension test:e2e`. It is not part of `just verify`; `just extension-real` runs the stub-host tests and the popup's pictures before its real-host part. `e2e/popup.e2e.ts` compares a picture of each popup state, light and dark, with `e2e/popup.e2e.ts-snapshots/` (macOS, this Mac's system font; `--update-snapshots` rewrites them only with Will's approval of the change).
