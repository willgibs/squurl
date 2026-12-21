import Foundation
import GRDB

extension LibraryPackage {
    /// The database a restore is preparing. Left by one cut short, it is worth nothing.
    var restoringURL: URL { root.appending(path: "squurl.db.restoring") }
    /// The database a restore has decided on: whole, on the disk, and only waiting to take the
    /// place of `squurl.db`.
    var restoredURL: URL { root.appending(path: "squurl.db.restored") }
}

extension LibraryStore {
    /// Replaces a closed library's database with a snapshot. Throws `libraryLocked` while any
    /// store has the library open. The current database is first
    /// saved as a `prerestore` snapshot, so a restore can itself be undone. Open the library
    /// again afterwards.
    ///
    /// Cut short at any step (a crash, the power, an error), it leaves the old library whole or
    /// the new one: the new database is prepared beside the old, and one rename, to
    /// `squurl.db.restored`, decides. Before it nothing of the old database has been touched;
    /// after it the next open finishes the rest (`finishRestore`).
    public static func restore(libraryAt url: URL, from snapshot: Snapshot, now: Date = Date())
        throws
    {
        try restore(libraryAt: url, from: snapshot, now: now, afterStep: {})
    }

    /// `afterStep` is a test seam, run after every change to the library's files.
    static func restore(
        libraryAt url: URL, from snapshot: Snapshot, now: Date, afterStep: () throws -> Void
    ) throws {
        let package = LibraryPackage(root: url)
        _ = try package.readManifest()
        let lock = try LibraryLock.acquire(package)
        defer { lock.release() }
        try finishRestore(package, afterStep: afterStep)
        let files = FileManager.default
        guard files.fileExists(atPath: snapshot.url.path) else {
            throw StoreError.notFound(snapshot.url.lastPathComponent)
        }
        // The restored database gets a full check on its next open.
        try? files.removeItem(at: package.cleanCloseURL)
        try afterStep()
        if files.fileExists(atPath: package.databaseURL.path) {
            do { _ = try Snapshots.take(package, reason: .prerestore, now: now) } catch {
                // A damaged database cannot be copied by SQLite, and it is the usual reason to
                // restore. Keep its raw files instead so nothing is thrown away.
                try Snapshots.keepRaw(package, now: now)
            }
            try afterStep()
        }

        let staging = package.restoringURL
        DatabaseFiles.remove(staging)
        defer { DatabaseFiles.remove(staging) }
        // A raw snapshot (kept from a damaged database) may carry its WAL beside it.
        try DatabaseFiles.copy(snapshot.url, to: staging)
        try afterStep()
        let queue = try DatabaseQueue(path: staging.path, configuration: .searchWords)
        do {
            // The restored feed rewinds, so it gets a new epoch and old cursors expire.
            try queue.write { db in try renewFeedEpoch(db) }
            // Everything in the one file, so one rename moves all of it.
            let mode = try queue.writeWithoutTransaction { db in
                try String.fetchOne(db, sql: "PRAGMA journal_mode = DELETE")
            }
            guard mode == "delete" else { throw StoreError.snapshotNotWhole }
            try queue.close()
        } catch {
            try? queue.close()
            throw error
        }
        try DatabaseFiles.sync(staging)
        try afterStep()
        try DatabaseFiles.rename(staging, to: package.restoredURL)
        DatabaseFiles.syncFolder(package.root)
        try afterStep()
        try finishRestore(package, afterStep: afterStep)
        let whole = { (snapshot: Snapshot) in Snapshots.verdict(snapshot.url) != .broken }
        Snapshots.delete(
            Snapshots.expiredSafety(
                (try? Snapshots.list(in: package)) ?? [], .prerestore, whole: whole))
    }

    /// Puts the database a restore decided on in place, if one is waiting. Safe to cut short and
    /// to run again: the waiting file goes last.
    static func finishRestore(_ package: LibraryPackage, afterStep: () throws -> Void = {}) throws {
        guard FileManager.default.fileExists(atPath: package.restoredURL.path) else { return }
        // First what belongs to the old database: SQLite would replay an old WAL into the new one.
        for suffix in DatabaseFiles.sidecars {
            guard unlink(package.databaseURL.path + suffix) == 0 || errno == ENOENT else {
                throw DatabaseFiles.failure()
            }
            try afterStep()
        }
        try DatabaseFiles.rename(package.restoredURL, to: package.databaseURL)
        DatabaseFiles.syncFolder(package.root)
        try afterStep()
    }
}
