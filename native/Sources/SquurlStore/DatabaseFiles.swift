import Darwin
import Foundation
import GRDB

/// A database as files: the database itself and what SQLite keeps beside it.
enum DatabaseFiles {
    static let sidecars = ["-wal", "-shm", "-journal"]

    /// Removes a database and everything beside it, as far as it can.
    static func remove(_ url: URL) {
        for suffix in [""] + sidecars { unlink(url.path + suffix) }
    }

    /// Copies a database, and its WAL if it has one, to a place that has neither. The copy can be
    /// written and moved even when the source is locked in Finder (a copy takes the lock along).
    static func copy(_ source: URL, to target: URL) throws {
        for suffix in ["", "-wal"]
        where suffix.isEmpty || FileManager.default.fileExists(atPath: source.path + suffix) {
            try FileManager.default.copyItem(
                atPath: source.path + suffix, toPath: target.path + suffix)
            chflags(target.path + suffix, 0)
            try sync(URL(filePath: target.path + suffix))
        }
    }

    /// Puts a folder's entries on the disk. Best effort: not every volume can, and by then the
    /// change is made.
    static func syncFolder(_ url: URL) { try? sync(url) }

    /// Puts a file on the disk itself, so what is done next cannot outlive it when the power
    /// goes.
    static func sync(_ url: URL) throws {
        let file = open(url.path, O_RDONLY | O_CLOEXEC)
        guard file >= 0 else { throw failure() }
        defer { Darwin.close(file) }
        // F_FULLFSYNC asks the drive to flush too; plain fsync where it is unsupported.
        if fcntl(file, F_FULLFSYNC) != 0, fsync(file) != 0 { throw failure() }
    }

    /// Moves what a WAL holds into its database, so that the one file is whole. Best effort: when
    /// it fails, SQLite leaves the WAL as it is.
    static func foldWAL(into url: URL) {
        guard let queue = try? DatabaseQueue(path: url.path, configuration: .searchWords) else {
            return
        }
        _ = try? queue.writeWithoutTransaction { db in try db.checkpoint(.truncate) }
        try? queue.close()
    }

    /// When a database was last written, itself or its WAL (an empty one says nothing), in
    /// nanoseconds; nil when it is not there.
    static func lastWritten(_ url: URL) -> Int64? {
        ["", "-wal"].compactMap { suffix -> Int64? in
            var info = stat()
            guard stat(url.path + suffix, &info) == 0, suffix.isEmpty || info.st_size > 0 else {
                return nil
            }
            return Int64(info.st_mtimespec.tv_sec) * 1_000_000_000
                + Int64(info.st_mtimespec.tv_nsec)
        }.max()
    }

    static func setLastWritten(_ url: URL, _ date: Int64) throws {
        let time = timespec(
            tv_sec: Int(date / 1_000_000_000), tv_nsec: Int(date % 1_000_000_000))
        guard utimensat(AT_FDCWD, url.path, [time, time], 0) == 0 else { throw failure() }
    }

    /// Renames in one step, over whatever has the name.
    static func rename(_ source: URL, to target: URL) throws {
        guard Darwin.rename(source.path, target.path) == 0 else { throw failure() }
    }

    static func failure() -> POSIXError { POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
}
