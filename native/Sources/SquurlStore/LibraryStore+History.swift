import Foundation
import GRDB
import SquurlModels

extension LibraryStore {
    // MARK: Change feed

    /// Changes after `cursor` (nil for the beginning), oldest first. Pass `excluding` to skip a
    /// client's own writes (echo suppression); the returned cursor still moves past them.
    /// Throws `cursorExpired` for a cursor from before a restore.
    public func changes(
        after cursor: FeedCursor? = nil, limit: Int = 500, excluding client: ClientID? = nil
    )
        async throws -> ChangeBatch
    {
        let limit = max(1, min(limit, 10_000))
        return try await pool.read { db in
            let epoch = try Self.feedEpoch(db)
            if let cursor, cursor.epoch != epoch { throw StoreError.cursorExpired }
            let start = cursor?.seq ?? 0
            // Scan a bounded window of sequence numbers so a long run of excluded rows
            // cannot make one call unbounded.
            let window = try Row.fetchAll(
                db,
                sql: "SELECT * FROM changes WHERE seq > ? ORDER BY seq LIMIT ?",
                arguments: [start, limit])
            let changes = window.compactMap { row -> Change? in
                let clientID = ClientID(unchecked: row["client_id"])
                if let client, clientID == client { return nil }
                return Change(
                    seq: row["seq"], entity: row["entity"], entityID: row["entity_id"],
                    op: Change.Op(rawValue: row["op"]) ?? .upsert, clientID: clientID,
                    activityID: ActivityID(unchecked: row["activity_id"]),
                    at: Date(millis: row["at"]))
            }
            let last: Int64 = window.last?["seq"] ?? start
            return ChangeBatch(
                changes: changes, cursor: FeedCursor(epoch: epoch, seq: last),
                hasMore: window.count == limit)
        }
    }

    /// A cursor at the newest change, for a client that only wants what happens from now on.
    public func feedCursor() async throws -> FeedCursor {
        try await pool.read { db in
            FeedCursor(
                epoch: try Self.feedEpoch(db),
                seq: try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0)
        }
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
            try Int64.fetchOne(db, sql: "SELECT MAX(seq) FROM changes") ?? 0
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
                        sql: "SELECT * FROM activity WHERE batch_id = ? ORDER BY id DESC LIMIT ?",
                        arguments: [batch.rawValue, limit])
                } else {
                    try Row.fetchAll(
                        db, sql: "SELECT * FROM activity ORDER BY id DESC LIMIT ?",
                        arguments: [limit])
                }
            return rows.map(Self.activityRecord)
        }
    }

    static func activityRecord(_ row: Row) -> ActivityRecord {
        ActivityRecord(
            id: ActivityID(unchecked: row["id"]), batchID: BatchID(unchecked: row["batch_id"]),
            clientID: ClientID(unchecked: row["client_id"]), kind: row["kind"],
            summary: row["summary"], at: Date(millis: row["at"]),
            undoes: (row["undoes"] as String?).map(ActivityID.init(unchecked:)),
            undoneBy: (row["undone_by"] as String?).map(ActivityID.init(unchecked:)))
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
        try await undo(context: context, force: force) { db in
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT * FROM activity WHERE id = ?", arguments: [activity.rawValue])
            else { throw StoreError.notFound(activity.rawValue) }
            if row["undone_by"] as String? != nil {
                throw StoreError.alreadyUndone(activity.rawValue)
            }
            return [row]
        }.first
    }

    /// Undoes every not-yet-undone activity in a batch, newest first by change-feed order (ids
    /// only follow commit order within one process), in one transaction.
    /// Returns the ids of the new activities (grouped in one new batch).
    @discardableResult
    public func undo(batch: BatchID, context: MutationContext? = nil, force: Bool = false)
        async throws -> [ActivityID]
    {
        try await undo(context: context, force: force) { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT * FROM activity a WHERE batch_id = ? AND undone_by IS NULL
                    ORDER BY (SELECT MIN(seq) FROM changes c WHERE c.activity_id = a.id) DESC
                    """,
                arguments: [batch.rawValue])
            if rows.isEmpty { throw StoreError.notFound(batch.rawValue) }
            return rows
        }
    }

    private func undo(
        context: MutationContext?, force: Bool,
        targets: @escaping @Sendable (Database) throws -> [Row]
    ) async throws -> [ActivityID] {
        let context = context ?? MutationContext(client: appClientID)
        let now = clock()
        do {
            return try await pool.write { db in
                var created: [ActivityID] = []
                for row in try targets(db) {
                    let target = ActivityID(unchecked: row["id"])
                    let inverse = try JSONDecoder().decode(
                        [RowOp].self, from: Data((row["inverse"] as String).utf8))
                    var tx = WriteTx(
                        db: db, activityID: .generate(at: now), client: context.client,
                        now: now.millis)
                    tx.checkExpectations = true
                    if !force { tx.undoGuard = (row["client_id"], row["batch_id"]) }
                    for op in inverse.reversed() { try tx.apply(op) }
                    guard !tx.isEmpty else { continue }
                    // Marked through the write path, so the flip is in the feed and in this
                    // undo's inverse: undoing the undo (a redo) clears it again, and the
                    // original's state follows along any undo, redo, undo chain.
                    try tx.update(
                        "activity", key: ["id": .text(target.rawValue)],
                        set: ["undone_by": .text(tx.activityID.rawValue)])
                    try Self.recordActivity(
                        db, tx: tx, kind: "history.undo", context: context, undoes: target)
                    created.append(tx.activityID)
                }
                return created
            }
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }
}
