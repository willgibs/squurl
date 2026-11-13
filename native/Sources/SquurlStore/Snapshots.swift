import Foundation
import GRDB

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

    static func take(
        pool: DatabasePool, package: LibraryPackage, reason: Snapshot.Reason, now: Date
    )
        throws -> Snapshot
    {
        try FileManager.default.createDirectory(
            at: package.snapshotsURL, withIntermediateDirectories: true)
        var url = package.snapshotsURL.appending(path: name(date: now, reason: reason))
        var suffix = 1
        while FileManager.default.fileExists(atPath: url.path) {
            suffix += 1
            url = package.snapshotsURL.appending(
                path: name(date: now, reason: reason, suffix: suffix))
        }
        // VACUUM INTO writes a compact, consistent copy without blocking readers.
        try pool.writeWithoutTransaction { db in
            try db.execute(sql: "VACUUM INTO ?", arguments: [url.path])
        }
        return Snapshot(url: url, date: now, reason: reason)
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

    /// The daily snapshots to delete: keeps the newest per day for the 7 most recent days, then
    /// the newest per week for the 4 most recent weeks before those.
    static func expired(_ snapshots: [Snapshot], calendar: Calendar) -> [Snapshot] {
        let daily = snapshots.filter { $0.reason == .daily }.sorted { $0.date > $1.date }
        var keep = Set<URL>()
        var days = Set<DateComponents>()
        var older: [Snapshot] = []
        for snapshot in daily {
            let day = calendar.dateComponents([.year, .month, .day], from: snapshot.date)
            if days.contains(day) { continue }
            if days.count < 7 {
                days.insert(day)
                keep.insert(snapshot.url)
            } else {
                older.append(snapshot)
            }
        }
        var weeks = Set<DateComponents>()
        for snapshot in older {
            let week = calendar.dateComponents(
                [.yearForWeekOfYear, .weekOfYear], from: snapshot.date)
            if weeks.contains(week) || weeks.count >= 4 { continue }
            weeks.insert(week)
            keep.insert(snapshot.url)
        }
        // Safety snapshots keep the newest few of each reason; manual ones are never pruned.
        let safety = [Snapshot.Reason.premigration, .prerestore].flatMap { reason in
            snapshots.filter { $0.reason == reason }.sorted { $0.date > $1.date }
                .dropFirst(keptPerSafetyReason)
        }
        return daily.filter { !keep.contains($0.url) } + safety
    }

    /// How many premigration and how many prerestore snapshots are kept.
    static let keptPerSafetyReason = 3

    /// Deletes expired snapshots (and the WAL a raw snapshot may carry).
    static func prune(_ package: LibraryPackage, calendar: Calendar) throws {
        for snapshot in expired(try list(in: package), calendar: calendar) {
            try FileManager.default.removeItem(at: snapshot.url)
            try? FileManager.default.removeItem(at: URL(filePath: snapshot.url.path + "-wal"))
        }
    }
}

extension LibraryStore {
    /// Takes a snapshot now.
    @discardableResult
    public func snapshot(reason: Snapshot.Reason = .manual) throws -> Snapshot {
        try Snapshots.take(pool: pool, package: package, reason: reason, now: clock())
    }

    /// All snapshots, newest first.
    public func snapshots() throws -> [Snapshot] { try Snapshots.list(in: package) }

    /// Takes today's daily snapshot if there is none yet, then prunes: daily snapshots to 7
    /// daily and 4 weekly, premigration and prerestore to the newest 3 each, manual never. Returns the new snapshot, if one was taken.
    @discardableResult
    public func snapshotIfDue(calendar: Calendar = .current) throws -> Snapshot? {
        let now = clock()
        let existing = try snapshots()
        let taken: Snapshot? =
            existing.contains { $0.reason == .daily && calendar.isDate($0.date, inSameDayAs: now) }
            ? nil : try snapshot(reason: .daily)
        try Snapshots.prune(package, calendar: calendar)
        return taken
    }

    /// Replaces a closed library's database with a snapshot. Throws `libraryLocked` while any
    /// store has the library open. The current database is first
    /// saved as a `prerestore` snapshot, so a restore can itself be undone. Open the library
    /// again afterwards.
    public static func restore(libraryAt url: URL, from snapshot: Snapshot, now: Date = Date())
        throws
    {
        let package = LibraryPackage(root: url)
        _ = try package.readManifest()
        let lock = try LibraryLock.acquire(package)
        defer { lock.release() }
        // The restored database gets a full check on its next open.
        try? FileManager.default.removeItem(at: package.cleanCloseURL)
        let files = FileManager.default
        guard files.fileExists(atPath: snapshot.url.path) else {
            throw StoreError.notFound(snapshot.url.lastPathComponent)
        }
        if files.fileExists(atPath: package.databaseURL.path) {
            do {
                let current = try DatabasePool(path: package.databaseURL.path)
                defer { try? current.close() }
                _ = try Snapshots.take(
                    pool: current, package: package, reason: .prerestore, now: now)
            } catch {
                // A damaged database cannot be vacuumed, and it is the usual reason to restore.
                // Keep its raw files instead so nothing is thrown away.
                let name = Snapshots.name(date: now, reason: .prerestore)
                let kept = package.snapshotsURL.appending(path: name)
                try files.createDirectory(
                    at: package.snapshotsURL, withIntermediateDirectories: true)
                for suffix in ["", "-wal"]
                where files.fileExists(atPath: package.databaseURL.path + suffix) {
                    let target = URL(filePath: kept.path + suffix)
                    try? files.removeItem(at: target)
                    try files.copyItem(
                        at: URL(filePath: package.databaseURL.path + suffix), to: target)
                }
            }
        }
        let staging = package.root.appending(path: "squurl.db.restoring")
        try? files.removeItem(at: staging)
        try? files.removeItem(at: URL(filePath: staging.path + "-wal"))
        try files.copyItem(at: snapshot.url, to: staging)
        // A raw snapshot (kept from a damaged database) may carry its WAL beside it.
        if files.fileExists(atPath: snapshot.url.path + "-wal") {
            try files.copyItem(
                at: URL(filePath: snapshot.url.path + "-wal"),
                to: URL(filePath: staging.path + "-wal"))
        }
        // The restored feed rewinds, so it gets a new epoch and old cursors expire.
        let queue = try DatabaseQueue(path: staging.path)
        try queue.write { db in try LibraryStore.renewFeedEpoch(db) }
        try queue.close()
        for suffix in ["-wal", "-shm"] {
            try? files.removeItem(at: URL(filePath: staging.path + suffix))
        }
        for suffix in ["-wal", "-shm"] {
            try? files.removeItem(at: URL(filePath: package.databaseURL.path + suffix))
        }
        if files.fileExists(atPath: package.databaseURL.path) {
            _ = try files.replaceItemAt(package.databaseURL, withItemAt: staging)
        } else {
            try files.moveItem(at: staging, to: package.databaseURL)
        }
        try Snapshots.prune(package, calendar: .current)
    }
}
