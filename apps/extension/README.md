# apps/extension

The Squurl Chrome extension (WXT, Manifest V3). First feature: right-click save of an image, a link or the page, sent through Chrome native messaging to `SquurlNativeHost` (`docs/protocols/native-host.md`).

## Permissions

- `contextMenus`: the three "Save … to Squurl" items, shown only for http and https targets.
- `nativeMessaging`: talking to `SquurlNativeHost`.
- `activeTab`: the title of the tab where the person just used the menu, sent as the source title; and, from a click on the icon, the address, title and picture (`captureVisibleTab`) of the tab the popup opened over, for "Save this page" and "Capture visible page". It gives nothing for any other tab and shows no install warning.
- `storage`: only `chrome.storage.session`, which holds the last save's state for the popup (its name, site, kind, how it went and the addresses Try again needs) in memory and is gone when the browser closes; it shows no install warning, its access level stays at the default (this extension's own pages only), and the build fails if any file mentions `storage.local`, `storage.sync` or `storage.managed`.

Nothing else: no `tabs`, `scripting` or host permissions, no content scripts, no `externally_connectable`, no web-accessible resources. The extension cannot read page content; it sees only what Chrome's menu event gives it (the image, link and page addresses) and that tab's title.

## Saving

- Every save is a `url` input; the app fetches it. Every save carries the page it was made on as its source (`sourceUrl`, `sourceTitle`); a link item keeps its own address beside it, in `url` (contract 0.5.0). The extension fetches nothing. A page save also carries the title as its own title; an image or a link has no title of its own (Chrome gives no alt or link text).
- The image "must be an image" marker, when the core adds it, goes in `imageInput` in `src/request.ts`.
- The toolbar button: an ink badge (`#161616`, white text). None at rest (app open or closed); `…` from three seconds into a save with no answer yet; a check mark for about two seconds after a save; `!` for a problem, until the next save or until the popup opens. Its hover titles are in `TITLES` in `src/state.ts`.
- The popup (`src/entrypoints/popup/`, design round 12, board R12-3 A) opens on a click on the icon and explains the badge: the header says Connected, "Squurl is closed" or "Not connected" (from a status question it asks through the worker when it opens); the body says Saved, "Still saving…", "Saved for later", "Couldn’t save this image" (or link, or page) with a reason and Try again and Copy address, or "Connect to Squurl" with three steps; with nothing saved yet, only the line that saves go to the Inbox. It needs no permission of its own, makes no network request and never shows the saved picture (the browser would fetch it again): an image's row has an image glyph, a link's or a page's the globe; names and sites are text only. Its words and the reason for each failure are in `src/popup-view.ts` (`REASONS`); the last save is kept by `src/last-save.ts`. 
- The popup's two rows (design round 17, board 1, option C), under the header and above the result, so they never move: "Save this page" does what the menu's "Save page to Squurl" does (the same request, states and badge), for the tab the popup opened over; "Capture visible page" sends a picture of what the tab shows (`src/capture.ts`: a PNG, a JPEG at quality 0.92 over the contract's 28,000,000 base64 characters, "too large" beyond) as one `data` input with the tab's title, the moment of capture and the page as its source, through the same save path (queued while Squurl is closed). The worker makes a small JPEG of the capture for the popup's row, kept in `storage.session` with the last save; every other save keeps its glyph. On a page that is not http or https both rows are dimmed.
- "Show in Squurl" (a save the app answered with an item id, while Squurl is open) asks the host to bring Squurl forward with it selected; "Open Squurl" (whenever Squurl is closed, and under the count of saves waiting, the host's `spooled`) asks the host to start the app. Each is sent only on the click, once per double click; see docs/protocols/native-host.md, "Show and open".
- `src/request.ts` builds and limits requests, `src/state.ts` validates host replies and maps them to states, `src/indicator.ts` orders overlapping results, `src/save.ts` ties them to a send function (with a 30 s reply timeout), `src/entrypoints/background.ts` is the Chrome glue; its one message listener takes only the popup's "opened", "retry", "savePage", "capture", "show" and "open".

## Development id

Development and end-to-end builds (`wxt`, `wxt build --mode e2e`) set the manifest `key` from `dev-public-key.txt`, which pins the unpacked extension's id to `kgeiakilgojlhohfecjofdodmhpgbmaf`. The id is the first 128 bits of the SHA-256 of the DER public key, each hex digit `0`-`f` written as `a`-`p` (`extensionIdFromKey` in `src/build-check.ts`; a unit test checks it). Only the public key is committed; the private key was discarded, as it is not needed to load an unpacked extension. The production build has no `key`: the Web Store assigns the id.

## The Chrome Web Store

- `just extension-package` builds the extension for release and writes `.output/squurl-<version>-chrome.zip`, the file the store takes. Its version is the app's (`AppVersion.current` in `native/Sources/SquurlModels/AppVersion.swift`) as three numbers, so "0.9" is `0.9.0`; `scripts/check-build.ts` holds the manifest to `store/listing.md` and `scripts/check-zip.ts` holds the zip to the build.
- `store/listing.md` holds every field of the store's listing and privacy practices, and the steps only Will can take.
- `pnpm --filter @squurl/extension store-pictures`, after `pnpm --filter @squurl/site build` and `pnpm --filter @squurl/extension build:e2e`, makes the three screenshots and the small tile in `.output/store/`. Nothing it makes is committed; make them again before each upload.

### When the store has given the id

The store gives the id at the first upload of a draft (its dashboard shows it as the Item ID). Nothing in the repo holds it yet. The lane that writes it (CW2) changes these places together, and `src/store-id.test.ts` fails until (1), (2) and (4) agree:

1. `native/Sources/SquurlShell/Service/BrowserExtension.swift`: `public static let releaseIDs: [String] = []`.
2. `native/Sources/SquurlNativeHost/HostConfig.swift`: `static let releaseIDs: [String] = []`.
3. The native host's manifest in each browser: the app writes it from `BrowserExtension.origins()`, so it follows (1) by itself, with no edit of its own.
4. `apps/site/src/site.config.ts`: `export const CHROME_STORE_URL: string | null = process.env.SQUURL_CHROME_STORE_URL || null;` (the store's address ends in the id); `apps/site/tests/site.spec.ts` expects it null today, and the Chrome and download pages follow it.
5. `docs/protocols/native-host.md`: "(the Web Store ids; none yet)".
6. The app's Browser page, `packages/ui/src/components/BrowserPage.tsx`: "How to install" is not built (its comment: `NOT BUILT: "How to install" (there is no page to send a person to yet).`); CW2 adds it with the store's address.

The development id `kgeiakilgojlhohfecjofdodmhpgbmaf` is not a release id and stays.

## Checks

- Unit tests: `pnpm test` at the root.
- `pnpm --filter @squurl/extension build` (part of `just build`) runs `scripts/check-build.ts` after `wxt build`, which fails if the production manifest asks for more than those four permissions, has no popup, has a `key`, or any file contains the end-to-end hook `__squurlTest*` or local, sync or managed storage.
- End to end (Playwright Chromium, stub host, temporary user-data directory): `pnpm --filter @squurl/extension test:e2e`. It is not part of `just verify`; `just extension-real` runs the stub-host tests and the popup's pictures before its real-host part. `e2e/popup.e2e.ts` compares a picture of each popup state, light and dark, with `e2e/popup.e2e.ts-snapshots/` (macOS, this Mac's system font; `--update-snapshots` rewrites them only with Will's approval of the change).
