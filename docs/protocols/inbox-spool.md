# The Inbox spool

Status: accepted (2026-11-13). Contract: the Core API (`packages/api`; its version is `API_VERSION` there). Depends on `socket.md`. Decision record: `docs/adr/0009`.

Anything that arrives while Squurl is closed, or from outside the app, goes through one intake: the spool. It has one entry format, one importer inside the app, and one working folder the app owns. Two kinds of writer feed it:

| Root | Folder | Written by | Format |
|---|---|---|---|
| Local | `~/Library/Application Support/Squurl/Inbox/` | `SquurlNativeHost` when the app is closed | entries, written atomically |
| Watch folders | folders the user picks in Settings, and the iPhone's folder | anything (Finder, Dropbox, Drive, the iPhone Shortcut) | plain files, no metadata |

Everything the importer claims passes through the local root's `processing/` folder, so recovery after a crash looks in one place. Watch-folder files are the exception: they are the user's files and are read in place, never moved.

The iPhone has no root of its own: its Shortcut saves plain files into the `Squurl` folder inside iCloud Drive's Shortcuts folder (on the Mac: `~/Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Squurl`), the one place a Shortcut that saves without asking where can write, and Squurl watches that folder as it watches any other ("Watch folders" below). One real save from an iPhone with the real Shortcut is still owed before 1.0; if it lands elsewhere, only the service's one constant for this place changes.

**Trust.** Any same-user process can write to these folders. An entry it plants imports as that root's client, shown and undoable like any other capture; it gains nothing it could not do through the socket. The checks below stop crashes, accidents and runaway sizes, not same-user code.

## Layout of the local root

```
Inbox/
  tmp/                  writers build entries here
  new/<entry id>/       complete entries, ready to import
  processing/<id>/      claimed by the importer
  failed/<id>/          entries that could not be imported, with failure.json
  imported.log          ids of the last 10,000 imported entries, one per line
```

Folders are `0700`, files `0600`. Whoever creates a folder (the app, or the native host when the app is closed) uses `mkdir(0700)`; before each use, writers and the importer `lstat` the root and each subfolder: it must be a real directory owned by the user, never a symbolic link, or nothing is written or read there.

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
| `source.kind` | `extension`, the only source that writes entries. Any other source is rejected (`wrong_root`). |
| `source.app` | Optional, up to 120 characters, for display only. |
| `source.browser` | Extension entries only, optional: the browser the extension queued the entry in, one of the ids in `native-host.md` ("Host manifest"); absent when the host cannot tell. An id not on that list counts as absent. It only dates the browser's last save in Settings (contract 0.13.0). |
| `command` | `items.add` or `sync.upsert`. Nothing else. |
| `params` | That command's params, with one spool-only input kind `{ kind: "spoolFile", file, mime, ...details }` in place of `data` (the bytes are a file in the entry, not base64), in `inputs` for `items.add` and in each record's `input` for `sync.upsert`. `file` inputs (absolute paths) make the entry `bad_entry`. At import a `spoolFile` input becomes the `data` input it stands for (its `mime`, `fileName` and details kept). A payload the `data` input cannot carry (over 21,000,000 bytes, the contract's `base64` limit, or past what fits in one request) becomes a `file` input instead: it still imports, but its `mime` and `fileName` are dropped and the core takes the name and type from the payload's name, whose extension the writer picks the way the core's `data` path does (the MIME type's extension first, then the file name's, else `bin`). A `url` input's `picture` (contract 1.1.0) is lifted out the same way: `{ "file": "0.picture" }` in place of `{ "base64" }`, turned back at import. It never holds up its link: one that does not decode or is over 2,100,000 bytes (the contract's `base64` limit for it) is not written, one there is no room for (the spool's limit, the disk, the number of files) is left out of the entry, and one that cannot be read or does not fit in the request at import is left out there. `force` is dropped. `collectionId` is dropped, with a note in the import log, if the open library has no such collection. |
| `files` | Every payload file and its size in bytes. Required. |

Payload file names match `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`. The entry folder must be a real directory owned by the user (`lstat`). `entry.json` and each payload must be a regular file with one link, owned by the user, opened with `O_NOFOLLOW` and checked with `fstat` on the descriptor: no symbolic links, hard links, folders, or files not named in `files` or `params`. A payload that is named and missing makes the entry `bad_entry`, a link's picture too: whoever wrote the entry wrote it whole. The id and name patterns cannot express `..` or `/`, so no path built from them leaves the entry.

## Writing an entry

**Local writers (the native host)** build the whole entry in `tmp/<id>/`, write `entry.json` last, `fsync` the files and the folder, then `rename` the folder into `new/`. A rename within one volume is atomic, so an entry in `new/` is always complete. Before writing, the host checks the limits below and refuses with `spool_full` rather than writing a partial entry; when only the pictures of links make it too much, it writes the entry without them.

## Limits

| Limit | Value | Over it |
|---|---|---|
| `entry.json` | 1 MiB | `bad_entry` |
| Arrays and objects nested in `entry.json` (or a `failure.json`) | 32 levels, counted on the bytes before decoding (a few hundred levels overflow a thread's stack) | `bad_entry` (a `failure.json` is listed as unreadable) |
| Inputs per entry | 200 (the API's limit) | `bad_entry` |
| Payload files per entry | 64 | `bad_entry` |
| One payload file, local root | 32 MiB (the envelope limit) | host refuses to write it |
| One entry | 4 GiB | `too_large` |
| Local root, all of `new/` and `processing/` | 2 GiB, or less than 1 GiB free on the volume | host refuses new entries (`spool_full`) |

## Importing

The importer runs inside the app, only while a library is open. It touches no entry before the library was looked through (docs/adr/0018), and neither do the watch folders: a library that is found damaged is replaced by a copy, and what waits comes into that. It scans at launch and when a kqueue watch of the local `new/` (moved to the new folder when `new/` is removed and made again) tells of an arrival. It scans again unasked only when an entry the library could not take is due again, after 60 seconds while any other is left where it was or `new/` cannot be watched, and once a day for what is too old. Names in `new/` that cannot be an entry id (dot names aside) are moved, never followed, to `failed/bad-<ulid>/entry` with a `failure.json`. An entry folder of the user's that another process made read-only gets mode `0700` back before it is moved or deleted, so it cannot stick.

1. **Claim.** `rename` `new/<id>` to `processing/<id>`. An id already in `imported.log` is deleted unread (`duplicate_entry`, logged). A replay older than the log's 10,000 ids imports again and de-duplicates by content or external id.
2. **Check.** Parse `entry.json`, check every rule above, check the source's client is set up.
3. **Run.** Open a core session as the source's client (below) and send the command, with each `spoolFile` input turned back into a `data` input (the payload read from `processing/<id>/`, without following a link), or into a contract `file` input naming the payload's absolute path there when it cannot be one (`params` above). The entry is not changed.
4. **Finish.** If no input failed, append the id to `imported.log` (flushed to disk) and then delete `processing/<id>`: a crash in between finds the id in the log at the next start and deletes the folder unread, so an entry is never imported twice and never lost. `duplicate` outcomes count as success. If any input `failed`, and not all that did are retryable (5), the whole entry moves to `failed/<id>/` with a `failure.json` listing the failed indexes and errors, and its id is not logged; a retry by hand runs every input again and the ones already added come back `duplicate` (files by content hash, URLs and notes by content key), so nothing is lost silently and nothing is added twice. A new failure with the same id replaces the older one.
5. **Retry.** A retryable error (LIBRARY_LOCKED), or inputs that failed with retryable errors only (a download that took too long), leaves the entry in `processing/` and retries with backoff up to an hour; then it fails with what it met. Of an entry some of whose inputs were added, only the others are sent again: by then a person may have changed or deleted what came, and a server may send other bytes. Which they are is noted in the entry's folder, in a `failure.json` with `"waits": true`, so it holds across a launch too; an earlier Squurl deletes that file and sends them all. At launch, everything still in `processing/` is run again: a crash mid-import is safe because adds de-duplicate by content and upserts by external id.

**Clients.** Each source imports as its own client, so its activity names that client (`clientName`, with its `clientKind`) and undoes as one batch per entry:

| Source | Client | Kind | Scopes |
|---|---|---|---|
| `extension` | label `extension` (`native-host.md`) | `extension` | as set up (add, read) |
| `phone` | label `iphone`, created when the user sets up iPhone capture; no token file | `phone` | add |
| a watch folder | label `watch-<n>`, one per folder, named after the folder; no token file | `app` | add |

These sessions are opened in process by the app-level service, not over the socket, so they need no token.

The contract refuses `file` inputs from `extension` and `phone` clients. The importer opens these sessions with the host-only session option `fileRoots`, listing the one folder it may read from: `processing/<id>/`, or the watch folder. In a session with `fileRoots`, whatever its kind, the core accepts a `file` input only if the path, after resolving symbolic links, lies inside a root and is a regular file; any other `file` input fails with SCOPE_DENIED in its outcome. Without `fileRoots` the contract's kind rule applies unchanged. No client can set `fileRoots` (or `allowedCommands`) over the wire: they are parameters of the host's in-process session call and appear in no message. The importer checks link counts before the call; a same-user process that swaps a file, or the entry folder itself, between that check and the core's read gains nothing it could not do itself (the core resolves the root again when it checks, so a folder swapped for a link moves the root with it; this is within the trust rule above, not a boundary).

If the source's client is revoked or not set up: an `extension` entry moves to `failed/` with `not_paired`; a watch folder whose client is revoked is not scanned, so its files wait.

**Worked example.** The entry above, claimed into `processing/01JD3T6W2K8M4N6P8Q0R2S4T6V/`, runs as the `extension` client with `fileRoots: [<that folder>]` (an in-process call, shown here as an envelope; the payload's base64 is cut short):

```
→ {"v":1,"id":"inbox-01JD3T6W","command":"items.add","params":{"inputs":[
    {"kind":"data","mime":"image/png","base64":"iVBORw0KGgo...","sourceUrl":"https://example.com/work","sourceTitle":"Work — Example","capturedAt":"2026-11-13T09:30:00.000Z"},
    {"kind":"url","url":"https://example.com/other","capturedAt":"2026-11-13T09:30:00.000Z"}],"tags":["from-browser"]}}
← {"status":"ok","id":"inbox-01JD3T6W","result":{"outcomes":[{"status":"added","index":0,"id":"itm_01JD3V..."},{"status":"duplicate","index":1,"id":"itm_01JD2A...","trashed":false,"hidden":false}],"activityId":"act_01JD3V..."}}
```

Both outcomes count as success: the folder is deleted and the id appended to `imported.log`. Had index 1 `failed`, the entry would also get `failed/01JD3T6W2K8M4N6P8Q0R2S4T6V/` with `failure.json` `{"reason":"inputs_failed","message":"1 of 2 inputs failed","at":"…","inputs":[{"index":1,"error":{…}}]}`.

## Bad entries

| Case | Reason | What happens |
|---|---|---|
| A folder in local `tmp/` older than 24 hours | (a writer crashed) | Deleted. |
| `entry.json` missing (local) or not valid JSON, or a rule above broken | `bad_entry` | Moved to `failed/`. |
| Source and root do not match | `wrong_root` | Moved to `failed/`. |
| The source's client is revoked or not set up | `not_paired` | Moved to `failed/`. |
| A symbolic link, hard link or foreign owner where a file or folder should be | `bad_entry` | Moved to `failed/` without following it (the link itself is moved). |
| Too large | `too_large` | Moved to `failed/` with its payload. |
| The core rejects the whole command (INVALID, NOT_FOUND) | the API code | Moved to `failed/`. |
| `spool` newer than 1 | `newer_format` | Left in `new/`; reported once. |

`failure.json` is `{ "reason", "message", "at", "inputs"?: [{ "index", "error" }], "source"?, "sourceApp"?, "createdAt"? }`; the last three are copied from the entry when it was checked, so listing the Inbox never reads a hostile `entry.json` again. Out-of-bounds values in a record (a same-user process may edit it) are clipped or replaced when listed. Entries in `failed/` are kept for 30 days, shown in the Inbox so the user can retry or drag the payload in by hand, then deleted. Agents and the extension cannot see or touch them; only the interface can (commands below).

## Watch folders

The folders Squurl watches are a setting of this Mac, kept by the app-level service (never in the library), and changed only by the person in the window through the `inbox.*` folder commands below; the rules are also in `packages/api/README.md`, "Folders Squurl watches". At most 16 folders, and the iPhone's folder beside them: the `Squurl` folder in iCloud Drive's Shortcuts folder, made only when the person sets the iPhone up. A watch folder has no entries. Each regular file directly in it (never in a folder inside it) is a capture when:

- it appeared after the folder was added, including while Squurl was closed, or had no library open (it is added at the next launch, or when a library opens); what was there before is never added, and a folder moved to a new path starts again at the new place;
- its name ends in one of `WATCHED_EXTENSIONS` (`packages/api/src/inbox.ts`): the eleven kinds a drop on the window takes, or `.webloc`, `.url`, or a `.txt` of at most 4,096 bytes of UTF-8 whose whole content, trimmed of white space, is one http or https address; these three become a link (`items.add` `url`, nothing fetched). Any other file is skipped without a word;
- its name does not start with `.` and does not end in `.icloud`, `.download`, `.crdownload`, `.part` or `.tmp`;
- its size and modification time have been unchanged for two seconds; a file iCloud Drive has not downloaded yet (a placeholder) is asked to download and read once it is there;
- it is not already recorded in `watch-state.json` (in the local root: `{"v": 1, "folders": {<folder id>: {"path", "files": {<name>: {"inode", "size", "modified", "failed"?, "since"?, "again"?}}}}}`) with the same inode, size and modification time. A file of a newer `v` is left untouched and nothing is watched. The list itself is `watched-folders.json` in the support folder (`{"v": 1, "folders": [...]}`, written as `credentials/browsers.json` is); a newer `v` is never rewritten, and every change to the list is then refused `newer_settings`.

A folder is looked at when FSEvents tells of a change directly in it (a file written in place too), and again unasked only for a file still changing (after two seconds), and every 60 seconds while the folder is missing or cannot be read, lies on another machine, or holds a file that is not downloaded or that the library could not take, and when a file that failed is due again.

The importer sends `items.add` with one `file` input for it (`path` is the file's absolute path; the contract's `file` input has no `fileName`, so the core takes the name from the path) and `capturedAt` from its creation date, as that folder's client: each folder is its own client of kind `phone` (setup `watch_folder`, named with the folder's name) and the iPhone's folder one more (setup `iphone`, named "iPhone"), so the activity and `changes` name the source and undo works per capture. A file already in the library counts as added. With the folder's `after` set to `leave` (the default) the file stays where it is; with `trash` it moves to the Mac's Trash once the library holds its copy, and never when adding it failed. "Holds" is checked on the disk after the add: the item is not in Squurl's own Trash, and its original has the same bytes as the file (for a file that holds an address, the item has that address). In any other case the file stays where it is. When the core refuses a batch whole because of one file in it, the others are added and only that file is recorded as failed. A refusal that is about no file (the library cannot take one now) records none as failed: they are sent again on the next pass. The iPhone's folder always behaves as `trash`. Removing a file from the folder never removes the item, and removing the folder from the list leaves what it added in the library. A file that fails is recorded in `watch-state.json` as failed. When the reason can pass (the file cannot be read now, the disk is full, the library cannot write), it is tried again though it has not changed: after as long as it has been failing by then, at least a minute and at most twelve hours, and at the next start of Squurl, until it has failed for a week (`since` and `again` in the file, milliseconds since 1970). After that, and when the file is refused for what it is, it is not tried until it changes. One that vanishes or changes while it is read is tried again when it comes back or once it is still. When a folder finishes a batch, the interface hears `inbox.arrived` with the batch's count and items.

**The app a screenshot shows.** While a folder is watched, the app's service listens to which app is in front (`FrontApps`, `native/Sources/SquurlCore/Inbox/FrontApps.swift`) and remembers the last five minutes, in memory only. A file that comes in gets that app's name as its `sourceTitle`, with no `sourceUrl`, when all of this holds, and else no name:

- the Mac's own screenshot tool made it (the extended attribute `kMDItemIsScreenCapture`) and it has no quarantine mark: it was not sent here;
- the second in its name (read as `items.runs` reads it) is within the last five minutes, one app was in front from a second before it until half a second after it, and nobody set the clock since. The file itself is written seconds later, so its own date says nothing;
- that app has a place in the Dock and is not Squurl. The screenshot tool's own controls do not count as the app in front; while the screen is locked none does;
- this Mac was touched at most 15 seconds before it, or since: a Desktop in iCloud Drive also brings the screenshots of the person's other Mac;
- for a capture of a window (`kMDItemScreenCaptureType`), the app has a window as large as `kMDItemScreenCaptureGlobalRect` and as far from the left; for a whole display where there are several, it has a window on that display. A selection can still show a window that lies behind: nothing on the file tells.

## Contract commands

These are in the contract (API 0.4.0, `packages/api/src/inbox.ts`), settings scope, answered by the app-level service:

| Command | Shape |
|---|---|
| `inbox.failed` | `{} → { entries: InboxFailedEntry[] }`, newest first, at most 1000 |
| `inbox.retry` | `{ id } → { status: "queued" }`; moves the entry back to `new/` |
| `inbox.discard` | `{ id } → {}`; deletes it from `failed/` |
| `inbox.folders` | `{} → { folders: WatchedFolder[], iCloudDrive }`, in the order added, the iPhone last (API 0.20.0) |
| `inbox.addFolder` | `{ path, after? }` or `{ kind: "phone" }` `→ { folder }` |
| `inbox.updateFolder` | `{ id, after?, path? } → { folder }`; the iPhone's folder cannot be changed |
| `inbox.removeFolder` | `{ id } → { folder }`; what it added stays |
| `inbox.restoreFolder` | `{ id } → { folder }`; a folder removed since the app started, as it was |

Progress reuses `job.progress` with `kind: "inbox"`; a watch folder's finished batch is `inbox.arrived` (the interface only). `fileRoots` is a host-only core session option, not schema. Only the interface has the settings scope, so agents and the extension cannot see or touch failed entries.

## Rejected alternatives

- **One JSON file per capture with base64 payloads**: a 2 GiB phone video would be 2.7 GB of base64 in one file, and the file could be half-written.
- **A database (SQLite) as the spool**: the Shortcut and iCloud Drive cannot write to it, and a crashed writer can leave it locked.
- **Copying the iPhone's files into `processing/` before importing them**: the iPhone saves plain files, read in place like any watch folder's once still for two seconds; the add copies the bytes into the library before anything else, a file that vanishes or changes while it is read is a failed add tried again when it is still or reappears, and nothing goes to the Trash until the library holds its copy.
- **The native host passing payloads as data inputs at import**: base64 caps captures near 20 MB and triples memory; `fileRoots` keeps the file-path rule while reading only the spool.
- **Moving watch-folder files to the Trash unasked**: they are the person's files, and a sync folder would also delete them on other devices. `trash` is the person's choice per folder (the default is `leave`), and happens only once the library holds the copy; only the iPhone's folder, which exists to hand saves over, always behaves as `trash`.
- **Trusting `source` in an entry for scopes**: any same-user process can write an entry; scopes come from the root and the client set up for it, and the result is visible and undoable.
