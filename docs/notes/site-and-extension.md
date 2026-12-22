# Site and browser extension

## Site
- The site's CSP forbids style attributes: per-item colors and positions are SVG presentation attributes; `<image preserveAspectRatio="xMidYMid slice">` crops without CSS.
- Cloudflare `_headers` joins a header set by several matching rules with ", " (two CSPs both enforced): a narrower rule detaches with `! Name` first.
- Vite's default `publicDir` is the deployed placeholder `public/`; the site sets `src/static`. A module both entries import becomes its own chunk.
- The released build is a second build from `tests/fixtures/release.json`; pass Vite an absolute `--outDir` (a relative one resolves against `src/`).
- An `<img>` inside `display: none` still downloads: the hero is a media-gated CSS background.
- The demo keeps closed overlays in the document: an "is anything open" check tests visibility. An `inert` iframe keeps focus out until handed over; releasing it must blur the frame.
- Briefs write sizes in decimal units: "350 KB" is 350,000 bytes.
- Sample pictures: a picture's place in the demo is its `age` in `brand/samples/manifest.json`, so adding, removing or trading two moves no other; `KEPT_BACK` in `tests/samples.spec.ts` names those that must stay off the first frame. Look closely at Japanese prints: Hokusai signed his last ones with a 卍. Museum IIIF servers answer only some widths.

## Extension
- `chrome.action.onClicked` never fires while `default_popup` is set. `chrome.storage` is undefined without the `storage` permission.
- `sendNativeMessage` has no timeout and takes only the host's first message: race it with a timer, and the host never sends anything unasked.
- Chrome gives a context-menu click no link text, and `tab.title` needs `activeTab` granted by a real gesture.
- Playwright Chromium reads native-messaging manifests from `<user-data-dir>/NativeMessagingHosts/`: write the manifest after launch, once the extension id is known.
- Playwright can click the extension's icon through CDP `Extensions.triggerAction` (needs `--enable-unsafe-extension-debugging`), which grants `activeTab` as a real click does.
- `captureVisibleTab` allows two calls a second; a third fails like a refusal.
- `just extension-real` is the only gate that runs the extension against the real native host.
- The app's version is two or three numbers, held by three rules that change together: `APP_VERSION_PATTERN`, the site's `Version`, `AppVersion.swift`.
