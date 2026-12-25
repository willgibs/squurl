import Foundation
import GRDB

/// How the daily copies are doing.
public struct BackupRecord: Hashable, Sendable {
    public enum Reason: String, Codable, Hashable, Sendable {
        /// The disk has not enough room for one.
        case noRoom = "no_room"
        /// The folder they go to cannot be written to.
        case noAccess = "no_access"
        case failed
    }

    /// Copies that failed one after another, with none that worked in between.
    public struct Failure: Codable, Hashable, Sendable {
        /// The first of them and the latest, in milliseconds since 1970.
        public var since: Int64
        public var latest: Int64
        /// For how long they have failed, in milliseconds: the time from each to the next, but a
        /// day at most. Where more lies between two, the Mac was off or the library closed, and
        /// none was tried.
        public var lasted: Int64
        /// Why the latest one did.
        public var reason: Reason
        /// With `noRoom`: how much has to be free for one.
        public var bytesNeeded: Int64?
    }

    /// When the newest daily copy was made; nil when there is none. As the library opens its name
    /// is taken at its word; from the first look on, only a copy that is whole counts.
    public var lastAt: Date?
    /// Set while copies fail, once one has since the library was opened.
    public var failure: Failure?
    /// What the library remembers of the last time it was open. It says nothing of today until a
    /// copy fails again: the disk may have room by now, or the library may be a restored one,
    /// which remembers what was so when it was copied.
    var remembered: Failure?
}

extension BackupRecord.Reason {
    init(_ error: any Error) {
        let database = (error as? DatabaseError)?.resultCode
        let posix = (error as? POSIXError)?.code
        let cocoa = (error as? CocoaError)?.code
        if case .noRoomForCopy? = error as? StoreError {
            self = .noRoom
        } else if database == .SQLITE_FULL || cocoa == .fileWriteOutOfSpace
            || [.ENOSPC, .EDQUOT].contains(posix)
        {
            self = .noRoom
        } else if [.SQLITE_CANTOPEN, .SQLITE_READONLY, .SQLITE_PERM].contains(database)
            || [.fileReadNoPermission, .fileWriteNoPermission, .fileWriteVolumeReadOnly]
                .contains(cocoa)
            || [.EACCES, .EPERM, .EROFS].contains(posix)
        {
            self = .noAccess
        } else {
            self = .failed
        }
    }
}

extension BackupRecord.Failure {
    /// The row of `settings` it is kept in, as JSON, while copies fail.
    private static let key = "backup.failing"

    /// The failure the library remembers. A line that cannot be read, or whose times are none, is
    /// passed over: it must not keep the library from opening.
    static func remembered(_ db: Database) -> Self? {
        guard
            let text = try? String.fetchOne(
                db, sql: "SELECT value FROM settings WHERE key = ? AND typeof(value) = 'text'",
                arguments: [key]),
            let failure = try? JSONDecoder().decode(Self.self, from: Data(text.utf8)),
            // To the end of the year 9999.
            [failure.since, failure.latest, failure.lasted]
                .allSatisfy({ (0..<253_402_300_800_000).contains($0) })
        else { return nil }
        return failure
    }

    /// Bookkeeping, not a synced change: written directly with rev 0.
    static func remember(_ failure: Self?, _ db: Database) throws {
        guard let failure else {
            try db.execute(sql: "DELETE FROM settings WHERE key = ?", arguments: [key])
            return
        }
        try db.execute(
            sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
            arguments: [key, String(decoding: try JSONEncoder().encode(failure), as: UTF8.self)])
    }
}

extension LibraryStore {
    /// How the daily copies are doing.
    public var backupRecord: BackupRecord { backup.withLock { $0 } }

    /// Notes that the newest daily copy is good: whatever failed before is over.
    public func noteBackup(at now: Date) {
        note(at: now) { record in
            record.failure = nil
            record.remembered = nil
        }
    }

    /// Notes that a daily copy failed at `now`.
    public func noteBackup(failed error: any Error, at now: Date) {
        let needed = try? bytesForCopy()
        let reason = reason(for: error, needed: needed)
        note(at: now) { record in
            // What the library remembers is over when a copy was made since.
            let copied = record.lastAt?.millis ?? 0
            let before =
                record.failure ?? record.remembered.flatMap { $0.latest > copied ? $0 : nil }
            // Never a time still to come, also when the clock was ahead and is right again.
            let gap = before.map { now.millis - $0.latest } ?? 0
            record.failure = BackupRecord.Failure(
                since: min(before?.since ?? now.millis, now.millis), latest: now.millis,
                lasted: (before?.lasted ?? 0) + min(max(gap, 0), Snapshots.dailyMillis),
                reason: reason, bytesNeeded: reason == .noRoom ? needed : nil)
            record.remembered = record.failure
        }
    }

    /// Changes the record, and what the library remembers with it. A disk that is full takes no
    /// note, nor does a library that is busy: the record stands for as long as it is open, and the
    /// next copy that fails is noted again. Closing the library waits for it.
    private func note(at now: Date, _ change: (inout BackupRecord) -> Void) {
        try? copies.inTurn {
            let newest = Result {
                let date = try newestGoodDaily(at: now)
                // A check that closing the library cut short says nothing about its copy.
                try copies.checkOpen()
                return date
            }
            let (before, after) = backup.withLock { record in
                let before = record.remembered
                // A folder that cannot be read says nothing about what is in it.
                if case .success(let date) = newest { record.lastAt = date }
                change(&record)
                return (before, record.remembered)
            }
            guard before != after else { return }
            try pool.write { db in try BackupRecord.Failure.remember(after, db) }
        }
    }

    /// When the newest daily copy that is whole was made. Throws when that cannot be told: the
    /// library's disk is gone, and its copies with it, or their folder cannot be read.
    private func newestGoodDaily(at now: Date) throws -> Date? {
        guard FileManager.default.fileExists(atPath: package.databaseURL.path) else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try Snapshots.newestDaily(in: package, now: now) { verdict($0).isWhole == true }
    }

    /// Why a copy failed. Of a file it could not make SQLite says only that, whatever the reason,
    /// and a full disk can show at any step: so the folder and the disk are asked as well. A folder
    /// that is not there, as when the library's disk was taken out, is not one closed to Squurl.
    private func reason(for error: any Error, needed: Int64?) -> BackupRecord.Reason {
        let said = BackupRecord.Reason(error)
        let folder = package.snapshotsURL.path
        let couldNotOpen = (error as? DatabaseError)?.resultCode == .SQLITE_CANTOPEN
        let isClosedToUs =
            access(folder, F_OK) == 0
            && !(couldNotOpen && access(folder, R_OK | W_OK | X_OK) == 0)
        if said == .noRoom || said == .noAccess && isClosedToUs { return said }
        if let free = room().free, let needed, free < needed { return .noRoom }
        return .failed
    }

    /// Throws `noRoomForCopy` when the disk cannot take a copy of the database: trying would fill
    /// it to the last byte first. What the Mac would clear away counts as room: that number is no
    /// promise, but a copy that runs out is removed again, and one that is not tried is none. Where
    /// the room cannot be told, the copy is tried; a volume that does not say can answer 0 as well,
    /// and on one that is full to the last byte there is nothing left to fill.
    func checkRoomForCopy() throws {
        let needed = try bytesForCopy()
        let room = room()
        let most = max(room.free ?? 0, room.withCleared ?? 0)
        if most > 0, most < needed { throw StoreError.noRoomForCopy(needed) }
    }

    /// What has to be free for a copy of the database: the pages in use, which are what a copy
    /// holds, and a tenth more, since the library is written to meanwhile.
    private func bytesForCopy() throws -> Int64 {
        let used = try pool.read { db in
            try Int64.fetchOne(
                db,
                sql: """
                    SELECT (page_count - freelist_count) * page_size
                    FROM pragma_page_count, pragma_freelist_count, pragma_page_size
                    """) ?? 0
        }
        return used + used / 10
    }

    private func room() -> Room { givenRoom.withLock { $0 } ?? Room(at: package.root) }

    /// The room on a volume, as far as it says.
    struct Room: Sendable {
        var free: Int64?
        /// With what the Mac would clear away for something a person needs.
        var withCleared: Int64?
        /// All the volume can hold: 0 on one that says nothing of its room.
        var total: Int64?
    }
}

extension LibraryStore.Room {
    init(at url: URL) {
        // A new URL each time: one that was asked before goes on giving its first answer.
        let values = try? URL(filePath: url.path(percentEncoded: false)).resourceValues(forKeys: [
            .volumeAvailableCapacityKey, .volumeAvailableCapacityForImportantUsageKey,
            .volumeTotalCapacityKey,
        ])
        self.init(
            free: values?.volumeAvailableCapacity.map(Int64.init),
            withCleared: values?.volumeAvailableCapacityForImportantUsage,
            total: values?.volumeTotalCapacity.map(Int64.init))
    }
}

extension LibraryStore {
    /// Below this a volume takes next to no writes, whatever it says is free: a library on one of
    /// 24 MB no longer opened at 1.1 MB.
    static let nextToNoRoom: Int64 = 16 << 20

    /// Whether a library at `url` did not open, or could not be made, for want of room on its
    /// disk. Some errors say so. SQLite's failure to make a file or to write says it only when the
    /// disk is asked as well, and only then is it asked: macOS takes its time over the answer.
    public static func diskIsFull(after error: any Error, at url: URL) -> Bool {
        diskIsFull(after: error, room: room(around: url))
    }

    private static func room(around url: URL) -> Room {
        // A library that could not be made is not there: its folder's volume.
        var place = url
        while place.pathComponents.count > 1,
            !FileManager.default.fileExists(atPath: place.path(percentEncoded: false))
        {
            place.deleteLastPathComponent()
        }
        return Room(at: place)
    }

    static func diskIsFull(after error: any Error, room: @autoclosure () -> Room) -> Bool {
        if BackupRecord.Reason(error) == .noRoom { return true }
        if let code = (error as? DatabaseError)?.resultCode {
            guard [.SQLITE_IOERR, .SQLITE_CANTOPEN].contains(code) else { return false }
            let room = room()
            guard let free = room.free, let total = room.total else { return false }
            return total > 0 && free < nextToNoRoom
        }
        let underlying = (error as NSError).userInfo[NSUnderlyingErrorKey] as? any Error
        return underlying.map { diskIsFull(after: $0, room: room()) } ?? false
    }
}
