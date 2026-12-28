# The Chrome native-messaging host

Status: accepted (2026-11-13); implemented in `native/Sources/SquurlNativeHost` (2026-11-26). Contract: the Core API (`packages/api`; its version is `API_VERSION` there). Depends on `socket.md` and `inbox-spool.md`.

`SquurlNativeHost` lives at `Squurl.app/Contents/Helpers/SquurlNativeHost`. Chrome starts it when the Squurl extension calls `chrome.runtime.connectNative` or `sendNativeMessage`. It relays Core API envelopes between the extension and the app's socket as a client of kind `extension`, and when the app is closed it writes captures to the Inbox spool. It never opens the database and never launches the app.

## Chrome's side (verified)

Source: developer.chrome.com/docs/extensions/develop/concepts/native-messaging, re-read in review 2026-11-13.

- Each message is UTF-8 JSON preceded by a 32-bit length in native byte order (little-endian on every Mac Squurl supports).
- At most 1 MB from the host to Chrome; at most 64 MiB from Chrome to the host.
- Chrome talks over stdin and stdout only; anything else on stdout corrupts the stream. The host moves the stream to a private descriptor at start and points descriptor 1 at stderr, so a stray write from any library or crash path lands in the log, never in the stream.
- The first argument is the caller's origin (the host exits at once, writing nothing and reading no message, unless it is one of the allowed origins below), `chrome-extension://<id>/` (Windows also gets a window handle; macOS gets nothing more). The working directory is the host binary's folder.
- `connectNative` starts one host process that lives as long as the port; `sendNativeMessage` starts a new process per message, and only the host's first reply counts.
- Manifest: `name` (lowercase letters, digits, underscores and dots; no leading, trailing or doubled dot), `description`, `path` (absolute on macOS), `type: "stdio"`, `allowed_origins` (exact extension origins, no wildcards).

## Host manifest

```json
{
  "name": "com.squurl.host",
  "description": "Squurl",
  "path": "/Applications/Squurl.app/Contents/Helpers/SquurlNativeHost",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://<store extension id>/"]
}
```

- `path` is the host inside the running app (`Contents/Helpers/SquurlNativeHost`), wherever the app actually is; the app rewrites the manifests of the browsers that are on at each launch, so a moved app is repaired. An app that runs from a place that will vanish (translocated by Gatekeeper, inside a temporary folder, or on a read-only volume such as an opened disk image) writes no manifest and removes none, and logs one line: a manifest pointing there would have the browser start a host that is gone. Keys are written sorted, the origins sorted.
- `allowed_origins` holds the Web Store ids (none yet), plus the origins in the app's list below (the unpacked development extension, pinned with the extension manifest's `key`, when the development switch is on). When that set is empty a browser can still be turned on: its manifest is written with no allowed origin, and the browser is on and never seen.
- The file is `com.squurl.host.json`. A browser is a row of the table below whose data folder (the folder above `NativeMessagingHosts/`) exists on this Mac; a browser that is not installed is not listed and gets nothing, unless the extension is still on in it (its folder is on a disk that is away, or it was deleted): then it is listed until it is turned off. Turning the extension on in a browser writes the file into that browser's folder (creating `NativeMessagingHosts/` if needed); turning it off removes it from that folder only ("The extension in each browser" below). The id names the browser in the Core API, in the host's `hello` and in a queued save; the program is how the host knows which browser started it (`<any name>.app/Contents/MacOS/<program>`). The table's order is the order of every answer:

| Browser | Id | Folder | Program | Source |
|---|---|---|---|---|
| Google Chrome | `chrome` | `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` (system-wide `/Library/Google/Chrome/NativeMessagingHosts/`, not used) | `Google Chrome` | folder verified (Chrome docs) |
| Google Chrome Beta | `chrome-beta` | `~/Library/Application Support/Google/Chrome Beta/NativeMessagingHosts/` | `Google Chrome Beta` | assumed |
| Google Chrome Canary | `chrome-canary` | `~/Library/Application Support/Google/Chrome Canary/NativeMessagingHosts/` | `Google Chrome Canary` | assumed |
| Chromium | `chromium` | `~/Library/Application Support/Chromium/NativeMessagingHosts/` | `Chromium` | folder verified (Chrome docs) |
| Microsoft Edge | `edge` | `~/Library/Application Support/Microsoft Edge/NativeMessagingHosts/` | `Microsoft Edge` | assumed |
| Brave | `brave` | `~/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/` | `Brave Browser` | assumed |
| Arc | `arc` | `~/Library/Application Support/Arc/User Data/NativeMessagingHosts/` | `Arc` | assumed |

The assumed folders, and every program name, have not been checked on a real installation of each browser; no test runs a listed browser as the host's parent. Whenever the app rewrites the manifests it closes the `extension` sessions with `bye` reason `origins_changed`, so each reconnects and is checked against the new list. The app writes manifests by temporary file and `rename`, so a planted symbolic link is replaced rather than written through.

## Allowed origins (settled 2026-11-26)

The host serves an origin only if it is a release id compiled into the host (the Web Store ids; none yet) or it is on the app's own list, `credentials/extension-origins.json` in the support folder, beside the token. The same binary serves a release and a development extension; nothing depends on how it was built. The app writes the list by temporary file and `rename`, mode 0600. The development switch is the environment variable `SQUURL_DEV_EXTENSION=1` at launch: it puts the development extension's origin on the list and turns the extension on in every browser found, recorded in `credentials/browsers.json` like a person's own choice. Without it, the next launch takes that origin off the list (the file is deleted when the list is empty). To try the switch in a debug session on its own folder, see docs/dev/debug-session.md. The origin is `chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/`:

```json
{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]}
```

- Exactly the keys `v` (the number 1) and `origins` (at most 16 strings, each `chrome-extension://`, 32 letters `a` to `p`, `/`, compared byte for byte: no case folding, no trailing parts, no other scheme).
- At most 4,096 bytes of UTF-8, passed through `JSONGuard` before it is parsed; reached without following a link at the support folder, at `credentials/` or at the file; a regular file owned by the user.
- A list that is missing, unreadable, a link, too large or malformed in any part counts as empty: only the release ids are served.
- The app's `extensionOrigins` (the service's re-check on every request) is the release ids plus this list, and the manifests' `allowed_origins` are the same set.

## The extension in each browser (settled 2026-12-01)

A fresh installation has the extension off in every browser. The person turns it on or off one browser at a time in Settings, through the service commands `extension.browsers` and `extension.setBrowser` (scope `settings`, the app only; `packages/api/README.md`). What is on is what the app's file `credentials/browsers.json` says and nothing else; the list of allowed origins never turns a browser on or off.

```json
{"browsers":{"chrome":{"enabled":true,"extensionSeenAt":"2026-12-01T21:40:00.000Z","lastSaveAt":"2026-12-01T21:41:12.000Z"}},"v":1}
```

- For each browser id: `enabled`, `extensionSeenAt` (the last time the extension connected from that browser) and `lastSaveAt` (the last save that arrived from it). Nothing else: no address, no title, no count. A browser with no entry is off and never seen.
- Written beside the list of origins and like it: a temporary file, mode 0600, renamed into place; keys sorted. Read once at launch without following a link, a regular file owned by the user, at most 4,096 bytes through `JSONGuard`. A file that is missing, unreadable or malformed counts as every browser off, with one log line; an entry with an id not on the list, or without a boolean `enabled`, is skipped.
- Times move only for the browser the host named (`hello`'s `client.browser`; a queued save's `source.browser`), and each is written at most once a minute: `extensionSeenAt` when an `extension` session opens, `lastSaveAt` when an `items.add` or `sync.upsert` arrives over the socket. When the Inbox imports a queued save that names a browser, its `lastSaveAt` becomes the entry's own time if that is newer. A connection or a save that names no browser changes no time.
- **On:** the first browser turned on makes the `extension` client and its token (below); the others share it. Then the manifest is written into that browser's folder and the choice saved.
- **Off:** the manifest is removed from that browser's folder only, and the choice saved. When no other browser is on, the app then imports what the host queued (the Inbox), and only then revokes the `extension` client, which deletes its token file and closes its connections, and removes its record.
- Turning on a browser that is on, or off one that is off, succeeds and changes nothing. A browser not on this Mac is NOT_FOUND, except that one still on can be turned off; a registry that cannot be read is CONFLICT `registry_unavailable`. While the app runs from a place that will vanish, `extension.browsers` says `blocked: "transient_place"` and `extension.setBrowser` fails with CONFLICT `transient_place`: no manifest may point at a place that will vanish.
- **At launch** the app writes the manifests of the browsers that are on again (it may have moved), unless it runs from a place that will vanish; with no browser on, an `extension` client left behind is revoked and removed. A browser whose data folder is away at that moment is on as long as `browsers.json` says so, and keeps the client. One that was turned off while its folder was away still has its manifest there, which the next launch that finds the folder removes; a manifest in a browser `browsers.json` does not name is left as it is. A development launch (`SQUURL_DEV_EXTENSION=1`, above) turns the extension on in every browser found, as a person would.
- **After `clients.resetRegistry`** the browsers that were on stay on, and the `extension` client is made again at once, with a new token.

## Identity

The extension is one client: label `extension`, kind `extension`, name "Browser extension", scopes `read` and `add`. The app creates it, with `clients.create` (setup `extension`), when the extension is turned on in the first browser (above) and the client's token is written at that moment. Revoke ends it. The token is in `credentials/extension.token`; the host reads it before each request, as `socket.md` says (no link followed at the support folder, `credentials/` or the file; a regular file owned by the user; at most 256 bytes, printable ASCII once trimmed). The host sends `client.origin` (its first argument) in `hello`; the app accepts only origins on its list (the release ids plus `credentials/extension-origins.json`), checked again on every request, and refuses others with `origin_not_allowed`. That is a consistency check against misconfiguration, not a boundary: any same-user process can start the host with any argument. Activity reads "Browser extension". The host names the browser that started it: it reads the path of its parent's program through the public process interface (`proc_pidpath` of `getppid()`) and matches it against the table's programs; it sends that id as `client.browser` in `hello` and puts it in each queued save as `source.browser`, and sends neither when the parent matches no browser or cannot be read. The app uses it only for that browser's times above; like the origin, it is a consistency check, not a boundary.

The host reads `credentials/extension.token` and `credentials/extension-origins.json` by the clients' token rule (`socket.md`, "Token files (clients read)"): the support folder, `credentials/` and the file are opened without following a symbolic link, the folder and the file must be the user's and writable by no group or other user, and anything else counts as no token (or no list), with one log line and no path. The extension never pairs by prompt. If the token file is missing, every request fails with ACCESS_DENIED `not_paired` and the message "Turn on the browser extension in Squurl Settings." Revoke deletes the token file, so a revoked extension also stops writing to the spool. When the extension is turned off in the last browser, the app revokes the `extension` client, which deletes its token file and closes its connections, then removes the record, through the registry's own commands (above); turning the extension on again creates a fresh client and token, with no prompt.

The app-level service opens `extension` sessions with the host-only option `allowedCommands` = `library.info`, `collections.list`, `tags.list`, `items.add`, `items.amendSave`, `sync.upsert` (`socket.md`); anything else is SCOPE_DENIED with `details.reason: "command_not_allowed"`. The host does not filter: a process that talks to the socket directly with the extension's token gets the same limits. Pause and agent access do not apply to the extension; revoke does. `clients.setPaused` refuses its client (INVALID, `details.reason: "kind_not_allowed"`): it is switched on and off in Settings › Browser, and a paused one would look on there and save nothing. A client of the extension that an earlier version paused is read as not paused.

## Messages

Extension to host: either a Core API request envelope, or a host control message (`host` key).

```json
{"v":1,"id":"x-41","command":"items.add","params":{"inputs":[{"kind":"url","url":"https://example.com/work"}]},"extensionVersion":"1.0.0"}
{"host":"status","extensionVersion":"1.0.0"}
{"host":"show","item":"itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E","extensionVersion":"1.0.0"}
{"host":"open","extensionVersion":"1.0.0"}
```

Host to extension: Core API response envelopes, unchanged, and host messages:

```json
{"host":"status","app":"running","appVersion":"1.0","paired":true,"library":{"id":"lib_01JD3R...","name":"Main"},"spooled":0}
{"host":"status","app":"closed","appVersion":"1.0","paired":true,"spooled":3}
{"host":"queued","id":"x-41","entry":"01JD3T6W2K8M4N6P8Q0R2S4T6V"}
{"host":"show","ok":true}
{"host":"open","ok":false}
```

- `status` answers `{"host":"status"}`. `app` is `running` when a socket answers (whether or not it accepts this client) and `closed` when none does or the app has no library open; `library` is sent only when the host is connected. `paired` is whether a readable token file exists and the app, if running, accepts it; `spooled` counts this source's entries in `new/` that the app has not imported yet. With no token the host checks the socket with a bare connect and sends no `hello`.
- The host sends nothing unasked: under `sendNativeMessage` only its first message counts, and an unasked `status` would be taken as the answer to a save. Every message gets exactly one reply.
- `queued` replaces a response when a capture went to the spool. Its `id` is the request's id, and it always carries `entry`, the spool entry's id (settled 2026-11-26; the extension refuses a `queued` without one).
- The host forwards no core events; the extension polls `status` when its panel opens.

### Show and open

The popup's "Show in Squurl" and "Open Squurl", each sent only on the person's click.

- `show` brings the running app forward with an item shown. The host checks the id's form (`itm_` and a ULID) and that the app's socket answers, then posts the notification a second copy of the app posts (`<bundle id>.show-window`, the canonical support folder as its object) with `{"item": "<id>"}` as its `userInfo`. The app checks the id again; the page shows the item in the Inbox, in All once filed, or nowhere when it is trashed, hidden or gone (`shell.showItem`, native/Sources/SquurlShell/BRIDGE.md). `ok: false` when the id is malformed or Squurl is closed; a show never starts the app, and the extension then asks `status` again.
- `open` starts the app bundle the host lives in (`Squurl.app/Contents/Helpers/SquurlNativeHost`), in front, with `/usr/bin/open`. A host outside an app bundle (a test, a development build) answers `ok: false` and opens nothing.
- Both answers are a few bytes.

### Versions

The extension updates by the browser store's clock and the app by its own, so each tells the other its version.

- The extension adds `extensionVersion` (its manifest's version) to every message it sends, the status question and each request. The host reads it and does not pass it on as anything else; the core ignores the field in an envelope.
- The host adds `appVersion` (the app's version, two or three numbers joined by dots, written as people say it: "1.0", "1.0.1"; the host ships inside the app) to every `status` reply. `app` stays the app's state.
- The host serves extensions from one version on, `NativeHost.lowestExtensionVersion` (`0.0.0` at 1.0, so none is refused yet). A request from an older extension is answered `{"status":"error","id":…,"error":{"code":"INVALID","message":"Update the Squurl extension to keep saving.","details":{"reason":"extension_too_old"}}}`, so a later app can refuse an installed extension without a change in it. Versions are compared as three numbers; a message without `extensionVersion`, or with one that is not three numbers, is served as before.
- The popup says "Update the Squurl extension to keep saving." for `extension_too_old`, and "Update Squurl to use this." for `UNKNOWN_COMMAND` (an app older than the extension lacks the command). A `status` reply without `appVersion` (an app older than the field) or with a value that is not a version is read as an unknown version, never as an error.

## Settled points (2026-11-26)

- **APP_NOT_RUNNING in reply to `items.add` or `sync.upsert`** means the capture was not saved anywhere. It is one of: the spool is full or not writable (`details.reason` `spool_full` or `spool_unwritable`); or the connection dropped while the request was in flight (no reason, `retryable: true`; the host does not re-send or spool it, since it may have run). A closed app with room in the spool never gives APP_NOT_RUNNING for a capture: it gives `queued`.
- **`queued` always carries `entry`.**
- **`id: null`** is used only when the message's id cannot be read: a request without a string `id` of 1 to 64 characters, an unknown `host` message, a `status` too large for the browser (the stand-in error), or a message refused unread (its size, its nesting, or bytes that cannot be read as a JSON object) whose `id` the byte scan is not certain of (`JSONGuard.topLevelID`, by the rule in `socket.md`, "Unreadable lines"; a message in UTF-16 or UTF-32 never has one) or whose `id` is that of a message still unanswered on the port. Every other reply carries the request's id.

## Relaying

- On the first message the host connects to the socket (`socket.md`) and sends `hello` with kind `extension`, label `extension`, the token, `client.origin`, `client.browser` when it knows its browser, and no events. It keeps the connection for the life of the process and reconnects on the next request after a drop.
- Requests are pipelined: the host forwards each envelope as one socket line as soon as it is read, and writes each response as one Chrome message as soon as it arrives, in whatever order.
- **Size and nesting, inbound.** Every message passes `JSONGuard` before any parser sees it. One over 33,554,432 bytes (the contract's 32 MiB envelope limit) is read and discarded, and answered with INVALID `details.reason: "too_large"`; one nested more than 64 deep, or holding a zero byte (UTF-16 and UTF-32 text), gets INVALID `too_deep`. Both carry the `id` if the byte scan is certain of it, reading at most the first 32 MiB, or `id: null` otherwise. A length prefix above Chrome's 64 MiB maximum means a broken stream: the host exits.
- **Size, outbound.** A response that would exceed 1,000,000 bytes is replaced with `{"status":"error","id":…,"error":{"code":"INTERNAL","message":"The answer is too large for the browser.","details":{"reason":"too_large_for_browser"}}}`. The allowed commands stay far under this in practice; this is a guard, not a feature.
- **Exit.** When stdin reaches end of file (Chrome closed the port), the host closes the socket and exits within a second. It has no idle timer of its own.
- **Errors in transit.** A message that cannot be read as a JSON object gets INVALID, with its id when the byte scan is certain of it (above). An error with `id: null` from the app, while one relayed request is waiting, is that request's answer and gets its id. A socket refusal becomes a response error for every pending request: `revoked` maps to ACCESS_DENIED `revoked`; `client_mismatch`, `origin_not_allowed` and `unpaired` map to ACCESS_DENIED `not_paired` with "Turn on the browser extension in Squurl Settings."; `library_closed` is handled as "app closed" below. A `bye` mid-request fails that request with APP_NOT_RUNNING, retryable; the host does not re-send it.
- **Time limit.** A relayed request the app has not answered 120 seconds after the host sent it (the command line's and `squurl mcp`'s limit) is canceled at the app (`cancel`, `socket.md`) and answered `{"status":"error","id":…,"error":{"code":"INTERNAL","message":"Squurl did not answer in time.","details":{"reason":"timeout"}}}`; a late answer to it is dropped, and the connection stays open for the next request. The app may already have saved the capture, so a timed-out save may still appear; saving again gives a duplicate, not a second item. The extension stops waiting after 30 seconds, so it reports such a save as failed long before this answer.

## When the app is closed

The host treats the app as closed when the socket connect fails (no file, `ECONNREFUSED`) or `hello` is refused with `library_closed`. It never starts the app. When that refusal says `why` (`disk_away`, `not_there` or `moving`, `socket.md`), the app is open and its library is away: `queued` and `status` then carry the same `why`, so that the extension does not tell a person that Squurl is closed. The same holds for a request that is refused with LIBRARY_LOCKED and one of these reasons on a connection that was there before: nothing of it was done, so a capture is queued. The extension tells `moving` as it tells a busy Squurl, since the library is there again in a moment. A Squurl that is only busy never has a `why`.

| Request | Host does |
|---|---|
| `items.add`, `sync.upsert`, token file present | Writes one spool entry (`inbox-spool.md`, source `extension`, with `source.browser` when the host knows its browser) and answers `queued`. `data` inputs (in `inputs`, or in each record's `input` for `sync.upsert`) are decoded from base64 and stored as files; `url` and `note` inputs stay as they are, except that a `url` input's `picture` is stored as a file too, or left out where there is no room for it; `file` inputs are refused with SCOPE_DENIED as the core would. |
| `items.add`, `sync.upsert`, no token file | ACCESS_DENIED `not_paired`. |
| Anything else | `{"status":"error","id":…,"error":{"code":"APP_NOT_RUNNING","message":"Open Squurl to continue.","retryable":true}}` |
| Spool full or not writable (including an `Inbox/` folder that is a symbolic link or not owned by the user) | APP_NOT_RUNNING with `details.reason: "spool_full"` or `"spool_unwritable"` and the message "Squurl is closed and its Inbox can't take more right now. Open Squurl to continue." |

**Open and too busy.** An app that is there and does not answer `hello` within 10 seconds, or whose connection ends before it has, is open and has no time. The host sends a request only after that answer, so none was sent: `items.add` and `sync.upsert` are kept in the spool as above and answered `queued`, and the app imports the entry when it has time. Anything else, and a capture the spool cannot take, gets LIBRARY_LOCKED, retryable, "Squurl is busy; try again shortly." `status` says `running` and `paired`.

The spool entry is written before the reply, and renamed into place only when complete, so a `queued` reply means the capture is on disk. If the app starts while the port is open, the next request goes to the socket again; entries already queued are imported by the app, not resent by the host.

## Worked example

The extension saves a screenshot while Squurl is open. Bytes on stdin (an illustrative length in hex, little-endian, then the JSON):

```
7a 00 00 00  {"v":1,"id":"x-42","command":"items.add","params":{"inputs":[{"kind":"data","mime":"image/png","base64":"iVBORw0K..."}]}}
```

Host to socket (one line), socket to host, host to Chrome (with its own length prefix):

```
{"v":1,"id":"x-42","command":"items.add","params":{"inputs":[{"kind":"data","mime":"image/png","base64":"iVBORw0K..."}]}}
{"status":"ok","id":"x-42","result":{"outcomes":[{"status":"added","index":0,"id":"itm_01JD3V..."}],"activityId":"act_01JD3V..."}}
```

The same request with Squurl closed writes `Inbox/new/01JD3T6W2K8M4N6P8Q0R2S4T6V/` (with `entry.json` and `0.png`) and answers:

```
{"host":"queued","id":"x-42","entry":"01JD3T6W2K8M4N6P8Q0R2S4T6V"}
```

## Rules for the extension

A web page is the hostile party here: it can script the DOM the user captures, craft URLs and titles, and message content scripts.

- Do not declare `externally_connectable`, and never turn a message from a content script or a page into an envelope. Envelopes are built only in the extension's own pages and service worker, after a user gesture. What Capture Whole Page runs in a page answers with numbers only, and they are used as distances and nothing else. What Choose Pictures… runs there answers with the addresses, sizes and descriptions of the page's pictures, which are somebody else's text: `picturesOf` (`apps/extension/src/page-pictures.ts`) keeps http and https addresses of at most 4,096 characters and at most 500 pictures, they are shown as text and as pictures in a frame of the extension's own and nowhere else, and only those a person presses there become inputs, each read again by the rules of every other save. What a save runs there, to learn who made what is saved, answers with what the page states about itself, somebody else's text as well: `makersFrom` (`apps/extension/src/maker.ts`) takes at most one name of 200 characters out of it, for `author`, and nothing else of it leaves the worker.
- `items.amendSave` (contract 1.1.0) says why something was saved and where the save goes, for what this extension saved since Squurl was opened. It is never spooled: with the app closed it gets APP_NOT_RUNNING, and the item keeps what it has.
- Show `library.info`, `collections.list` and `tags.list` results, and the note and collections that `items.add` tells of a duplicate, only in the extension's own UI (popup, side panel), never in a page's DOM, where page scripts can read them.
- Captured `sourceUrl`, `sourceTitle` and page text are untrusted strings; the contract's `HttpUrl` rule applies. The URL a user saves can point anywhere, including the local network. Decided (2026-11-13): an image is sent as a `url` input with `expect: "media"`, and the core downloads it during `items.add`. For any client other than the app it refuses loopback, link-local, private and unique-local addresses and `.local` names, checked on every address the name resolves to and on the address it actually connects to, and again on every redirect (`packages/api/README.md`, "Fetching a url input"). A blocked or failed download fails that input with FETCH_FAILED and nothing is saved; the extension shows the failure and does not resend the address as a link.

- Use `connectNative` from the service worker while the capture panel is open, and `sendNativeMessage` for a one-off right-click save. Both reach the same host.
- Ids are the extension's own (1 to 64 characters), unique per port.
- Keep a single `data` input under about 20 MB raw, as the contract says; a capture of a whole page stays under 100 million pixels and 21,000,000 bytes: the extension steps its sharpness down, never below one pixel to the point, and then cuts it off and says so (`apps/extension/src/whole-page.ts`). "Capture visible page" sends a PNG, or a JPEG at quality 0.92 when the PNG's base64 is over 28,000,000 characters, and refuses beyond that.
- A saved page is a `url` input that can carry a `picture` (contract 1.1.0): what its tab showed, as a JPEG of at most 512 KB and 2,048 px on its longer side, so that the entry of a host that does not know the field still fits the spool's `entry.json`. It is an extra: without the browser's leave, or when the tab shows something else by then, the page is saved without it. An app older than 1.1.0 passes over it and saves the link.
- Show `queued` as saved; the wording and any indication that it waits for Squurl to open are the owner's call.

## Rejected alternatives

- **Launching the app from the host**: breaks "nothing launches the app hidden"; the spool covers the closed case, except on the person's click on Open Squurl in the popup.
- **A host-side command allowlist**: not a boundary (the token works on the socket directly); the core enforces it once.
- **Chunking large responses to the browser**: no allowed command needs it.
- **One client per browser**: more pairing state for the same scopes, and the browser could not be verified anyway.
- **Forwarding core events to the extension**: nothing in the extension needs them, and a service worker may be asleep.
- **Talking to the app over a localhost HTTP port from the extension**: any web page could reach it; native messaging is restricted to listed extension origins by Chrome.
