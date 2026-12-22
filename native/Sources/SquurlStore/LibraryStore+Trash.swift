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
    /// Queued paths the pass after the deletion left in place: not an item's own files.
    public var refusedRemovals = 0
}

/// What one pass of the thirty-day rules removed.
public struct ExpiryOutcome: Hashable, Sendable {
    /// Items deleted forever after their time in the trash.
    public var deleted: Int
    /// Boards deleted forever after theirs.
    public var deletedBoards = 0
    /// Activities removed from the log.
    public var activitiesRemoved: Int
    /// Files still waiting to be removed after this pass.
    public var pendingRemovals: Int
    /// Queued paths this pass left in place: not an item's own files.
    public var refusedRemovals = 0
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
        return try await delete(kind: "items.deleteForever", context) { db in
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
    }

    /// Deletes forever everything in the trash, in one activity.
    public func emptyTrash(context: MutationContext? = nil) async throws -> DeletionOutcome {
        try await delete(kind: "items.emptyTrash", context) { db in
            // `+id`: found among the trashed ones and sorted, not by walking every item in order.
            let ids = try String.fetchAll(
                db, sql: "SELECT id FROM items WHERE trashed_at IS NOT NULL ORDER BY +id")
            return (ids, [], [])
        }
    }

    /// Deletes what `choose` picks, then its files. The long looks, through every journal and at
    /// every item's file, are made while others may write, and the files go on the file queue.
    private func delete(kind: String, _ context: MutationContext?, _ choose: @escaping Choice)
        async throws -> DeletionOutcome
    {
        let named = try await pool.read { db in try Self.naming(db, choose(db).items) }
        let body = deletion(kind: kind, context, choose)
        var outcome = try await pool.write { db in try body(db, named) }
        if outcome.activity != nil {
            outcome.refusedRemovals = try await Self.fileWork { self.removalPass().refused }
        }
        return outcome
    }

    /// `expire()` on the file queue: it reads journals and removes files, and Swift's cooperative
    /// pool has only one thread per core.
    public func runThirtyDayRules() async throws -> ExpiryOutcome {
        try await Self.fileWork { try self.expire() }
    }

    /// Runs the thirty-day rules: deletes forever what has been in the trash that long (as the
    /// app's client, command `trash.expire`, in a batch of its own), removes activity that is
    /// itself older (a younger undo of it stays) and older deletion markers from the change feed,
    /// then retries files that could not be removed before. Called when the library opens and
    /// once a day while it is open. Synchronous, so `open` can run it.
    @discardableResult
    public func expire() throws -> ExpiryOutcome {
        let now = clock().millis
        let trashCutoff = now - Int64(Self.trashDays) * Self.dayMillis
        let choose: Choice = { db in
            let ids = try String.fetchAll(
                db, sql: "SELECT id FROM items WHERE trashed_at <= ? ORDER BY +id",
                arguments: [trashCutoff])
            return (ids, [], [])
        }
        let named = try pool.read { db in try Self.naming(db, choose(db).items) }
        let body = deletion(kind: "trash.expire", MutationContext(client: appClientID), choose)
        let deleted = try pool.write { db in try body(db, named) }.deleted
        // In an activity of their own: each says what it deleted.
        let boards = boardDeletion(kind: "trash.expire", MutationContext(client: appClientID)) {
            db in
            let ids = try String.fetchAll(
                db, sql: "SELECT id FROM boards WHERE trashed_at <= ? ORDER BY id",
                arguments: [trashCutoff])
            return (ids, [], [])
        }
        let deletedBoards = try pool.write(boards).deleted
        let activityCutoff = now - Int64(Self.activityKeepDays) * Self.dayMillis
        // With the activities go the files of the undone adds only they could bring back.
        let undone = neededByNoCopy(
            try pool.read { db in try Self.undoneAdds(db, before: activityCutoff) })
        let removed = try pool.write { db in
            let removed = try Self.pruneActivity(db, before: activityCutoff)
            try Self.queueFiles(db, of: undone, since: now)
            return removed
        }
        let pass = removalPass()
        return ExpiryOutcome(
            deleted: deleted, deletedBoards: deletedBoards, activitiesRemoved: removed,
            pendingRemovals: pass.pending,
            refusedRemovals: pass.refused)
    }

    /// Removes activity older than `cutoff` (and nothing younger), the feed's deletion markers
    /// recorded by removed deletions and its entries for what removed activities did on boards.
    /// Returns how many activities went.
    static func pruneActivity(_ db: Database, before cutoff: Int64) throws -> Int {
        // The markers first: once the deletion's activity is gone they cannot be told apart.
        let floor = try Int64.fetchOne(
            db,
            sql: """
                SELECT MAX(c.seq) FROM activity a CROSS JOIN changes c ON c.activity_id = a.id
                WHERE a.cannot_undo = 'deleted_forever' AND a.at < ? AND c.op = 'delete'
                """, arguments: [cutoff])
        if floor != nil {
            try db.execute(
                sql: """
                    DELETE FROM changes WHERE op = 'delete' AND activity_id IN
                        (SELECT id FROM activity WHERE cannot_undo = 'deleted_forever' AND at < ?)
                    """, arguments: [cutoff])
        }
        // One gesture writes an entry for each thing it moves, up to 5,000, so kept forever they
        // would come to outweigh the library itself. The last edit of a thing or a board that is
        // still there stays: a new reader of the feed learns of it from that, and an undo who
        // made it.
        let onBoards = """
            entity IN ('boards', 'board_nodes')
            AND activity_id IN (SELECT id FROM activity WHERE at < ?)
            AND NOT EXISTS (
                SELECT 1 FROM board_nodes n WHERE n.id = changes.entity_id AND n.rev = changes.seq)
            AND NOT EXISTS (
                SELECT 1 FROM boards b WHERE b.id = changes.entity_id AND b.rev = changes.seq)
            """
        let boardFloor = try Int64.fetchOne(
            db, sql: "SELECT MAX(seq) FROM changes WHERE \(onBoards)", arguments: [cutoff])
        if boardFloor != nil {
            try db.execute(sql: "DELETE FROM changes WHERE \(onBoards)", arguments: [cutoff])
        }
        // A cursor from before any of them has missed something, and starts again.
        if let floor = [floor, boardFloor].compactMap(\.self).max() {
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

    // MARK: Files of undone adds

    /// An item an undone add took away, as the journals of its activities name it.
    struct UndoneAdd: Hashable, Sendable {
        var id: String
        var originalPath: String?
        /// The newest of those activities: the undo that took it away last.
        var at: Int64
    }

    /// The items named by an add, or by an undo of one, older than `cutoff`, that are not in the
    /// library. Undoing an add keeps its files for a redo, and these activities are what a redo
    /// needs. Only what they name is ever queued: a file without a row can belong to a save made
    /// after a backup that was restored, so there is no sweep for such files. A journal that
    /// cannot be read names nothing, and one that names no item (a move on a large board) is long
    /// and passed over.
    static func undoneAdds(_ db: Database, before cutoff: Int64) throws -> [UndoneAdd] {
        var found: [String: UndoneAdd] = [:]
        let rows = try Row.fetchCursor(
            db,
            sql: """
                SELECT at, forward, inverse FROM activity
                WHERE at < ? AND (undoes IS NOT NULL OR undone_by IS NOT NULL)
                    AND (instr(forward, 'itm_') OR instr(inverse, 'itm_'))
                """, arguments: [cutoff])
        while let row = try rows.next() {
            let at: Int64 = row["at"]
            for column in ["forward", "inverse"] {
                let journal = Data((row[column] as String? ?? "").utf8)
                for op in (try? JSONDecoder().decode([RowOp].self, from: journal)) ?? [] {
                    guard case .insert("items", let item) = op, case .text(let id)? = item["id"]
                    else { continue }
                    // Its own file only, whatever the journal says.
                    var path: String?
                    if case .text(let text)? = item["original_path"],
                        ownFile(text) == .original(id: id)
                    {
                        path = text
                    }
                    found[id] = UndoneAdd(
                        id: id, originalPath: path, at: max(at, found[id]?.at ?? at))
                }
            }
        }
        return try found.values.filter { try !Self.exists(db, item: $0.id) }
    }

    /// Leaves out what the library a restore replaced still had. The copy made then can be
    /// restored in turn, and a backup older than a redo knows only the undo: an item in such a
    /// copy, undone before the copy was made, was brought back in between. A copy that cannot be
    /// read may hold any of them.
    private func neededByNoCopy(_ undone: [UndoneAdd]) -> [UndoneAdd] {
        guard !undone.isEmpty else { return [] }
        guard let copies = try? snapshots().filter({ $0.reason == .prerestore }) else { return [] }
        return copies.reduce(undone) { left, copy in
            // The name keeps whole seconds.
            let before = left.filter { $0.at < copy.date.millis + 1000 }
            guard !before.isEmpty else { return left }
            let needed = Self.items(before.map(\.id), in: copy) ?? Set(before.map(\.id))
            return left.filter { $0.at >= copy.date.millis + 1000 || !needed.contains($0.id) }
        }
    }

    /// Which of `ids` have a row in a copy, read without writing beside it; nil when it does not
    /// pass its check. A restore usually replaces a damaged database, whose copy can still answer,
    /// and say of an item it has that it does not.
    private static func items(_ ids: [String], in copy: Snapshot) -> Set<String>? {
        guard Self.snapshotPassesCheck(copy) else { return nil }
        var configuration = Configuration()
        configuration.readonly = true
        configuration.label = "squurl.prerestore"
        configuration.registerSearchWords()
        return try? DatabaseQueue(
            path: copy.url.absoluteString + "?immutable=1", configuration: configuration
        ).read { db in try Set(ids.filter { try exists(db, item: $0) }) }
    }

    /// Queues the files of undone adds for the removal pass, in the transaction that removed the
    /// activities: only of items that are still gone, and that no activity still kept changed.
    static func queueFiles(_ db: Database, of undone: [UndoneAdd], since now: Int64) throws {
        for add in undone where try !exists(db, item: add.id) {
            let named = try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM changes c JOIN activity a ON a.id = c.activity_id
                                   WHERE c.entity = 'items' AND c.entity_id = ?)
                    """, arguments: [add.id])
            guard named == false else { continue }
            try queueFiles(db, ofItem: add.id, originalPath: add.originalPath, since: now)
        }
    }

    /// Queues an item's own files: its derived folder and its original.
    private static func queueFiles(
        _ db: Database, ofItem id: String, originalPath: String?, since now: Int64
    ) throws {
        var paths = [derivedFolder(of: id)]
        if let originalPath, !originalPath.isEmpty { paths.append(originalPath) }
        for path in paths {
            try db.execute(
                sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, ?)",
                arguments: [path, now])
        }
    }

    private static func exists(_ db: Database, item id: String) throws -> Bool {
        try Bool.fetchOne(
            db, sql: "SELECT EXISTS (SELECT 1 FROM items WHERE id = ?)", arguments: [id]) ?? true
    }

    /// The newest entry removed from the change feed (0 if none): a cursor before it has missed
    /// one.
    static func feedFloor(_ db: Database) throws -> Int64 {
        try String.fetchOne(db, sql: "SELECT value FROM settings WHERE key = 'feed.floor'")
            .flatMap { Int64($0) } ?? 0
    }

    /// Picks the trashed ids to delete, and names the ids it leaves alone.
    typealias Choice =
        @Sendable (Database) throws -> (
            items: [String], notInTrash: [ItemID], missing: [ItemID]
        )

    /// One deletion's transaction. Rows go in this transaction, with their files' paths
    /// remembered in `pending_removals`; the caller removes the files once it has committed, and
    /// has looked through the journals before (`naming`). Only what was there to delete at that
    /// look goes: an item that came to the Trash since came after the deletion was asked for. It
    /// stays, and is reported as not in the Trash.
    func deletion(kind: String, _ context: MutationContext?, _ choose: @escaping Choice)
        -> @Sendable (Database, Naming) throws -> DeletionOutcome
    {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        return { [self] db, named in
            var (ids, notInTrash, missing) = try choose(db)
            notInTrash += ids.filter { !named.items.contains($0) }.map(ItemID.init(unchecked:))
            ids.removeAll { !named.items.contains($0) }
            var tx = WriteTx(
                db: db, activityID: .generate(at: now), client: context.client, now: now.millis)
            for id in ids {
                let path = try String.fetchOne(
                    db, sql: "SELECT original_path FROM items WHERE id = ?", arguments: [id])
                try tx.delete("items", key: ["id": .text(id)])
                try Self.queueFiles(db, ofItem: id, originalPath: path, since: now.millis)
            }
            guard !tx.isEmpty else {
                return DeletionOutcome(
                    deleted: 0, notInTrash: notInTrash, missing: missing, activity: nil)
            }
            try Self.markEarlierActivity(db, deletion: tx.activityID, named)
            tx.summary = ActivitySentence.deleted(kind, ids.count)
            try record(db, &tx, kind: kind, context: context, deletedForever: .items(ids.count))
            return DeletionOutcome(
                deleted: ids.count, notInTrash: notInTrash, missing: missing,
                activity: tx.activityID)
        }
    }

    /// The activities whose journals name one of some items, as a look before their deletion found
    /// them. A journal is not changed once it is written, so while it holds the writer the deletion
    /// of these items, or of some of them, has only these and what was written since to read.
    struct Naming: Sendable {
        /// The items looked for.
        var items: Set<String> = []
        /// Those whose journals name one of them.
        var activities: [String] = []
        /// The feed's newest entry then: an activity past it was not looked at.
        var seq: Int64 = 0
    }

    /// Looks through every journal that can still be undone for `items`: a tag or a membership an
    /// item lost, or a cover it was, is named nowhere else.
    static func naming(_ db: Database, _ items: [String]) throws -> Naming {
        guard !items.isEmpty else { return Naming() }
        var naming = Naming(items: Set(items))
        naming.seq = try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0
        // Moving things on a large board writes long journals that name no item: SQLite passes
        // over those.
        naming.activities = try activities(
            db, naming: naming.items,
            sql: """
                SELECT id, forward || inverse AS journal FROM activity
                WHERE cannot_undo IS NULL AND (instr(forward, 'itm_') OR instr(inverse, 'itm_'))
                """)
        return naming
    }

    /// Of the activities `sql` gives (`id` and `journal`), those that name one of `items`.
    private static func activities(
        _ db: Database, naming items: Set<String>, sql: String, _ arguments: StatementArguments = []
    ) throws -> [String] {
        var found: [String] = []
        let rows = try Row.fetchCursor(db, sql: sql, arguments: arguments)
        while let row = try rows.next() {
            if namesAny(of: items, row["journal"] as String? ?? "") { found.append(row["id"]) }
        }
        return found
    }

    /// Every earlier activity that changed a row this deletion removed can no longer be undone:
    /// it is marked, and its journal (which may hold the item's title, address or file name)
    /// is emptied. The removed rows' earlier entries leave the change feed; the deletion's own
    /// entries stay as the markers.
    ///
    /// For a deleted board (`needs_deleted_board`) an activity that touched an item too is left as
    /// it is: it undid or redid that item's add, which only emptied or filled places on the board,
    /// and the item is still the library's.
    ///
    /// Every item deleted must be one of `named.items`.
    static func markEarlierActivity(
        _ db: Database, deletion: ActivityID, _ named: Naming = Naming(),
        reason: String = "needs_deleted_item"
    ) throws {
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
                UPDATE activity SET cannot_undo = ?1, forward = '[]',
                    inverse = '[]', summary = NULL, undoes_summary = NULL
                WHERE cannot_undo IS NULL AND id IN (
                    SELECT c.activity_id FROM deleted_rows d CROSS JOIN changes c
                    ON c.entity = d.entity AND c.entity_id = d.entity_id
                    WHERE c.seq < ?2)
                AND (?1 != 'needs_deleted_board' OR NOT EXISTS (
                    SELECT 1 FROM changes i WHERE i.activity_id = activity.id AND i.entity = 'items'))
                """, arguments: [reason, first])
        // A tag or membership the item lost before the deletion is not among its rows, but the
        // activities that added and removed it still name the item.
        let items = Set(
            try String.fetchAll(
                db, sql: "SELECT entity_id FROM deleted_rows WHERE entity = 'items'"))
        // An item the look named may have left the Trash since, so its journals are read again.
        let naming =
            items.isEmpty
            ? []
            : try activities(
                db, naming: items,
                sql: """
                    SELECT id, forward || inverse AS journal FROM activity
                    WHERE cannot_undo IS NULL AND id IN (
                        SELECT value FROM json_each(?)
                        UNION SELECT activity_id FROM changes WHERE seq > ? AND seq < ?)
                    """,
                [
                    String(decoding: try JSONEncoder().encode(named.activities), as: UTF8.self),
                    named.seq, first,
                ])
        for id in naming {
            try db.execute(
                sql: """
                    UPDATE activity SET cannot_undo = 'needs_deleted_item', forward = '[]',
                        inverse = '[]', summary = NULL, undoes_summary = NULL
                    WHERE id = ? AND cannot_undo IS NULL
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
        // Byte by byte: a journal can be megabytes long, and every one kept is looked through.
        var journal = journal
        return journal.withUTF8 { bytes in
            var rest = UnsafeRawBufferPointer(bytes)
            while let start = rest.baseAddress, let found = memmem(start, rest.count, "itm_", 4) {
                rest = UnsafeRawBufferPointer(rebasing: rest[(UnsafeRawPointer(found) - start)...])
                if rest.count >= 30, ids.contains(String(decoding: rest.prefix(30), as: UTF8.self))
                {
                    return true
                }
                rest = UnsafeRawBufferPointer(rebasing: rest.dropFirst(4))
            }
            return false
        }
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
    /// `originals/NNNN/NN/<name>`, where `<name>` before its extension (the text after its last
    /// dot, if any) ends `--<item id>`, or `derived/<last two characters of the id>/<item id>`.
    /// Read as the file system reads a path, byte by byte: every `/` separates, and a NUL (where
    /// C stops reading) is refused. Anything else is nil.
    static func ownFile(_ relative: String) -> OwnFile? {
        let bytes = Array(relative.utf8)
        guard !bytes.contains(0) else { return nil }
        let parts = bytes.split(separator: UInt8(ascii: "/"), omittingEmptySubsequences: false)
        func digits(_ part: ArraySlice<UInt8>, _ count: Int) -> Bool {
            part.count == count && part.allSatisfy { (48...57).contains($0) }
        }
        func id(_ part: ArraySlice<UInt8>) -> String? {
            let text = String(decoding: part, as: UTF8.self)
            return ItemID(text) == nil ? nil : text
        }
        if parts.count == 4, parts[0].elementsEqual("originals".utf8), digits(parts[1], 4),
            digits(parts[2], 2)
        {
            let name = parts[3]
            let dot = name.lastIndex(of: UInt8(ascii: "."))
            let stem = name[..<(dot ?? name.endIndex)]
            guard dot.map({ $0 + 1 < name.endIndex }) ?? true,
                stem.dropLast(30).suffix(2).elementsEqual("--".utf8), let id = id(stem.suffix(30))
            else { return nil }
            return .original(id: id)
        }
        if parts.count == 3, parts[0].elementsEqual("derived".utf8), let id = id(parts[2]),
            parts[1].elementsEqual(parts[2].suffix(2))
        {
            return .derived(id: id)
        }
        return nil
    }

    /// A library-relative path in the form the file system compares paths: APFS by default
    /// ignores letter case and Unicode composition; an empty or `.` part names nothing and `..`
    /// steps back. Links aside, paths of the same form name the same file.
    static func comparable(_ path: String) -> String {
        let folded =
            path.utf8.allSatisfy { $0 < 0x80 }
            ? path.lowercased()
            : path.folding(options: .caseInsensitive, locale: nil)
                .decomposedStringWithCanonicalMapping
        var parts: [ArraySlice<UInt8>] = []
        for part in Array(folded.utf8).split(separator: UInt8(ascii: "/")) {
            if part.elementsEqual("..".utf8) {
                _ = parts.popLast()
            } else if !part.elementsEqual(".".utf8) {
                parts.append(part)
            }
        }
        return String(decoding: Array(parts.joined(separator: [UInt8(ascii: "/")])), as: UTF8.self)
    }

    /// Tries to remove every file still waiting for it. A file already gone counts as removed;
    /// one that cannot be removed (in use, no permission) stays for the next try. A path that
    /// leads outside the library is never touched and is forgotten. So is a path that is not an
    /// item's own file, or whose item still exists: left on the disk, and counted. Returns how
    /// many wait on (the count of refused ones goes up through `removalPass`, for the host to
    /// say). Errors are swallowed: a deletion has already committed, and the paths stay for the
    /// next try; where the database cannot be read nothing is removed.
    @discardableResult
    public func retryPendingRemovals() -> Int {
        removalPass().pending
    }

    /// The pass: how many files wait on (-1 where the pass could not be made) and how many
    /// queued paths it left in place as not an item's own files. The store has no logger: the
    /// count goes up in the outcome and the host writes the line.
    func removalPass() -> (pending: Int, refused: Int) {
        var refused = 0
        do {
            // One read for the whole pass, so a check that cannot be made removes nothing. Each
            // value is taken as its stored bytes: one that is not text is refused, and leaves.
            let queued = try pool.read { db -> [(bytes: Data, path: String, own: OwnFile?)] in
                let values = try Data.fetchAll(
                    db, sql: "SELECT CAST(path AS BLOB) FROM pending_removals ORDER BY path")
                guard !values.isEmpty else { return [] }
                let named = try Set(
                    String.fetchAll(
                        db, sql: "SELECT original_path FROM items WHERE original_path IS NOT NULL"
                    ).map(Self.comparable))
                return try values.map { bytes in
                    guard let path = String(validating: bytes, as: UTF8.self) else {
                        return (bytes, "", nil)
                    }
                    guard let own = Self.ownFile(path), !named.contains(Self.comparable(path))
                    else { return (bytes, path, nil) }
                    let row = try Bool.fetchOne(
                        db, sql: "SELECT EXISTS (SELECT 1 FROM items WHERE id = ?)",
                        arguments: [own.id])
                    return (bytes, path, row == false ? own : nil)
                }
            }
            guard !queued.isEmpty else { return (0, 0) }
            var done: [Data] = []
            for entry in queued {
                let result = entry.own.map {
                    Self.removeInsideLibrary(entry.path, package, accepts: $0)
                }
                switch result ?? .refused {
                case .gone: done.append(entry.bytes)
                case .refused:
                    refused += 1
                    done.append(entry.bytes)
                case .waits: break
                }
            }
            let pending = try pool.write { db in
                for bytes in done {
                    // The value as it is stored, text or not.
                    try db.execute(
                        sql:
                            "DELETE FROM pending_removals WHERE path = CAST(?1 AS TEXT) OR path = ?1",
                        arguments: [bytes])
                }
                return try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") ?? 0
            }
            return (pending, refused)
        } catch {
            return (-1, refused)
        }
    }

    enum FileRemoval { case gone, waits, refused }

    /// Removes one library-relative path. `.gone` when it is gone (or must be forgotten because
    /// it leads outside the library); `.waits` when it is still there and worth another try;
    /// `.refused` when what sits there is not of the kind `accepts` names (an original is a file
    /// or a link, a derived folder is a folder), which is left alone. The path is split byte by
    /// byte, as the file system splits it, and one holding a NUL is never passed on. The folder
    /// holding it is resolved and must lie inside the library; the last component is removed as
    /// it is, so a link there is removed and never followed.
    static func removeInsideLibrary(
        _ relative: String, _ package: LibraryPackage, accepts: OwnFile
    ) -> FileRemoval {
        let parts = relative.utf8.split(separator: UInt8(ascii: "/"))
        guard relative.utf8.first != UInt8(ascii: "/"), !relative.utf8.contains(0),
            let name = parts.last,
            !parts.contains(where: { $0.elementsEqual("..".utf8) || $0.elementsEqual(".".utf8) })
        else { return .gone }
        let url = package.url(forRelativePath: relative)
        let root = package.root.resolvingSymlinksInPath().path + "/"
        let folder = url.deletingLastPathComponent().resolvingSymlinksInPath().path + "/"
        guard folder.hasPrefix(root) else { return .gone }
        let target = URL(fileURLWithPath: folder).appending(
            path: String(decoding: name, as: UTF8.self))
        var status = stat()
        guard lstat(target.path, &status) == 0 else { return errno == ENOENT ? .gone : .waits }
        let kind = status.st_mode & S_IFMT
        switch accepts {
        case .original:
            guard kind == S_IFREG || kind == S_IFLNK else { return .refused }
            // unlink never removes a folder, not even one put there since the look.
            return unlink(target.path) == 0 || errno == ENOENT ? .gone : .waits
        case .derived:
            guard kind == S_IFDIR else { return .refused }
        }
        do {
            try FileManager.default.removeItem(at: target)
            return .gone
        } catch {
            return lstat(target.path, &status) != 0 && errno == ENOENT ? .gone : .waits
        }
    }
}
