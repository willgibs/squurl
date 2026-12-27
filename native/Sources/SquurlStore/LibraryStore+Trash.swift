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
    /// off them and their files in the library. Other ids are reported and left alone. `onPart` is
    /// called after each part that is gone (`Deletion`).
    public func deleteForever(
        _ ids: [ItemID], context: MutationContext? = nil,
        onPart: @escaping @Sendable () -> Void = {}
    ) async throws -> DeletionOutcome {
        let wanted = ids.map(\.rawValue)
        return try await delete(kind: "items.deleteForever", context, onPart) { db in
            var trashed: [Deletion.Trashed] = []
            var notInTrash: [ItemID] = []
            var missing: [ItemID] = []
            var seen = Set<String>()
            for id in wanted where seen.insert(id).inserted {
                let state = try Row.fetchOne(
                    db, sql: "SELECT trashed_at FROM items WHERE id = ?", arguments: [id])
                if let state {
                    if let since = state["trashed_at"] as Int64? {
                        trashed.append(Deletion.Trashed(id: id, since: since))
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

    /// Deletes forever everything that is in the trash now, in one activity. `onPart` as for
    /// `deleteForever`.
    public func emptyTrash(
        context: MutationContext? = nil, onPart: @escaping @Sendable () -> Void = {}
    ) async throws -> DeletionOutcome {
        try await delete(kind: "items.emptyTrash", context, onPart) { db in
            (try Self.trashed(db), [], [])
        }
    }

    /// No date in a library is older than 2020. One flipped bit in what was never deleted says that it
    /// has been in the Trash since 1970, and SQLite calls it whole: nothing goes for good by a date
    /// from before.
    private static let firstDate: Int64 = 1_577_836_800_000

    /// In SQL: that a date is before the one given, and can be true.
    static func isPast(_ date: String) -> String { "\(date) >= \(firstDate) AND \(date) < ?" }

    /// In SQL: that something came to the Trash at a date or before it, and not before it was `made`.
    /// Nothing can have, so such a date counts no days. With a clock that was wrong it stays too long, and
    /// a person can empty the Trash.
    private static func isTrashed(_ made: String) -> String {
        "trashed_at >= \(firstDate) AND trashed_at >= \(made) AND trashed_at <= ?"
    }

    /// The items in the Trash, oldest id first: those trashed at or before `date`, or all of them.
    static func trashed(_ db: Database, before date: Int64? = nil) throws -> [Deletion.Trashed] {
        let those = date == nil ? "trashed_at IS NOT NULL" : isTrashed("added_at")
        // `+id`: found among the trashed ones and sorted, not by walking every item in order.
        return try Row.fetchAll(
            db, sql: "SELECT id, trashed_at FROM items WHERE \(those) ORDER BY +id",
            arguments: date.map { [$0] } ?? []
        ).map { Deletion.Trashed(id: $0["id"], since: $0["trashed_at"]) }
    }

    /// How long a deletion goes on with rows before it removes the files of those that are gone.
    /// Files take twice as long as rows: left to the end, most of a large Trash would still be on
    /// the disk when nothing is in it any more. Each pass reads what the library's items name.
    private static let rowsBeforeFiles = Duration.milliseconds(500)

    /// Deletes what `choose` picks, part by part, and its files. On the file queue: a large
    /// Trash takes a while, and Swift's cooperative pool has only one thread per core.
    private func delete(
        kind: String, _ context: MutationContext?, _ onPart: @escaping @Sendable () -> Void,
        _ choose: @escaping Deletion.Choice
    ) async throws -> DeletionOutcome {
        try await Self.fileWork {
            var deletion = try Deletion(self, kind: kind, context: context, choose)
            var refused = 0
            let parts = Result {
                var since = ContinuousClock.now
                while !deletion.isDone {
                    try deletion.deletePart()
                    if ContinuousClock.now - since > Self.rowsBeforeFiles {
                        refused += self.removalPass().refused
                        since = .now
                    }
                    onPart()
                }
            }
            var outcome = deletion.outcome
            // Also after a part that could not be made: those before it are gone.
            if outcome.activity != nil {
                outcome.refusedRemovals = refused + self.removalPass().refused
            }
            try parts.get()
            return outcome
        }
    }

    /// `expireIfDaysCount()` on the file queue: it reads journals and removes files, and Swift's
    /// cooperative pool has only one thread per core.
    public func runThirtyDayRules() async throws -> ExpiryOutcome {
        try await Self.fileWork { try self.expireIfDaysCount() }
    }

    /// When a library was seen open, as far as `countsDays` needs to know it.
    struct Sightings {
        /// One from before, and the first one after it.
        private var last: Int64?
        private var next: Int64?

        /// `last`: when an earlier opening looked at the database, which each one after a day notes.
        init(_ last: Int64?) { self.last = last }

        /// Notes one, and answers with the newest that is at least a day old.
        mutating func see(at now: Int64) -> Int64? {
            // One from days to come is of a clock that was ahead.
            if let at = last, at > now { last = nil }
            if let at = next, at > now { next = nil }
            let dayAgo = now - LibraryStore.dayMillis
            if let at = next, at <= dayAgo { (last, next) = (at, nil) }
            next = next ?? now
            return last.flatMap { $0 <= dayAgo ? $0 : nil }
        }
    }

    /// Whether what goes by a date alone may go now. Not on the first day after more than thirty in which
    /// nobody was there: either the clock is ahead, and nothing is as old as it seems, or somebody was
    /// away, and finds the Trash as they left it. A day later it may, so a library that is only looked
    /// at now and then does not keep its Trash for ever.
    ///
    /// That somebody was there is told by a change, or by the library having been open. What is of the
    /// last day, or of days to come, says nothing of it: it may be of this very return, or of a clock that
    /// is ahead. Of the other changes the last one written counts, not the latest date, so that one from a
    /// clock that was ahead gives way to what came after.
    ///
    /// Nothing is written for it: an opening notes when it looked at the database anyway, and while the
    /// library stays open it is known from memory.
    public func countsDays() throws -> Bool {
        let now = clock().millis
        let changed = try pool.read { db in
            try Int64.fetchOne(
                db, sql: "SELECT at FROM changes WHERE at <= ? ORDER BY seq DESC LIMIT 1",
                arguments: [now - Self.dayMillis])
        }
        let seen = seenOpen.withLock { $0.see(at: now) }
        let quiet = Int64(Self.trashDays) * Self.dayMillis
        guard let changed, changed < now - quiet else { return true }
        // Open within these thirty days, or before that on a day after thirty without a change: that was
        // the day it waited.
        return seen.map { $0 > min(changed, now - 2 * quiet) + quiet } ?? false
    }

    /// The thirty-day rules, on a day that counts. On another only the files go that a deletion could not
    /// remove before: that was decided then.
    func expireIfDaysCount() throws -> ExpiryOutcome {
        if try countsDays() { return try expire() }
        let pass = removalPass()
        return ExpiryOutcome(
            deleted: 0, activitiesRemoved: 0, pendingRemovals: pass.pending,
            refusedRemovals: pass.refused)
    }

    /// Runs the thirty-day rules: deletes forever what has been in the trash that long (as the
    /// app's client, command `trash.expire`, in a batch of its own), removes activity that is
    /// itself older (a younger undo of it stays) and older deletion markers from the change feed,
    /// then retries files that could not be removed before. When the library opens and once a day
    /// while it is open, unless that day does not count (`countsDays`). Synchronous, so `open` can
    /// run it.
    @discardableResult
    public func expire() throws -> ExpiryOutcome {
        let now = clock().millis
        let trashCutoff = now - Int64(Self.trashDays) * Self.dayMillis
        var deletion = try Deletion(
            self, kind: "trash.expire", context: MutationContext(client: appClientID)
        ) { db in
            (try Self.trashed(db, before: trashCutoff), [], [])
        }
        while !deletion.isDone { try deletion.deletePart() }
        let deleted = deletion.outcome.deleted
        // In an activity of their own: each says what it deleted.
        let boards = boardDeletion(kind: "trash.expire", MutationContext(client: appClientID)) {
            db in
            let ids = try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM boards
                    WHERE \(Self.isTrashed("created_at")) ORDER BY id
                    """, arguments: [trashCutoff])
            return (ids, [], [])
        }
        let deletedBoards = try pool.write(boards).deleted
        let activityCutoff = now - Int64(Self.activityKeepDays) * Self.dayMillis
        // With the activities go the files of the undone adds only they could bring back.
        let undone = neededByNoCopy(
            try pool.read { db in try Self.undoneAdds(db, before: activityCutoff) })
        // And the pictures links left behind, which only an undo of them would need.
        let left = namedByNoCopy(
            try pool.read { db in try Self.leftPictures(db, before: activityCutoff) })
        let removed = try pool.write { db in
            let removed = try Self.pruneActivity(db, before: activityCutoff)
            try Self.queueFiles(db, of: undone, since: now)
            try Self.queueLeftPictures(db, left, before: activityCutoff, since: now)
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
                WHERE a.cannot_undo = 'deleted_forever' AND \(isPast("a.at")) AND c.op = 'delete'
                """, arguments: [cutoff])
        if floor != nil {
            try db.execute(
                sql: """
                    DELETE FROM changes WHERE op = 'delete' AND activity_id IN
                        (SELECT id FROM activity WHERE cannot_undo = 'deleted_forever'
                            AND \(isPast("at")))
                    """, arguments: [cutoff])
        }
        // One gesture writes an entry for each thing it moves, up to 5,000, so kept forever they
        // would come to outweigh the library itself. The last edit of a thing or a board that is
        // still there stays: a new reader of the feed learns of it from that, and an undo who
        // made it.
        let onBoards = """
            entity IN ('boards', 'board_nodes')
            AND activity_id IN (SELECT id FROM activity WHERE \(isPast("at")))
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
        try db.execute(sql: "DELETE FROM activity WHERE \(isPast("at"))", arguments: [cutoff])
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
        try undoneAdds(db, in: isPast("at"), [cutoff])
    }

    static func undoneAdds(
        _ db: Database, in those: String, _ arguments: StatementArguments
    ) throws -> [UndoneAdd] {
        var found: [String: UndoneAdd] = [:]
        let rows = try Row.fetchCursor(
            db,
            sql: """
                SELECT at, forward, inverse FROM activity
                WHERE \(those) AND (undoes IS NOT NULL OR undone_by IS NOT NULL)
                    AND (instr(forward, 'itm_') OR instr(inverse, 'itm_'))
                """, arguments: arguments)
        while let row = try rows.next() {
            for add in insertedItems(row) {
                found[add.id] = UndoneAdd(
                    id: add.id, originalPath: add.originalPath,
                    at: max(add.at, found[add.id]?.at ?? add.at))
            }
        }
        return try found.values.filter { try !Self.exists(db, item: $0.id) }
    }

    /// The items an activity's journals put into the library, from its `at`, `forward` and
    /// `inverse`.
    private static func insertedItems(_ activity: Row) -> [UndoneAdd] {
        ["forward", "inverse"].flatMap { column -> [UndoneAdd] in
            let journal = Data((activity[column] as String? ?? "").utf8)
            let ops = (try? JSONDecoder().decode([RowOp].self, from: journal)) ?? []
            return ops.compactMap { op in
                guard case .insert("items", let item) = op, case .text(let id)? = item["id"]
                else { return nil }
                // Its own file only, whatever the journal says.
                var path: String?
                if case .text(let text)? = item["original_path"], ownFile(text) == .original(id: id)
                {
                    path = text
                }
                return UndoneAdd(id: id, originalPath: path, at: activity["at"])
            }
        }
    }

    /// An activity's journal is about to be emptied. When it is an add that was undone, it alone
    /// names the files kept for a redo, which cannot happen any more: they go on the list of what
    /// links left behind, and from there as those do. Not of the items this deletion removed, whose
    /// files are queued already.
    private static func leaveFiles(_ db: Database, of activity: String, since now: Int64) throws {
        let row = try Row.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT at, forward, inverse FROM activity
                    WHERE id = ? AND (undoes IS NOT NULL OR undone_by IS NOT NULL)
                        AND (instr(forward, 'itm_') OR instr(inverse, 'itm_'))
                    """), arguments: [activity])
        guard let row else { return }
        for add in insertedItems(row) where try !exists(db, item: add.id) {
            let isDeleted = try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM deleted_rows WHERE entity = 'items' AND entity_id = ?)
                    """, arguments: [add.id])
            guard isDeleted == false else { continue }
            for path in [derivedFolder(of: add.id), add.originalPath].compactMap(\.self) {
                try db.execute(
                    sql:
                        "INSERT OR IGNORE INTO left_pictures (path, item_id, since) VALUES (?, ?, ?)",
                    arguments: [path, add.id, now])
            }
        }
    }

    /// Leaves out what the library a restore replaced still had. The copy made then can be
    /// restored in turn, and a backup older than a redo knows only the undo: an item in such a
    /// copy, undone before the copy was made, was brought back in between. A copy that cannot be
    /// read may hold any of them.
    func neededByNoCopy(_ undone: [UndoneAdd]) -> [UndoneAdd] {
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

    /// Leaves out the pictures a library that a restore replaced still shows, or could show again
    /// by an undo: the restored one can hold a picture as taken away that was brought back before
    /// it was replaced. Any such copy counts, whenever the picture was taken away. A copy that
    /// cannot be read may name any of them. What stays is looked at again the next time.
    private func namedByNoCopy(_ left: [LeftFile]) -> [LeftFile] {
        guard !left.isEmpty else { return [] }
        guard let copies = try? snapshots().filter({ $0.reason == .prerestore }) else { return [] }
        return copies.reduce(left) { left, copy in
            guard !left.isEmpty else { return [] }
            return Self.read(copy) { db in
                var named = try String.fetchSet(
                    db, sql: "SELECT original_path FROM items WHERE original_path IS NOT NULL")
                if try db.tableExists("left_pictures") {
                    try named.formUnion(String.fetchSet(db, sql: "SELECT path FROM left_pictures"))
                }
                return try left.filter { file in
                    if case .derived? = Self.ownFile(file.path) {
                        return try !Self.exists(db, item: file.item)
                    }
                    return !named.contains(file.path)
                }
            } ?? []
        }
    }

    /// Which of `ids` have a row in a copy.
    private static func items(_ ids: [String], in copy: Snapshot) -> Set<String>? {
        read(copy) { db in try Set(ids.filter { try exists(db, item: $0) }) }
    }

    /// What a copy answers, read without writing beside it; nil when it does not pass its check. A
    /// restore usually replaces a damaged database, whose copy can still answer, and say of an item
    /// it has that it does not.
    private static func read<T>(_ copy: Snapshot, _ ask: (Database) throws -> T) -> T? {
        guard Self.snapshotPassesCheck(copy) else { return nil }
        var configuration = Configuration()
        configuration.readonly = true
        configuration.label = "squurl.prerestore"
        configuration.registerSearchWords()
        return try? DatabaseQueue(
            path: copy.url.absoluteString + "?immutable=1", configuration: configuration
        ).read(ask)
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

    /// Queues an item's own files: its derived folder, its original, and the pictures a link had
    /// before.
    static func queueFiles(
        _ db: Database, ofItem id: String, originalPath: String?, since now: Int64
    ) throws {
        var paths = [derivedFolder(of: id)]
        if let originalPath, !originalPath.isEmpty { paths.append(originalPath) }
        paths += try String.fetchAll(
            db.cachedStatement(sql: "SELECT path FROM left_pictures WHERE item_id = ?"),
            arguments: [id])
        try db.cachedStatement(sql: "DELETE FROM left_pictures WHERE item_id = ?")
            .execute(arguments: [id])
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

    /// Every earlier activity that changed a row this deletion removed can no longer be undone:
    /// it is marked, and its journal (which may hold the item's title, address or file name)
    /// is emptied. The removed rows' earlier entries leave the change feed; the deletion's own
    /// entries stay as the markers.
    ///
    /// For a deleted board (`needs_deleted_board`) an activity that touched an item too is left as
    /// it is: it undid or redid that item's add, which only emptied or filled places on the board,
    /// and the item is still the library's.
    ///
    /// What the deletion did up to the feed's entry `seq` has been seen to before. `naming` are the
    /// activities whose journals name one of the items it deleted since: a tag or membership the
    /// item lost earlier is not among its rows, but what added and removed it still names it.
    static func markEarlierActivity(
        _ db: Database, deletion: ActivityID, at now: Int64, after seq: Int64 = 0,
        naming: [String] = [], reason: String = "needs_deleted_item"
    ) throws {
        guard
            let first = try Int64.fetchOne(
                db, sql: "SELECT MIN(seq) FROM changes WHERE activity_id = ? AND seq > ?",
                arguments: [deletion.rawValue, seq])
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
                SELECT entity, entity_id FROM changes
                WHERE activity_id = ? AND seq >= ? AND op = 'delete'
                """, arguments: [deletion.rawValue, first])
        let touched = try String.fetchAll(
            db,
            sql: """
                SELECT id FROM activity
                WHERE cannot_undo IS NULL AND id IN (
                    SELECT c.activity_id FROM deleted_rows d CROSS JOIN changes c
                    ON c.entity = d.entity AND c.entity_id = d.entity_id
                    WHERE c.seq < ?2)
                AND (?1 != 'needs_deleted_board' OR NOT EXISTS (
                    SELECT 1 FROM changes i WHERE i.activity_id = activity.id AND i.entity = 'items'))
                """, arguments: [reason, first])
        for (ids, why) in [(touched, reason), (naming, "needs_deleted_item")] {
            for id in ids {
                try leaveFiles(db, of: id, since: now)
                try db.cachedStatement(
                    sql: """
                        UPDATE activity SET cannot_undo = ?, forward = '[]',
                            inverse = '[]', summary = NULL, undoes_summary = NULL
                        WHERE id = ? AND cannot_undo IS NULL
                        """
                ).execute(arguments: [why, id])
            }
        }
        try db.execute(
            sql: """
                DELETE FROM changes WHERE seq < ? AND (entity, entity_id) IN
                    (SELECT entity, entity_id FROM deleted_rows)
                """, arguments: [first])
        try db.execute(sql: "DELETE FROM deleted_rows")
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
            let queued = try pool.read {
                db -> [(bytes: Data, path: String, own: OwnFile?, isLeft: Bool)] in
                let values = try Data.fetchAll(
                    db, sql: "SELECT CAST(path AS BLOB) FROM pending_removals ORDER BY path")
                guard !values.isEmpty else { return [] }
                let named = try Set(
                    String.fetchAll(
                        db, sql: "SELECT original_path FROM items WHERE original_path IS NOT NULL"
                    ).map(Self.comparable))
                return try values.map { bytes in
                    guard let path = String(validating: bytes, as: UTF8.self) else {
                        return (bytes, "", nil, false)
                    }
                    guard let own = Self.ownFile(path), !named.contains(Self.comparable(path))
                    else { return (bytes, path, nil, false) }
                    let row = try Row.fetchOne(
                        db, sql: "SELECT kind, original_path, content_key FROM items WHERE id = ?",
                        arguments: [own.id])
                    guard let row else { return (bytes, path, own, false) }
                    let isLeft = Self.isLeft(own, by: row)
                    return (bytes, path, isLeft ? own : nil, isLeft)
                }
            }
            guard !queued.isEmpty else { return (0, 0) }
            var done: [Data] = []
            var gone: [ItemID] = []
            for entry in queued {
                if entry.isLeft, let own = entry.own {
                    let result = try pool.write { db in
                        try Self.removeLeft(entry.path, own, package, db: db)
                    }
                    if result == .refused { refused += 1 }
                    // A link that is there, but its picture is not any more.
                    if result == .gone, case .derived(let id) = own {
                        gone.append(ItemID(unchecked: id))
                    }
                    continue
                }
                let result = entry.own.map {
                    Self.removeInsideLibrary(entry.path, package, accepts: $0)
                }
                switch result ?? .refused {
                case .gone:
                    done.append(entry.bytes)
                    if case .derived(let id)? = entry.own { gone.append(ItemID(unchecked: id)) }
                case .refused:
                    refused += 1
                    done.append(entry.bytes)
                case .waits: break
                }
            }
            if !gone.isEmpty {
                for tell in filesGone.withLock({ $0 }) { tell(gone) }
            }
            // A few at a time, so that nobody else's write waits for all of them.
            for start in stride(from: 0, to: done.count, by: 1000) {
                let some = done[start..<min(start + 1000, done.count)]
                try pool.write { db in
                    for bytes in some {
                        // The value as it is stored, text or not.
                        try db.execute(
                            sql: """
                                DELETE FROM pending_removals
                                WHERE path = CAST(?1 AS TEXT) OR path = ?1
                                """, arguments: [bytes])
                    }
                }
            }
            let pending = try pool.read { db in
                try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") ?? 0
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
