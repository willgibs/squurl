# 0007. One local socket, app-wide clients, tokens kept by Squurl

Status: proposed (2026-11-13)

## Context

The CLI, the MCP shim and the Chrome native host all need to reach the running app. Agent access must be paired per client, scoped and revocable (`docs/adr/0005`), but any process running as the same user can reach a local socket and read the user's files, and the free signing route (`docs/adr/0003`) gives no code identity to check. Once agent apps' configs point at our helper and users have paired clients, the wire format and where tokens live are expensive to change.

## Decision

- One Unix domain socket per app install at `~/Library/Application Support/Squurl/run/core.sock` (folder `0700`), with a fallback under the per-user temporary folder when the path would exceed macOS's 103-byte limit. A `flock` on `run/app.lock` makes the app single-instance and is the only licence to replace the socket file.
- Newline-delimited JSON, the same framing as `squurl rpc --stdio` and MCP stdio. A `control` handshake (`hello`, `welcome`, `refused`, `unpaired`, `pair`, `paired`, `state`, `bye`), then Core API envelopes unchanged.
- Clients are app-wide, not per library: one registry (`clients.json`, token hashes only) and one credential file per client label (`credentials/<label>.token`, `0600`). Agent app configs carry only `--client <label>`, never a secret.
- Pairing has two entry points on one protocol: Settings creates the client and writes the agent app's config; an unpaired client may ask, and the app shows a visible prompt. The extension and the iPhone are paired only in Settings.
- The docs and the app state plainly that tokens identify clients for scoping and audit, and that visibility and undo are the real controls.

## Consequences

- Revoke deletes one file and closes sessions; nothing in third-party configs needs rewriting.
- Switching library drops socket sessions; pairings survive.
- The core needs `clients.*` commands, a `client.presence` event and an ACCESS_DENIED code (proposed in `docs/protocols/socket.md`).
- Details: `docs/protocols/socket.md`.
