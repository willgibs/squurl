# 0007. One local socket, app-wide clients, tokens kept by Squurl

Status: accepted (2026-11-13)

## Context

The CLI, the MCP shim and the Chrome native host all need to reach the running app. Agent access must be paired per client, scoped and revocable (`docs/adr/0005`), but any process running as the same user can reach a local socket, read the user's files and even impersonate the app, and the free signing route (`docs/adr/0003`) gives no code identity to check. Once agent apps' configs point at our helper and users have paired clients, the wire format and where tokens live are expensive to change.

## Decision

- One Unix domain socket per app install at `~/Library/Application Support/Squurl/run/core.sock` (folder `0700`), with a fallback under the per-user temporary folder when the path would exceed macOS's 103-byte limit or `bind` fails. A `flock` on `run/app.lock` makes the app single-instance and is the only licence to replace the socket file.
- Newline-delimited JSON, the same framing as `squurl rpc --stdio` and MCP stdio. A `control` handshake (`hello`, `welcome`, `refused`, `unpaired`, `pair`, `pairing`, `paired`, `state`, `scopes`, `batch`, `cancel`, `bye`), then Core API envelopes unchanged.
- Clients are app-wide, not per library: one registry (`clients.json`, token hashes only) and one credential file per client label (`credentials/<label>.token`, `0600`, written by rename, read without following links). Agent app configs carry only `--client <label>`, never a secret.
- Pairing has two entry points on one protocol: Settings creates the client and writes the agent app's config; the MCP shim or `squurl pair` may ask, and the app shows a visible prompt with the declared name and the peer's executable path, saying names are self-declared. No private API is used to find the launching app. The extension and the iPhone are set up only in Settings.
- Agent batches are kept per client and rotate after 10 minutes without a write; a CLI invocation is one batch.
- The app-level service opens core sessions with two host-only options no client can set: `allowedCommands` (the extension gets five commands) and `fileRoots` (the Inbox importer).
- The docs and the app state plainly that tokens identify clients for scoping and audit, and that visibility, pause and undo are the real controls.

## Consequences

- Revoke deletes one file and closes sessions; nothing in third-party configs needs rewriting.
- Switching library drops socket sessions; pairings survive.
- Proposed for 0.2, answered by the app-level service: `clients.*`, a `client.presence` event and an ACCESS_DENIED code. The core lane adds `allowedCommands` and `fileRoots` now.
- Details: `docs/protocols/socket.md`.
