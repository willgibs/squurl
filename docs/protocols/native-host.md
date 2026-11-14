# The Chrome native-messaging host

Status: proposed (protocols lane, 2026-11-13). Contract: Core API 0.1.0. Depends on `socket.md` and `inbox-spool.md`.

`SquurlNativeHost` lives at `Squurl.app/Contents/Helpers/SquurlNativeHost`. Chrome starts it when the Squurl extension calls `chrome.runtime.connectNative` or `sendNativeMessage`. It relays Core API envelopes between the extension and the app's socket as a client of kind `extension`, and when the app is closed it writes captures to the Inbox spool. It never opens the database and never launches the app.

## Chrome's side (verified)

Source: developer.chrome.com/docs/extensions/develop/concepts/native-messaging, read 2026-11-13.

- Each message is UTF-8 JSON preceded by a 32-bit length in native byte order (little-endian on every Mac Squurl supports).
- At most 1 MB from the host to Chrome; at most 64 MiB from Chrome to the host.
- Chrome talks over stdin and stdout only; anything else on stdout corrupts the stream, so logs go to stderr.
- The first argument is the caller's origin, `chrome-extension://<id>/`. The working directory is the host binary's folder.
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

- `path` is wherever the app actually is; the app rewrites the manifests at launch if it has moved.
- `allowed_origins` holds the Web Store id. Development builds also list the unpacked id, pinned with the extension manifest's `key`, and only development builds write it.
- The file is `com.squurl.host.json`, written only for the browsers the user ticks in Settings and deleted when unticked:

| Browser | Folder | Source |
|---|---|---|
| Google Chrome | `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` | verified (Chrome docs) |
| Chrome Beta, Canary | `~/Library/Application Support/Google/Chrome Beta/…`, `…/Google/Chrome Canary/NativeMessagingHosts/` | assumed |
| Chromium | `~/Library/Application Support/Chromium/NativeMessagingHosts/` | assumed |
| Microsoft Edge | `~/Library/Application Support/Microsoft Edge/NativeMessagingHosts/` | assumed |
| Brave | `~/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/` | assumed |
| Arc | `~/Library/Application Support/Arc/User Data/NativeMessagingHosts/` | assumed |

The assumed folders need a check per browser before that browser's tick box ships.

## Identity

The extension is one client: label `extension`, kind `extension`, created when the user ticks the first browser and revoked when they untick the last (or press revoke). The token is in `credentials/extension.token`; the host reads it at start. The host sends `client.origin` (its first argument) in `hello`; the app accepts only the origins it wrote into the manifests and refuses others with `kind_not_allowed`. Which browser is calling is resolved by the app from the peer's parent process, for the activity label only ("Browser extension (Arc)").

The extension never pairs by prompt. If the token file is missing, every request fails with ACCESS_DENIED (proposed) `not_paired` and the message "Turn on the browser extension in Squurl Settings." Revoke deletes the token file, so a revoked extension also stops writing to the spool.

The core limits `extension` sessions to `library.info`, `collections.list`, `tags.list`, `items.add` and `sync.upsert` (proposed core rule, `socket.md`); everything else is SCOPE_DENIED. The host does not filter: the rule lives in the core, so a process that talks to the socket directly with the extension's token gets the same limits.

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

- `status` answers `{"host":"status"}` and is also sent once, unasked, when the host starts and whenever the app opens or closes while the port is open. `paired` is whether the token file exists; `spooled` counts this source's entries in `new/` that the app has not imported yet.
- `queued` replaces a response when a capture went to the spool. Its `id` is the request's id.
- The host forwards no core events; the extension polls `status` when its panel opens.

## Relaying

- On the first message the host connects to the socket (`socket.md`) and sends `hello` with kind `extension`, label `extension`, the token, `client.origin`, and no events. It keeps the connection for the life of the process and reconnects on the next request after a drop.
- Requests are pipelined: the host forwards each envelope as one socket line as soon as it is read, and writes each response as one Chrome message as soon as it arrives, in whatever order.
- **Size, inbound.** A message over 33,554,432 bytes (the contract's 32 MiB envelope limit) is read and discarded, and answered with INVALID `details.reason: "too_large"` if its `id` could be read, or `id: null` otherwise. A length prefix above Chrome's 64 MiB maximum means a broken stream: the host exits.
- **Size, outbound.** A response that would exceed 1,000,000 bytes is replaced with `{"status":"error","id":…,"error":{"code":"INTERNAL","message":"The answer is too large for the browser.","details":{"reason":"too_large_for_browser"}}}`. The allowed commands stay far under this in practice; this is a guard, not a feature.
- **Exit.** When stdin reaches end of file (Chrome closed the port), the host closes the socket and exits within a second. It has no idle timer of its own.
- **Errors in transit.** Malformed JSON from the extension gets INVALID with `id: null`. A socket refusal becomes a response error for every pending request: `revoked`, `denied` and `not_paired` map to ACCESS_DENIED with that reason, `library_closed` to LIBRARY_LOCKED (retryable).

## When the app is closed

The host learns this when the socket connect fails (no file, `ECONNREFUSED`). It never starts the app.

| Request | Host does |
|---|---|
| `items.add`, `sync.upsert`, token file present | Writes one spool entry (`inbox-spool.md`, source `extension`) and answers `queued`. `data` inputs are decoded from base64 and stored as files; `url` and `note` inputs stay as they are. |
| `items.add`, `sync.upsert`, no token file | ACCESS_DENIED `not_paired`. |
| Anything else | `{"status":"error","id":…,"error":{"code":"APP_NOT_RUNNING","message":"Open Squurl to continue.","retryable":true}}` |
| Spool full or not writable | APP_NOT_RUNNING with `details.reason: "spool_full"` or `"spool_unwritable"` and the message "Squurl is closed and its Inbox can't take more right now. Open Squurl to continue." |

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

- Use `connectNative` from the service worker while the capture panel is open, and `sendNativeMessage` for a one-off right-click save. Both reach the same host.
- Ids are the extension's own (1 to 64 characters), unique per port.
- Keep a single `data` input under about 20 MB raw, as the contract says; a full-page capture larger than that should be scaled or split by the extension.
- Show `queued` as saved; the wording and any indication that it waits for Squurl to open are the owner's call.

## Rejected alternatives

- **Launching the app from the host**: breaks "nothing launches the app hidden"; the spool covers the closed case.
- **A host-side command allowlist**: not a boundary (the token works on the socket directly); the core enforces it once.
- **Chunking large responses to the browser**: no allowed command needs it.
- **One client per browser**: more pairing state for the same scopes; the browser is shown from the parent process instead.
- **Forwarding core events to the extension**: nothing in the extension needs them, and a service worker may be asleep.
- **Talking to the app over a localhost HTTP port from the extension**: any web page could reach it; native messaging is restricted to listed extension origins by Chrome.
