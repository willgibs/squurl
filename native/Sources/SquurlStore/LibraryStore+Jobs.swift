import Foundation
import GRDB
import SquurlModels

/// Work to put on the persistent queue.
public struct JobSpec: Sendable, Hashable {
    public var kind: String
    public var itemID: ItemID?
    /// At most one live job per key. Enqueueing a key whose job is queued or running does
    /// nothing; one whose job failed is queued again from scratch.
    public var dedupeKey: String?
    public var payload: String?
    /// Higher runs first.
    public var priority: Int
    /// Seconds to wait before the job may run.
    public var delay: TimeInterval

    public init(
        kind: String, itemID: ItemID? = nil, dedupeKey: String? = nil, payload: String? = nil,
        priority: Int = 0, delay: TimeInterval = 0
    ) {
        self.kind = kind
        self.itemID = itemID
        self.dedupeKey = dedupeKey
        self.payload = payload
        self.priority = priority
        self.delay = delay
    }
}

/// A job a worker has claimed.
public struct JobRecord: Sendable, Hashable {
    public let id: Int64
    public let kind: String
    public let itemID: ItemID?
    public let payload: String?
    /// Including this run.
    public let attempts: Int
    public let priority: Int
}

/// How many jobs are in each state.
public struct JobCounts: Sendable, Hashable {
    public var queued = 0
    public var running = 0
    public var failed = 0

    public init(queued: Int = 0, running: Int = 0, failed: Int = 0) {
        self.queued = queued
        self.running = running
        self.failed = failed
    }

    public var isIdle: Bool { queued == 0 && running == 0 }
}

/// The persistent job queue. Jobs are internal work, not user data: they bypass the change feed
/// and are not undoable. Each worker owns a kind prefix (`ingest.`), so lanes never claim each
/// other's jobs. Finished jobs are deleted; failed ones stay for inspection.
extension LibraryStore {
    /// Queues jobs in one transaction. A job already queued under the same key keeps its
    /// payload unless `replacingQueued` (a regenerate's forced job must not be swallowed by an
    /// unforced one that is still waiting).
    public func enqueue(_ specs: [JobSpec], replacingQueued: Bool = false) async throws {
        guard !specs.isEmpty else { return }
        let now = clock().millis
        try await pool.write { db in
            try Self.enqueue(specs, now: now, in: db, replacingQueued: replacingQueued)
        }
    }

    /// A job for an item that is gone (an add undone while its ingest ran) is dropped, not
    /// refused by the foreign key: the step that queued it has nothing left to hand on to.
    static func enqueue(
        _ specs: [JobSpec], now: Int64, in db: Database, replacingQueued: Bool = false
    ) throws {
        let statement = try db.cachedStatement(
            sql: """
                INSERT INTO jobs (kind, dedupe_key, item_id, payload, state, priority, attempts,
                                  run_after, created_at, updated_at, rev)
                SELECT ?, ?, ?, ?, 'queued', ?, 0, ?, ?, ?, 0
                WHERE ? IS NULL OR EXISTS (SELECT 1 FROM items WHERE id = ?)
                ON CONFLICT(dedupe_key) DO UPDATE SET
                    state = 'queued', payload = excluded.payload, priority = excluded.priority,
                    attempts = 0, run_after = excluded.run_after, last_error = NULL,
                    updated_at = excluded.updated_at
                WHERE jobs.state IN ('done', 'failed') OR (? AND jobs.state = 'queued')
                """)
        for spec in specs {
            try statement.execute(arguments: [
                spec.kind, spec.dedupeKey, spec.itemID?.rawValue, spec.payload, spec.priority,
                now + Int64(spec.delay * 1000), now, now, spec.itemID?.rawValue,
                spec.itemID?.rawValue, replacingQueued,
            ])
        }
    }

    /// No other job of the same item is running. A link's steps can be queued anew while one is at
    /// work on a picture it had before, and that one clears away what it wrote when it ends.
    private static let itemIsFree = """
        (item_id IS NULL OR item_id NOT IN
            (SELECT r.item_id FROM jobs r WHERE r.state = 'running' AND r.item_id IS NOT NULL))
        """

    /// The jobs that wait for a helper to read a PDF, and that no more than so many of them run.
    private static let pdfKinds = "('ingest.pdf', 'ingest.pages')"
    /// Those and the ones that wait for the helper that draws SVGs.
    private static let helperKinds = "('ingest.pdf', 'ingest.pages', 'ingest.drawing')"
    private static let pdfIsFree = """
        (kind NOT IN \(pdfKinds) OR (SELECT COUNT(*) FROM jobs p
            WHERE p.state = 'running' AND p.kind IN \(pdfKinds)) < ?4)
        """

    /// The jobs of one kind of worker: those that draw SVGs, or all others. Both when it is null.
    private static let laneIsMine = "(?1 IS NULL OR (kind = 'ingest.drawing') = ?1)"

    /// Claims up to `limit` ready jobs of kinds starting with `prefix` (highest priority, then
    /// newest first, so what was just added is not stuck behind a backlog of thousands) and
    /// marks them running. Counts the run as an attempt. Never two of one item at a time.
    ///
    /// `pdfs`: none that reads a PDF while so many do. They stand in line for one helper, which one
    /// PDF can keep for minutes, and pictures are not to wait behind them. `drawings`: only jobs that
    /// draw an SVG, or none of them.
    public func claimJobs(
        prefix: String, limit: Int, pdfs: Int = .max, drawings: Bool? = nil,
        priorities: Range<Int> = .min..<(.max)
    ) async throws -> [JobRecord] {
        let now = clock().millis
        return try await pool.write { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, kind, item_id, payload, attempts, priority FROM jobs
                    WHERE \(Self.laneIsMine) AND state = 'queued' AND run_after <= ?2
                        AND priority >= ?6 AND priority < ?7
                        AND kind LIKE ?3 ESCAPE '\\' AND \(Self.itemIsFree) AND \(Self.pdfIsFree)
                    ORDER BY priority DESC, id DESC LIMIT ?5
                    """,
                arguments: [
                    drawings, now, Self.likePrefix(prefix), pdfs, max(1, limit),
                    priorities.lowerBound, priorities.upperBound,
                ])
            var items = Set<String>()
            let update = try db.cachedStatement(
                sql: """
                    UPDATE jobs SET state = 'running', attempts = attempts + 1, updated_at = ?
                    WHERE id = ?
                    """)
            return try rows.compactMap { row in
                if let item: String = row["item_id"], !items.insert(item).inserted { return nil }
                let id: Int64 = row["id"]
                try update.execute(arguments: [now, id])
                return JobRecord(
                    id: id, kind: row["kind"],
                    itemID: (row["item_id"] as String?).map(ItemID.init(unchecked:)),
                    payload: row["payload"], attempts: (row["attempts"] as Int) + 1,
                    priority: row["priority"])
            }
        }
    }

    /// Deletes a finished job and queues its follow-ups in the same transaction, so a crash
    /// can neither lose the next step nor repeat this one.
    public func finishJob(_ id: Int64, enqueueing next: [JobSpec] = []) async throws {
        let now = clock().millis
        try await pool.write { db in
            try db.execute(sql: "DELETE FROM jobs WHERE id = ?", arguments: [id])
            try Self.enqueue(next, now: now, in: db)
        }
    }

    /// Puts a job back in the queue to run again after `delay` seconds.
    public func retryJob(_ id: Int64, error: String, delay: TimeInterval) async throws {
        let now = clock().millis
        try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', last_error = ?, run_after = ?, updated_at = ?
                    WHERE id = ?
                    """, arguments: [error, now + Int64(delay * 1000), now, id])
        }
    }

    /// Gives a claimed job back without counting the run (the worker was stopped).
    public func releaseJob(_ id: Int64) async throws {
        let now = clock().millis
        try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', attempts = MAX(attempts - 1, 0),
                        updated_at = ? WHERE id = ? AND state = 'running'
                    """, arguments: [now, id])
        }
    }

    /// Marks a job failed for good. It stays in the table with its error.
    public func failJob(_ id: Int64, error: String) async throws {
        let now = clock().millis
        try await pool.write { db in
            try db.execute(
                sql:
                    "UPDATE jobs SET state = 'failed', last_error = ?, updated_at = ? WHERE id = ?",
                arguments: [error, now, id])
        }
    }

    /// Startup recovery: only one process owns a library, so any job still marked running died
    /// with the last session. Jobs that already used all their attempts (the likely cause of a
    /// crash) fail instead of looping. Returns how many went back to the queue.
    @discardableResult
    public func recoverRunningJobs(prefix: String, maxAttempts: Int) async throws -> Int {
        let now = clock().millis
        return try await pool.write { db in
            let like = Self.likePrefix(prefix)
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'failed', last_error = '\(Self.stopped)',
                        updated_at = ?
                    WHERE state = 'running' AND kind LIKE ? ESCAPE '\\' AND attempts >= ?
                    """, arguments: [now, like, maxAttempts])
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', updated_at = ?
                    WHERE state = 'running' AND kind LIKE ? ESCAPE '\\'
                    """, arguments: [now, like])
            return db.changesCount
        }
    }

    /// Queues every failed job of this prefix again, from scratch.
    @discardableResult
    public func retryFailedJobs(prefix: String) async throws -> Int {
        let now = clock().millis
        return try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', attempts = 0, last_error = NULL,
                        run_after = 0, updated_at = ?
                    WHERE state = 'failed' AND kind LIKE ? ESCAPE '\\'
                    """, arguments: [now, Self.likePrefix(prefix)])
            return db.changesCount
        }
    }

    /// What the error of a parked job begins with when it says nothing of the file.
    public static let passing = "passing: "
    /// Squurl stopped while it ran says nothing of the file either: none can end more than its helper.
    private static let parked = """
        state = 'failed' AND kind IN \(helperKinds)
            AND (last_error LIKE '\(passing)%' OR last_error = '\(stopped)')
        """
    private static let stopped = "stopped while running"

    /// Every PDF and SVG that waits for its helper, for a start: it was given up on in an earlier run
    /// for a reason that may have passed, or that run ended before its turn. It has one try now, after
    /// all that is saved in this run (`IngestPipeline.Payload.once`), so that one that never comes to
    /// an end costs little at a start. Waiting at a start is what says that it was there before, so
    /// nothing is counted or kept for it. Among themselves they go in the order of
    /// `IngestPipeline.Step.waitingPriority`.
    public func tryWaitingOnce() async throws {
        let now = clock().millis
        // One that says nothing has what the worker takes it for.
        let payload = #"iif(json_valid(payload), payload, '{"force":false}')"#
        try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', attempts = 0, last_error = NULL, run_after = 0,
                        updated_at = ?, payload = json_set(\(payload), '$.once', json('true')),
                        priority = CASE WHEN json_extract(\(payload), '$.again') THEN 0
                            WHEN kind = 'ingest.pdf' THEN 2 ELSE 1 END
                    WHERE (state = 'queued' AND kind IN \(Self.helperKinds)) OR (\(Self.parked))
                    """, arguments: [now])
        }
    }

    /// Puts a PDF or an SVG that waits for its helper before all others. False when it does not wait,
    /// or waits for quiet: whoever cannot wait for that queues it anew.
    public func tryNext(_ id: ItemID) async throws -> Bool {
        let waits = """
            state = 'queued' AND kind IN \(Self.helperKinds) AND item_id = ?
                AND json_extract(payload, '$.calm') IS NOT 1
            """
        let found = try await pool.read { db in
            try Bool.fetchOne(
                db, sql: "SELECT EXISTS (SELECT 1 FROM jobs WHERE \(waits))",
                arguments: [id.rawValue]) ?? false
        }
        guard found else { return false }
        return try await pool.write { db in
            try db.execute(
                sql: "UPDATE jobs SET priority = 40, run_after = 0 WHERE \(waits)",
                arguments: [id.rawValue])
            return db.changesCount > 0
        }
    }

    /// Whether this PDF or SVG was given up on for a reason that may have passed.
    public func isParked(_ id: ItemID) async throws -> Bool {
        try await pool.read { db in
            try Bool.fetchOne(
                db,
                sql: "SELECT EXISTS (SELECT 1 FROM jobs WHERE item_id = ? AND \(Self.parked))",
                arguments: [id.rawValue]) ?? false
        }
    }

    /// Job counts by state for this prefix.
    public func jobCounts(prefix: String) async throws -> JobCounts {
        try await pool.read { db in
            var counts = JobCounts()
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT state, COUNT(*) AS n FROM jobs
                    WHERE kind LIKE ? ESCAPE '\\' GROUP BY state
                    """, arguments: [Self.likePrefix(prefix)])
            for row in rows {
                let n: Int = row["n"]
                switch row["state"] as String {
                case "queued": counts.queued = n
                case "running": counts.running = n
                case "failed": counts.failed = n
                default: break
                }
            }
            return counts
        }
    }

    /// Whether any job of this prefix is queued or running. Stops at the first one, where
    /// `jobCounts` reads them all.
    public func hasJobsLeft(prefix: String) async throws -> Bool {
        try await pool.read { db in
            try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM jobs WHERE state IN ('queued', 'running')
                                   AND kind LIKE ? ESCAPE '\\')
                    """, arguments: [Self.likePrefix(prefix)]) ?? false
        }
    }

    /// Seconds until the earliest queued job is ready (below zero when one is ready now); nil
    /// when none is queued, or those that are wait for a running one, whose worker looks again when
    /// it ends. By the library's own clock, as `claimJobs` judges it.
    public func untilNextJob(
        prefix: String, pdfs: Int = .max, drawings: Bool? = nil,
        priorities: Range<Int> = .min..<(.max)
    ) async throws -> TimeInterval? {
        let now = clock().millis
        return try await pool.read { db in
            try Int64.fetchOne(
                db,
                sql: """
                    SELECT MIN(run_after) FROM jobs
                    WHERE \(Self.laneIsMine) AND ?2 IS NOT NULL AND state = 'queued'
                        AND priority >= ?5 AND priority < ?6
                        AND kind LIKE ?3 ESCAPE '\\' AND \(Self.itemIsFree) AND \(Self.pdfIsFree)
                    """,
                arguments: [
                    drawings, now, Self.likePrefix(prefix), pdfs, priorities.lowerBound,
                    priorities.upperBound,
                ]
            ).map { TimeInterval($0 - now) / 1000 }
        }
    }

    /// Why the newest failed job of this prefix failed, per item. For diagnostics.
    public func failedJobErrors(prefix: String, limit: Int = 100) async throws -> [(
        ItemID?, String, String
    )] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT item_id, kind, last_error FROM jobs
                    WHERE state = 'failed' AND kind LIKE ? ESCAPE '\\' ORDER BY id LIMIT ?
                    """, arguments: [Self.likePrefix(prefix), limit]
            ).map { row in
                (
                    (row["item_id"] as String?).map(ItemID.init(unchecked:)), row["kind"],
                    row["last_error"] ?? ""
                )
            }
        }
    }

    private static func likePrefix(_ prefix: String) -> String {
        var escaped = ""
        for character in prefix {
            if "\\%_".contains(character) { escaped.append("\\") }
            escaped.append(character)
        }
        return escaped + "%"
    }
}
