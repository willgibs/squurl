import Foundation
import GRDB
import Synchronization

/// A database snapshot in `snapshots/`, named `squurl-YYYYMMDD-HHMMSS-<reason>.db` (UTC).
public struct Snapshot: Hashable, Sendable {
    public enum Reason: String, Hashable, Sendable, CaseIterable {
        /// Taken once a day; 7 daily and 4 weekly are kept.
        case daily
        /// Taken before a migration; kept.
        case premigration
        /// Taken before a restore replaces the database; kept.
        case prerestore
        /// Asked for by the user; kept.
        case manual
    }

    public var url: URL
    public var date: Date
    public var reason: Reason
}

enum Snapshots {
    private static func formatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        return formatter
    }

    // MARK: Taking one

    /// Copies the library's database into `snapshots/`. The copy gets its name only when it is
    /// whole, checked and on the disk; until then it is a temporary file no version of Squurl
    /// lists. A copy cut short is not harmless under its final name: SQLite leaves a file that
    /// opens as an empty database and passes `quick_check`.
    ///
    /// `VACUUM INTO` writes a compact, consistent copy. It runs on a read-only connection of its
    /// own, so the app reads and writes the library meanwhile.
    static func take(
        _ package: LibraryPackage, reason: Snapshot.Reason, now: Date,
        work: CopyWork = CopyWork()
    ) throws -> Snapshot {
        try package.makeFolder(package.snapshotsURL)
        let partial = partialURL(in: package)
        defer { DatabaseFiles.remove(partial) }
        var configuration = Configuration()
        configuration.readonly = true
        configuration.busyMode = .timeout(5)
        configuration.label = "squurl.snapshot"
        configuration.registerSearchWords()
        let library = try DatabaseQueue(
            path: package.databaseURL.path, configuration: configuration)
        try work.read(library) { db in
            try db.execute(sql: "VACUUM INTO ?", arguments: [partial.path])
        }
        try strikeOutNotes(in: partial, work: work)
        work.willCheck.withLock { $0 }?()
        let verdict = verdict(partial, work: work)
        try work.checkOpen()
        guard verdict.isWhole == true else { throw StoreError.snapshotNotWhole }
        try DatabaseFiles.sync(partial)
        let url = freeURL(in: package, date: now, reason: reason)
        try FileManager.default.moveItem(at: partial, to: url)
        DatabaseFiles.syncFolder(package.snapshotsURL)
        return Snapshot(url: url, date: now, reason: reason)
    }

    /// Empties `incoming` in a copy. One made during an add has the notes of files that were saved
    /// right after, and not the rows that name them: put in the library's place by hand, it would
    /// take those files for leftovers.
    private static func strikeOutNotes(in copy: URL, work: CopyWork) throws {
        var configuration = Configuration.searchWords
        configuration.label = "squurl.snapshot-notes"
        // Nothing beside the copy: it is a temporary file still, and starts over when it is cut
        // short.
        configuration.prepareDatabase { try $0.execute(sql: "PRAGMA journal_mode = MEMORY") }
        try work.read(DatabaseQueue(path: copy.path, configuration: configuration)) { db in
            // A library on its way from an earlier version has no such table yet.
            guard try db.tableExists("incoming") else { return }
            try db.execute(sql: "DELETE FROM incoming")
        }
    }

    /// Keeps the files of a database SQLite cannot copy (a damaged one) as they are, under a
    /// `prerestore` name: its WAL, if it has one, stays beside it.
    @discardableResult
    static func keepRaw(_ package: LibraryPackage, now: Date) throws -> URL {
        let files = FileManager.default
        try files.createDirectory(at: package.snapshotsURL, withIntermediateDirectories: true)
        let partial = partialURL(in: package)
        defer { DatabaseFiles.remove(partial) }
        try DatabaseFiles.copy(package.databaseURL, to: partial)
        let url = freeURL(in: package, date: now, reason: .prerestore)
        // The database last: it is what makes the pair a copy.
        for suffix in ["-wal", ""] where files.fileExists(atPath: partial.path + suffix) {
            try files.moveItem(atPath: partial.path + suffix, toPath: url.path + suffix)
        }
        DatabaseFiles.syncFolder(package.snapshotsURL)
        return url
    }

    private static func partialURL(in package: LibraryPackage) -> URL {
        package.snapshotsURL.appending(path: PartialFiles.prefix + UUID().uuidString)
    }

    /// Removes what copies cut short (a crash, a forced quit) left in `snapshots/`. Called with
    /// the library's lock just taken, so no copy is being made.
    static func sweep(_ package: LibraryPackage) {
        let names = try? FileManager.default.contentsOfDirectory(atPath: package.snapshotsURL.path)
        for name in names ?? [] {
            let stem = String(name.prefix(PartialFiles.prefix.count + 36))
            guard PartialFiles.isPartialName(stem) else { continue }
            unlink(package.snapshotsURL.appending(path: name).path)
        }
    }

    /// The first name for a copy that nothing has, not even a WAL left without its database.
    private static func freeURL(in package: LibraryPackage, date: Date, reason: Snapshot.Reason)
        -> URL
    {
        var suffix = 1
        while true {
            let url = package.snapshotsURL.appending(
                path: name(date: date, reason: reason, suffix: suffix))
            if ["", "-wal"].allSatisfy({
                !FileManager.default.fileExists(atPath: url.path + $0)
            }) {
                return url
            }
            suffix += 1
        }
    }

    static func name(date: Date, reason: Snapshot.Reason, suffix: Int = 1) -> String {
        let stamp = formatter().string(from: date)
        return suffix == 1
            ? "squurl-\(stamp)-\(reason.rawValue).db"
            : "squurl-\(stamp)-\(reason.rawValue)-\(suffix).db"
    }

    static func list(in package: LibraryPackage) throws -> [Snapshot] {
        let files = FileManager.default
        guard files.fileExists(atPath: package.snapshotsURL.path) else { return [] }
        let formatter = formatter()
        return try files.contentsOfDirectory(
            at: package.snapshotsURL, includingPropertiesForKeys: nil
        )
        .compactMap { url -> Snapshot? in
            let parts = url.deletingPathExtension().lastPathComponent.split(separator: "-")
            guard url.pathExtension == "db", parts.count >= 4, parts[0] == "squurl",
                let date = formatter.date(from: "\(parts[1])-\(parts[2])"),
                let reason = Snapshot.Reason(rawValue: String(parts[3]))
            else { return nil }
            return Snapshot(url: url, date: date, reason: reason)
        }
        .sorted { $0.date > $1.date }
    }

    /// When the newest daily snapshot that `counts` was made, by its name; nil when there is none.
    /// One of a time still to come was made while the clock was ahead, and is passed over as a new
    /// one is due.
    static func newestDaily(
        in package: LibraryPackage, now: Date, counts: (Snapshot) -> Bool = { _ in true }
    ) throws -> Date? {
        try list(in: package).first {
            $0.reason == .daily && $0.date.timeIntervalSince(now) < dailyInterval && counts($0)
        }?.date
    }

    // MARK: Judging one

    enum Verdict {
        /// Whole, and this build can open it.
        case good
        /// Whole, but written by a newer Squurl.
        case newer
        /// Not a copy to go back to: cut short, damaged, or not a database file of its own.
        case broken
        /// It could not be read just now (its permissions, a drive that does not answer), which
        /// says nothing about it.
        case unreadable

        /// Whether it is a whole copy; nil when that is not known.
        var isWhole: Bool? {
            switch self {
            case .good, .newer: true
            case .broken: false
            case .unreadable: nil
            }
        }
    }

    /// Judges the file on its own, opened read-only and immutable (a URI filename, as
    /// `refuseNewerDatabase` reads), so nothing is written beside it.
    static func verdict(_ url: URL, work: CopyWork = CopyWork()) -> Verdict {
        let files = FileManager.default
        guard let kind = try? files.attributesOfItem(atPath: url.path)[.type] else {
            return .unreadable
        }
        guard kind as? FileAttributeType == .typeRegular,
            !files.fileExists(atPath: url.path + "-wal")
        else { return .broken }
        var configuration = Configuration()
        configuration.readonly = true
        configuration.label = "squurl.snapshot-check"
        configuration.registerSearchWords()
        do {
            let copy = try DatabaseQueue(
                path: url.absoluteString + "?immutable=1", configuration: configuration)
            let migrator = Schema.migrator()
            return try work.read(copy) { db in
                try LibraryStore.checkMigrationsCanBeRead(db)
                // A copy cut short has no tables, and passes `quick_check`.
                guard try !migrator.appliedIdentifiers(db).isEmpty,
                    try !LibraryStore.check(db).isUnreadable
                else { return .broken }
                return try migrator.hasBeenSuperseded(db) ? .newer : .good
            }
        } catch let error as DatabaseError
            where [.SQLITE_CORRUPT, .SQLITE_NOTADB].contains(error.resultCode)
        {
            return .broken
        } catch StoreError.integrityCheckFailed {
            return .broken
        } catch {
            return .unreadable
        }
    }

    // MARK: Pruning

    /// How long after the newest daily snapshot the next one is due.
    static let dailyInterval: TimeInterval = 24 * 3600
    static let dailyMillis = Int64(dailyInterval * 1000)

    /// How many premigration and how many prerestore snapshots are kept.
    static let keptPerSafetyReason = 3

    /// The daily snapshots to delete: keeps the newest per day for the 7 most recent days, then
    /// the newest per week for the 4 most recent weeks before those. Only a whole copy takes one
    /// of those places. A broken one (earlier versions could leave them), or one that cannot be
    /// read just now, takes none, and goes once newer copies have them all, when a whole one of
    /// its date would go too.
    static func expiredDaily(
        _ snapshots: [Snapshot], calendar: Calendar, whole: (Snapshot) -> Bool?
    ) -> [Snapshot] {
        let daily = snapshots.filter { $0.reason == .daily }.sorted { $0.date > $1.date }
        var keep: [Snapshot] = []
        var unfit = Set<URL>()
        var days = Set<DateComponents>()
        var weeks = Set<DateComponents>()
        for snapshot in daily {
            guard whole(snapshot) == true else {
                unfit.insert(snapshot.url)
                continue
            }
            let day = calendar.dateComponents([.year, .month, .day], from: snapshot.date)
            if days.contains(day) { continue }
            if days.count < 7 {
                days.insert(day)
                keep.append(snapshot)
                continue
            }
            let week = calendar.dateComponents(
                [.yearForWeekOfYear, .weekOfYear], from: snapshot.date)
            if weeks.contains(week) || weeks.count >= 4 { continue }
            weeks.insert(week)
            keep.append(snapshot)
        }
        let kept = Set(keep.map(\.url))
        let oldest = weeks.count == 4 ? keep.last?.date : nil
        return daily.filter { snapshot in
            guard unfit.contains(snapshot.url) else { return !kept.contains(snapshot.url) }
            return oldest.map { snapshot.date < $0 } ?? false
        }
    }

    /// The snapshots of a safety reason to delete: the newest few whole ones are kept, and as
    /// many raw ones (a damaged database's own files), so neither pushes the other out. One that
    /// cannot be read just now could be either, and stays. Manual ones are never deleted.
    static func expiredSafety(
        _ snapshots: [Snapshot], _ reason: Snapshot.Reason, now: Date, whole: (Snapshot) -> Bool?
    ) -> [Snapshot] {
        // One from days to come: the clock was ahead then, or is behind now. By its date the one just taken
        // would go before it, so it neither counts nor goes. There are never more than a few. (A second,
        // since the name of one can be a moment later.)
        let all = snapshots.filter { $0.reason == reason && $0.date <= now + 1 }
            .sorted { $0.date > $1.date }
        guard all.count > keptPerSafetyReason else { return [] }
        let groups = Dictionary(grouping: all, by: whole)
        return [true, false].flatMap { (groups[$0] ?? []).dropFirst(keptPerSafetyReason) }
    }

    /// Deletes the snapshots of a safety reason that are past keeping, of a library that is not
    /// open (an open one prunes with its daily snapshot). Best effort.
    static func pruneSafety(_ package: LibraryPackage, _ reason: Snapshot.Reason, now: Date) {
        let all = (try? list(in: package)) ?? []
        delete(expiredSafety(all, reason, now: now) { verdict($0.url).isWhole })
    }

    /// Deletes snapshots (and the WAL a raw one may carry). One that cannot be deleted (locked in
    /// Finder, say) stays and the rest still go. Returns how many stayed.
    @discardableResult
    static func delete(_ snapshots: [Snapshot]) -> Int {
        var left = 0
        for snapshot in snapshots {
            do { try FileManager.default.removeItem(at: snapshot.url) } catch {
                left += 1
                continue
            }
            unlink(snapshot.url.path + "-wal")
        }
        return left
    }
}

/// The copying a store does: one copy at a time, and none outlives the store.
final class CopyWork: Sendable {
    private struct State {
        var closed = false
        var reading: DatabaseQueue?
    }

    private let state = Mutex(State())
    /// Recursive, so that taking a copy may first ask whether one is due.
    private let turn = NSRecursiveLock()
    /// Test seam: run when a copy has been written and is about to be checked.
    let willCheck = Mutex<(@Sendable () -> Void)?>(nil)

    /// Runs `body` when no other copy is being made.
    func inTurn<T>(_ body: () throws -> T) throws -> T {
        turn.lock()
        defer { turn.unlock() }
        try checkOpen()
        return try body()
    }

    var isClosed: Bool { state.withLock { $0.closed } }

    func checkOpen() throws {
        if isClosed { throw CancellationError() }
    }

    /// Reads through a connection opened for this alone, and closes it. Throws
    /// `CancellationError` when `close()` cut it short.
    func read<T>(_ queue: DatabaseQueue, _ body: (Database) throws -> T) throws -> T {
        defer { try? queue.close() }
        state.withLock { $0.reading = queue }
        defer { state.withLock { $0.reading = nil } }
        try checkOpen()
        do { return try queue.inDatabase(body) } catch {
            try checkOpen()
            throw error
        }
    }

    /// Cuts short the copy being made, waits for it to clean up, and refuses any other.
    func close() {
        state.withLock { $0.closed = true }
        // An interrupt reaches only a statement that is running, so it is sent until the copy
        // has ended.
        while !turn.lock(before: Date(timeIntervalSinceNow: 0.01)) {
            state.withLock { $0.reading?.interrupt() }
        }
        turn.unlock()
    }
}

extension LibraryStore {
    /// Takes a snapshot now.
    @discardableResult
    public func snapshot(reason: Snapshot.Reason = .manual) throws -> Snapshot {
        try copies.inTurn {
            try Snapshots.take(package, reason: reason, now: clock(), work: copies)
        }
    }

    /// All snapshots, newest first.
    public func snapshots() throws -> [Snapshot] { try Snapshots.list(in: package) }

    /// How long after `now` a daily snapshot is due; nil when it is due already. Only a good one
    /// within 24 hours of `now`, on either side, puts the next one off, so neither a broken copy
    /// nor a clock set back stops them.
    public func untilDailySnapshot(at now: Date? = nil) throws -> TimeInterval? {
        let now = now ?? clock()
        return try copies.inTurn {
            let newest = try snapshots().first {
                $0.reason == .daily
                    && abs(now.timeIntervalSince($0.date)) < Snapshots.dailyInterval
                    && verdict($0) == .good
            }
            return newest.map { $0.date.timeIntervalSince(now) + Snapshots.dailyInterval }
        }
    }

    /// Whether a daily snapshot is due at `now` (`untilDailySnapshot`).
    public func dailySnapshotDue(at now: Date? = nil) throws -> Bool {
        try untilDailySnapshot(at: now) == nil
    }

    /// Takes a daily snapshot when one is due (`dailySnapshotDue`), then prunes, both only once the
    /// database was looked through (`isLookedThrough`): a copy of a damaged one could push out a
    /// good one. Prunes daily snapshots
    /// to 7 daily and 4 weekly, premigration and prerestore to the newest 3 each, manual never.
    /// Returns the new snapshot, if one was taken; throws `noRoomForCopy` before anything is
    /// written when the disk cannot take one. `leftInPlace` hears how many old ones could not be
    /// deleted.
    @discardableResult
    public func snapshotIfDue(
        at now: Date? = nil, calendar: Calendar = .current, leftInPlace: (Int) -> Void = { _ in }
    ) throws -> Snapshot? {
        let now = now ?? clock()
        guard isLookedThrough else { return nil }
        return try copies.inTurn {
            let isDue = try dailySnapshotDue(at: now)
            if isDue { try checkRoomForCopy() }
            let taken =
                isDue
                ? try Snapshots.take(package, reason: .daily, now: now, work: copies) : nil
            let whole = { [self] in verdict($0).isWhole }
            let all = try snapshots()
            let expired =
                Snapshots.expiredDaily(all, calendar: calendar, whole: whole)
                + [.premigration, .prerestore].flatMap {
                    Snapshots.expiredSafety(all, $0, now: now, whole: whole)
                }
            // A check that closing the library cut short says nothing about its copy.
            try copies.checkOpen()
            let left = Snapshots.delete(expired)
            if left > 0 { leftInPlace(left) }
            return taken
        }
    }

    /// `Snapshots.verdict`, remembered while the store is open when the copy is whole (the check
    /// reads the whole file).
    func verdict(_ snapshot: Snapshot) -> Snapshots.Verdict {
        let path = snapshot.url.path
        if let known = verdicts.withLock({ $0[path] }) { return known }
        let verdict = Snapshots.verdict(snapshot.url, work: copies)
        if verdict.isWhole == true { verdicts.withLock { $0[path] = verdict } }
        return verdict
    }

    /// When the last write to this store was committed (by this process, since it opened), or
    /// nil when nothing was written since.
    public var lastWriteAt: Date? { lastWrite.at }

    /// The snapshots of a library that need not be open, newest first.
    public static func snapshots(libraryAt url: URL) throws -> [Snapshot] {
        try Snapshots.list(in: LibraryPackage(root: url))
    }

    /// Whether a snapshot is a whole Squurl database this build can open. A raw copy of a damaged
    /// database (one that carries its WAL) is never offered, nor anything in the folder that is
    /// not a file of its own (a link, a folder).
    public static func snapshotPassesCheck(_ snapshot: Snapshot) -> Bool {
        Snapshots.verdict(snapshot.url) == .good
    }
}
