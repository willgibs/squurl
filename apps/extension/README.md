# apps/extension

The Squurl Chrome extension (WXT, Manifest V3). First feature: right-click save of an image, a link or the page, sent through Chrome native messaging to `SquurlNativeHost` (`docs/protocols/native-host.md`).

## Permissions

- `contextMenus`: the three "Save … to Squurl" items, shown only for http and https targets.
- `nativeMessaging`: talking to `SquurlNativeHost`.
- `activeTab`: the title of the tab where the person just used the menu, sent as the source title; for a page saved from the menu with a picture, that tab's address too, compared with the page's before and after the picture and not sent; from a click on the icon, the address and title of the tab the popup opened over, for "Save This Page" and "Capture Visible Page"; and the picture of what that tab shows (`captureVisibleTab`), for a capture and for a saved page. It gives nothing for any other tab and shows no install warning.
- `storage`: `chrome.storage.session`, which holds the last save's state for the popup (its name, site, kind, how it went, the addresses Try again needs and the small copy of a picture that was sent) in memory and is gone when the browser closes (a save from an incognito window keeps no small copy, and is forgotten when the last of those windows closes); and one key in `chrome.storage.local`, `pagePicture`, true or false: whether a saved page comes with a picture. Only `src/kept.ts` reads and writes it; it is written as true when the extension is installed, and one that is missing or cannot be read counts as off, because Chrome gives nothing, and no error, for a store that was lost. (Where only the newest record is damaged it gives the choice before that one, which nothing here can tell.) Neither shows an install warning, and the access level stays at the default (this extension's own pages only). The build fails on `storage.local` in any other file, with any other key or any other kind of value, on `storage.sync` and `storage.managed` anywhere, on every other store of a page or a worker (its list is `OTHER_STORES`), and on a kind of file it does not read (`src/build-check.ts`, `src/kept.test.ts`). It reads names: one that is put together while the code runs is for a person to see.

Nothing else: no `tabs`, `scripting` or host permissions, no content scripts, no `externally_connectable`, no web-accessible resources. The extension runs nothing in a page; it sees what Chrome's menu event gives it (the image, link and page addresses), that tab's title and, for a capture or a saved page, the picture Chrome takes of it.

## Saving

- Every save is a `url` input; the app fetches it. Every save carries the page it was made on as its source (`sourceUrl`, `sourceTitle`); a link item keeps its own address beside it, in `url` (contract 0.5.0). The extension fetches nothing. A page save also carries the title as its own title and a picture of what the tab shows (below); an image or a link has no title of its own (Chrome gives no alt or link text).
- An image is sent with `expect: "media"` (`imageInput` in `src/request.ts`), so the core refuses an address that does not hold a picture or a video.
- The toolbar button: an ink badge (`#161616`, white text). None at rest (app open or closed); `…` from three seconds into a save with no answer yet; a check mark for about two seconds after a save; `!` for a problem, until the next save or until the popup opens. Its hover titles are in `TITLES` in `src/state.ts`.
- The popup (`src/entrypoints/popup/`) opens on a click on the icon and explains the badge: the header says Connected, "Squurl is closed" or "Not connected" (from a status question it asks through the worker when it opens); the body says Saved, "Still saving…", "Saved for later", "Couldn’t save this image" (or link, or page) with a reason and Try again and Copy address, or "Connect to Squurl" with three steps; with nothing saved yet, only the line that saves go to the Inbox. It needs no permission of its own, makes no network request and never shows a saved picture by its address (the browser would fetch it again): an image's row has an image glyph, a link's the globe, and a page's the globe or the small copy of the picture that went along; names and sites are text only. Its words and the reason for each failure are in `src/popup-view.ts` (`REASONS`); the last save is kept by `src/last-save.ts`. 
- The popup's two rows, under the header and above the result, so they never move: "Save This Page" does what the menu's "Save Page to Squurl" does (the same request, states and badge), for the tab the popup opened over; "Capture Visible Page" sends a picture of what the tab shows (`src/capture.ts`: a PNG, a JPEG at quality 0.92 over the contract's 28,000,000 base64 characters, "too large" beyond) as one `data` input with the tab's title, the moment of capture and the page as its source, through the same save path (queued while Squurl is closed). The worker makes a small JPEG of the capture for the popup's row, kept in `storage.session` with the last save; a saved page's picture gets one too, and every other save keeps its glyph. On a page that is not http or https the rows are dimmed.
- A saved page's picture (`src/page-picture.ts`): "Save This Page", "Save Page to Squurl" in the menu and Try Again on a page take a picture of what the tab shows, while the switch under Save This Page is on. The tab must be in front at the page's own address before the picture is taken and still after it. It is made smaller here: a JPEG of at most 512 KB, 2,048 px on its longer side at quality 0.85, 0.7 or 0.5, then 1,536 px. Whatever goes wrong (no grant, another tab in front, too heavy, five seconds gone), the page is saved without it and nothing is reported as failed. The app answers what became of it, and the popup shows the small copy only when the link has that picture, or while the save waits for the app. Saving a link to another page never takes one.
- "Show in Squurl" (a save the app answered with an item id, while Squurl is open) asks the host to bring Squurl forward with it selected; "Open Squurl" (whenever Squurl is closed, and under the count of saves waiting, the host's `spooled`) asks the host to start the app. Each is sent only on the click, once per double click; see docs/protocols/native-host.md, "Show and open".
- `src/request.ts` builds and limits requests, `src/state.ts` validates host replies and maps them to states, `src/indicator.ts` orders overlapping results, `src/save.ts` ties them to a send function (with a 30 s reply timeout), `src/entrypoints/background.ts` is the Chrome glue; its one message listener takes only the popup's "opened", "retry", "savePage", "capture", "show" and "open".

## Development id

Development and end-to-end builds (`wxt`, `wxt build --mode e2e`) set the manifest `key` from `dev-public-key.txt`, which pins the unpacked extension's id to `kgeiakilgojlhohfecjofdodmhpgbmaf`. The id is the first 128 bits of the SHA-256 of the DER public key, each hex digit `0`-`f` written as `a`-`p` (`extensionIdFromKey` in `src/build-check.ts`; a unit test checks it). Only the public key is committed; the private key was discarded, as it is not needed to load an unpacked extension. The production build has no `key`: the Web Store assigns the id.

## The Chrome Web Store

- `just extension-package` builds the extension for release and writes `.output/squurl-<version>-chrome.zip`, the file the store takes. Its version is the app's (`AppVersion.current` in `native/Sources/SquurlModels/AppVersion.swift`) as three numbers, so "0.9" is `0.9.0`; `scripts/check-build.ts` holds the manifest to `store/listing.md` and `scripts/check-zip.ts` holds the zip to the build.
- `store/listing.md` holds every field of the store's listing and privacy practices, and the steps only the owner can take.
- `pnpm --filter @squurl/extension store-pictures`, after `pnpm --filter @squurl/site build` and `pnpm --filter @squurl/extension build:e2e`, makes the three screenshots and the small tile in `.output/store/`. Nothing it makes is committed; make them again before each upload.

### When the store has given the id

The store gives the id at the first upload of a draft (its dashboard shows it as the Item ID). Nothing in the repo holds it yet. Writing it changes these places together, and `src/store-id.test.ts` fails until (1), (2) and (4) agree:

1. `native/Sources/SquurlShell/Service/BrowserExtension.swift`: `public static let releaseIDs: [String] = []`.
2. `native/Sources/SquurlNativeHost/HostConfig.swift`: `static let releaseIDs: [String] = []`.
3. The native host's manifest in each browser: the app writes it from `BrowserExtension.origins()`, so it follows (1) by itself, with no edit of its own.
4. `apps/site/src/site.config.ts`: `export const CHROME_STORE_URL: string | null = process.env.SQUURL_CHROME_STORE_URL || null;` (the store's address ends in the id); `apps/site/tests/site.spec.ts` expects it null today, and the Chrome and download pages follow it.
5. `docs/protocols/native-host.md`: "(the Web Store ids; none yet)".
6. The app's Browser page, `packages/ui/src/components/BrowserPage.tsx`: "How to install" is not built (its comment: `NOT BUILT: "How to install" (there is no page to send a person to yet).`); it comes with the store's address.

The development id `kgeiakilgojlhohfecjofdodmhpgbmaf` is not a release id and stays.

## Checks

- Unit tests: `pnpm test` at the root.
- `pnpm --filter @squurl/extension build` (part of `just build`) runs `scripts/check-build.ts` after `wxt build`, which fails if the production manifest asks for more than those four permissions, has no popup, has a `key`, any file contains the end-to-end hook `__squurlTest*`, or any file names a store that outlasts Chrome, but for the one choice of `src/kept.ts`.
- End to end (Playwright Chromium, stub host, temporary user-data directory): `pnpm --filter @squurl/extension test:e2e`. It is not part of `just verify`; `just extension-real` runs the stub-host tests and the popup's pictures before its real-host part. `e2e/popup.e2e.ts` compares a picture of each popup state, light and dark, with `e2e/popup.e2e.ts-snapshots/` (macOS, this Mac's system font; `--update-snapshots` rewrites them, once the change to the popup is approved).
