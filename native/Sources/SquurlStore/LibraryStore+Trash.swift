import Foundation
import GRDB
import OSLog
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
    /// app's client, command `trash.expire`, in a batch of its own), removes activity that is
    /// itself older (a younger undo of it stays) and older deletion markers from the change feed,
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

    /// Removes activity older than `cutoff` (and nothing younger) and the feed's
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
        // Only what is itself older goes: a younger undo of a removed activity stays, its
        // `undoes` naming an activity no longer kept (undoing it is NOT_FOUND).
        try db.execute(sql: "DELETE FROM activity WHERE at < ?", arguments: [cutoff])
        return db.changesCount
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

    /// What a queued path may name: an item's own original, or its derived folder.
    enum OwnFile: Equatable {
        case original(id: String)
        case derived(id: String)

        var id: String {
            switch self {
            case .original(let id), .derived(let id): id
            }
        }
    }

    /// Reads a library-relative path as one of the two shapes that may be removed:
    /// `originals/NNNN/NN/<name>` with `<name>` ending `--<item id>` before its extension, or
    /// `derived/<last two characters of the id>/<item id>`. Anything else is nil.
    static func ownFile(_ relative: String) -> OwnFile? {
        let parts = relative.split(separator: "/", omittingEmptySubsequences: false)
        func digits(_ part: Substring, _ count: Int) -> Bool {
            part.utf8.count == count && part.utf8.allSatisfy { (48...57).contains($0) }
        }
        if parts.count == 4, parts[0] == "originals", digits(parts[1], 4), digits(parts[2], 2) {
            let name = parts[3]
            guard let mark = name.range(of: "--itm_", options: .backwards) else { return nil }
            let start = name.index(mark.lowerBound, offsetBy: 2)
            guard let end = name.index(start, offsetBy: 30, limitedBy: name.endIndex),
                ItemID(String(name[start..<end])) != nil
            else { return nil }
            let rest = name[end...]
            guard rest.isEmpty || (rest.hasPrefix(".") && rest.count > 1) else { return nil }
            return .original(id: String(name[start..<end]))
        }
        if parts.count == 3, parts[0] == "derived", ItemID(String(parts[2])) != nil,
            parts[1] == parts[2].suffix(2)
        {
            return .derived(id: String(parts[2]))
        }
        return nil
    }

    /// Tries to remove every file still waiting for it. A file already gone counts as removed;
    /// one that cannot be removed (in use, no permission) stays for the next try. A path that
    /// leads outside the library is never touched and is forgotten. So is a path that is not an
    /// item's own file, or whose item still exists: left on the disk, counted in one log line.
    /// Returns how many wait on. Errors are swallowed: a deletion has already committed, and the
    /// paths stay for the next try; where the database cannot be read nothing is removed.
    @discardableResult
    public func retryPendingRemovals() -> Int {
        retryPendingRemovals(log: { Self.log.notice("\($0, privacy: .public)") })
    }

    @discardableResult
    func retryPendingRemovals(log: @Sendable (String) -> Void) -> Int {
        do {
            let paths = try pool.read { db in
                try String.fetchAll(db, sql: "SELECT path FROM pending_removals ORDER BY path")
            }
            guard !paths.isEmpty else { return 0 }
            var done: [String] = []
            var refused = 0
            for path in paths {
                let own = Self.ownFile(path)
                let living =
                    try own.map { own in
                        try pool.read { db in
                            try Bool.fetchOne(
                                db,
                                sql:
                                    "SELECT EXISTS (SELECT 1 FROM items WHERE id = ? OR original_path = ?)",
                                arguments: [own.id, path]) ?? true
                        }
                    } ?? true
                guard let own, !living else {
                    refused += 1
                    done.append(path)
                    continue
                }
                switch Self.removeInsideLibrary(path, package, accepts: own) {
                case .gone: done.append(path)
                case .refused:
                    refused += 1
                    done.append(path)
                case .waits: break
                }
            }
            if refused > 0 {
                log("Left \(refused) queued paths in place: not an item's own files.")
            }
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

    static let log = Logger(subsystem: "com.squurl.app", category: "store")

    enum FileRemoval { case gone, waits, refused }

    /// Removes one library-relative path. `.gone` when it is gone (or must be forgotten because
    /// it leads outside the library); `.waits` when it is still there and worth another try;
    /// `.refused` when what sits there is not of the kind `accepts` names (an original is a file
    /// or a link, a derived folder is a folder), which is left alone. The folder holding it is
    /// resolved and must lie inside the library; the last component is removed as it is, so a
    /// link there is removed and never followed.
    static func removeInsideLibrary(
        _ relative: String, _ package: LibraryPackage, accepts: OwnFile
    ) -> FileRemoval {
        let parts = relative.split(separator: "/", omittingEmptySubsequences: true)
        guard !relative.hasPrefix("/"), !parts.isEmpty,
            !parts.contains(where: { $0 == ".." || $0 == "." })
        else { return .gone }
        let url = package.url(forRelativePath: relative)
        let root = package.root.resolvingSymlinksInPath().path + "/"
        let folder = url.deletingLastPathComponent().resolvingSymlinksInPath().path + "/"
        guard folder.hasPrefix(root) else { return .gone }
        let target = URL(fileURLWithPath: folder).appending(path: String(parts.last!))
        var status = stat()
        guard lstat(target.path, &status) == 0 else { return errno == ENOENT ? .gone : .waits }
        let kind = status.st_mode & S_IFMT
        switch accepts {
        case .original: guard kind == S_IFREG || kind == S_IFLNK else { return .refused }
        case .derived: guard kind == S_IFDIR else { return .refused }
        }
        do {
            try FileManager.default.removeItem(at: target)
            return .gone
        } catch {
            return lstat(target.path, &status) != 0 && errno == ENOENT ? .gone : .waits
        }
    }
}
