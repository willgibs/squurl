# The Chrome native-messaging host

Status: accepted (2026-11-13); implemented in `native/Sources/SquurlNativeHost` (2026-11-26). Contract: Core API 0.11.0. Depends on `socket.md` and `inbox-spool.md`.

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

- `path` is the host inside the running app (`Contents/Helpers/SquurlNativeHost`), wherever the app actually is; the app rewrites the manifests at each launch while the `extension` client is on, so a moved app is repaired. An app that runs from a place that will vanish (translocated by Gatekeeper, inside a temporary folder, or on a read-only volume such as an opened disk image) writes no manifest and removes none, and logs one line: a manifest pointing there would have the browser start a host that is gone. Keys are written sorted, the origins sorted.
- `allowed_origins` holds the Web Store ids (none yet), plus the origins in the app's list below (the unpacked development extension, pinned with the extension manifest's `key`, when the development switch is on).
- The file is `com.squurl.host.json`. The app writes it for every browser below whose data folder already exists (the folder above `NativeMessagingHosts/`, which the app creates if needed); a browser that is not installed gets nothing. Per-browser tick boxes in Settings, and removing a manifest when a browser is unticked, are not built yet:

| Browser | Folder | Source |
|---|---|---|
| Google Chrome | `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` (system-wide `/Library/Google/Chrome/NativeMessagingHosts/`, not used) | verified (Chrome docs) |
| Chrome Beta, Canary | `~/Library/Application Support/Google/Chrome Beta/…`, `…/Google/Chrome Canary/NativeMessagingHosts/` | assumed |
| Chromium | `~/Library/Application Support/Chromium/NativeMessagingHosts/` | verified (Chrome docs) |
| Microsoft Edge | `~/Library/Application Support/Microsoft Edge/NativeMessagingHosts/` | assumed |
| Brave | `~/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/` | assumed |
| Arc | `~/Library/Application Support/Arc/User Data/NativeMessagingHosts/` | assumed |

The assumed folders are verified by the extension lane, per browser, before that browser's tick box ships. Whenever the app rewrites the manifests it closes the `extension` sessions with `bye` reason `origins_changed`, so each reconnects and is checked against the new list. The app writes manifests by temporary file and `rename`, so a planted symbolic link is replaced rather than written through.

## Allowed origins (settled 2026-11-26)

The host serves an origin only if it is a release id compiled into the host (the Web Store ids; none yet) or it is on the app's own list, `credentials/extension-origins.json` in the support folder, beside the token. The same binary serves a release and a development extension; nothing depends on how it was built. The app writes the list by temporary file and `rename`, mode 0600. The development switch is the environment variable `SQUURL_DEV_EXTENSION=1` at launch: it puts the development extension's origin on the list and turns the `extension` client on. Without it, the next launch takes that origin off the list (the file is deleted when the list is empty). To try the switch in a debug session on its own folder, see docs/dev/debug-session.md. The origin is `chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/`:

```json
{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]}
```

- Exactly the keys `v` (the number 1) and `origins` (at most 16 strings, each `chrome-extension://`, 32 letters `a` to `p`, `/`, compared byte for byte: no case folding, no trailing parts, no other scheme).
- At most 4,096 bytes of UTF-8, passed through `JSONGuard` before it is parsed; reached without following a link at the support folder, at `credentials/` or at the file; a regular file owned by the user.
- A list that is missing, unreadable, a link, too large or malformed in any part counts as empty: only the release ids are served.
- The app's `extensionOrigins` (the service's re-check on every request) is the release ids plus this list, and the manifests' `allowed_origins` are the same set.

## Identity

The extension is one client: label `extension`, kind `extension`, name "Browser extension", scopes `read` and `add`. The app creates it, with `clients.create` (setup `extension`), when the extension is turned on (today by the development switch above; Settings will do the same) and the client's token is written at that moment. Revoke ends it. The token is in `credentials/extension.token`; the host reads it before each request, as `socket.md` says (no link followed at the support folder, `credentials/` or the file; a regular file owned by the user; at most 256 bytes, printable ASCII once trimmed). The host sends `client.origin` (its first argument) in `hello`; the app accepts only origins on its list (the release ids plus `credentials/extension-origins.json`), checked again on every request, and refuses others with `origin_not_allowed`. That is a consistency check against misconfiguration, not a boundary: any same-user process can start the host with any argument. Activity reads "Browser extension"; the app does not try to tell which browser is calling.

The host reads `credentials/extension.token` and `credentials/extension-origins.json` by the clients' token rule (`socket.md`, "Token files (clients read)"): the support folder, `credentials/` and the file are opened without following a symbolic link, the folder and the file must be the user's and writable by no group or other user, and anything else counts as no token (or no list), with one log line and no path. The extension never pairs by prompt. If the token file is missing, every request fails with ACCESS_DENIED `not_paired` and the message "Turn on the browser extension in Squurl Settings." Revoke deletes the token file, so a revoked extension also stops writing to the spool. When no origin is left on the list at launch (no release id, the development switch off), the app revokes the `extension` client, which deletes its token file and closes its connections, then removes the record, through the registry's own commands, and logs one line; turning the extension on again creates a fresh client and token, with no prompt.

The app-level service opens `extension` sessions with the host-only option `allowedCommands` = `library.info`, `collections.list`, `tags.list`, `items.add`, `sync.upsert` (`socket.md`); anything else is SCOPE_DENIED with `details.reason: "command_not_allowed"`. The host does not filter: a process that talks to the socket directly with the extension's token gets the same limits. Pause and agent access do not apply to the extension; revoke does.

## Messages

Extension to host: either a Core API request envelope, or a host control message (`host` key).

```json
{"v":1,"id":"x-41","command":"items.add","params":{"inputs":[{"kind":"url","url":"https://example.com/work"}]}}
{"host":"status"}
```

Host to extension: Core API response envelopes, unchanged, and host messages:

```json
{"host":"status","app":"running","paired":true,"library":{"id":"lib_01JD3R...","name":"Main"},"spooled":0}
{"host":"status","app":"closed","paired":true,"spooled":3}
{"host":"queued","id":"x-41","entry":"01JD3T6W2K8M4N6P8Q0R2S4T6V"}
```

- `status` answers `{"host":"status"}`. `app` is `running` when a socket answers (whether or not it accepts this client) and `closed` when none does or the app has no library open; `library` is sent only when the host is connected. `paired` is whether a readable token file exists and the app, if running, accepts it; `spooled` counts this source's entries in `new/` that the app has not imported yet. With no token the host checks the socket with a bare connect and sends no `hello`.
- The host sends nothing unasked: under `sendNativeMessage` only its first message counts, and an unasked `status` would be taken as the answer to a save. Every message gets exactly one reply.
- `queued` replaces a response when a capture went to the spool. Its `id` is the request's id, and it always carries `entry`, the spool entry's id (settled 2026-11-26; the extension refuses a `queued` without one).
- The host forwards no core events; the extension polls `status` when its panel opens.

## Settled points (2026-11-26)

- **APP_NOT_RUNNING in reply to `items.add` or `sync.upsert`** means the capture was not saved anywhere. It is one of: the spool is full or not writable (`details.reason` `spool_full` or `spool_unwritable`); the app accepted the connection but did not answer `hello` within 10 seconds; or the connection dropped while the request was in flight (no reason, `retryable: true`; the host does not re-send or spool it, since it may have run). A closed app with room in the spool never gives APP_NOT_RUNNING for a capture: it gives `queued`.
- **`queued` always carries `entry`.**
- **`id: null`** is used only when the message's id cannot be read: bytes that are not a JSON object, a request without a string `id` of 1 to 64 characters, an unknown `host` message, a `status` too large for the browser (the stand-in error), or a message refused for size or nesting whose `id` is not found by the byte scan (`JSONGuard.topLevelID`; a message in UTF-16 or UTF-32 never has one). Every other reply carries the request's id.

## Relaying

- On the first message the host connects to the socket (`socket.md`) and sends `hello` with kind `extension`, label `extension`, the token, `client.origin`, and no events. It keeps the connection for the life of the process and reconnects on the next request after a drop.
- Requests are pipelined: the host forwards each envelope as one socket line as soon as it is read, and writes each response as one Chrome message as soon as it arrives, in whatever order.
- **Size and nesting, inbound.** Every message passes `JSONGuard` before any parser sees it. One over 33,554,432 bytes (the contract's 32 MiB envelope limit) is read and discarded, and answered with INVALID `details.reason: "too_large"`; one nested more than 64 deep, or holding a zero byte (UTF-16 and UTF-32 text), gets INVALID `too_deep`. Both carry the `id` if the byte scan finds it, or `id: null` otherwise. A length prefix above Chrome's 64 MiB maximum means a broken stream: the host exits.
- **Size, outbound.** A response that would exceed 1,000,000 bytes is replaced with `{"status":"error","id":…,"error":{"code":"INTERNAL","message":"The answer is too large for the browser.","details":{"reason":"too_large_for_browser"}}}`. The allowed commands stay far under this in practice; this is a guard, not a feature.
- **Exit.** When stdin reaches end of file (Chrome closed the port), the host closes the socket and exits within a second. It has no idle timer of its own.
- **Errors in transit.** Malformed JSON from the extension gets INVALID with `id: null`. A socket refusal becomes a response error for every pending request: `revoked` maps to ACCESS_DENIED `revoked`; `client_mismatch`, `origin_not_allowed` and `unpaired` map to ACCESS_DENIED `not_paired` with "Turn on the browser extension in Squurl Settings."; `library_closed` is handled as "app closed" below. A `bye` mid-request fails that request with APP_NOT_RUNNING, retryable; the host does not re-send it.
- **Time limit.** A relayed request the app has not answered 120 seconds after the host sent it (the command line's and `squurl mcp`'s limit) is cancelled at the app (`cancel`, `socket.md`) and answered `{"status":"error","id":…,"error":{"code":"INTERNAL","message":"Squurl did not answer in time.","details":{"reason":"timeout"}}}`; a late answer to it is dropped, and the connection stays open for the next request. The app may already have saved the capture, so a timed-out save may still appear; saving again gives a duplicate, not a second item. The extension stops waiting after 30 seconds, so it reports such a save as failed long before this answer.

## When the app is closed

The host treats the app as closed when the socket connect fails (no file, `ECONNREFUSED`) or `hello` is refused with `library_closed`. It never starts the app.

| Request | Host does |
|---|---|
| `items.add`, `sync.upsert`, token file present | Writes one spool entry (`inbox-spool.md`, source `extension`) and answers `queued`. `data` inputs (in `inputs`, or in each record's `input` for `sync.upsert`) are decoded from base64 and stored as files; `url` and `note` inputs stay as they are; `file` inputs are refused with SCOPE_DENIED as the core would. |
| `items.add`, `sync.upsert`, no token file | ACCESS_DENIED `not_paired`. |
| Anything else | `{"status":"error","id":…,"error":{"code":"APP_NOT_RUNNING","message":"Open Squurl to continue.","retryable":true}}` |
| Spool full or not writable (including an `Inbox/` folder that is a symbolic link or not owned by the user) | APP_NOT_RUNNING with `details.reason: "spool_full"` or `"spool_unwritable"` and the message "Squurl is closed and its Inbox can't take more right now. Open Squurl to continue." |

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

## For the extension lane

A web page is the hostile party here: it can script the DOM the user captures, craft URLs and titles, and message content scripts.

- Do not declare `externally_connectable`, and never turn a message from a content script or a page into an envelope. Envelopes are built only in the extension's own pages and service worker, after a user gesture.
- Show `library.info`, `collections.list` and `tags.list` results only in the extension's own UI (popup, side panel), never in a page's DOM, where page scripts can read them.
- Captured `sourceUrl`, `sourceTitle` and page text are untrusted strings; the contract's `HttpUrl` rule applies. The URL a user saves can point anywhere, including the local network. Decided (2026-11-13): an image is sent as a `url` input with `expect: "media"`, and the core downloads it during `items.add`. For any client other than the app it refuses loopback, link-local, private and unique-local addresses and `.local` names, checked on every address the name resolves to and on the address it actually connects to, and again on every redirect (`packages/api/README.md`, "Fetching a url input"). A blocked or failed download fails that input with FETCH_FAILED and nothing is saved; the extension shows the failure and does not resend the address as a link.

- Use `connectNative` from the service worker while the capture panel is open, and `sendNativeMessage` for a one-off right-click save. Both reach the same host.
- Ids are the extension's own (1 to 64 characters), unique per port.
- Keep a single `data` input under about 20 MB raw, as the contract says; a full-page capture larger than that should be scaled or split by the extension.
- Show `queued` as saved; the wording and any indication that it waits for Squurl to open are the owner's call.

## Rejected alternatives

- **Launching the app from the host**: breaks "nothing launches the app hidden"; the spool covers the closed case.
- **A host-side command allowlist**: not a boundary (the token works on the socket directly); the core enforces it once.
- **Chunking large responses to the browser**: no allowed command needs it.
- **One client per browser**: more pairing state for the same scopes, and the browser could not be verified anyway.
- **Forwarding core events to the extension**: nothing in the extension needs them, and a service worker may be asleep.
- **Talking to the app over a localhost HTTP port from the extension**: any web page could reach it; native messaging is restricted to listed extension origins by Chrome.
