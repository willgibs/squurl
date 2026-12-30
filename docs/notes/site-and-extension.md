# Site and browser extension

## Site
- For some minutes after a deploy some of Cloudflare's servers send the new pages but answer 404 for their new files. `_headers` marks everything under `/assets/` immutable, a 404 too, and Chromium keeps such a 404 even through a reload (WebKit asks again). So a deploy is two uploads, the new files before the pages that name them, and the last version's files stay for one more.
- The site's CSP forbids style attributes: per-item colors and positions are SVG presentation attributes; `<image preserveAspectRatio="xMidYMid slice">` crops without CSS.
- Cloudflare `_headers` joins a header set by several matching rules with ", " (two CSPs both enforced): a narrower rule detaches with `! Name` first.
- Vite's default `publicDir` is the deployed placeholder `public/`; the site sets `src/static`. A module both entries import becomes its own chunk.
- The released build is a second build from `tests/fixtures/release.json`; pass Vite an absolute `--outDir` (a relative one resolves against `src/`).
- An `<img>` inside `display: none` still downloads: the hero is a media-gated CSS background.
- The demo keeps closed overlays in the document: an "is anything open" check tests visibility. An `inert` iframe keeps focus out until handed over; releasing it must blur the frame.
- Briefs write sizes in decimal units: "350 KB" is 350,000 bytes.
- Sample pictures: `just samples` writes every file about them; arrange them in `brand/samples/picks.ts` (`brand/samples/README.md`). A search reads an item's source address too, so a word in it (`full`, `webp`) finds every sample. Chromium's canvas puts an sRGB profile in the WebP files it writes.

## Extension
- `chrome.action.onClicked` never fires while `default_popup` is set. `chrome.storage` is undefined without the `storage` permission.
- `sendNativeMessage` has no timeout and takes only the host's first message: race it with a timer, and the host never sends anything unasked.
- Chrome gives a context-menu click no link text, and `tab.title` needs `activeTab` granted by a real gesture.
- Playwright Chromium reads native-messaging manifests from `<user-data-dir>/NativeMessagingHosts/`: write the manifest after launch, once the extension id is known.
- Playwright can click the extension's icon through CDP `Extensions.triggerAction` (needs `--enable-unsafe-extension-debugging`), which grants `activeTab` as a real click does.
- `captureVisibleTab` allows two calls a second; a third fails like a refusal.
- `just extension-real` is the only gate that runs the extension against the real native host.
- The app's version is two or three numbers, held by three rules that change together: `APP_VERSION_PATTERN`, the site's `Version`, `AppVersion.swift`.
- Someone who deletes a browser without turning the extension off in it keeps the `extension` client: `credentials/extension.token` stays in the support folder, and only the native host reads it. Settings still lists that browser as on, and turning it off there takes the client and the token away. The launch does not guess, since a data folder on a disk that is not there looks the same.
- `captureVisibleTab` takes the window at its real density, whatever Playwright emulates: use `viewport: null` with `--force-device-scale-factor` and `--window-size`, and take the density from the picture's width.
- `chrome.permissions.request` for `scripting` shows no question and needs a real press, so a test presses the panel through the DevTools protocol (`Panel` in `e2e/panel.ts`). Once given back, `chrome.scripting` stays as a name in a worker that had it, and its calls throw at once instead of rejecting.
- An `<iframe credentialless>` in an extension's page loads pictures without the browser's cookies. `context.cookies()` still lists what came back there (one per frame, under a key of that frame alone), so prove with what the server is sent, not with that list.
- Headless Chromium has a small screen, and the extension's panel is cut to it: give `--screen-info={3200x2400 devicePixelRatio=2.0}` where its height matters.
- At a fractional zoom `clientWidth`, `clientHeight` and `scrollHeight` are rounded: scroll to the end by asking for more than there is, and never test for `top + height === scrollHeight`.
