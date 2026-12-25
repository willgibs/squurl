import Darwin
import Foundation
import SquurlModels

/// What claiming an entry did.
public enum ClaimResult: Sendable, Hashable {
    /// Moved from `new/` to `processing/`: this caller owns it now.
    case claimed
    /// No longer in `new/` (another claim won, or it was never there).
    case gone
    /// An entry with this id is already in `processing/`; it waits in `new/`.
    case busy
    /// Its id is in `imported.log`: deleted unread (`duplicate_entry`).
    case duplicate
}

/// A claimed entry that passed every check, ready to run.
public struct ClaimedEntry: Sendable, Hashable {
    public var entry: SpoolEntry
    /// `processing/<id>/`, with links resolved: the session's only file root.
    public var folder: URL
    /// The places of the inputs that are still to be added, when an earlier try added the others
    /// (`Spool.keep`); nil for all.
    public var left: [Int]?

    /// The command's params with each payload as the `data` input it was (or a `file` input
    /// inside `folder` when it cannot be one): see `SpoolEntry.commandParams(folder:)`. Only the inputs
    /// that are `left`.
    public var commandParams: [String: API.JSONValue] {
        var entry = entry
        if let left { entry.params = entry.command.keepInputs(entry.params, at: left) }
        return entry.commandParams(folder: folder.path)
    }
}

/// `failed/<id>/failure.json`. The document's `{ reason, message, at, inputs? }`, plus what the
/// Inbox lists about the entry, copied so listing never reads an entry's own JSON again.
struct FailureRecord: Codable, Hashable, Sendable {
    var reason: String
    var message: String
    var at: Date
    var inputs: [API.InboxFailedInput]?
    var source: API.InboxSource?
    var sourceApp: String?
    var createdAt: Date?
    /// In `processing/`: the entry is tried again, and only `inputs` are left of it.
    var waits: Bool?
}

extension Spool {
    static let failedRetention: TimeInterval = 30 * 24 * 3600
    /// Nothing failed here before 2020: a date from before is none to count days from, and what cannot be
    /// saved may be the only one there is.
    static let firstFailure = Date(timeIntervalSince1970: 1_577_836_800)
    static let staleTemporary: TimeInterval = 24 * 3600
    static let failureRecordBytes = 1 << 20

    // MARK: Listing

    /// Entry ids waiting in `new/`, oldest first (ULIDs sort by time). Anything else there,
    /// except dot names (Finder's, or ours mid-delete), is moved to `failed/` as `bad_entry`.
    public func waiting() throws(SpoolIOError) -> [String] {
        try entries(in: .new)
    }

    /// Entry ids in `processing/`: claimed but not finished (a crash, or a retryable error).
    public func inProcessing() throws(SpoolIOError) -> [String] {
        try entries(in: .processing)
    }

    private func entries(in folder: Folder) throws(SpoolIOError) -> [String] {
        let rootDirectory = try openRoot(create: false)
        let directory = try open(folder, in: rootDirectory)
        let failed = try open(.failed, in: rootDirectory)
        var ids: [String] = []
        for name in try directory.names() where !name.hasPrefix(".") {
            if SpoolNames.isEntryID(name) {
                ids.append(name)
            } else {
                try? quarantine(name, from: directory, into: failed)
            }
        }
        return ids.sorted()
    }

    /// Moves something that cannot be an entry into `failed/bad-<ulid>/entry`, never
    /// following it, with a failure record.
    private func quarantine(_ name: String, from directory: Directory, into failed: Directory)
        throws(SpoolIOError)
    {
        let id = "bad-" + ULID.make(at: now())
        let record = FailureRecord(
            reason: SpoolFailure.badEntry,
            message: "Something in the Inbox folder is not an entry.",
            at: now(), source: kind.source)
        try wrap(name, from: directory, into: failed, as: id, record: record)
    }

    /// `failed/<id>/` holding `failure.json` and the item itself as `entry`.
    private func wrap(
        _ name: String, from directory: Directory, into failed: Directory, as id: String,
        record: FailureRecord
    ) throws(SpoolIOError) {
        guard mkdirat(failed.fd, id, 0o700) == 0 else { throw SpoolIOError("create \(id)") }
        let holder = try failed.child(id)
        try holder.create(SpoolNames.failureFile, try encode(record))
        try directory.rename(name, to: holder, as: "entry", exclusive: true)
    }

    // MARK: Claiming

    /// Claims `new/<id>` by renaming it into `processing/` (atomic: of two claims, one wins).
    public func claim(_ id: String) throws(SpoolIOError) -> ClaimResult {
        guard SpoolNames.isEntryID(id) else { return .gone }
        let rootDirectory = try openRoot(create: false)
        let new = try open(.new, in: rootDirectory)
        if wasImported(id, rootDirectory) {
            try remove(id, from: new)
            return .duplicate
        }
        unlock(id, in: new)
        do {
            try new.rename(id, to: open(.processing, in: rootDirectory), as: id, exclusive: true)
            return .claimed
        } catch  where error.code == ENOENT {
            return .gone
        } catch  where error.code == EEXIST {
            return .busy
        }
    }

    /// For recovery: if `processing/<id>` was already imported (a crash after the log was
    /// written), deletes it and answers true.
    public func dropIfImported(_ id: String) throws(SpoolIOError) -> Bool {
        let rootDirectory = try openRoot(create: false)
        guard wasImported(id, rootDirectory) else { return false }
        try remove(id, from: open(.processing, in: rootDirectory))
        return true
    }

    /// Puts a claimed entry back in `new/` (an entry for a newer Squurl is left there).
    public func unclaim(_ id: String) throws(SpoolIOError) {
        let rootDirectory = try openRoot(create: false)
        let processing = try open(.processing, in: rootDirectory)
        unlock(id, in: processing)
        try processing.rename(id, to: open(.new, in: rootDirectory), as: id, exclusive: true)
    }

    /// Checks a claimed entry: its folder, `entry.json`, every payload (regular file, one
    /// link, ours, opened without following links, sizes as declared, within the limits) and
    /// that nothing else is in the folder.
    public func load(_ id: String) -> Result<ClaimedEntry, SpoolFailure> {
        let folder: Directory
        do {
            folder = try open(.processing, in: openRoot(create: false)).child(id)
        } catch {
            return .failure(.bad("The entry is not a folder of yours (\(error))."))
        }
        do {
            return try load(id, folder)
        } catch let failure as SpoolFailure {
            return .failure(failure)
        } catch {
            return .failure(.bad("\(error)"))
        }
    }

    private func load(_ id: String, _ folder: Directory) throws -> Result<
        ClaimedEntry, SpoolFailure
    > {
        var names = Set(try folder.names())
        // Ours: what a try left over (`keep`), or left by a failure interrupted before its move (or
        // planted), which is never input.
        var kept: [Int]?
        if names.remove(SpoolNames.failureFile) != nil {
            if let record = record(in: folder), record.waits == true {
                kept = record.inputs?.map(\.index)
            } else {
                try folder.removeTree(SpoolNames.failureFile)
            }
        }
        guard names.remove(SpoolNames.entryFile) != nil else {
            throw SpoolFailure.bad("entry.json is missing")
        }
        let data: Data
        do {
            data = try folder.read(SpoolNames.entryFile, limit: SpoolLimits.entryJSONBytes)
        } catch {
            throw SpoolFailure.bad("entry.json cannot be read: \(error)")
        }
        let entry = try SpoolEntry.parse(data, folder: id, root: kind).get()
        if let stray = names.subtracting(entry.payloads).first {
            throw SpoolFailure.bad("\(stray.prefix(100)) is not named by the entry")
        }
        let fileLimit =
            kind == .local ? SpoolLimits.localPayloadBytes : SpoolLimits.remotePayloadBytes
        var total = Int64(data.count)
        for name in entry.payloads.sorted() {
            guard names.contains(name) else { throw SpoolFailure.bad("\(name) is missing") }
            let size: Int64
            do {
                size = Int64(try folder.openRegular(name).1.st_size)
            } catch {
                throw SpoolFailure.bad("\(name): \(error)")
            }
            guard size <= fileLimit else {
                throw SpoolFailure(
                    SpoolFailure.tooLarge, "\(name) is \(size) bytes, over the limit.")
            }
            total += size
            guard total <= SpoolLimits.entryBytes else {
                throw SpoolFailure(SpoolFailure.tooLarge, "The entry is over 4 GiB.")
            }
            if let declared = entry.files?[name], declared != size {
                throw SpoolFailure.bad("\(name) is \(size) bytes, not the \(declared) declared")
            }
        }
        let left = kept.map { Set($0).filter((0..<entry.inputCount).contains).sorted() }
        return .success(
            ClaimedEntry(
                entry: entry, folder: URL(fileURLWithPath: try folder.path(), isDirectory: true),
                left: left?.isEmpty == false ? left : nil))
    }

    private func record(in folder: Directory) -> FailureRecord? {
        (try? folder.read(SpoolNames.failureFile, limit: Self.failureRecordBytes))
            .flatMap { JSONGuard.nests($0, deeperThan: SpoolLimits.jsonDepth) ? nil : $0 }
            .flatMap { try? APICoders.decoder().decode(FailureRecord.self, from: $0) }
    }

    // MARK: Finishing

    /// The entry was imported: its id goes into `imported.log`, then its folder is deleted.
    /// (In that order, so a crash in between is caught by `dropIfImported`, never re-run.)
    public func complete(_ id: String) throws(SpoolIOError) {
        let rootDirectory = try openRoot(create: false)
        let processing = try open(.processing, in: rootDirectory)
        // Read again for whoever is told; an entry that no longer reads is simply not told.
        let entry =
            imported == nil
            ? nil
            : (try? processing.child(id)).flatMap {
                (try? $0.read(SpoolNames.entryFile, limit: SpoolLimits.entryJSONBytes)).flatMap {
                    try? SpoolEntry.parse($0, folder: id, root: kind).get()
                }
            }
        try appendToLog(id, rootDirectory)
        try remove(id, from: processing)
        if let entry { imported?(entry) }
    }

    /// Notes in `processing/<id>`, which stays there to be tried again, that only the inputs in `failure`
    /// are left of it. The others are in the library, and a person may have changed or deleted them
    /// before the next try. An earlier Squurl takes the note for nothing and sends all inputs again.
    public func keep(_ id: String, for failure: SpoolFailure) throws(SpoolIOError) {
        let folder = try open(.processing, in: openRoot(create: false)).child(id, fixMode: true)
        let record = FailureRecord(
            reason: failure.reason, message: Self.clip(failure.message, 2000), at: now(),
            inputs: Array(failure.inputs.prefix(SpoolLimits.inputs)), waits: true)
        try? folder.removeTree(SpoolNames.failureFile)
        try folder.create(SpoolNames.failureFile, try encode(record))
        try folder.sync()
    }

    /// Moves `processing/<id>` to `failed/<id>` with `failure.json`. A folder of ours gets the
    /// record inside; anything else (a link, a file, a foreign folder) is wrapped in a new
    /// folder, moved and never followed. An older failure with the same id is replaced.
    public func fail(_ id: String, _ failure: SpoolFailure, entry: SpoolEntry? = nil)
        throws(SpoolIOError)
    {
        let rootDirectory = try openRoot(create: false)
        let processing = try open(.processing, in: rootDirectory)
        let failed = try open(.failed, in: rootDirectory)
        let record = FailureRecord(
            reason: failure.reason, message: Self.clip(failure.message, 2000), at: now(),
            inputs: failure.inputs.isEmpty ? nil : Array(failure.inputs.prefix(SpoolLimits.inputs)),
            source: entry?.source ?? kind.source, sourceApp: entry?.sourceApp,
            createdAt: entry?.createdAt)
        if try failed.info(id) != nil { try remove(id, from: failed) }
        if let folder = try? processing.child(id, fixMode: true) {
            try? folder.removeTree(SpoolNames.failureFile)
            try folder.create(SpoolNames.failureFile, try encode(record))
            try folder.sync()
            try processing.rename(id, to: failed, as: id, exclusive: true)
        } else {
            try wrap(id, from: processing, into: failed, as: id, record: record)
        }
        try? failed.sync()
    }

    // MARK: Housekeeping

    /// Deletes writers' leftovers in `tmp/` after 24 hours, failed entries after 30 days,
    /// interrupted deletions at once, and other dot names after 24 hours. Failed entries all stay
    /// when `countingDays` is false: the clock may be ahead.
    public func cleanUp(countingDays: Bool = true) throws(SpoolIOError) {
        let rootDirectory = try openRoot(create: false)
        let time = now().timeIntervalSince1970
        func age(_ info: Darwin.stat) -> TimeInterval {
            time
                - (TimeInterval(info.st_mtimespec.tv_sec) + TimeInterval(info.st_mtimespec.tv_nsec)
                    / 1e9)
        }
        let tmp = try open(.tmp, in: rootDirectory)
        for name in try tmp.names() {
            if let info = try tmp.info(name), age(info) > Self.staleTemporary {
                try? tmp.removeTree(name)
            }
        }
        for folder in [Folder.new, .processing, .failed] {
            let directory = try open(folder, in: rootDirectory)
            for name in try directory.names() where name.hasPrefix(".") {
                guard let info = try directory.info(name) else { continue }
                if name.hasPrefix(Self.trashPrefix) || age(info) > Self.staleTemporary {
                    try? directory.removeTree(name)
                }
            }
        }
        guard countingDays else { return }
        let failed = try open(.failed, in: rootDirectory)
        for entry in failedEntries(failed)
        where entry.failedAt >= Self.firstFailure
            && time - entry.failedAt.timeIntervalSince1970 > Self.failedRetention
        {
            try? remove(entry.id, from: failed)
        }
    }

    // MARK: The Inbox

    /// Failed entries, newest first, at most 1,000 (`inbox.failed`).
    public func failedEntries() throws(SpoolIOError) -> [API.InboxFailedEntry] {
        let entries = failedEntries(try open(.failed, in: openRoot(create: false)))
        return Array(entries.sorted { ($0.failedAt, $0.id) > ($1.failedAt, $1.id) }.prefix(1000))
    }

    private func failedEntries(_ failed: Directory) -> [API.InboxFailedEntry] {
        ((try? failed.names()) ?? []).filter(SpoolNames.isEntryID).compactMap { id in
            guard let info = try? failed.info(id) else { return nil }
            let modified = Date(timeIntervalSince1970: TimeInterval(info.st_mtimespec.tv_sec))
            let record = (try? failed.child(id)).flatMap(record(in:))
            return Self.listed(id, record, modified: modified, fallbackSource: kind.source)
        }
    }

    /// A record as the Inbox shows it; anything out of the contract's bounds (a record a
    /// same-user process edited) is clipped or replaced, never passed on.
    static func listed(
        _ id: String, _ record: FailureRecord?, modified: Date, fallbackSource: API.InboxSource
    ) -> API.InboxFailedEntry {
        let reasonOK =
            record.map { r in
                (1...64).contains(r.reason.utf8.count) && r.reason.first!.isLetter
                    && r.reason.utf8.allSatisfy {
                        (0x41...0x5A).contains($0) || (0x61...0x7A).contains($0) || $0 == 0x5F
                    }
            } ?? false
        let inputs = (record?.inputs ?? []).prefix(SpoolLimits.inputs).filter { input in
            var issues: [API.ValidationIssue] = []
            input.validate(at: "$", into: &issues)
            return issues.isEmpty
        }
        return API.InboxFailedEntry(
            id: id, source: record?.source ?? fallbackSource,
            sourceApp: record?.sourceApp.map { clip($0, 120) },
            createdAt: record?.createdAt ?? record?.at ?? modified,
            failedAt: record?.at ?? modified,
            reason: reasonOK ? record!.reason : SpoolFailure.badEntry,
            message: clip(record?.message ?? "This entry has no failure record.", 2000),
            inputs: Array(inputs))
    }

    /// Moves `failed/<id>` back to `new/` for the next scan (`inbox.retry`). Throws ENOENT
    /// when there is no such failed entry.
    public func retry(_ id: String) throws(SpoolIOError) {
        guard SpoolNames.isEntryID(id) else { throw SpoolIOError("no failed entry \(id)", ENOENT) }
        let rootDirectory = try openRoot(create: false)
        let failed = try open(.failed, in: rootDirectory)
        unlock(id, in: failed)
        try failed.rename(id, to: open(.new, in: rootDirectory), as: id, exclusive: true)
    }

    /// Deletes `failed/<id>` and everything in it for good (`inbox.discard`): exactly that
    /// name in `failed/`; a link there is removed, never followed. Throws ENOENT when there is
    /// no such failed entry.
    public func discard(_ id: String) throws(SpoolIOError) {
        guard SpoolNames.isEntryID(id) else { throw SpoolIOError("no failed entry \(id)", ENOENT) }
        let failed = try open(.failed, in: openRoot(create: false))
        try remove(id, from: failed)
    }

    // MARK: Helpers

    private func encode(_ record: FailureRecord) throws(SpoolIOError) -> Data {
        guard let data = try? APICoders.encoder().encode(record) else {
            throw SpoolIOError("encode failure.json", EINVAL)
        }
        return data
    }

    static func clip(_ text: String, _ limit: Int) -> String {
        text.unicodeScalars.count <= limit
            ? text : String(String.UnicodeScalarView(text.unicodeScalars.prefix(limit)))
    }
}
