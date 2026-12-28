# The local socket and client identity

Status: accepted (2026-11-13). Contract: the Core API (`packages/api`; its version is `API_VERSION` there). Decision record: `docs/adr/0007`.

Every client other than the interface reaches the app through one Unix domain socket that the running app owns: the `squurl` CLI, the `squurl mcp` shim and `SquurlNativeHost`. The interface uses the web view bridge instead. Two layers answer on the socket: the **app-level service** (handshake, pairing, the client registry, pause, batches, the Inbox) and the **per-library core** (the Core API commands of the open library). Each accepted connection becomes one core session (client id, kind, name, scopes). Inside a session the messages are the Core API envelopes from `packages/api/src/envelope.ts`, unchanged.

## The honest boundary

Any process running as the same macOS user can reach the socket, read the token files below, read `squurl.db` directly, and even impersonate the app by binding its own socket while Squurl is closed. A token identifies a client so the core can apply its scopes and label its activity; it does not stop local malware. Labels, names, kinds and origins sent in `hello` are claims; the only one checked is that the token belongs to that label and kind. The real controls are: agent access is off until the user turns it on; every action is visible and logged with its client; every change undoes in one click; and one switch pauses every `agent` and `cli` session. The pause holds agent apps and the command line. It does not hold the browser extension: a program on this Mac that can read the extension's credential can still add items, and each such item is listed in the activity under the browser extension's name. Settings → Agents says this in plain words. Nothing below should be read as a stronger claim; the file checks exist to stop accidents and other users, not same-user code.

## Location

| Item | Path | Mode |
|---|---|---|
| Socket folder | `~/Library/Application Support/Squurl/run/` | `0700` |
| Socket | `run/core.sock` | `0600` |
| Instance lock | `run/app.lock` (`flock`) | `0600` |
| Client registry | `~/Library/Application Support/Squurl/clients.json` | `0600` |
| Credentials | `~/Library/Application Support/Squurl/credentials/<label>.token` | folder `0700`, files `0600` |

- **Path length.** `sun_path` is 104 bytes on macOS including the terminating NUL, so a socket path may be at most 103 bytes of UTF-8 (verified: `char sun_path[104]` in `sys/un.h`, macOS SDK in Xcode on the dev machine, 2026-11-13). The primary path is 58 bytes plus the home folder. If it is longer than 103 bytes, or `bind` fails on it, the app uses the fallback `<DARWIN_USER_TEMP_DIR>com.squurl.app/core.sock`; the per-user temporary folder comes from `confstr(_CS_DARWIN_USER_TEMP_DIR)`, is owned by the user with mode `0700`, and is about 49 bytes (measured on the dev machine; assumed typical). Clients try the primary path; on `ENOENT`, `ECONNREFUSED` or a path too long, they try the fallback. Never `chdir` to shorten a path: it is process-wide.
- **Builds side by side.** The folder name `Squurl` follows the bundle: a development build with another bundle id has its own support folder, socket, registry and credentials. A helper finds its folder from the bundle it lives in. `SQUURL_SOCKET=<absolute path>` overrides the socket path in debug builds only; clients then read tokens from `credentials/` of the support folder that holds the socket (`<support>/run/core.sock` reads `<support>/credentials`). A release build cannot be redirected. To run a whole debug session on its own folder, see docs/dev/debug-session.md.
- **Peer check.** On accept the app reads the peer's user id (`getpeereid`) and closes the connection unless it equals its own. It reads the peer pid (`LOCAL_PEERPID`, verified in `sys/un.h`) and the peer's executable path (`proc_pidpath`, public `libproc.h`), for the pairing prompt and the activity log only. There is no attempt to learn which app launched the peer: no public API answers that.

### Files: creation, reading and races

- **Folders.** The app creates `Squurl/`, `run/` and `credentials/` with `mkdir(0700)`. On every launch it `lstat`s each: it must be a real directory (not a symbolic link) owned by the user. A wrong mode is reset to `0700`; a link or a foreign owner stops the socket service with a visible error, and no file is written through it.
- **Socket file.** Only the instance-lock holder may `unlink` and `bind` `core.sock`. The lock is never deleted, not even on quit: removing it would let a second copy that had opened the old file and a third that creates a new one both hold a lock. A normal quit, and a quit by SIGTERM or SIGINT (a `kill`, a terminal's Ctrl-C), stop the server and remove `core.sock`; the app turns those signals into its Quit command, and a second signal, or a quit still running after 30 seconds, stops the server and exits without closing the library (SQLite's journal covers it). A crash or SIGKILL leaves the socket file; the next launch, holding the lock, replaces it. Clients do not trust the file's presence: a connect that fails is APP_NOT_RUNNING. After connecting, a client checks the server's user id with `getpeereid` and closes unless it is its own.
- **Token files (app writes).** Create `credentials/.<label>.<random>` with `open(O_CREAT | O_EXCL | O_NOFOLLOW | O_WRONLY, 0600)`, write, `fsync`, then `rename` over `<label>.token`. `rename` replaces a planted symbolic link instead of writing through it. Revoke `unlink`s the file and marks the record revoked, so a copied token stops working too.
- **Token files (clients read).** Validate the label against `^[a-z][a-z0-9-]{0,31}$` before building the path. Open with `O_RDONLY | O_NOFOLLOW`, `fstat` the descriptor: a regular file, owned by the user, at most 256 bytes. The `credentials/` folder is opened the same way (`O_DIRECTORY | O_NOFOLLOW`, then `openat` for the file), and the folder and the file must be the user's and writable by no group or other user. The support folder is opened the same way: one that is itself a symbolic link gives no token, as the app refuses to run from it (Folders, above); folders above it are outside the rule. The same rule holds for the debug `SQUURL_SUPPORT` folder and for the native host's token and origin list. A file that is there but fails the rule is logged in one line (the label and the reason, never a path or the token). Anything else counts as no token.
- **Registry.** Only the app writes `clients.json`: whole file to a temporary name in the same folder, `fsync`, `rename`. The single-instance lock makes the app the only writer, so there is no merge.

## One app, one socket, one library

- **Single instance.** At launch the app takes `run/app.lock` with `flock(LOCK_EX | LOCK_NB)`. If that fails another copy is running: activate it (`NSRunningApplication`) and quit.
- **Libraries.** One open library at a time, one socket. Pairings belong to the app, not to a library, so an agent paired once works in every library. On a library switch the app closes every session with `bye` reason `library_changed`; clients reconnect and see the new library in `welcome`. A client that must not write to the wrong library sends `library` in `hello` and is refused with `library_mismatch`.
- **No library open** (first run, a failed open, its disk away): `hello` is refused with `library_closed`. The same refusal answers a `hello` when the core session cannot be opened. When the app knows why, the refusal has `why`: `disk_away` (the library is on a disk that is not connected), `not_there` (its disk is there and it is not) or `moving` (it is about to open at another place). `message` then says the same for a person. Neither ever names the disk or a path: a client that may only read is not told what the person's disks are called.
- **A library whose disk goes** leaves as one that is switched: no new session is opened, every connection gets `bye` `library_changed`, what was being imported ends, and the library is closed. When the disk is back the next `hello` is welcomed. The app keeps the lock and the socket all along.

## Framing

Newline-delimited JSON, UTF-8: the framing of `squurl rpc --stdio` (`packages/api/README.md`) and of MCP stdio, whose 2026-07-28 binding says custom transports over Unix sockets SHOULD reuse it (verified: modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio, read 2026-11-13). One JSON object per line; JSON escaping guarantees no raw newline inside a message.

- **Size.** A line the app reads may be at most 33,554,432 bytes (the contract's `MAX_REQUEST_BYTES`) plus the newline. A longer line is discarded as it streams and answered, as the contract requires, with `{"status":"error","id":null,"error":{"code":"INVALID","message":"…","issues":[{"path":"$","message":"…"}],"details":{"reason":"too_large"}}}`; the connection stays open. A line still unfinished at 64 MiB gets `bye` reason `frame_too_large` and the connection closes. Lines the app writes are bounded by the commands' own limits: the largest, `items.get` of 500 items with every field at its maximum, is under 48 MB (no media travels on the socket). A client must accept a line of up to 64 MiB and may end the connection on a longer one; the client library (the command line, `squurl mcp` and the native host) does, discarding it as it streams and failing what was waiting as `closed`, with a message.
- **Depth.** A line may nest arrays and objects at most 64 deep (the contract's `MAX_JSON_DEPTH`), counted on the bytes before anything parses it, because a recursive parser on a 512 KiB thread stack runs out at a few hundred levels. A deeper `hello` gets `bye` reason `frame_too_large` with a `message`, and the connection closes. A deeper line after the handshake is answered `{"status":"error","id":"<its id, or null>","error":{"code":"INVALID","message":"…","issues":[{"path":"$","message":"…"}],"details":{"reason":"too_deep"}}}`; the connection stays open. The client library holds the app to the same limit: a deeper line from the socket ends the connection (`closed`, with a `message`), and handshake lines are capped at 64 KiB like the `hello`.
- **Unreadable lines.** A line that cannot be read as a JSON object gets INVALID with one issue at `$`, and the connection stays open: half of a surrogate pair in a text (`"\ud83d"` alone), bytes that are not UTF-8, a number past every range, a line cut short, two objects on one line. The answer carries the request's id when a scan of the bytes is certain of it, else `id: null`. Certain means: a string of 1 to 64 characters, a member of the outermost object, the only `id` there, with every bracket, comma, colon and quote in its place up to the end of the line (or to where a cut line stops). The scan is one pass over at most `MAX_REQUEST_BYTES`, and nothing of the line but the id is sent back. An id whose own request is still unanswered on the connection is never used: that refusal gets `id: null`, so it cannot pass for the answer to come. The too-deep refusal above finds its id by the same rule.
- **An error with `id: null`** belongs to a line the sender wrote and the app could not tell which. A client with exactly one unanswered request takes it as that request's answer; the client library does, unless it gave up on another request whose answer may still come.
- Messages are told apart by their key: `control` (this document), `command` (a request), `status` (a response) or `event`.
- At most 64 requests may be unanswered per session; more get LIBRARY_LOCKED (retryable) with `details.reason: "busy"`.
- Responses come in any order, matched by `id`; events and `control` lines interleave with them.

## Handshake

The client's first line must be `hello`; anything else gets `bye` reason `hello_expected`. The app waits 10 seconds for it.

```json
{"control":"hello","protocol":1,"apiVersion":"1.0.0",
 "client":{"kind":"agent","label":"claude-code","name":"Claude Code","token":"sqt_3q2-...43 chars"},
 "events":[],"library":"lib_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"}
```

| Field | Rule |
|---|---|
| `protocol` | Socket protocol version. Only `1` exists. |
| `apiVersion` | The contract version the client was built against (information only; unknown commands get UNKNOWN_COMMAND). |
| `client.kind` | `agent`, `cli` or `extension`. `app` and `phone` are refused (`kind_not_allowed`): the interface uses the bridge, and phone and watch-folder captures are imported in process (`inbox-spool.md`). |
| `client.label` | `^[a-z][a-z0-9-]{0,31}$`; names the credential file. |
| `client.name` | Up to 120 characters, self-declared, used only as a suggestion when pairing. |
| `client.token` | Optional. Absent or unknown starts the unpaired path. |
| `client.origin` | Extension only: Chrome's caller origin (`native-host.md`). |
| `client.browser` | Extension only, optional: the browser that started the native host, one of the ids in `native-host.md` ("Host manifest"); absent when the host cannot tell. An id not on that list counts as absent, and any other kind's is ignored (contract 0.13.0). |
| `events` | Event names wanted: `changes`, `job.progress`, `media.ready`, `analysis.ready` (contract 0.7.0), and `move.changed` (contract 1.1.0), which only the app and the command line are ever sent. The service drops any other name from the list without an error. `agent.activity` and `client.presence` are for the interface only. Default none. |
| `library` | Optional library id the client expects. |

Unknown keys are ignored. Nothing in `hello`, `pair` or any envelope can set the host-only session options (below).

A known token whose record has a different `label` or `kind` than `hello` claims is refused with `client_mismatch`. A paired, active client gets `welcome`:

```json
{"control":"welcome","protocol":1,"apiVersion":"1.0.0","session":"s-7f3a",
 "client":{"id":"cli_01JD3S...","label":"claude-code","name":"Claude Code","kind":"agent","scopes":["read","add","organize"]},
 "state":"active","batchId":null,
 "library":{"id":"lib_01JD3R...","name":"Main","root":"~/Pictures/Squurl/Main.squurllibrary"},
 "limits":{"maxFrameBytes":33554432,"maxInFlight":64}}
```

`client.name` is the name the user confirmed. `library.root` (an absolute, symlink-resolved path on the wire; `~` here only to keep machine paths out of the docs) lets the shim check media paths (`mcp.md`); it is sent to `agent` and `cli` sessions only. `state` is `active` or `paused`. `batchId` is the client's current batch, or null.

A refusal is followed by close:

```json
{"control":"refused","reason":"revoked","message":"Squurl access for Claude Code was turned off in Squurl. Set it up again in Settings → Agents."}
```

| Reason | When | Client shows |
|---|---|---|
| `protocol_unsupported` | `protocol` is not 1 (sent with `supported: [1]`) | "Update Squurl or this tool." |
| `kind_not_allowed` | kind `app` or `phone`, or `pair` for any kind but `agent` and `cli` | `message` |
| `client_mismatch` | the token belongs to another label or kind | `message` |
| `origin_not_allowed` | extension origin not on the app's list (`native-host.md`) | `message` |
| `revoked` | the token's record is revoked, or the label has a revoked record and no active one (see below) | `message` |
| `denied` | the user declined this label's pairing | `message` |
| `agents_off` | kind `agent` while agent access is off in Settings | `message` |
| `library_closed` (with `why`), `library_mismatch` | see above | `message` |
| `pairing_timeout`, `pairing_busy`, `label_taken` | see Pairing | `message` |

A hello with no valid token whose label belongs to a revoked record is answered `refused revoked`, so the revoked app cannot raise a new prompt; so is `pair` for that label. This comes before `agents_off`, `denied` and `label_taken`. A label keeps at most one revoked record: revoking replaces an older revoked record with the same label (a registry written before this rule is tidied when read, and so on its next write). The label is free again once `clients.remove` deletes that record (or `clients.resetRegistry` clears them all), or once the app sets it up again with `clients.create`, after which it belongs to the new record.

If the client registry could not be read, the app fails closed: every `hello` is answered `unpaired` with `canRequest:false` and the connection closes; a request from an already open session gets ACCESS_DENIED `registry_unavailable`. Settings → Agents offers the way out.

`message` is written by the app for a person. Clients show it as is.

## Pairing

Both flows end in the same state: an `active` record in `clients.json` and a token in `credentials/<label>.token`. The app is the only writer of both.

**Token.** `sqt_` and 43 base64url characters (32 random bytes). The credential file holds the token and a newline. `clients.json` holds only its SHA-256 (hex), compared in constant time, so the registry can be shown or backed up without secrets.

**Registry.**

```json
{"version":1,"agentAccess":true,"agentsPaused":false,"declined":["sketchy-tool"],
 "clients":[{"id":"cli_01JD3S...","label":"cursor","name":"Cursor","kind":"agent","scopes":["read","add","organize"],
   "state":"active","setup":"cursor","tokenSha256":"9f86d0...","consent":2,"createdAt":"2026-11-13T09:30:00.000Z","lastSeenAt":"2026-11-13T10:02:11.120Z"}]}
```

A record's `state` is `active` or `revoked`; revoked records stay so old activity keeps its name. `setup` is `claude-desktop`, `claude-code`, `cursor`, `vscode`, `manual`, `prompt`, `extension` or `iphone`. `iphone` and watch-folder records have no token file: those sources never use the socket. The open library's `clients` table gets a copy of `id`, `name` and `kind` the first time a client writes.

**Flow A, from Settings.** With agent access on, the person opens Settings → Agents → Connect an app and picks an agent app. The app shows the text `clients.setupText` returns for it, which starts `squurl mcp --client <label>` (`mcp.md`), and copies it; the person adds it to that app's settings themselves, or for Claude Code runs it in Terminal. Squurl never writes another app's settings, and this step creates no record and no token file: the first time the agent app starts the helper, the helper asks to connect as in Flow B and the person allows it there. The config carries only the label.

**Flow B, asked by the client.** Only the `squurl mcp` shim (kind `agent`) and `squurl pair` (kind `cli`) send it. An unpaired client gets:

```json
{"control":"unpaired","canRequest":true}
```

`canRequest` is false, and the connection closes, when the kind is `agent` and agent access is off, or the label is in `declined`. Otherwise the client may send, within 30 seconds (without a `pair` by then it gets `refused` `pairing_timeout`):

```json
{"control":"pair","kind":"agent","label":"cursor","name":"Cursor","scopes":["read","add","organize"]}
```

`kind` must equal the `hello` kind. A label with an active record is refused `label_taken` (the user revokes the old one first). Requested scopes outside the kind's table are dropped. The app answers `{"control":"pairing","state":"pending"}` and shows a visible prompt: the declared name and label, the peer's executable path, the line "Names are chosen by the requesting program", and the requested scopes as a starting point the user can change. A label has at most one request pending at a time (at most five are pending in all, and at most three new ones a minute). When an active client already has a name that reads the same, the request carries `nameInUse: true` and the prompt warns of a look-alike. Two names read the same when they are equal after these steps. First, the name as the interface shows it, without its length cut: NFC, white space as spaces, control characters and the other characters it never draws removed (private-use characters, U+2800, U+FFF9 to U+FFFC, bidi marks), each run of combining marks cut to three, then every default-ignorable code point removed (zero-width characters, bidi controls, variation selectors, soft hyphen, tag characters). Then Unicode NFKC, trimming white space and collapsing each run to one space, lower-casing each code point on its own, and NFKC again. Look-alike letters from other scripts are not caught by this rule, nor are two long names that differ only after the point where the interface cuts them; characters newer than a core's Unicode data may compare differently in the two cores. Conformance scenario 38 and `packages/api/conformance/name-pairs.json` hold both cores to it. The connection stays open up to 120 seconds:

- Allowed: `{"control":"paired","label":"cursor"}`, then `welcome` on the same connection. The token is in the credential file; it never crosses the socket.
- Declined: `refused` `denied`; the label joins `declined` until the user clears it in Settings → Agents.
- No answer: `refused` `pairing_timeout`; the prompt stays in the Agents list, and allowing it later writes the token file.
- Disconnected first: the request is withdrawn; the app hears `client.pairingResolved` `cancelled` and the prompt goes away.
- Turning agent access off withdraws every pending agent request (`cancelled`).
- A request for the same label already pending, or too many requests: `refused` `pairing_busy`.

Between `unpaired` and `welcome` the app reads only these lines. A request envelope gets ACCESS_DENIED `not_paired` and the connection stays open. A `cancel` is ignored, as there is nothing to cancel. Any other control line gets INVALID.

**What each state can do and learn.**

| Client state | Gets | Can call | Learns |
|---|---|---|---|
| No token or unknown token | `unpaired` | nothing; a request envelope gets ACCESS_DENIED `not_paired` | whether it may request (agent access on, label not declined) |
| Declined label | `unpaired` with `canRequest:false`, or `refused denied` after `pair` | nothing | that it was declined |
| Revoked token, or no valid token for a label with a revoked record | `refused revoked` (also after `pair`), until the record is removed | nothing | its own former name |
| Paused (agent, cli) | `welcome` with `state:"paused"` | nothing; requests get ACCESS_DENIED `paused` (retryable) | library id, name and root |
| Active | `welcome` | commands its scopes allow | the library |

The extension and the iPhone are set up only in Settings, never by prompt. The extension is one client, label `extension`, shared by every ticked browser.

## Scopes per client kind

| Kind | Grantable | Default | Notes |
|---|---|---|---|
| `agent` | read, add, organize, canvas | read, add, organize, canvas | Never settings or destroy. Undoes only its own activities; no `force`; no `file` inputs (contract). |
| `cli` | read, add, organize, canvas | read, add, organize | Paired only by `squurl pair`. May add by path, undo any client's activity and use `force` (contract). |
| `extension` | add, read | add, read | Session opened with `allowedCommands` (below). |
| `phone` | add | add | In process, from the spool only. |
| `app` | all | all | The interface over the bridge; watch folders in process with add only. |

The app offers three levels: Read is `read`, Add is `read` and `add`, Organize is `read`, `add`, `organize` and `canvas`. Read sees boards, and Organize changes them.

**What started it.** For an `agent`, the service looks at the process that started the one on the other end of the socket, and at how macOS says that one is signed: as Claude, Cursor or Visual Studio Code, by its maker's team and the names its processes have, or as none of them (`StartingApp`). Nothing the client says has a part in it, and only the process right above counts. The word is on the pending request and, from each `hello`, on the client's record as `app`; the window shows that app's icon by it, and the app's letter without it. No session but the app's is told. It says who started the program, not what the program is: a script that one of these apps runs with its own binary looks like the app.

**What the person agreed to.** The words a level is chosen from say what it covers, and what was agreed to never grows by itself. Each `agent` and `cli` record keeps the version of the words it was chosen from as `consent`, a number: 1 (also when absent) named items, collections and tags, 2 names boards too. It rises only where the person has just agreed to words that name boards: when the client is allowed (`clients.create`, `clients.answerPairing`), when its level becomes Organize, and with Allow Boards, which chooses the level it already has again (`clients.update` with the same `scopes`). A lower level, or Add where it had Read, keeps the number it had. No client can send it. `clients.list` shows what follows from it as `boards: true`. A client below 2 has no boards at all, whatever its scopes: every `boards.*` command, and an undo of one, is SCOPE_DENIED with `details.reason: "boards_not_allowed"`, `history.list` leaves out names of boards and `sync.changes` leaves boards out. Settings › Agents shows it as "Read without boards" (or Add, or Organize), and its menu has Allow Boards. A level that comes to cover something new later gets the next number.

**Host-only session options.** The app-level service opens each core session with three options that no client can set over the wire: `boards` (false for a client whose person has not agreed to boards, above), `allowedCommands` (a list; any other command gets SCOPE_DENIED with `details.reason: "command_not_allowed"`) and `fileRoots` (folders a `file` input must lie in, after resolving symbolic links, as a regular file). Extension sessions get `allowedCommands` = `library.info`, `collections.list`, `tags.list`, `items.add`, `items.amendSave`, `sync.upsert`, so a process using the extension's token directly gets the same limits. `fileRoots` is used only by the Inbox importer (`inbox-spool.md`).

## In a session

- **Batches.** A mutating request without `batchId` from an `agent` gets its client's current batch: a new `bat_` id at its first write and again after 10 minutes without a write, kept per client in the app-level service so it survives reconnects. A `cli` connection gets one batch for its life (one invocation). When a batch is minted the app sends `{"control":"batch","batchId":"bat_..."}` before the response. A client may send a `batchId` only if its own client created that batch; otherwise INVALID.
- **Rate limit.** The app-level service allows each `agent` and `cli` client record a burst of 120 requests, refilled at 10 a second, one bucket shared by all of that client's connections and processes. Every request counts, service commands included (one refused ACCESS_DENIED does not); events and control lines do not. A request over it is answered RATE_LIMITED, retryable, with `details.retryAfterMs` (whole milliseconds) and the message "Too many requests; wait N ms."; it reaches no core and is not recorded. The app's own client, the extension and a phone are never limited.
- **Presence.** The app emits `client.presence` to the interface when a non-app session opens or closes, and the core's `agent.activity` for every command an agent or a command-line tool runs, reads included (no `changes` event follows a read, so this is how the Activity page hears of one while the client stays connected).
- **Directives.** Pause, revoke, agent access off and scope changes reach only connections that are past `welcome`. One that lands in the middle of a handshake is applied right after `welcome`.
- **Cancel.** `{"control":"cancel","id":"r-17"}` asks the core to stop a request. It may still answer; the client ignores a late answer.

| Event | Server sends | The client sees |
|---|---|---|
| Pause (all `agent` and `cli` sessions) | `{"control":"state","state":"paused"}` | Every request: ACCESS_DENIED `paused`, retryable. |
| Resume | `{"control":"state","state":"active"}` | Requests work again; no reconnect. |
| Agent access turned off | `bye` reason `agents_off` to `agent` sessions | Close; unanswered requests fail ACCESS_DENIED `agents_off`. |
| Revoke this client | `bye` reason `revoked`, with `message` | Close; unanswered requests fail ACCESS_DENIED `revoked`. |
| Scopes changed | `{"control":"scopes","scopes":["read"]}` | New scopes apply to the next request. |
| Browser manifests rewritten | `bye` reason `origins_changed` to `extension` sessions | Reconnect; the origin is checked again. Unanswered requests fail APP_NOT_RUNNING, retryable. |
| Library switched | `bye` reason `library_changed` | Reconnect; unanswered requests fail APP_NOT_RUNNING, retryable. |
| App quitting | `bye` reason `quitting` | Unanswered requests fail APP_NOT_RUNNING, retryable. |

Events are not sent while a connection is paused, and none are replayed after a resume: the client catches up with `sync.changes` from its last position, as after any gap.

A connection that closes without `bye` fails every unanswered request with APP_NOT_RUNNING, retryable. A client never re-sends a mutating request after a drop: it may have run.

## Worked examples

A paired agent, then a refused command:

```
→ {"control":"hello","protocol":1,"apiVersion":"1.0.0","client":{"kind":"agent","label":"claude-code","name":"Claude Code","token":"sqt_..."}}
← {"control":"welcome","protocol":1,"apiVersion":"1.0.0","session":"s-7f3a","client":{"id":"cli_01JD3S...","label":"claude-code","name":"Claude Code","kind":"agent","scopes":["read","add","organize"]},"state":"active","batchId":null,"library":{"id":"lib_01JD3R...","name":"Main","root":"..."},"limits":{"maxFrameBytes":33554432,"maxInFlight":64}}
→ {"v":1,"id":"r-1","command":"tags.add","params":{"name":"poster","itemIds":["itm_01JD..."]}}
← {"control":"batch","batchId":"bat_01JD3T..."}
← {"status":"ok","id":"r-1","result":{"tag":{"...":"..."},"created":true,"added":1,"alreadyTagged":0,"missing":[],"activityId":"act_01JD..."}}
→ {"v":1,"id":"r-2","command":"items.add","params":{"inputs":[{"kind":"file","path":"/etc/hosts"}]}}
← {"status":"ok","id":"r-2","result":{"outcomes":[{"status":"failed","index":0,"error":{"code":"SCOPE_DENIED","message":"Agents can't add files by path."}}],"activityId":null}}
```

Flow B, declined:

```
→ {"control":"hello","protocol":1,"apiVersion":"1.0.0","client":{"kind":"agent","label":"cursor","name":"Cursor"}}
← {"control":"unpaired","canRequest":true}
→ {"control":"pair","kind":"agent","label":"cursor","name":"Cursor","scopes":["read","add","organize"]}
← {"control":"pairing","state":"pending"}
← {"control":"refused","reason":"denied","message":"Squurl didn't allow Cursor. Change this in Settings → Agents."}
```

## Contract commands and events for clients

All are in the contract (API 0.4.0, `packages/api/src/clients.ts`), settings scope, so the app only. The app-level service answers them; the bridge routes the `layer: service` commands there, not to the library core. They never appear in the activity log.

| Command | What it does |
|---|---|
| `clients.list` | Paired and revoked clients, pending requests, declined labels and the access switches. |
| `clients.create` | Sets up a client from Settings and writes its credential file. |
| `clients.update` | Renames a client or changes its scopes. |
| `clients.revoke` | Revokes a client: deletes its credential file and closes its sessions. |
| `clients.answerPairing` | Allows or declines a pending request. The result counts the connection that is still waiting in the client's `sessions`, as it gets `welcome` at once. |
| `clients.setAccess` | Agent access on or off, pause or resume agents and the CLI, clear declined labels. |
| `clients.setPaused` | Pauses or resumes one client, never the extension's: INVALID, `details.reason: "kind_not_allowed"` (`native-host.md`). |
| `clients.remove` | Deletes a revoked client's record. |
| `clients.resetRegistry` | Starts a new, empty registry; every client pairs again. |
| `clients.setupText` | The text that Connect an app's Copy button copies for an agent app. |

The same service answers what Settings shows (API 0.12.0, `packages/api/src/app.ts` and `library.ts`), settings scope too: `app.info` (the app's version, its build and whether it runs from a place that will vanish) and `library.storage` (the library folder's path with the home folder written as `~`, and its size once measured in the background). The extension in each browser is turned on and off through it as well (API 0.13.0, `packages/api/src/extension.ts`), settings scope: `extension.browsers` and `extension.setBrowser` (`native-host.md`, "The extension in each browser").

Events for the interface only: `client.presence`, `client.pairingRequested`, `client.pairingResolved`. ACCESS_DENIED carries `details.reason`: `not_paired`, `paused`, `revoked`, `denied` or `agents_off`. `allowedCommands` and `fileRoots` are host-only session options in the core, not schema.

## Rejected alternatives

- **A localhost TCP or HTTP port**: any local process or web page can try it, and it needs a fixed port.
- **XPC / a Mach service**: needs launchd registration and a code-signing requirement we cannot anchor on the free route.
- **Length-prefixed binary frames**: no gain at 32 MiB; NDJSON matches `squurl rpc --stdio` and MCP stdio, so one reader serves all three.
- **Token in the agent app's config `env`**: configs get committed (`.mcp.json`) and synced; a label is harmless there, a token is a leak.
- **Keychain for tokens**: the access list follows code signature, which changes with every ad-hoc build and would prompt; no gain inside the same-user boundary.
- **One socket per library**: pairing would repeat per library, and clients would need discovery.
- **Code-signature or parent-app checks on peers**: not available on the free route without private API, and not a real boundary; the executable path is shown for information only.
