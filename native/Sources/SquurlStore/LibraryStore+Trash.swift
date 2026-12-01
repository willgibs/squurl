import Foundation
import GRDB
import SquurlModels

/// What a deletion forever did.
public struct DeletionOutcome: Hashable, Sendable {
    public var deleted: Int
    /// Ids that exist but are not in the trash: left alone.
    public var notInTrash: [ItemID]
    public var missing: [ItemID]
    /// The activity recording it (it cannot be undone); nil when nothing was deleted.
    public var activity: ActivityID?
}

/// What one pass of the thirty-day rules removed.
public struct ExpiryOutcome: Hashable, Sendable {
    /// Items deleted forever after their time in the trash.
    public var deleted: Int
    /// Activities removed from the log.
    public var activitiesRemoved: Int
    /// Files still waiting to be removed after this pass.
    public var pendingRemovals: Int
}

extension LibraryStore {
    static let dayMillis: Int64 = 86_400_000
    /// Days in the trash before an item is deleted forever (the contract's
    /// TRASH_DAYS_BEFORE_DELETION). Fixed: there is no setting.
    public static let trashDays = API.Limits.trashDaysBeforeDeletion
    /// Days an activity, and a deletion's marker in the change feed, are kept.
    public static let activityKeepDays = API.Limits.activityKeepDays

    // MARK: Deleting forever

    /// Deletes forever the items among `ids` that are in the trash, with everything that hangs
    /// off them and their files in the library. Other ids are reported and left alone.
    public func deleteForever(_ ids: [ItemID], context: MutationContext? = nil) async throws
        -> DeletionOutcome
    {
        let wanted = ids.map(\.rawValue)
        let body = deletion(kind: "items.deleteForever", context) { db in
            var trashed: [String] = []
            var notInTrash: [ItemID] = []
            var missing: [ItemID] = []
            var seen = Set<String>()
            for id in wanted where seen.insert(id).inserted {
                let state = try Row.fetchOne(
                    db, sql: "SELECT trashed_at FROM items WHERE id = ?", arguments: [id])
                if let state {
                    if (state["trashed_at"] as Int64?) != nil {
                        trashed.append(id)
                    } else {
                        notInTrash.append(ItemID(unchecked: id))
                    }
                } else {
                    missing.append(ItemID(unchecked: id))
                }
            }
            return (trashed, notInTrash, missing)
        }
        let outcome = try await pool.write(body)
        if outcome.activity != nil { retryPendingRemovals() }
        return outcome
    }

    /// Deletes forever everything in the trash, in one activity.
    public func emptyTrash(context: MutationContext? = nil) async throws -> DeletionOutcome {
        let body = deletion(kind: "items.emptyTrash", context) { db in
            let ids = try String.fetchAll(
                db, sql: "SELECT id FROM items WHERE trashed_at IS NOT NULL ORDER BY id")
            return (ids, [], [])
        }
        let outcome = try await pool.write(body)
        if outcome.activity != nil { retryPendingRemovals() }
        return outcome
    }

    /// Runs the thirty-day rules: deletes forever what has been in the trash that long (as the
    /// app's client, command `trash.expire`), removes older activity (and any undo of a removed
    /// one, which could no longer be redone) and older deletion markers from the change feed,
    /// then retries files that could not be removed before. Called when the library opens and
    /// once a day while it is open. Synchronous, like the daily snapshot, so `open` can run it.
    @discardableResult
    public func expire() throws -> ExpiryOutcome {
        let now = clock().millis
        let trashCutoff = now - Int64(Self.trashDays) * Self.dayMillis
        let body = deletion(kind: "trash.expire", MutationContext(client: appClientID)) { db in
            let ids = try String.fetchAll(
                db, sql: "SELECT id FROM items WHERE trashed_at <= ? ORDER BY id",
                arguments: [trashCutoff])
            return (ids, [], [])
        }
        let deleted = try pool.write(body).deleted
        let activityCutoff = now - Int64(Self.activityKeepDays) * Self.dayMillis
        let removed = try pool.write { db in try Self.pruneActivity(db, before: activityCutoff) }
        let pending = retryPendingRemovals()
        return ExpiryOutcome(
            deleted: deleted, activitiesRemoved: removed, pendingRemovals: pending)
    }

    /// Removes activity older than `cutoff`, every undo of a removed activity, and the feed's
    /// deletion markers recorded by removed deletions. Returns how many activities went.
    static func pruneActivity(_ db: Database, before cutoff: Int64) throws -> Int {
        // The markers first: once the deletion's activity is gone they cannot be told apart.
        let floor = try Int64.fetchOne(
            db,
            sql: """
                SELECT MAX(c.seq) FROM changes c JOIN activity a ON a.id = c.activity_id
                WHERE a.cannot_undo = 'deleted_forever' AND a.at < ? AND c.op = 'delete'
                """, arguments: [cutoff])
        if let floor {
            try db.execute(
                sql: """
                    DELETE FROM changes WHERE op = 'delete' AND activity_id IN
                        (SELECT id FROM activity WHERE cannot_undo = 'deleted_forever' AND at < ?)
                    """, arguments: [cutoff])
            try db.execute(
                sql: """
                    INSERT INTO settings (key, value, rev) VALUES ('feed.floor', ?, 0)
                    ON CONFLICT(key) DO UPDATE SET
                        value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))
                    """, arguments: [floor])
        }
        try db.execute(sql: "DELETE FROM activity WHERE at < ?", arguments: [cutoff])
        var removed = db.changesCount
        while true {
            try db.execute(
                sql: """
                    DELETE FROM activity
                    WHERE undoes IS NOT NULL AND undoes NOT IN (SELECT id FROM activity)
                    """)
            if db.changesCount == 0 { break }
            removed += db.changesCount
        }
        return removed
    }

    /// The newest deletion marker removed from the change feed (0 if none): a cursor before it
    /// has missed a deletion.
    static func feedFloor(_ db: Database) throws -> Int64 {
        try String.fetchOne(db, sql: "SELECT value FROM settings WHERE key = 'feed.floor'")
            .flatMap { Int64($0) } ?? 0
    }

    /// One deletion's transaction: `choose` picks the trashed ids to delete (and the ids it
    /// leaves alone). Rows go in this transaction, with their files' paths remembered in
    /// `pending_removals`; the caller removes the files once it has committed.
    private func deletion(
        kind: String, _ context: MutationContext?,
        _ choose: @escaping @Sendable (Database) throws -> ([String], [ItemID], [ItemID])
    ) -> @Sendable (Database) throws -> DeletionOutcome {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        return { db in
            let (ids, notInTrash, missing) = try choose(db)
            var tx = WriteTx(
                db: db, activityID: .generate(at: now), client: context.client, now: now.millis)
            for id in ids {
                let path = try String.fetchOne(
                    db, sql: "SELECT original_path FROM items WHERE id = ?", arguments: [id])
                try tx.delete("items", key: ["id": .text(id)])
                var paths = [Self.derivedFolder(of: id)]
                if let path, !path.isEmpty { paths.append(path) }
                for path in paths {
                    try db.execute(
                        sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, ?)",
                        arguments: [path, now.millis])
                }
            }
            guard !tx.isEmpty else {
                return DeletionOutcome(
                    deleted: 0, notInTrash: notInTrash, missing: missing, activity: nil)
            }
            try Self.markEarlierActivity(db, deletion: tx.activityID)
            try Self.recordActivity(
                db, tx: tx, kind: kind, context: context, undoes: nil, deletedForever: ids.count)
            return DeletionOutcome(
                deleted: ids.count, notInTrash: notInTrash, missing: missing,
                activity: tx.activityID)
        }
    }

    /// Every earlier activity that changed a row this deletion removed can no longer be undone:
    /// it is marked, and its journal (which may hold the item's title, address or file name)
    /// is emptied. The removed rows' earlier entries leave the change feed; the deletion's own
    /// entries stay as the markers.
    static func markEarlierActivity(_ db: Database, deletion: ActivityID) throws {
        guard
            let first = try Int64.fetchOne(
                db, sql: "SELECT MIN(seq) FROM changes WHERE activity_id = ?",
                arguments: [deletion.rawValue])
        else { return }
        try db.execute(
            sql: """
                CREATE TEMP TABLE IF NOT EXISTS deleted_rows (
                    entity TEXT NOT NULL, entity_id TEXT NOT NULL,
                    PRIMARY KEY (entity, entity_id)) WITHOUT ROWID;
                DELETE FROM deleted_rows;
                """)
        try db.execute(
            sql: """
                INSERT OR IGNORE INTO deleted_rows
                SELECT entity, entity_id FROM changes WHERE activity_id = ? AND op = 'delete'
                """, arguments: [deletion.rawValue])
        try db.execute(
            sql: """
                UPDATE activity SET cannot_undo = 'needs_deleted_item', forward = '[]',
                    inverse = '[]', summary = NULL
                WHERE cannot_undo IS NULL AND id IN (
                    SELECT c.activity_id FROM changes c
                    JOIN deleted_rows d ON d.entity = c.entity AND d.entity_id = c.entity_id
                    WHERE c.seq < ?)
                """, arguments: [first])
        // A tag or membership the item lost before the deletion is not among its rows, but the
        // activities that added and removed it still name the item: one pass over the journals.
        let items = Set(
            try String.fetchAll(
                db, sql: "SELECT entity_id FROM deleted_rows WHERE entity = 'items'"))
        var naming: [String] = []
        let rows = try Row.fetchCursor(
            db,
            sql: "SELECT id, forward || inverse AS journal FROM activity WHERE cannot_undo IS NULL")
        while let row = try rows.next() {
            if Self.namesAny(of: items, row["journal"] as String? ?? "") {
                naming.append(row["id"])
            }
        }
        for id in naming {
            try db.execute(
                sql: """
                    UPDATE activity SET cannot_undo = 'needs_deleted_item', forward = '[]',
                        inverse = '[]', summary = NULL WHERE id = ?
                    """, arguments: [id])
        }
        try db.execute(
            sql: """
                DELETE FROM changes WHERE seq < ? AND (entity, entity_id) IN
                    (SELECT entity, entity_id FROM deleted_rows)
                """, arguments: [first])
        try db.execute(sql: "DELETE FROM deleted_rows")
    }

    /// Whether `journal` holds one of `ids` (item ids: `itm_` and 26 characters).
    static func namesAny(of ids: Set<String>, _ journal: String) -> Bool {
        guard !ids.isEmpty else { return false }
        var rest = journal[...]
        while let found = rest.range(of: "itm_") {
            let end = rest.index(found.lowerBound, offsetBy: 30, limitedBy: rest.endIndex)
            if let end, ids.contains(String(rest[found.lowerBound..<end])) { return true }
            rest = rest[found.upperBound...]
        }
        return false
    }

    /// Where ingest keeps an item's derived files (SquurlIngest's `DerivedLayout`).
    static func derivedFolder(of id: String) -> String {
        "derived/\(id.suffix(2))/\(id)"
    }

    // MARK: Files

    /// Tries to remove every file still waiting for it. A file already gone counts as removed;
    /// one that cannot be removed (in use, no permission) stays for the next try. A path that
    /// leads outside the library is never touched and is forgotten. Returns how many wait on.
    /// Errors are swallowed: a deletion has already committed, and the paths stay for the
    /// next try.
    @discardableResult
    public func retryPendingRemovals() -> Int {
        do {
            let paths = try pool.read { db in
                try String.fetchAll(db, sql: "SELECT path FROM pending_removals ORDER BY path")
            }
            guard !paths.isEmpty else { return 0 }
            let done = paths.filter { Self.removeInsideLibrary($0, package) }
            return try pool.write { db in
                for path in done {
                    try db.execute(
                        sql: "DELETE FROM pending_removals WHERE path = ?", arguments: [path])
                }
                return try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") ?? 0
            }
        } catch {
            return -1
        }
    }

    /// Removes one library-relative path. True when it is gone (or must be forgotten because it
    /// leads outside the library); false when it is still there and worth another try. The
    /// folder holding it is resolved and must lie inside the library; the last component is
    /// removed as it is, so a link there is removed and never followed.
    static func removeInsideLibrary(_ relative: String, _ package: LibraryPackage) -> Bool {
        let parts = relative.split(separator: "/", omittingEmptySubsequences: true)
        guard !relative.hasPrefix("/"), !parts.isEmpty,
            !parts.contains(where: { $0 == ".." || $0 == "." })
        else { return true }
        let url = package.url(forRelativePath: relative)
        let root = package.root.resolvingSymlinksInPath().path + "/"
        let folder = url.deletingLastPathComponent().resolvingSymlinksInPath().path + "/"
        guard folder.hasPrefix(root) else { return true }
        let target = URL(fileURLWithPath: folder).appending(path: String(parts.last!))
        var status = stat()
        guard lstat(target.path, &status) == 0 else { return errno == ENOENT }
        do {
            try FileManager.default.removeItem(at: target)
            return true
        } catch {
            return lstat(target.path, &status) != 0 && errno == ENOENT
        }
    }
}
