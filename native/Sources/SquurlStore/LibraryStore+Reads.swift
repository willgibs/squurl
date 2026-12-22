import Foundation
import GRDB
import SquurlModels

// Reads by an agent or the command line in the activity record (contract 0.14.0;
// packages/api/README.md, "Reads").

extension LibraryStore {
    /// The CONFLICT reason `undo` answers for a read: it changed nothing.
    static let nothingToUndo = "nothing_to_undo"
    /// A read joins a read of the same command younger than this, in milliseconds.
    static let readMergeMillis: Int64 = 60_000

    /// Refuses a read that `recordRead` would refuse for its batch: asked first by one that is much
    /// work.
    public func checkReadBatch(_ context: MutationContext) async throws {
        try await pool.read { db in try Self.checkBatch(db, context) }
    }

    private static func checkBatch(_ db: Database, _ context: MutationContext) throws {
        if try Bool.fetchOne(
            db,
            sql: "SELECT EXISTS (SELECT 1 FROM activity WHERE batch_id = ? AND client_id != ?)",
            arguments: [context.batch.rawValue, context.client.rawValue]) == true
        {
            throw StoreError.batchOfAnotherClient(context.batch.rawValue)
        }
    }

    /// Records a read: it joins the client's newest read of the same command, whatever its batch
    /// and whatever reads of other commands came after it, when that read is less than 60 seconds
    /// old and the client has recorded no change since (`calls` and `items` grow, `at` becomes
    /// now, the sentence is written again; the activity keeps its id and place); otherwise it is
    /// a new activity in the context's batch, with empty journals, nothing in the change feed and
    /// `rev` at the feed's position. Counts only. Answers the activity and its batch. Throws when
    /// it cannot be written (`batchOfAnotherClient` for a batch another client wrote in first), so
    /// the read is refused rather than answered unrecorded.
    public func recordRead(_ command: String, items: Int, context: MutationContext) async throws
        -> (activity: ActivityID, batch: BatchID)
    {
        let now = clock()
        do {
            return try await pool.write { db in
                try Self.checkBatch(db, context)
                if let newest = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT id, batch_id, at, read_calls, read_items FROM activity
                        WHERE client_id = ? AND kind = ? AND read_calls IS NOT NULL
                          AND id > COALESCE((
                              SELECT id FROM activity WHERE client_id = ? AND read_calls IS NULL
                              ORDER BY id DESC LIMIT 1), '')
                        ORDER BY id DESC LIMIT 1
                        """,
                    arguments: [context.client.rawValue, command, context.client.rawValue]),
                    let calls = newest["read_calls"] as Int?,
                    now.millis - (newest["at"] as Int64) < Self.readMergeMillis
                {
                    let id: String = newest["id"]
                    let read = API.ActivityRead(
                        calls: calls + 1, items: (newest["read_items"] as Int? ?? 0) + items)
                    try db.execute(
                        sql: """
                            UPDATE activity SET read_calls = ?, read_items = ?, at = ?, summary = ?
                            WHERE id = ?
                            """,
                        arguments: [
                            read.calls, read.items, now.millis,
                            ActivitySentence.read(command, read), id,
                        ])
                    return (ActivityID(unchecked: id), BatchID(unchecked: newest["batch_id"]))
                }
                let id = ActivityID.generate(at: now)
                let read = API.ActivityRead(calls: 1, items: items)
                let writer = try Self.writer(db, context)
                try db.execute(
                    sql: """
                        INSERT INTO activity
                            (id, batch_id, client_id, kind, summary, at, forward, inverse, rev,
                             client_kind, client_name, read_calls, read_items)
                        VALUES (?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, ?)
                        """,
                    arguments: [
                        id.rawValue, context.batch.rawValue, context.client.rawValue, command,
                        ActivitySentence.read(command, read), now.millis, try Self.latestSeq(db),
                        writer.kind, writer.name, read.calls, read.items,
                    ])
                return (id, context.batch)
            }
        } catch let error as DatabaseError {
            throw Self.translate(error)
        }
    }
}
