# Swift core: store, ingest, search, service, MCP and CLI

## Store and undo
- Writes go only through `WriteTx`: it records the change feed, stamps `rev` and captures the inverse. A raw SQL write silently breaks undo and sync. Ingest's derived writes are the one exception (`LibraryStore+Ingest.swift`: no activity, no rev).
- Undo replays row snapshots taken when journaled: a column added by a later migration is missing from rows put back from an older journal, so derive it at read time.
- Apple's SQLite keeps `-wal` and `-shm` after a clean close. A damage test must delete them too, and a read-only check of a library uses `file:…?immutable=1`.
- An FTS5 table cannot add a column: drop and rebuild it in a migration, recreating its triggers.
- Apple's SQLite does not rewrite a table's reference to itself when the table is renamed: a table built again under a temporary name must name itself by its final name in `REFERENCES`.
- A query plan that says `SEARCH … (rowid<?)`, or walks an index in order under a condition few rows meet, reads the whole table all the same. `QueryWorkTests` counts the steps instead; a statement that grows with the library names its reason there, and none may while it holds the writer.
- FTS5 asked for one row of a word (`MATCH ? AND rowid = ?`) reads all that is written of the word, each time. To mark words in many rows, put their texts into the scratch table (`matchedPages`): 0.2 s instead of 15 s for 200 PDFs.
- An original can change at any time. Whatever new is read from it is stored only while its `turn` is still the one the reading began with, or an edit in another app leaves it describing a picture that is gone. What was read before stays until the new is stored (hours, in Low Power Mode), so storing has to replace all of it, also with nothing, and a reading that fails has to drop it (`forgetWords`).
- Ask a file's `st_mtime`, not its `st_ctime`, whether it was written to: a rename, a tag in Finder, a copy to another disk and iCloud all move the second. FAT keeps the first to two seconds, exFAT to a hundredth, HFS+ to a second, each rounded down (`FileMark.isStill`).
- Reading one byte of a file iCloud has taken off the Mac brings all of it back. `lstat` does not; `withoutDownloading` makes anything else on that thread fail instead.
- GRDB's async `read` commits what its block wrote even when the block throws (temp tables included): empty scratch tables in a `defer`.
- `PRAGMA quick_check` on a connection that read an FTS5 table before says "malformed inverted index" of whatever another connection wrote to it since, and nothing is damaged. Ask a new connection, as opening a library and checking a copy do.
- FTS5 writes out what it holds as soon as the same row is written twice in a transaction, so ten writes to one item's line cost more than ten times one: an item with ten tags has its line written eleven times by the triggers. Where the item goes as well, drop its line first (`MovedThings.dropSearchLine`).
- In a subquery that joins `changes` or `activity`, a bare `rev` is theirs and not the outer row's: name the outer table (`c.seq = hung.rev`). The query stays valid and finds nothing.
- In `activity`, `undone_by`, `touched` and `cannot_undo` lie behind the journals, so a query that reads them for a large batch walks through every journal (hundreds of KB a row). Ask `changes` where it can answer.

## Text, paths and JSON
- Zod and JSON Schema count string length in code points: compare with `unicodeScalars.count` in Swift.
- Swift `String ==` is canonical equivalence and `hasPrefix`/`replacingOccurrences` work on Characters (a `/` plus a combining mark is one Character). Compare paths and exact texts as bytes or scalars.
- CoreFoundation's NFC/NFKC compose supplementary code points wrongly; the core composes through ICU (`SquurlICU`).
- APFS ignores case and Unicode composition: match files by device and inode, never by name.
- A trailing slash makes `O_NOFOLLOW` follow a link. Open anything a client names with `O_NONBLOCK` (a planted FIFO blocks a plain open forever).
- JSONSerialization overflows a non-main thread's stack at a few hundred nested levels and accepts UTF-16 without a BOM: run `JSONGuard` on outside bytes first.
- PDFKit and CGPDF overflow a dispatch thread's stack (SIGBUS) on a page tree 100,000 levels deep or 20,000 filters on a stream, which makes a small file that really ends the process. ImageIO names a PDF's type without parsing it; asking it for the count of images parses it. It takes a file for a PDF also with up to three bytes before `%PDF-`, so look at the first kilobyte, not at the first five bytes.
- PDFKit keeps what it has read of a page for as long as its `PDFDocument` is open: 10 MB of a dense page and more. Whoever reads the words of many pages opens the document anew every few (`PDFFile.words`), and an autorelease pool alone does not help.
- A word `sandbox-exec` does not know makes the whole profile fail, not the one rule. So the wall of the PDF helper uses only words Apple's own profiles in `/System/Library/Sandbox/Profiles` are full of.
- ImageIO decodes truncated files without failing, and decodes BMP whole: check the declared pixel size before any decode.
- A clone (`fclonefileat`) of a file that is Locked in Finder is locked too, and can then be neither renamed nor removed: `SourceFile.write` clears the flag.
- `F_GETPATH` of a file with hard links answers the name that was looked up last, by anyone, so it can lie in another folder. To be sure that nothing on a path is a link, open it with `O_NOFOLLOW_ANY`.

## Concurrency and timing
- A decode that was given up on goes on to its end, minutes later on a busy Mac. Whatever it writes, or a folder it makes, goes through `Awaited.leave`, or it puts an old preview over a newer one and makes a library's folder again where it was moved from.
- That other items were made does not show that the Mac has time: small pictures pass where a heavy one does not. `Decodes.macHasTime` measures it, and a test says it (`IngestConfiguration.hasTime`).
- A task group waits for every child even after `cancelAll`; a blocked read or ImageIO call cannot be cancelled. Bound such work with a continuation resumed once (from work, timer or cancel handler) and abandon the stuck thread.
- macOS can lose the wake-up of a thread blocked in `read` on an AF_UNIX socket after the peer's `shutdown(SHUT_WR)`. Never wait on a socket without a bound; `LineChannel` re-polls.
- A test that `read`s a pipe must set `O_NONBLOCK`; a pipe to a child needs `F_SETNOSIGPIPE`, or the child's death kills the test runner.
- `swift test` runs every target in one process in parallel: process-wide state (the ULID generator, static queues) is shared across suites.
- Without a bound `swift test` begins all 2,300 tests at once. A test's 30 or 60 seconds then pass while others have the processor, and on a busy Mac tests of every kind go red that wait for nothing in particular. `just swift` runs four at a time; by hand, with or without a filter: `SWT_EXPERIMENTAL_MAXIMUM_PARALLELIZATION_WIDTH=4 swift test …`.
- GitHub's Macs have an older Swift than ours may be, and it refuses what ours takes: a local `let count = Mutex(0)` captured by the closure of a `Task` or `addTask` is "passing closure as a 'sending' parameter risks causing data races". Put the `Mutex` in a small `final class: Sendable` (`Doings`, `EventLog`), or let the tasks return what they counted. Only the `swift` job shows it, and it stops at the first such file.
- The same older Swift reads a name inside a macro as the one being made: `let mode = try #require(mode("--x"))` with a function `mode` is "cannot call value of non-function type". Ours takes it. Give the value another name.
- GitHub's Macs (`checks.yml`) are virtual: three cores, so three threads for async code, and no hardware HEIC decoder (0.3 s a large preview, one after another). `LIBDISPATCH_COOPERATIVE_POOL_STRICT=1 swift test --package-path native --skip-build --no-parallel` gives async code one thread here: a task that blocks on something another task must finish hangs at once, and `sample swiftpm-testing-helper` names it.
- On a virtual Mac a process that ends while ImageIO writes a HEIC never finishes ending, even by `kill -9`, and no process there can write another: every later writer waits inside `VTParavirtualizationGuest…`. So previews are JPEG and PNG there, and a test must not end a process that writes a HEIC of its own.
- Green ingest tests at GitHub therefore say nothing about writing HEIC: no preview there ever is one. On a real Mac it is made by the graphics processor and the video encoder, which all programs share and may wait for without end: 49 test threads once stood in `CMPhotoScaleAndRotateSessionTransformImage` below `CGImageDestinationFinalize`, and 21 tests ran out of time. In the app a preview waits 5 s for it and is then JPEG or PNG (`HEICEncoder`). `swift test` writes JPEG and PNG on every Mac; a test about HEIC says `Harness(heic: .patient)`, and only a real Mac runs it.
- `gh run view --log` drops the rest of a step after one very long line (a test argument of 100,000 characters), so a run seems to stop in the middle. The whole log: `gh api repos/{owner}/{repo}/actions/jobs/<job id>/logs`.
- `Process.waitUntilExit()` after an `await` (so on another thread than `run()`) can miss the exit and never return, with `isRunning` already false: poll `isRunning` or use `terminationHandler`.
- A helper that returns a `TempDir` or `Harness` must be held: `let (_, x) = helper()` frees it at once and deletes its folder.

## Service, socket and clients
- The store holds an exclusive flock per library: one process per library. Run tests and `squurl rpc` with `--library <tmp>`.
- `squurl rpc --stdio --library <dir> --service <support>` plus an `open app {...}` line is a whole fake app; built-binary tests use `ServiceRig` and `LineProcess`. It runs the app's own service (`ServiceComposition`), launch step included: an `extension` client made by `clients.create` is gone at the next start, because no browser has the extension on. Make `<support>/browsers/Google/Chrome` and call `extension.setBrowser` instead.
- An agent's batch is the service's (per client, renewed after 10 idle minutes); the mock gives each call its own batch unless `batchId` is passed.
- `agent` and `cli` clients are rate limited (burst 120, then 10 a second): a loop of more requests meets RATE_LIMITED.
- A large buffer grown by appending costs memory for good when it happens again and again: each ends in a new block, and macOS keeps up to 64 freed ones above a few MB with all their pages (`MALLOC_LARGE (empty)` in `vmmap`; `leaks` and `heap` show nothing, and `malloc_zone_pressure_relief` does not give them back). Ask for the whole room at once (`Data.reserveRoom(forLine:adding:)`); blocks of one size are used again.
- A pairing request whose asking connection closes is withdrawn; only the 120 s wait timing out leaves it pending.
- Only three new pairing requests a minute are let through (`pairing_busy`): a test with more agents sets them up with `clients.create`.
- A write the core had begun when its client was revoked still commits, while the client hears `revoked`: a test asks whether it is there whole or not at all.
- `ContractSchemas.swift` in SquurlMCP is a hand copy of contract `$defs`; `Schema.contract(name)` gives `{}` for a missing name.
- `swift test -c release` does not build (SquurlLinkTests needs DEBUG-only symbols); judge speed from `just bench`.
- `squurl rpc` is in debug builds only. For timings of single commands: `swift build -c release --package-path native --scratch-path <folder> -Xswiftc -DDEBUG --product squurl`. A library of 50,000 in seconds instead of an hour: `squurl-bench fill` a few thousand, then multiply the rows with SQL; drop the `item_*` triggers first and make them again after, because plain SQLite lacks the `squurl` tokenizer.
- An `AsyncStream` whose stream value is released answers every `yield` with `.terminated`, never `.dropped`: a test of `bufferingNewest` drops keeps the stream alive (`withExtendedLifetime`).
- A test that loops `for await` on a session's events hangs forever when the event never comes; race it against a sleep in a task group (`PutBackCoreTests.restoredEvent`).
- The newest fixture's ledger ends at v16, so a migration inserted after it passes `aLibraryAnEarlierBuildWroteOpensWhole`; only a change inside a ledger fails it.
- `API.BoardBackground` has a case `none`: given to an optional parameter, `.none` is Swift's own nil, and the picture comes with its default ground. Write `API.BoardBackground.none`.
- A `URL` keeps what `resourceValues` first answered. Off the main thread nothing clears it, so free room asked of a kept URL never changes: make a new one each time. `volumeAvailableCapacityForImportantUsage` counts what the Mac would clear away, which can be ten times what is free.
- On a virtual Mac, GitHub's among them, WebKit names no process for the graphics card: `_gpuProcessIdentifier` is 0. `kill` takes 0 for the caller's whole group, so a test that stopped "it" stopped its own run, and nothing was said for ten minutes.
- With the older build system (`--build-system native`, as on GitHub) an executable's linker settings are put on the test bundle too. Repeat a link that fails only there with `swift build --build-system native --build-tests --scratch-path <another folder>`.
- An original that came from an agent, the extension, a phone or a download carries macOS's `com.apple.quarantine`, which must outlive every copy. `clonefile` and `FileManager.copyItem` take it along; bytes written by hand do not: call `FromElsewhere.copy` after them.
