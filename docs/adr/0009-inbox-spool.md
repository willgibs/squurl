# 0009. The Inbox spool: folder entries, one importer, host-granted file roots

Status: accepted (2026-11-13)

## Context

Captures arrive while Squurl is closed (the browser extension), from the phone with no server (an iPhone Shortcut writing to iCloud Drive) and from watch folders. Writers crash, iCloud syncs file by file, files repeat and can be huge, and any same-user process can write to these folders. Once Shortcuts are installed on users' phones, the entry format is expensive to change.

## Decision

- One entry format: a folder named by its id holding `entry.json` (`spool: 1`, source, an `items.add` or `sync.upsert` command, payload sizes) and the payload as plain files, never base64.
- Local writers build entries in `tmp/` and `rename` them into `new/`; iCloud entries count as ready only when complete and stable across two scans. Everything claimed moves through the local `processing/` folder, so crash recovery has one place to look; re-running is safe because adds de-duplicate by content and upserts by external id.
- Bad entries go to `failed/` with a reason and stay visible in the Inbox for 30 days. Nothing is dropped silently.
- Each source imports as its own client (extension, iPhone, one per watch folder), so provenance and undo work per capture. The importer gives those in-process sessions a host-only `fileRoots` option: a `file` input must lie inside a root after resolving symbolic links and be a regular file. No client can set it over the wire, so the contract's rule that agents, the extension and phones never make the core read arbitrary paths still holds.
- Folders are checked with `lstat` before use and files opened without following links. Any same-user process can plant an entry; it imports visibly and undoably as that root's client, which the docs say plainly.

## Consequences

- The core lane adds `fileRoots` now. Proposed for 0.2, answered by the app-level service: `inbox.failed`, `inbox.retry`, `inbox.discard`, with `inbox` added to the command namespaces.
- The Shortcut flow through iCloud Drive is assumed; the phone-capture lane verifies it before the format freezes.
- The iPhone saves plain files into a folder Squurl watches (the `Squurl` folder in iCloud Drive's Shortcuts folder), not spool entries; there is no iCloud root (API 0.20.0, lane WF2).
- Details: `docs/protocols/inbox-spool.md`.
