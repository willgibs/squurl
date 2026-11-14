# 0009. The Inbox spool: folder entries, one importer, host-granted file roots

Status: proposed (2026-11-13)

## Context

Captures arrive while Squurl is closed (the browser extension), from the phone with no server (an iPhone Shortcut writing to iCloud Drive) and from watch folders. Writers crash, iCloud syncs file by file, files repeat and can be huge, and any same-user process can write to these folders. Once Shortcuts are installed on users' phones, the entry format is expensive to change.

## Decision

- One entry format: a folder named by its id holding `entry.json` (`spool: 1`, source, an `items.add` or `sync.upsert` command, payload sizes) and the payload as plain files, never base64.
- Local writers build entries in `tmp/` and `rename` them into `new/`; iCloud entries count as ready only when complete and stable across two scans. Everything claimed moves through the local `processing/` folder, so crash recovery has one place to look; re-running is safe because adds de-duplicate by content and upserts by external id.
- Bad entries go to `failed/` with a reason and stay visible in the Inbox for 30 days. Nothing is dropped silently.
- Each source imports as its own client (extension, iPhone, one per watch folder), so provenance and undo work per capture. The importer gives those sessions a host-only `fileRoots` option, so the core reads files only from the entry or the watch folder, keeping the contract's rule that agents, the extension and phones never make the core read arbitrary paths.

## Consequences

- The core session needs `fileRoots`, and the interface needs `inbox.*` commands for failed entries (proposed in `docs/protocols/inbox-spool.md`).
- The Shortcut flow through iCloud Drive is assumed and needs a spike before the format freezes.
- Details: `docs/protocols/inbox-spool.md`.
