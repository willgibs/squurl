# The local socket and client identity

Status: proposed (protocols lane, 2026-11-13). Contract: Core API 0.1.0 (`packages/api`).

Every client other than the interface reaches the core through one Unix domain socket that the running app owns: the `squurl` CLI, the `squurl mcp` shim and `SquurlNativeHost`. The interface uses the web view bridge instead. Each connection becomes one core `Session` (id, kind, name, scopes). Inside a session the messages are the Core API envelopes from `packages/api/src/envelope.ts`, unchanged.

## The honest boundary

The socket is reachable by any process running as the same macOS user, and so are the token files described below. A token identifies a client so the core can apply its scopes and label its activity; it does not stop local malware, which could also read `squurl.db` directly. The real controls are that agent access is off until the user turns it on, every action is visible and logged with its client, every change undoes in one click, and one switch pauses all agents. Settings → Agents says this in plain words. Nothing below should be read as a stronger claim.

## Location

| Item | Path | Mode |
|---|---|---|
| Socket | `~/Library/Application Support/Squurl/run/core.sock` | `0600` |
| Socket folder | `~/Library/Application Support/Squurl/run/` | `0700` |
| Instance lock | `~/Library/Application Support/Squurl/run/app.lock` (`flock`) | `0600` |
| Client registry | `~/Library/Application Support/Squurl/clients.json` | `0600` |
| Credentials | `~/Library/Application Support/Squurl/credentials/<label>.token` | folder `0700`, files `0600` |

- **Path length.** `sun_path` is 104 bytes on macOS including the terminating NUL, so a path may be at most 103 bytes of UTF-8 (verified: `sys/un.h` in the macOS 26 SDK, `char sun_path[104]`). The primary path is 58 bytes plus the home folder (`/Users/<name>` is usually under 30). If the primary path is longer than 103 bytes, or `bind` fails on it (some network home folders), both sides use the fallback `<DARWIN_USER_TEMP_DIR>com.squurl.app/core.sock`, where the per-user temporary folder comes from `confstr(_CS_DARWIN_USER_TEMP_DIR)` (about 49 bytes; measured on the dev machine). Clients try the primary path, then the fallback. Never `chdir` to shorten a path: it is process-wide.
- **Builds side by side.** The folder name `Squurl` follows the bundle: a development build with another bundle id uses its own support folder, so it has its own socket, registry and credentials. A helper finds its socket from the bundle it lives in. `SQUURL_SOCKET=<absolute path>` overrides the path for tests only.
- **Peer check.** On accept, the app reads the peer's user id (`getpeereid` / `LOCAL_PEERCRED`) and closes the connection unless it equals its own. It also reads the peer pid (`LOCAL_PEERPID`) and resolves the peer's executable and its parent application, for display and the activity log only (see "Recognising clients"). Verified: the options exist in `sys/un.h`; the parent-app lookup (`proc_pidinfo`, then the responsible app) is assumed and needs a spike.

## One app, one socket, one library

- **Single instance.** At launch the app takes `run/app.lock` with `flock(LOCK_EX | LOCK_NB)`. If that fails, another copy is running: activate it (`NSRunningApplication`) and quit. Only the lock holder may `unlink` a stale `core.sock` and `bind` a new one. The lock is never deleted.
- **Two libraries.** The app has one open library at a time and one socket. Pairings and tokens belong to the app, not to a library, so an agent paired once works in every library. When the user switches library, the app closes every socket session with `bye` reason `library_changed`; clients reconnect and see the new library in `welcome`. A client that must not write to the wrong library (a sync agent) sends `library` in `hello` and is refused with `library_mismatch`.
- **No library open** (first run, a failed open): `hello` is refused with `library_closed`.

## Framing

Newline-delimited JSON, UTF-8, the same framing as `squurl rpc --stdio` (`packages/api/README.md`) and the MCP stdio binding, which recommends reusing it on Unix sockets (verified: modelcontextprotocol.io, specification 2026-07-28, transports/stdio). One JSON object per line; JSON escaping guarantees no raw newline inside a message.

- A line is at most 33,554,432 bytes (32 MiB, the contract's envelope limit) plus the newline. A longer line gets `bye` reason `frame_too_large` and the connection closes.
- A line that is not a JSON object gets a `ResponseError` with `id: null` and code INVALID; the connection stays open.
- Messages are told apart by their key: `control` (socket control, this document), `command` (a request envelope), `status` (a response envelope) or `event` (a core event).
- At most 64 requests may be unanswered per session; more get LIBRARY_LOCKED (retryable) with `details.reason: "busy"`.
- Responses come in any order, matched by `id`; events interleave with them.

## Handshake

The client's first line must be `hello`; anything else closes the connection with `bye` reason `hello_expected`. The app waits 10 seconds for it.

```json
{"control":"hello","protocol":1,"apiVersion":"0.1.0",
 "client":{"kind":"agent","label":"claude-code","name":"Claude Code","token":"sqt_3q2-...43 chars"},
 "events":[],"library":"lib_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"}
```

| Field | Rule |
|---|---|
| `protocol` | Socket protocol version. Only `1` exists. |
| `apiVersion` | The contract version the client was built against (information only; the core answers unknown commands with UNKNOWN_COMMAND). |
| `client.kind` | `agent`, `cli` or `extension`. `app` and `phone` are refused (`kind_not_allowed`): the interface uses the bridge and phone captures arrive through the Inbox spool. |
| `client.label` | `^[a-z][a-z0-9-]{0,31}$`; names the credential file. |
| `client.name` | Up to 120 characters, self-reported, used only as a suggestion when pairing. |
| `client.token` | Optional. Absent or unknown starts the unpaired path. |
| `client.origin` | Extension only: Chrome's caller origin (see `native-host.md`). |
| `events` | Event names wanted: `changes`, `job.progress`. `agent.activity` is for the interface only. Default none. |
| `library` | Optional library id the client expects. |

A paired, active client gets `welcome`, and its session starts:

```json
{"control":"welcome","protocol":1,"apiVersion":"0.1.0","session":"s-7f3a",
 "client":{"id":"cli_01JD3S...","label":"claude-code","name":"Claude Code","kind":"agent","scopes":["read","add","organize"]},
 "state":"active","library":{"id":"lib_01JD3R...","name":"Main","root":"~/Pictures/Squurl/Main.squurllibrary"},
 "limits":{"maxFrameBytes":33554432,"maxInFlight":64}}
```

`client.name` in `welcome` is the name the user confirmed, not the self-reported one. `library.root` (an absolute, symlink-resolved path on the wire; `~` here only to keep machine paths out of the docs) lets the shim and the CLI check media paths (`mcp.md`); it is sent to `agent` and `cli` sessions only. `state` is `active` or `paused`.

A refusal is followed by close:

```json
{"control":"refused","reason":"revoked","message":"Squurl access for Claude Code was turned off in Squurl. Set it up again in Settings → Agents."}
```

Refusal reasons: `protocol_unsupported` (with `supported: [1]`), `kind_not_allowed`, `revoked`, `denied`, `agents_off`, `library_closed`, `library_mismatch`, `pairing_timeout`, `pairing_busy`. `message` is written for a person; clients show it as is.

## Pairing

Both flows end in the same state: a record in `clients.json` and a token in `credentials/<label>.token`. The app is the only writer of both.

**Token.** `sqt_` followed by 43 base64url characters (32 random bytes). The credential file holds the token and a newline. `clients.json` holds only its SHA-256 (hex), so the registry can be backed up or shown without carrying secrets; the app compares hashes in constant time.

**Registry record.**

```json
{"id":"cli_01JD3S...","label":"cursor","name":"Cursor","kind":"agent","scopes":["read","add","organize"],
 "state":"active","setup":"cursor","tokenSha256":"9f86d0...","createdAt":"2026-11-13T09:30:00.000Z","lastSeenAt":"2026-11-13T10:02:11.120Z"}
```

`state` is `active` or `revoked`; revoked records stay so old activity keeps its name. `setup` is `claude-desktop`, `claude-code`, `cursor`, `vscode`, `manual` or `prompt`. The library's own `clients` table gets a copy of `id`, `name` and `kind` the first time a client writes, for provenance.

**Flow A, started in Settings.** The user picks an agent app and its scopes. The app creates the record and the token file, then writes that agent app's MCP entry pointing at `squurl mcp --client <label>` (exact files and shapes in `mcp.md`). The config carries no secret, only the label. Turning on a client this way also turns on agent access.

**Flow B, asked by the client.** An unpaired client (no token, or a token the registry does not know) gets:

```json
{"control":"unpaired","canRequest":true}
```

`canRequest` is false when the user switched agents off, or earlier declined this label (`reason: "denied"`); the connection then closes. Otherwise the client may send, within 30 seconds:

```json
{"control":"pair","kind":"agent","label":"cursor","name":"Cursor","scopes":["read","add","organize"]}
```

The app shows a visible prompt naming the requesting app as resolved from the peer process (for example the app that launched the shim), with the self-reported name beside it, and the requested scopes as a starting point the user can change. `kind` is `agent` or `cli`; a request for `settings` or `destroy` is refused (`kind_not_allowed`). The server answers `{"control":"pairing","state":"pending"}` at once and keeps the connection open for up to 120 seconds. Then:

- Allowed: `{"control":"paired","label":"cursor"}`, then `welcome` on the same connection. The token is in the credential file; it never crosses the socket.
- Declined: `refused` with `denied`. The label is remembered as declined, so it does not prompt again until the user clears it in Settings → Agents.
- No answer: `refused` with `pairing_timeout`; the prompt stays in the app's Agents list until answered.
- Another request for the same label already pending: `refused` with `pairing_busy`. Only one pairing prompt is shown at a time.

**What an unpaired client may call:** nothing. Before `welcome` the only messages accepted are `hello` and `pair`; a request envelope gets a `ResponseError` with code ACCESS_DENIED (proposed, below) and `details.reason: "not_paired"`.

**The extension and the iPhone Shortcut** are paired only in Settings (ticking a browser, installing the Shortcut), never by prompt. The extension has one client, label `extension`, shared by every ticked browser.

## Scopes per client kind

| Kind | Scopes the user can grant | Default | Notes |
|---|---|---|---|
| `agent` | read, add, organize, canvas | read, add, organize | Never settings or destroy. Undoes only its own activities; cannot use `force`. Never adds by file path. |
| `cli` | read, add, organize, canvas | read, add, organize | Paired once (`squurl pair`). May add by file path, undo any client's activity and use `force` (`sync.upsert` with `force` also needs organize). |
| `extension` | add, read | add, read | The core limits `extension` sessions to `library.info`, `collections.list`, `tags.list`, `items.add`, `sync.upsert` (proposed core rule). |
| `phone` | add | add | Spool only. |
| `app` | all | all | The interface, over the bridge. |

## In a session

Requests, responses and events are the Core API envelopes. The session adds three rules:

- **Batches.** A request without `batchId` from an `agent` or `cli` session gets the session's current batch: the session mints a new `bat_` id at its first mutating command and again after 10 minutes without one, so "what the agent just did" undoes in one click. A client may send a `batchId` only if its own client created that batch; otherwise INVALID. Mutating results already return `activityId`; the shim reads the batch from `history.list`.
- **Presence.** The app emits `client.presence` (proposed) when a non-app session opens or closes, and the core's `agent.activity` for every command an agent runs, reads included, so the interface can show "connected" and "acting".
- **Cancel.** `{"control":"cancel","id":"r-17"}` asks the core to stop a request. It may still answer; the client ignores a late answer.

**State changes while connected.**

| Event | Server sends | Then |
|---|---|---|
| Pause all agents | `{"control":"state","state":"paused"}` | Every request fails ACCESS_DENIED `paused`, retryable. |
| Resume | `{"control":"state","state":"active"}` | Requests work again; no reconnect. |
| Revoke this client | `{"control":"bye","reason":"revoked","message":"..."}` | Close. In-flight requests get no answer. |
| Scopes changed | `{"control":"scopes","scopes":["read"]}` | New scopes apply to the next request. |
| Library switched | `bye` reason `library_changed` | Reconnect. |
| App quitting | `bye` reason `quitting` | The client reports APP_NOT_RUNNING. |

A connection that closes without `bye` fails every unanswered request with APP_NOT_RUNNING, retryable.

## Worked example: a paired agent

```
→ {"control":"hello","protocol":1,"apiVersion":"0.1.0","client":{"kind":"agent","label":"claude-code","name":"Claude Code","token":"sqt_..."}}
← {"control":"welcome","protocol":1,"apiVersion":"0.1.0","session":"s-7f3a","client":{"id":"cli_01JD3S...","label":"claude-code","name":"Claude Code","kind":"agent","scopes":["read","add","organize"]},"state":"active","library":{"id":"lib_01JD3R...","name":"Main","root":"..."},"limits":{"maxFrameBytes":33554432,"maxInFlight":64}}
→ {"v":1,"id":"r-1","command":"tags.add","params":{"name":"poster","itemIds":["itm_01JD..."]}}
← {"status":"ok","id":"r-1","result":{"tag":{"...":"..."},"created":true,"added":1,"alreadyTagged":0,"missing":[],"activityId":"act_01JD..."}}
→ {"v":1,"id":"r-2","command":"settings.set","params":{}}
← {"status":"error","id":"r-2","error":{"code":"UNKNOWN_COMMAND","message":"No command settings.set."}}
```

## Recognising clients

Free-route signing (`docs/adr/0003`) gives no Apple-anchored identity to check, and a same-user process could fake one anyway. So the kind and label in `hello` are claims checked only against the token. The app may record the peer's executable path and code hash in the activity log for the user to read, never to decide access. In particular, `cli` is the kind that may add by path, and any agent with a shell can run the CLI: that is acceptable because such an agent can already read the user's files, and the activity is still shown as "squurl (from <parent app>)".

## Proposed API additions

- `clients.list` (settings): `{} → { clients: ClientRecord[], pending: PairingRequest[], agentsPaused: boolean }`.
- `clients.create` (settings): `{ kind, label, name, scopes, setup } → { client: ClientRecord }` and writes the token file.
- `clients.update` (settings): `{ id, name?, scopes? } → { client }`.
- `clients.revoke` (settings): `{ id } → { client }`; closes its sessions.
- `clients.answerPairing` (settings): `{ requestId, allow, scopes?, name? } → { client? }`.
- `clients.setPaused` (settings): `{ paused } → { paused }`, the pause-all switch.
- Event `client.presence`: `{ event, at, clientId, name, kind, connected, sessions }`.
- Error code ACCESS_DENIED with `details.reason`: `not_paired`, `paused`, `revoked`.
- Session (core, not schema): an option for the batch rule and a core-side command allowlist for `extension`.

## Rejected alternatives

- **A localhost TCP or HTTP port**: any local process or web page can try it, and it needs a fixed port; decided against already.
- **XPC / a Mach service**: needs launchd registration and a code-signing requirement we cannot anchor on the free route; also not reachable from a plain CLI without more machinery.
- **Length-prefixed binary frames**: no gain at 32 MiB; NDJSON matches `squurl rpc --stdio` and MCP stdio, so one reader serves all three.
- **Token in the agent app's config `env`**: configs get committed (`.mcp.json`) and synced; a label there is harmless, a token is a leak and makes revoke-and-repair rewrite third-party files.
- **Keychain for tokens**: the item's access list follows code signature, which changes on every ad-hoc build and would prompt the user; it adds friction without changing the same-user boundary.
- **One socket per library**: pairing would repeat per library, and clients would need discovery.
- **Code-signature checks on peers**: not available on the free route and not a real boundary; recorded for display only.
