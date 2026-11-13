import Foundation
import GRDB
import SquurlModels

extension LibraryStore {
    // MARK: Change feed

    /// Changes after `cursor` (0 for the beginning), oldest first. Pass `excluding` to skip a
    /// client's own writes (echo suppression); the returned cursor still moves past them.
    public func changes(
        after cursor: Int64 = 0, limit: Int = 500, excluding client: ClientID? = nil
    )
        async throws -> ChangeBatch
    {
        let limit = max(1, min(limit, 10_000))
        return try await pool.read { db in
            // Scan a bounded window of sequence numbers so a long run of excluded rows
            // cannot make one call unbounded.
            let window = try Row.fetchAll(
                db,
                sql: "SELECT * FROM changes WHERE seq > ? ORDER BY seq LIMIT ?",
                arguments: [cursor, limit])
            let changes = window.compactMap { row -> Change? in
                let clientID = ClientID(unchecked: row["client_id"])
                if let client, clientID == client { return nil }
                return Change(
                    seq: row["seq"], entity: row["entity"], entityID: row["entity_id"],
                    op: Change.Op(rawValue: row["op"]) ?? .upsert, clientID: clientID,
                    activityID: ActivityID(unchecked: row["activity_id"]),
                    at: Date(millis: row["at"]))
            }
            let last: Int64 = window.last?["seq"] ?? cursor
            return ChangeBatch(changes: changes, cursor: last, hasMore: window.count == limit)
        }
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
    /// changed since. Returns the new activity's id, or nil if there was nothing to change.
    @discardableResult
    public func undo(_ activity: ActivityID, context: MutationContext? = nil) async throws
        -> ActivityID?
    {
        try await undo(context: context) { db in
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

    /// Undoes every not-yet-undone activity in a batch, newest first, in one transaction.
    /// Returns the ids of the new activities (grouped in one new batch).
    @discardableResult
    public func undo(batch: BatchID, context: MutationContext? = nil) async throws -> [ActivityID] {
        try await undo(context: context) { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT * FROM activity WHERE batch_id = ? AND undone_by IS NULL
                    ORDER BY id DESC
                    """,
                arguments: [batch.rawValue])
            if rows.isEmpty { throw StoreError.notFound(batch.rawValue) }
            return rows
        }
    }

    private func undo(
        context: MutationContext?, targets: @escaping @Sendable (Database) throws -> [Row]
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
                    for op in inverse.reversed() { try tx.apply(op) }
                    guard !tx.isEmpty else { continue }
                    try Self.recordActivity(
                        db, tx: tx, kind: "history.undo", context: context, undoes: target)
                    try db.execute(
                        sql: "UPDATE activity SET undone_by = ?, rev = ? WHERE id = ?",
                        arguments: [tx.activityID.rawValue, tx.lastSeq, target.rawValue])
                    // Undoing an undo is a redo: the original counts as live again.
                    if let original = row["undoes"] as String? {
                        try db.execute(
                            sql: "UPDATE activity SET undone_by = NULL, rev = ? WHERE id = ?",
                            arguments: [tx.lastSeq, original])
                    }
                    created.append(tx.activityID)
                }
                return created
            }
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }
}
