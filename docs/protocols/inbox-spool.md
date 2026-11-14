# The Inbox spool

Status: proposed (protocols lane, 2026-11-13). Contract: Core API 0.1.0. Depends on `socket.md`.

Anything that arrives while Squurl is closed, or from outside the app, goes through one intake: the spool. It has one entry format, one importer inside the app, and one working folder the app owns. Three kinds of writer feed it:

| Root | Folder | Written by | Format |
|---|---|---|---|
| Local | `~/Library/Application Support/Squurl/Inbox/` | `SquurlNativeHost` when the app is closed | entries, written atomically |
| iCloud | iCloud Drive `Squurl/Inbox/` (on the Mac: `~/Library/Mobile Documents/com~apple~CloudDocs/Squurl/Inbox/`) | the iPhone Shortcut | entries, not atomic (synced file by file) |
| Watch folders | folders the user picks in Settings | anything (Finder, Dropbox, Drive) | plain files, no metadata |

Everything the importer claims passes through the local root's `processing/` folder, so recovery after a crash looks in one place. Watch-folder files are the exception: they are the user's files and are read in place, never moved.

The iCloud Drive path and the Shortcut's ability to save files into a named iCloud Drive folder are assumed (no iCloud container entitlement exists on the free route; a spike must confirm the Shortcut flow and whether macOS asks for permission to read iCloud Drive).

## Layout of the local root

```
Inbox/
  tmp/                  writers build entries here
  new/<entry id>/       complete entries, ready to import
  processing/<id>/      claimed by the importer
  failed/<id>/          entries that could not be imported, with failure.json
  imported.log          ids of the last 10,000 imported entries, one per line
```

The iCloud root has only `new/`. Folders are `0700`, files `0600`.

## An entry

An entry is a folder named by its id, holding `entry.json` and the payload files it names.

```
new/01JD3T6W2K8M4N6P8Q0R2S4T6V/
  entry.json
  0.png
```

```json
{
  "spool": 1,
  "id": "01JD3T6W2K8M4N6P8Q0R2S4T6V",
  "createdAt": "2026-11-13T09:30:00.000Z",
  "source": { "kind": "extension", "app": "Google Chrome" },
  "command": "items.add",
  "params": {
    "inputs": [
      { "kind": "spoolFile", "file": "0.png", "mime": "image/png",
        "sourceUrl": "https://example.com/work", "sourceTitle": "Work — Example" },
      { "kind": "url", "url": "https://example.com/other" }
    ],
    "tags": ["from-browser"]
  },
  "files": { "0.png": 482113 }
}
```

| Field | Rule |
|---|---|
| `spool` | Format version. Only `1`. An entry with a higher number is left where it is and reported as needing a newer Squurl. |
| `id` | `^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$`, equal to the folder name. Writers use a ULID; the Shortcut uses `yyyyMMdd-HHmmss-` plus six random digits. |
| `createdAt` | Contract timestamp. Becomes `capturedAt` for inputs that have none. |
| `source.kind` | `extension` in the local root, `phone` in the iCloud root. Any other pairing of source and root is rejected (`wrong_root`). |
| `source.app` | Optional, up to 120 characters, for display only. |
| `command` | `items.add` or `sync.upsert`. Nothing else. |
| `params` | That command's params, with one spool-only input kind `{ kind: "spoolFile", file, mime, ...details }` in place of `data` (the bytes are a file in the entry, not base64). `file` inputs (absolute paths) are rejected. `collectionId` is dropped, with a note in the import log, if the open library has no such collection. |
| `files` | Every payload file and its size in bytes. Required for local entries; optional for iCloud entries (a Shortcut may not know sizes). |

Payload file names match `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`. Each must be a regular file with one link (`lstat`, never followed): no symbolic links, hard links, folders or anything not named in `files` or `params`.

## Writing an entry

**Local writers (the native host)** build the whole entry in `tmp/<id>/`, write `entry.json` last, `fsync` the files and the folder, then `rename` the folder into `new/`. A rename within one volume is atomic, so an entry in `new/` is always complete. Before writing, the host checks the limits below and refuses with `spool_full` rather than writing a partial entry.

**The Shortcut** writes payload files into `new/<id>/` in iCloud Drive and `entry.json` last. Because iCloud syncs file by file, the importer treats an iCloud entry as ready only when `entry.json` parses, every file it names is present and fully downloaded (not an `.icloud` placeholder), sizes match `files` when given, and the sizes have not changed across two scans at least 5 seconds apart.

## Limits

| Limit | Value | Over it |
|---|---|---|
| `entry.json` | 1 MiB | `bad_entry` |
| Inputs per entry | 200 (the API's limit) | `bad_entry` |
| Payload files per entry | 64 | `bad_entry` |
| One payload file, local root | 32 MiB (the envelope limit) | host refuses to write it |
| One payload file, iCloud root or watch folder | 2 GiB | `too_large` |
| One entry | 4 GiB | `too_large` |
| Local root, all of `new/` and `processing/` | 2 GiB, or less than 1 GiB free on the volume | host refuses new entries (`spool_full`) |

## Importing

The importer runs inside the app, only while a library is open. It scans at launch, on FSEvents for each root, and every 60 seconds.

1. **Claim.** Local: `rename` `new/<id>` to `processing/<id>`. iCloud: when ready, copy the entry to local `processing/<id>`, then delete it from iCloud Drive (so the phone sees it go and iCloud storage does not fill). An id already in `imported.log` is deleted unread (`duplicate_entry`, logged).
2. **Check.** Parse `entry.json`, check every rule above, check the source's client is set up.
3. **Run.** Open a core session as the source's client (below) and send the command, with each `spoolFile` input turned into a contract `file` input naming the payload's absolute path inside `processing/<id>/`. The core copies the file; the entry is not changed.
4. **Finish.** If the command succeeded, delete `processing/<id>` and append the id to `imported.log`. `duplicate` outcomes count as success. Inputs that `failed` are copied, with their payload, into `failed/<id>/` with a `failure.json` listing their indexes and errors, so nothing is lost silently.
5. **Retry.** A retryable error (LIBRARY_LOCKED) leaves the entry in `processing/` and retries with backoff up to an hour. At launch, everything still in `processing/` is run again: a crash mid-import is safe because adds de-duplicate by content and upserts by external id.

**Clients.** Each source imports as its own client, so the activity reads "Added from iPhone" and undoes as one batch per entry:

| Source | Client | Kind | Scopes |
|---|---|---|---|
| `extension` | label `extension` (`native-host.md`) | `extension` | add |
| `phone` | label `iphone`, created when the user sets up iPhone capture | `phone` | add |
| a watch folder | label `watch-<n>`, one per folder, named after the folder | `app` | add |

The contract refuses `file` inputs from `extension` and `phone` clients. The importer is the host, which the core trusts, so it opens these sessions with a host-only option, `fileRoots`, listing the one folder it may read from (`processing/<id>/`, or the watch folder). The core accepts a `file` input from any session only under its `fileRoots`. This is a core session option, not a schema change, and needs the contract owner's agreement.

If the source's client is revoked or not set up: an `extension` entry fails with `not_paired`; the iCloud root and watch folders are simply not scanned unless set up, so their files wait.

## Bad entries

| Case | Reason | What happens |
|---|---|---|
| A folder in local `tmp/` older than 24 hours | (a writer crashed) | Deleted. |
| An iCloud entry still incomplete after 7 days | `incomplete` | Moved to `failed/`. |
| `entry.json` missing (local) or not valid JSON, or a rule above broken | `bad_entry` | Moved to `failed/`. |
| Source and root do not match | `wrong_root` | Moved to `failed/`. |
| Too large | `too_large` | Moved to `failed/` with its payload. |
| The core rejects the whole command (INVALID, NOT_FOUND) | the API code | Moved to `failed/`. |
| `spool` newer than 1 | `newer_format` | Left in `new/`; reported once. |

`failure.json` is `{ "reason", "message", "at", "inputs"?: [{ "index", "error" }] }`. Entries in `failed/` are kept for 30 days, shown in the Inbox so the user can retry or drag the payload in by hand, then deleted. Agents and the extension cannot see or touch them; only the interface can (proposed commands below).

## Watch folders

A watch folder has no entries. Each regular file directly in it (not in subfolders, in version 0) is a capture when:

- its name does not start with `.` and does not end in `.icloud`, `.download`, `.crdownload`, `.part` or `.tmp`;
- its size and modification time are unchanged across two scans at least 3 seconds apart;
- it is not already recorded in `watch-state.json` (in the local root) with the same path, inode, size and modification time.

The importer sends `items.add` with one `file` input for it, `fileName` from its name and `capturedAt` from its creation date, as that folder's client. Files are left where they are; removing one from the folder never removes the item. A file that fails is recorded in `watch-state.json` with the error and not retried until it changes.

## Proposed API additions

- `inbox.failed` (settings): `{} → { entries: [{ id, source, createdAt, reason, message, inputs }] }`.
- `inbox.retry` (settings): `{ id } → { status }`; `inbox.discard` (settings): `{ id } → {}`.
- Event `inbox.progress` could reuse `job.progress` with `kind: "inbox"`; no new event needed.
- Core session option `fileRoots` (not a schema change).

## Rejected alternatives

- **One JSON file per capture with base64 payloads**: a 2 GiB phone video would be 2.7 GB of base64 in one file, and the file could be half-written.
- **A database (SQLite) as the spool**: the Shortcut and iCloud Drive cannot write to it, and a crashed writer can leave it locked.
- **Importing directly from iCloud Drive in place**: iCloud may evict or re-sync files mid-import; copying into `processing/` gives one recovery path.
- **The native host passing payloads as data inputs at import**: base64 caps captures near 20 MB and triples memory; `fileRoots` keeps the file-path rule while reading only the spool.
- **Moving watch-folder files into the library**: they are the user's files; a sync folder would also delete them on other devices.
- **Trusting `source` in an entry for scopes**: any same-user process can write an entry; scopes come from the root and the client set up for it, and the result is visible and undoable.
