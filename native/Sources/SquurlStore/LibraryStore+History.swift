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
        tables: Set<String>? = nil
    )
        async throws -> ChangeBatch
    {
        let limit = max(1, min(limit, 10_000))
        return try await pool.read { db in
            let epoch = try Self.feedEpoch(db)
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
    public func feedCursor() async throws -> FeedCursor {
        try await pool.read { db in
            FeedCursor(
                epoch: try Self.feedEpoch(db),
                seq: try Self.latestSeq(db))
        }
    }

    /// The feed's newest position. Removing a deletion's markers can take the newest rows away,
    /// so it is never below the floor they leave.
    static func latestSeq(_ db: Database) throws -> Int64 {
        max(try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0, try feedFloor(db))
    }

    static func feedEpoch(_ db: Database) throws -> String {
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
        switch target {
        case .activity(let activity):
            try await undoOne(activity, context: context, force: force, allows: allows)
        case .batch(let batch):
            try await undoBatch(batch, context: context, force: force, allows: allows)
        }
    }

    private func undoOne(
        _ activity: ActivityID, context: MutationContext?, force: Bool,
        allows: @escaping @Sendable (String) throws -> Void
    ) async throws -> [UndoStep] {
        try await undo(context: context, force: force, allows: allows) { db in
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT * FROM activity WHERE id = ?", arguments: [activity.rawValue])
            else { throw StoreError.notFound(activity.rawValue) }
            if row["undone_by"] as String? != nil {
                throw StoreError.alreadyUndone(activity.rawValue)
            }
            return [row]
        }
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

    private func undoBatch(
        _ batch: BatchID, context: MutationContext?, force: Bool,
        allows: @escaping @Sendable (String) throws -> Void
    ) async throws -> [UndoStep] {
        try await undo(context: context, force: force, allows: allows) { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT * FROM activity a WHERE batch_id = ? AND undone_by IS NULL
                    AND read_calls IS NULL AND (undoes IS NULL
                        OR undoes NOT IN (SELECT id FROM activity WHERE batch_id = a.batch_id))
                    ORDER BY (SELECT MIN(seq) FROM changes c WHERE c.activity_id = a.id) DESC
                    """,
                arguments: [batch.rawValue])
            if rows.isEmpty {
                // A batch with nothing left to undo but reads: a read is never undone.
                if let read = try String.fetchOne(
                    db,
                    sql: "SELECT id FROM activity WHERE batch_id = ? AND read_calls IS NOT NULL",
                    arguments: [batch.rawValue])
                {
                    throw StoreError.cannotUndo(activity: read, reason: Self.nothingToUndo)
                }
                throw StoreError.notFound(batch.rawValue)
            }
            return rows
        }
    }

    private func undo(
        context: MutationContext?, force: Bool,
        allows: @escaping @Sendable (String) throws -> Void,
        targets: @escaping @Sendable (Database) throws -> [Row]
    ) async throws -> [UndoStep] {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        let package = self.package
        do {
            let (steps, left) = try await pool.write { [self] db -> ([UndoStep], Bool) in
                var created: [UndoStep] = []
                var left = false
                var grown: [String: BoardGrowth] = [:]
                let rows = try targets(db)
                for row in rows where row["read_calls"] as Int? == nil {
                    if let command = try Self.commandUndone(db, row) { try allows(command) }
                }
                for row in rows {
                    let target = ActivityID(unchecked: row["id"])
                    if let reason = row["cannot_undo"] as String? {
                        throw StoreError.cannotUndo(activity: target.rawValue, reason: reason)
                    }
                    if row["read_calls"] as Int? != nil {
                        throw StoreError.cannotUndo(
                            activity: target.rawValue, reason: Self.nothingToUndo)
                    }
                    if let missing = try Self.removedInUndoChain(db, row) {
                        throw StoreError.notFound(missing)
                    }
                    let forward = try JSONDecoder().decode(
                        [RowOp].self, from: Data((row["forward"] as String).utf8)
                    ).unpacked()
                    try Self.checkInsertedRowsUnchanged(db, forward: forward, of: target)
                    let inverse = try JSONDecoder().decode(
                        [RowOp].self, from: Data((row["inverse"] as String).utf8)
                    ).unpacked()
                    var tx = WriteTx(
                        db: db, activityID: .generate(at: now), client: context.client,
                        now: now.millis)
                    tx.checkExpectations = true
                    tx.trashDates = TrashDates(undoing: target)
                    if !force { tx.undoGuard = (row["client_id"], row["batch_id"]) }
                    for op in inverse.reversed() {
                        try tx.apply(Self.withDigestOfItsFile(op, db, package))
                    }
                    guard !tx.isEmpty else { continue }
                    left = left || inverse.contains(where: \.takesPicture)
                    for track in tx.boards.all {
                        grown[track.id, default: BoardGrowth()] += track.grown
                    }
                    try Self.requeueRestoredItems(db, inverse: inverse)
                    // Marked through the write path, so the flip is in the feed and in this
                    // undo's inverse: undoing the undo (a redo) clears it again, and the
                    // original's state follows along any undo, redo, undo chain.
                    try tx.update(
                        "activity", key: ["id": .text(target.rawValue)],
                        set: ["undone_by": .text(tx.activityID.rawValue)])
                    tx.summary = ActivitySentence.undid(row["summary"])
                    try self.record(
                        db, &tx, kind: "history.undo", context: context, undoes: target)
                    // What it reversed, copied now so it stays after that activity is removed
                    // (contract 0.16.0).
                    try db.execute(
                        sql:
                            "UPDATE activity SET undoes_command = ?, undoes_summary = ? WHERE id = ?",
                        arguments: [
                            row["kind"] as String, row["summary"] as String?,
                            tx.activityID.rawValue,
                        ])
                    created.append(UndoStep(undone: target, activity: tx.activityID))
                }
                // Once all of a batch is undone: what one step adds, the next may take away.
                for (board, grown) in grown {
                    try Self.checkRoom(db, grown, on: board)
                }
                return (created, left)
            }
            if left { await removeWhatLeft() }
            return steps
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }

    /// The command whose work undoing this activity takes back or, for an undo of an undo, does
    /// again. Nil when that activity is no longer kept: such an undo is refused as missing.
    private static func commandUndone(_ db: Database, _ row: Row) throws -> String? {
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

    /// Undoing an insert deletes the row, which must not throw away edits made since: every
    /// row the activity inserted must still hold what the activity left in it (bookkeeping
    /// columns, and what ingest owns, aside). Otherwise `undoConflict`, force or not.
    static func checkInsertedRowsUnchanged(
        _ db: Database, forward: [RowOp], of activity: ActivityID
    ) throws {
        var expected: [String: (table: String, key: SQLRow, row: SQLRow)] = [:]
        func id(_ table: String, _ key: SQLRow) -> String {
            table + "\u{0}" + key.keys.sorted().map { "\($0)=\(key[$0]!)" }.joined(separator: ",")
        }
        for op in forward {
            switch op {
            case .insert(let table, var row):
                var key = SQLRow()
                for column in try Schema.keyColumns(table) { key[column] = row[column] ?? .null }
                // A thing's row is recorded without what it had none of. A frame or a crop it was
                // given since is an edit all the same.
                if table == "board_nodes" {
                    for column in ["parent_id", "item_id", "data"] where row[column] == nil {
                        row[column] = .null
                    }
                }
                // An item is recorded with its file, and a link by an earlier version without a word
                // of one. A picture it was given since is an edit all the same.
                if table == "items", row["original_path"] == nil { row["original_path"] = .null }
                expected[id(table, key)] = (table, key, row)
            case .update(let table, let key, let values, _):
                if var entry = expected[id(table, key)] {
                    for (column, value) in values { entry.row[column] = value }
                    expected[id(table, key)] = entry
                }
            case .delete(let table, let key):
                expected[id(table, key)] = nil
            case .link, .updates: break  // Only in an inverse, and only as stored.
            }
        }
        var trashDates = TrashDates(undoing: activity)
        let volatile: Set<String> = [
            "rev", "rid", "updated_at", "last_seen_at", "last_viewed_at", "view_count",
            "undone_by",
        ]
        // Ingest's own tables and `items` columns are skipped (`ingestOwnedTables`,
        // `ingestOwnedItemColumns` in LibraryStore+Ingest.swift): a new column or table that
        // ingest writes must be added there, or this check refuses the undo.
        for (table, key, row) in expected.values where !ingestOwnedTables.contains(table) {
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
                throw StoreError.undoConflict("\(table).\(column) changed since")
            }
        }
    }
}
