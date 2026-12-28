import Foundation
import GRDB
import SquurlModels

extension LibraryStore {
    // MARK: Change feed

    /// Changes after `cursor` (nil for the beginning), oldest first. Pass `excluding` to skip a
    /// client's own writes (echo suppression) and `tables` to keep only those tables; the
    /// returned cursor still moves past what was left out. Throws `cursorExpired` for a cursor
    /// from before a restore, past the end of the feed, or older than a deletion marker the feed
    /// no longer holds.
    public func changes(
        after cursor: FeedCursor? = nil, limit: Int = 500, excluding client: ClientID? = nil,
        tables: Set<String>? = nil, for seer: Seer = .person
    )
        async throws -> ChangeBatch
    {
        let limit = max(1, min(limit, 10_000))
        return try await pool.read { db in
            let epoch = try Self.feedEpoch(db, for: seer)
            let latest = try Self.latestSeq(db)
            // A cursor before a removed deletion marker has missed that deletion.
            let floor = try Self.feedFloor(db)
            if let cursor, cursor.epoch != epoch || cursor.seq > latest || cursor.seq < floor {
                throw StoreError.cursorExpired
            }
            let start = cursor?.seq ?? 0
            var filter = "seq > ?"
            var arguments: StatementArguments = [start]
            if let client {
                filter += " AND client_id != ?"
                arguments += [client.rawValue]
            }
            if let tables {
                let names = tables.sorted()
                let marks = Array(repeating: "?", count: names.count).joined(separator: ", ")
                filter += " AND entity IN (\(marks))"
                arguments += StatementArguments(names)
            }
            arguments += [limit + 1]
            let rows = try Row.fetchAll(
                db, sql: "SELECT * FROM changes WHERE \(filter) ORDER BY seq LIMIT ?",
                arguments: arguments)
            let page = rows.prefix(limit)
            let changes = page.map { row in
                Change(
                    seq: row["seq"], entity: row["entity"], entityID: row["entity_id"],
                    op: Change.Op(rawValue: row["op"]) ?? .upsert,
                    clientID: ClientID(unchecked: row["client_id"]),
                    activityID: ActivityID(unchecked: row["activity_id"]),
                    at: Date(millis: row["at"]))
            }
            let hasMore = rows.count > limit
            // A full page stops at its last row; otherwise everything up to the end was seen.
            let last: Int64 = hasMore ? (page.last?["seq"] ?? start) : latest
            return ChangeBatch(
                changes: changes, cursor: FeedCursor(epoch: epoch, seq: last), hasMore: hasMore)
        }
    }

    /// A cursor at the newest change, for a client that only wants what happens from now on.
    public func feedCursor(for seer: Seer = .person) async throws -> FeedCursor {
        try await pool.read { db in
            FeedCursor(
                epoch: try Self.feedEpoch(db, for: seer),
                seq: try Self.latestSeq(db))
        }
    }

    /// The feed's newest position. Removing a deletion's markers can take the newest rows away,
    /// so it is never below the floor they leave.
    static func latestSeq(_ db: Database) throws -> Int64 {
        max(try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0, try feedFloor(db))
    }

    /// Agents have one of their own once anything was hidden or unhidden (`OutOfSight`).
    static func feedEpoch(_ db: Database, for seer: Seer = .person) throws -> String {
        if seer == .agent, let epoch = try OutOfSight.epochOfAgents(db) { return epoch }
        guard
            let epoch = try String.fetchOne(
                db, sql: "SELECT value FROM settings WHERE key = 'feed.epoch'")
        else { throw StoreError.notFound("feed.epoch") }
        return epoch
    }

    /// Gives the feed a new epoch. Seeded at creation, replaced on every restore. Written with
    /// rev 0: it is library bookkeeping, not a change clients sync.
    static func renewFeedEpoch(_ db: Database) throws {
        try db.execute(
            sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES ('feed.epoch', ?, 0)",
            arguments: [UUID().uuidString])
        try OutOfSight.forgetEpochOfAgents(db)
    }

    /// The newest change-feed sequence number (0 for an empty feed).
    public func latestChangeSeq() async throws -> Int64 {
        try await pool.read { db in
            try Self.latestSeq(db)
        }
    }

    // MARK: Activity and undo

    /// Recent activity, newest first, optionally for one batch.
    public func activity(batch: BatchID? = nil, limit: Int = 100) async throws -> [ActivityRecord] {
        try await pool.read { db in
            let rows =
                if let batch {
                    try Row.fetchAll(
                        db,
                        sql: """
                            SELECT \(Self.activityColumns) FROM activity WHERE batch_id = ?
                            ORDER BY id DESC LIMIT ?
                            """,
                        arguments: [batch.rawValue, limit])
                } else {
                    try Row.fetchAll(
                        db,
                        sql: """
                            SELECT \(Self.activityColumns) FROM activity ORDER BY id DESC LIMIT ?
                            """, arguments: [limit])
                }
            return rows.map(Self.activityRecord)
        }
    }

    /// The undos that undid these activities, by id: who undid each and when is read from the
    /// undo's own row, which is kept as long as what it undid (contract 0.16.0).
    public func undoRecords(of activities: [ActivityRecord]) async throws -> [ActivityID:
        ActivityRecord]
    {
        let ids = Set(activities.compactMap(\.undoneBy).map(\.rawValue))
        guard !ids.isEmpty else { return [:] }
        return try await pool.read { db in
            let marks = Array(repeating: "?", count: ids.count).joined(separator: ", ")
            let rows = try Row.fetchAll(
                db,
                sql: "SELECT \(Self.activityColumns) FROM activity WHERE id IN (\(marks))",
                arguments: StatementArguments(Array(ids)))
            return Dictionary(
                rows.map(Self.activityRecord).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        }
    }

    /// What `activityRecord` reads. Never the journals: one gesture on a large board can write
    /// more than a megabyte of them, and a page of the log is read after every change.
    static let activityColumns = """
        id, batch_id, client_id, client_kind, client_name, kind, summary, touched, at, undoes, \
        undoes_command, undoes_summary, undone_by, deleted, deleted_boards, cannot_undo, \
        read_calls, read_items
        """

    static func activityRecord(_ row: Row) -> ActivityRecord {
        ActivityRecord(
            id: ActivityID(unchecked: row["id"]), batchID: BatchID(unchecked: row["batch_id"]),
            clientID: ClientID(unchecked: row["client_id"]), clientKind: row["client_kind"],
            clientName: row["client_name"], kind: row["kind"],
            summary: (row["summary"] as String?).map(ActivitySentence.listed),
            touched: decodeTouched(row["touched"]), at: Date(millis: row["at"]),
            undoes: (row["undoes"] as String?).map(ActivityID.init(unchecked:)),
            undoesCommand: row["undoes_command"],
            undoesSummary: (row["undoes_summary"] as String?).map(ActivitySentence.listed),
            undoneBy: (row["undone_by"] as String?).map(ActivityID.init(unchecked:)),
            deleted: row["deleted"], deletedBoards: row["deleted_boards"],
            cannotUndo: row["cannot_undo"],
            read: (row["read_calls"] as Int?).map {
                API.ActivityRead(calls: $0, items: row["read_items"] ?? 0)
            })
    }

    /// Undoes one activity by replaying its inverse. The undo is itself an activity, so undoing
    /// it again redoes the original. Throws `undoConflict` (and changes nothing) if the rows were
    /// changed since, or if rows another client added later (outside this activity's batch)
    /// depend on what it would remove; `force` removes those too (the cascade is itself
    /// undoable). Returns the new activity's id, or nil if there was nothing to change.
    @discardableResult
    public func undo(
        _ activity: ActivityID, context: MutationContext? = nil, force: Bool = false
    ) async throws -> ActivityID? {
        try await undo(.activity(activity), context: context, force: force).first?.activity
    }

    /// Undoes one activity or a batch and reports each undone activity with the activity that
    /// records its undo. Throws `undoConflict` when the records were edited since (force or
    /// not) and `undoDependsOnLater` when another client added rows on top (unless `force`).
    /// `allows` is asked about each command to be undone, before anything is, and throws to refuse.
    public func undo(
        _ target: UndoTarget, context: MutationContext? = nil, force: Bool = false,
        allows: @escaping @Sendable (_ command: String) throws -> Void = { _ in }
    ) async throws -> [UndoStep] {
        let journals = try await journals(of: target)
        return try await undo(journals, context: context, force: force, allows: allows)
    }

    /// The journals of what is to be undone, read and decoded before the undo takes the writer: for
    /// tens of thousands of items that is two fifths of the work, and nobody waits for it. An
    /// activity's journals never change once written, but for a deletion forever that empties them,
    /// and such an activity then says that it cannot be undone. Everything else may change before
    /// the undo has the writer, so all else is looked at there: which activities there are to undo,
    /// and every row they changed.
    struct UndoJournals: Sendable {
        let target: UndoTarget
        fileprivate var decoded: [String: ActivityJournals] = [:]
    }

    struct ActivityJournals: Sendable {
        /// The rows the activity inserted, as it left them.
        let inserted: [InsertedRow]
        let inverse: [RowOp]

        /// `row` holds an activity's `forward` and `inverse`.
        init(_ row: Row) throws {
            inserted = try LibraryStore.insertedRows(Self.ops(row["forward"]))
            inverse = try Self.ops(row["inverse"])
        }

        private static func ops(_ json: String) throws -> [RowOp] {
            try JSONDecoder().decode([RowOp].self, from: Data(json.utf8)).unpacked()
        }

        /// Only what it did, for a look that undoes nothing.
        static func forward(_ db: Database, of activity: String) throws -> [RowOp]? {
            try String.fetchOne(
                db, sql: "SELECT forward FROM activity WHERE id = ?", arguments: [activity]
            ).map(ops)
        }

        static func read(_ db: Database, of activity: String) throws -> ActivityJournals? {
            try Row.fetchOne(
                db, sql: "SELECT forward, inverse FROM activity WHERE id = ?",
                arguments: [activity]
            ).map(ActivityJournals.init)
        }
    }

    /// Throws what the undo would when there is nothing to undo.
    func journals(of target: UndoTarget) async throws -> UndoJournals {
        var journals = UndoJournals(target: target)
        let ids = try await pool.read { db in
            try Self.toUndo(db, target)
                .filter { $0["cannot_undo"] as String? == nil && $0["read_calls"] as Int? == nil }
                .map { $0["id"] as String }
        }
        for id in ids {
            journals.decoded[id] = try await pool.read { db in try ActivityJournals.read(db, of: id)
            }
        }
        return journals
    }

    /// What an undo needs of each activity it takes back, but for its journals.
    static let undoColumns =
        "id, batch_id, client_id, kind, summary, undoes, undone_by, cannot_undo, read_calls"

    /// The activities to undo for `target`, in the order to undo them.
    private static func toUndo(_ db: Database, _ target: UndoTarget) throws -> [Row] {
        switch target {
        case .activity(let activity): [try oneToUndo(db, activity)]
        case .batch(let batch): try batchToUndo(db, batch)
        }
    }

    private static func oneToUndo(_ db: Database, _ activity: ActivityID) throws -> Row {
        guard
            let row = try Row.fetchOne(
                db, sql: "SELECT \(undoColumns) FROM activity WHERE id = ?",
                arguments: [activity.rawValue])
        else { throw StoreError.notFound(activity.rawValue) }
        if row["undone_by"] as String? != nil {
            throw StoreError.alreadyUndone(activity.rawValue)
        }
        return row
    }

    /// Undoes every not-yet-undone activity in a batch, newest first by change-feed order (ids
    /// only follow commit order within one process), in one transaction. An undo of another
    /// activity in the same batch is skipped: the two cancel out (the undone one is skipped as
    /// already undone), so undoing the batch never redoes what the batch itself took back.
    /// Returns the ids of the new activities (grouped in one new batch).
    @discardableResult
    public func undo(batch: BatchID, context: MutationContext? = nil, force: Bool = false)
        async throws -> [ActivityID]
    {
        try await undo(.batch(batch), context: context, force: force).map(\.activity)
    }

    static func batchToUndo(_ db: Database, _ batch: BatchID) throws -> [Row] {
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT \(undoColumns) FROM activity a WHERE batch_id = ? AND undone_by IS NULL
                AND read_calls IS NULL AND (undoes IS NULL
                    OR undoes NOT IN (SELECT id FROM activity WHERE batch_id = a.batch_id))
                ORDER BY (SELECT MIN(seq) FROM changes c WHERE c.activity_id = a.id) DESC
                """,
            arguments: [batch.rawValue])
        if rows.isEmpty {
            // A batch with nothing left to undo but reads: a read is never undone.
            if let read = try String.fetchOne(
                db, sql: "SELECT id FROM activity WHERE batch_id = ? AND read_calls IS NOT NULL",
                arguments: [batch.rawValue])
            {
                throw StoreError.cannotUndo(activity: read, reason: Self.nothingToUndo)
            }
            throw StoreError.notFound(batch.rawValue)
        }
        return rows
    }

    /// Undoes what `journals` was read for as it stands now, all of it in one transaction.
    func undo(
        _ journals: UndoJournals, context: MutationContext?, force: Bool = false,
        allows: @escaping @Sendable (String) throws -> Void = { _ in }
    ) async throws -> [UndoStep] {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        do {
            let (steps, left) = try await pool.write { [self] db -> ([UndoStep], Bool) in
                let rows = try Self.toUndo(db, journals.target)
                // One that is no longer kept cannot be undone, nor then the rest without it.
                for id in journals.decoded.keys where !rows.contains(where: { $0["id"] == id }) {
                    let kept = try Bool.fetchOne(
                        db, sql: "SELECT EXISTS (SELECT 1 FROM activity WHERE id = ?)",
                        arguments: [id])
                    if kept != true { throw StoreError.notFound(id) }
                }
                for row in rows where row["read_calls"] as Int? == nil {
                    if let command = try Self.commandUndone(db, row) { try allows(command) }
                }
                try OutOfSight.checkUndo(db, rows.map { $0["id"] }, for: context.seer)
                let undone = try undo(db, rows, journals.decoded, context, force: force, at: now)
                if case .batch(let batch) = journals.target,
                    rows.contains(where: { $0["kind"] == Self.moveKind })
                {
                    try Self.forgetMove(db, of: batch)
                }
                return undone
            }
            if left { await removeWhatLeft() }
            return steps
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }

    /// Undoes `rows` (`undoColumns`), in their order, each as an activity of its own; and whether a
    /// link's picture went with one.
    func undo(
        _ db: Database, _ rows: [Row], _ journals: [String: ActivityJournals],
        _ context: MutationContext, force: Bool, at now: Date
    ) throws -> ([UndoStep], Bool) {
        var created: [UndoStep] = []
        var left = false
        var grown: [String: BoardGrowth] = [:]
        var detailed = DetailGrowth()
        var searches = Set<String>()
        for row in rows {
            let target = ActivityID(unchecked: row["id"])
            if let missing = try Self.undoRefusal(db, row) { throw missing }
            // One that joined the batch since is read here.
            guard
                let journal = try journals[target.rawValue]
                    ?? ActivityJournals.read(db, of: target.rawValue)
            else { throw StoreError.notFound(target.rawValue) }
            // Also what did a move again: it is undone as the move is.
            let isMove = try Self.commandUndone(db, row) == Self.moveKind
            try Self.checkUnchanged(
                db, isMove ? MovedThings.held(journal.inserted) : journal.inserted, of: target)
            if isMove {
                let things = MovedThings(row, journal.inserted, force: force)
                try things.check(db)
                for one in MovedThings.changed(undoneBy: journal.inverse) {
                    try things.check(db, one, by: target.rawValue)
                }
            }
            let inverse = journal.inverse
            var tx = WriteTx(
                db: db, activityID: .generate(at: now), client: context.client, now: now.millis)
            tx.checkExpectations = true
            tx.trashDates = TrashDates(undoing: target)
            if !force { tx.undoGuard = (row["client_id"], row["batch_id"]) }
            if isMove {
                // All of them go, or this throws and nothing does.
                for case .delete("items", let key) in inverse {
                    if case .text(let id)? = key["id"] {
                        try MovedThings.dropSearchLine(db, of: id)
                    }
                }
            }
            for op in inverse.reversed() {
                if isMove,
                    try MovedThings.isGone(db, op)
                        || MovedThings.isTagInUse(db, op, journal.inserted)
                {
                    continue
                }
                try tx.apply(Self.withDigestOfItsFile(op, db, package))
            }
            // A part of a move of which nothing was left is undone all the same.
            guard isMove || !tx.isEmpty else { continue }
            left = left || inverse.contains(where: \.takesPicture)
            for track in tx.boards.all { grown[track.id, default: BoardGrowth()] += track.grown }
            detailed += DetailGrowth(tx)
            searches.formUnion(tx.searches)
            try Self.requeueRestoredItems(db, inverse: inverse)
            created.append(try recordUndo(db, &tx, of: row, context))
        }
        // Once all of a batch is undone: what one step adds, the next may take away.
        for (board, grown) in grown { try Self.checkRoom(db, grown, on: board) }
        try Self.checkDetails(db, detailed)
        try Self.checkSearches(db, searches)
        return (created, left)
    }

    /// Why an activity (`undoColumns`) cannot be undone, whatever became of what it changed.
    static func undoRefusal(_ db: Database, _ row: Row) throws -> StoreError? {
        let id: String = row["id"]
        if let reason = row["cannot_undo"] as String? {
            return .cannotUndo(activity: id, reason: reason)
        }
        if row["read_calls"] as Int? != nil {
            return .cannotUndo(activity: id, reason: nothingToUndo)
        }
        return try removedInUndoChain(db, row).map(StoreError.notFound)
    }

    /// Ends the undo of an activity (`undoColumns`): marks it undone and records what `tx` did. One
    /// that `cannotUndo` itself keeps no journal.
    func recordUndo(
        _ db: Database, _ tx: inout WriteTx, of row: Row, _ context: MutationContext,
        cannotUndo: String? = nil
    ) throws -> UndoStep {
        let target = ActivityID(unchecked: row["id"])
        // Marked through the write path, so the flip is in the feed and in this undo's inverse:
        // undoing the undo (a redo) clears it again, and the original's state follows along any
        // undo, redo, undo chain.
        try tx.update(
            "activity", key: ["id": .text(target.rawValue)],
            set: ["undone_by": .text(tx.activityID.rawValue)])
        tx.summary = ActivitySentence.undid(row["summary"])
        try record(
            db, &tx, kind: "history.undo", context: context, undoes: target,
            cannotUndo: cannotUndo)
        // What it reversed, copied now so it stays after that activity is removed (contract 0.16.0).
        try db.execute(
            sql: "UPDATE activity SET undoes_command = ?, undoes_summary = ? WHERE id = ?",
            arguments: [
                row["kind"] as String, row["summary"] as String?, tx.activityID.rawValue,
            ])
        return UndoStep(undone: target, activity: tx.activityID)
    }

    /// The command whose work undoing this activity takes back or, for an undo of an undo, does
    /// again. Nil when that activity is no longer kept: such an undo is refused as missing.
    static func commandUndone(_ db: Database, _ row: Row) throws -> String? {
        var (kind, undoes) = (row["kind"] as String, row["undoes"] as String?)
        while kind == "history.undo" {
            guard let id = undoes,
                let next = try Row.fetchOne(
                    db, sql: "SELECT kind, undoes FROM activity WHERE id = ?", arguments: [id])
            else { return nil }
            (kind, undoes) = (next["kind"], next["undoes"])
        }
        return kind
    }

    /// The first activity no longer kept that an undo (or an undo of an undo) names, if any.
    /// Undoing it would undo or redo that activity, which the thirty-day rules removed.
    static func removedInUndoChain(_ db: Database, _ row: Row) throws -> String? {
        var next = row["undoes"] as String?
        while let id = next {
            guard
                let undoes = try Row.fetchOne(
                    db, sql: "SELECT undoes FROM activity WHERE id = ?", arguments: [id])
            else { return id }
            next = undoes["undoes"] as String?
        }
        return nil
    }

    /// A row an activity inserted, with what the activity left in it.
    struct InsertedRow: Sendable {
        let table: String
        let key: SQLRow
        var row: SQLRow
    }

    /// The rows an activity inserted and did not delete again, from its `forward`.
    static func insertedRows(_ forward: [RowOp]) throws -> [InsertedRow] {
        var inserted: [String: InsertedRow] = [:]
        func id(_ table: String, _ key: SQLRow) -> String {
            table + "\u{0}" + key.keys.sorted().map { "\($0)=\(key[$0]!)" }.joined(separator: ",")
        }
        for op in forward {
            switch op {
            case .insert(let table, var row):
                var key = SQLRow()
                for column in try Schema.keyColumns(table) { key[column] = row[column] ?? .null }
                // A thing's row is recorded without what it had none of. A frame, a crop or a word of
                // what it is for that it was given since is an edit all the same.
                if table == "board_nodes" {
                    for column in ["parent_id", "item_id", "data", "take"] where row[column] == nil
                    {
                        row[column] = .null
                    }
                }
                // An item is recorded with its file, and a link by an earlier version without a word
                // of one. A picture it was given since is an edit all the same.
                if table == "items", row["original_path"] == nil { row["original_path"] = .null }
                inserted[id(table, key)] = InsertedRow(table: table, key: key, row: row)
            case .update(let table, let key, let values, _):
                // Most activities insert nothing, and change thousands of rows.
                if inserted.isEmpty { continue }
                for (column, value) in values { inserted[id(table, key)]?.row[column] = value }
            case .delete(let table, let key):
                if !inserted.isEmpty { inserted[id(table, key)] = nil }
            case .link, .updates: break  // Only in an inverse, and only as stored.
            }
        }
        return Array(inserted.values)
    }

    /// Undoing an insert deletes the row, which must not throw away edits made since: every
    /// row the activity inserted must still hold what the activity left in it (bookkeeping
    /// columns, and what ingest owns, aside). Otherwise `undoConflict`, force or not.
    static func checkUnchanged(
        _ db: Database, _ inserted: [InsertedRow], of activity: ActivityID
    ) throws {
        var trashDates = TrashDates(undoing: activity)
        let volatile: Set<String> = [
            "rev", "rid", "updated_at", "last_seen_at", "last_viewed_at", "view_count",
            "undone_by",
        ]
        // Ingest's own tables and `items` columns are skipped (`ingestOwnedTables`,
        // `ingestOwnedItemColumns` in LibraryStore+Ingest.swift): a new column or table that
        // ingest writes must be added there, or this check refuses the undo.
        for entry in inserted where !ingestOwnedTables.contains(entry.table) {
            let (table, key, row) = (entry.table, entry.key, entry.row)
            let columns = key.keys.sorted()
            let clause = columns.map { "\($0.quotedDatabaseIdentifier) = ?" }
                .joined(separator: " AND ")
            guard
                let current = try Row.fetchOne(
                    db.cachedStatement(
                        sql: "SELECT * FROM \(table.quotedDatabaseIdentifier) WHERE \(clause)"),
                    arguments: StatementArguments(columns.map { key[$0]!.databaseValue }))
            else { continue }
            let ingestOwned = table == "items" ? ingestOwnedItemColumns : []
            var now = SQLRow()
            for (column, value) in current { now[column] = SQLValue(value) }
            for (column, value) in row
            where !volatile.contains(column) && !ingestOwned.contains(column) {
                if WriteTx.same(now[column] ?? .null, value) { continue }
                // A place that emptied, or a thing whose frame went, was not edited.
                if try WriteTx.wasCleared(db, table, column, of: now, from: value) { continue }
                if try trashDates.onlyRenewed(db, table, column, of: now, from: value) { continue }
                if ["items", "collections", "boards"].contains(table),
                    case .text(let id)? = key["id"]
                {
                    throw StoreError.undoChanged(table: table, id: id, column: column)
                }
                throw StoreError.undoConflict("\(table).\(column) changed since")
            }
        }
    }
}
