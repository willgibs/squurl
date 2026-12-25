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
    /// `squurl.db.restored`, decides. Before it the old database has lost nothing; after it the
    /// next open finishes the rest (`finishRestore`).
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
        // A snapshot does not say in itself whose it is, and a library that was copied has snapshots of
        // the same dates in both. So it goes back into the one in whose folder it lies, whoever asks.
        guard let its = LibraryPackage.real(snapshot.url.deletingLastPathComponent()),
            its == LibraryPackage.real(package.snapshotsURL)
        else { throw StoreError.invalid("the snapshot is of another library") }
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
            let copied = (try? Snapshots.take(package, reason: .prerestore, now: now)) != nil
            // A damaged database cannot be copied by SQLite, and it is the usual reason to
            // restore. Keep its raw files instead so nothing is thrown away.
            if !copied { try Snapshots.keepRaw(package, now: now) }
            try afterStep()
            if copied {
                // `finishRestore` leaves the database without its WAL for a moment, and an older
                // Squurl would open it as it stands. A damaged one is left alone.
                DatabaseFiles.foldWAL(into: package.databaseURL)
                try afterStep()
            }
        }

        let staging = package.restoringURL
        DatabaseFiles.remove(staging)
        defer { DatabaseFiles.remove(staging) }
        // A raw snapshot (kept from a damaged database) may carry its WAL beside it.
        try DatabaseFiles.copy(snapshot.url, to: staging)
        try afterStep()
        let queue = try DatabaseQueue(path: staging.path, configuration: .searchWords)
        do {
            let ids = try queue.inDatabase(mendIDs)
            // The restored feed rewinds, so it gets a new epoch and old cursors expire.
            try queue.write { db in
                var mended = try mendValues(db, now: now)
                mended.read += ids
                if !mended.isNothing {
                    mended.kept = snapshot.url.lastPathComponent
                    try note(mended, db)
                }
                try renewFeedEpoch(db)
                try makePicturesReadyAgain(db)
                // A copy made during an add holds the notes of files that were saved right after.
                if try db.tableExists("incoming") { try db.execute(sql: "DELETE FROM incoming") }
            }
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
        try putInPlace(staging, package, afterStep: afterStep)
        Snapshots.pruneSafety(package, .prerestore, now: now)
    }

    /// Lets a database that lies ready beside the library's take its place. One rename decides, and
    /// from then on the next open finishes what is cut short.
    static func putInPlace(
        _ staging: URL, _ package: LibraryPackage, afterStep: () throws -> Void = {}
    ) throws {
        // Never older than what it replaces, even when the clock was ahead as that was written
        // (`finishRestore` compares them).
        if let written = DatabaseFiles.lastWritten(package.databaseURL),
            let prepared = DatabaseFiles.lastWritten(staging), prepared < written
        {
            try DatabaseFiles.setLastWritten(staging, written)
        }
        try DatabaseFiles.sync(staging)
        try afterStep()
        try DatabaseFiles.rename(staging, to: package.restoredURL)
        DatabaseFiles.syncFolder(package.root)
        try afterStep()
        try finishRestore(package, afterStep: afterStep)
    }

    /// Whether the database a restore decided on still has to take the place of `squurl.db`.
    static func isRestoreWaiting(_ package: LibraryPackage) -> Bool {
        guard let decided = DatabaseFiles.lastWritten(package.restoredURL) else { return false }
        return DatabaseFiles.lastWritten(package.databaseURL).map { $0 <= decided } ?? true
    }

    /// Puts the database a restore decided on in place, if one is waiting. Safe to cut short and
    /// to run again: the waiting file goes last.
    ///
    /// A version of Squurl from before this file knows nothing of it. Used after a restore was
    /// cut short, it opens `squurl.db` or restores over it, and what a person saves there is
    /// newer than the decision, which then no longer stands.
    static func finishRestore(_ package: LibraryPackage, afterStep: () throws -> Void = {}) throws {
        guard isRestoreWaiting(package) else {
            if DatabaseFiles.lastWritten(package.restoredURL) != nil {
                DatabaseFiles.remove(package.restoredURL)
            }
            return
        }
        // First what belongs to the old database: SQLite would replay an old WAL into the new one.
        for suffix in DatabaseFiles.sidecars {
            guard unlink(package.databaseURL.path + suffix) == 0 || errno == ENOENT else {
                throw DatabaseFiles.failure()
            }
            try afterStep()
        }
        // On the disk before the rename, so the power cannot take only the first of the two back.
        DatabaseFiles.syncFolder(package.root)
        try DatabaseFiles.rename(package.restoredURL, to: package.databaseURL)
        // It was the old one that a look found damaged.
        unlink(package.damagedURL.path)
        DatabaseFiles.syncFolder(package.root)
        try afterStep()
    }
}
