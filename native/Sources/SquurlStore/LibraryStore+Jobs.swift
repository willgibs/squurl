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

/// A job that was given up on for a reason that may have passed.
public struct ParkedStep: Sendable, Hashable {
    public let id: Int64
    public let itemID: ItemID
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
    /// draw an SVG, or none of them. `item`: only its own, and none that waits for a helper.
    public func claimJobs(
        prefix: String, limit: Int, pdfs: Int = .max, drawings: Bool? = nil,
        priorities: Range<Int> = .min..<(.max), of item: ItemID? = nil
    ) async throws -> [JobRecord] {
        // Said only where one is named, so that all others are found by the index they are ordered by.
        let isIts = item == nil ? "?7 IS NULL" : "item_id = ?7 AND kind NOT IN \(Self.helperKinds)"
        let now = clock().millis
        return try await pool.write { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, kind, item_id, payload, attempts, priority FROM jobs
                    WHERE \(Self.laneIsMine) AND state = 'queued' AND run_after <= ?2
                        AND priority >= ?6 AND priority < ?8 AND \(isIts)
                        AND kind LIKE ?3 ESCAPE '\\' AND \(Self.itemIsFree) AND \(Self.pdfIsFree)
                    ORDER BY priority DESC, id DESC LIMIT ?5
                    """,
                arguments: [
                    drawings, now, Self.likePrefix(prefix), pdfs, max(1, limit),
                    priorities.lowerBound, item?.rawValue, priorities.upperBound,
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

    /// Marks a job failed for good. It stays in the table with its error. `isOut`: it was given up on,
    /// and is at work all the same, so it can still end Squurl (`recoverRunningJobs`).
    public func failJob(_ id: Int64, error: String, isOut: Bool = false) async throws {
        let now = clock().millis
        try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'failed', last_error = ?1, updated_at = ?2,
                        payload = CASE WHEN ?3 THEN json_set(\(Self.payload), '$.out', json('true'))
                            WHEN \(Self.isOut) THEN json_remove(payload, '$.out') ELSE payload END
                    WHERE id = ?4
                    """, arguments: [error, now, isOut, id])
        }
    }

    /// The payload of a job, and for one that says nothing what the worker takes it for.
    private static let payload = #"iif(json_valid(payload), payload, '{"force":false}')"#
    private static let isOut =
        "(json_valid(payload) AND json_extract(payload, '$.out') IS NOT NULL)"

    /// Squurl was closed: what is still out ends with it, and did not end it.
    public func forgetDecodesOut() async throws {
        try await pool.write { try Self.forgetDecodesOut(in: $0) }
    }

    private static func forgetDecodesOut(in db: Database) throws {
        try db.execute(
            sql: """
                UPDATE jobs SET payload = json_remove(payload, '$.out')
                WHERE state = 'failed' AND kind LIKE 'ingest.%' AND \(isOut)
                """)
    }

    /// Startup recovery: only one process owns a library, so any job still marked running died
    /// with the last session. Jobs that already used all their attempts (the likely cause of a
    /// crash) fail instead of looping. Returns how many went back to the queue.
    ///
    /// A decode can end Squurl long after its job was given up on for now, and that job is tried again
    /// with its attempts forgotten. So the ends of Squurl that a job was at work at are counted beside
    /// them (`stops` in its payload), and `maxAttempts` of those are as many as it gets.
    ///
    /// `wasEnded`: false when Squurl was closed, and only had no room to say so in the rows. Then none
    /// of this is held against any of them.
    @discardableResult
    public func recoverRunningJobs(
        prefix: String, maxAttempts: Int, wasEnded: Bool = true
    ) async throws -> Int {
        let now = clock().millis
        return try await pool.write { db in
            let like = Self.likePrefix(prefix)
            guard wasEnded else {
                try Self.forgetDecodesOut(in: db)
                try db.execute(
                    sql: """
                        UPDATE jobs SET state = 'queued', attempts = MAX(attempts - 1, 0),
                            updated_at = ? WHERE state = 'running' AND kind LIKE ? ESCAPE '\\'
                        """, arguments: [now, like])
                return db.changesCount
            }
            let stops = "COALESCE(json_extract(\(Self.payload), '$.stops'), 0)"
            // Given up on for good before its ends were counted. A full disk left the same words, as
            // nobody could write that the step had come to an end, so each has one try more, in its turn
            // among those that wait (`nextParked`). One that does end Squurl has had its last with that.
            try db.execute(
                sql: """
                    UPDATE jobs SET last_error = '\(Self.passing)\(Self.stopped)',
                        payload = json_set(\(Self.payload), '$.stops', ?2 - 1)
                    WHERE state = 'failed' AND kind LIKE ?1 ESCAPE '\\'
                        AND kind NOT IN \(Self.helperKinds) AND last_error = '\(Self.stopped)'
                        AND json_extract(\(Self.payload), '$.stops') IS NULL
                    """, arguments: [like, maxAttempts])
            try db.execute(
                sql: """
                    UPDATE jobs SET payload = json_set(json_remove(\(Self.payload), '$.out'),
                                                       '$.stops', \(stops) + 1),
                        state = iif(\(stops) + 1 >= ?2, 'failed', state),
                        last_error = iif(\(stops) + 1 >= ?2, '\(Self.stopped)', last_error)
                    WHERE kind LIKE ?1 ESCAPE '\\' AND kind NOT IN \(Self.helperKinds)
                        AND (state = 'running' OR (state = 'failed' AND \(Self.isOut)))
                    """, arguments: [like, maxAttempts])
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'failed', last_error = '\(Self.stopped)',
                        updated_at = ?
                    WHERE state = 'running' AND kind LIKE ? ESCAPE '\\' AND attempts >= ?
                        AND kind IN \(Self.helperKinds)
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
    /// And when the item waits for it still: the Mac had no time, and it is tried again in this run.
    public static let waiting = "passing: not now: "
    /// Of steps that end no more than their helper, one that ran when Squurl stopped says nothing of the
    /// file either. Of the others it may have been what stopped it. Those were parked without a word for
    /// what passes before there was one: what they say of a file has always begun with "unreadable".
    private static let parked = """
        state = 'failed' AND kind LIKE 'ingest.%' AND (last_error LIKE '\(passing)%'
            OR (kind IN \(helperKinds) AND last_error = '\(stopped)')
            OR (kind NOT IN \(helperKinds) AND last_error NOT LIKE 'unreadable: %'
                AND last_error <> '\(stopped)'))
        """
    private static let stopped = "stopped while running"

    /// Whether a picture is still to come of an item, with the item's row at hand: a step to it waits,
    /// runs, or had no time and is tried again. The words of a PDF's pages are none.
    static let isComing = """
        EXISTS (SELECT 1 FROM jobs w WHERE w.item_id = items.id
                AND w.kind IN ('ingest.probe', 'ingest.small', 'ingest.pdf', 'ingest.drawing')
                AND (w.state IN ('queued', 'running')
                     OR (w.state = 'failed' AND w.last_error LIKE '\(waiting)%')))
        """

    /// Every PDF and SVG that waits for its helper, for a start: it was given up on in an earlier run
    /// for a reason that may have passed, or that run ended before its turn. It has one try now, after
    /// all that is saved in this run (`IngestPipeline.Payload.once`), so that one that never comes to
    /// an end costs little at a start. Waiting at a start is what says that it was there before, so
    /// nothing is counted or kept for it. Among themselves they go in the order of
    /// `IngestPipeline.Step.waitingPriority`.
    public func tryWaitingOnce() async throws {
        let now = clock().millis
        let payload = Self.payload
        try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', attempts = 0, last_error = NULL, run_after = 0,
                        updated_at = ?, payload = json_set(\(payload), '$.once', json('true')),
                        priority = CASE WHEN json_extract(\(payload), '$.again') THEN 0
                            WHEN kind = 'ingest.pdf' THEN 2 ELSE 1 END
                    WHERE kind IN \(Self.helperKinds) AND (state = 'queued' OR (\(Self.parked)))
                    """, arguments: [now])
        }
    }

    /// The step to try again now, of those that were given up on for a reason that may have passed: the
    /// newest item's that is not among `tried`, else that of the first of `tried` there is one of.
    /// Never one of `over`.
    public func nextParked(tried: [ItemID], over: [ItemID]) async throws -> ParkedStep? {
        try await pool.read { db in
            func step(_ which: String, _ ids: [ItemID]) throws -> ParkedStep? {
                try Row.fetchOne(
                    db,
                    sql: "SELECT id, item_id FROM jobs WHERE \(Self.parked) AND item_id \(which)",
                    arguments: [try Self.jsonList(ids.map(\.rawValue))]
                ).map { ParkedStep(id: $0["id"], itemID: ItemID(unchecked: $0["item_id"])) }
            }
            let new = "NOT IN (SELECT value FROM json_each(?)) ORDER BY item_id DESC LIMIT 1"
            if let step = try step(new, tried + over) { return step }
            for id in tried {
                if let step = try step("IN (SELECT value FROM json_each(?)) LIMIT 1", [id]) {
                    return step
                }
            }
            return nil
        }
    }

    /// Queues a parked step for one more try, behind all that waits. False when it is not parked any
    /// more. `runs` in its payload counts those in which it was given up on while others had time.
    public func tryLater(_ step: ParkedStep, priority: Int) async throws -> Bool {
        let now = clock().millis
        let payload = Self.payload
        return try await pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'queued', attempts = 0, last_error = NULL, run_after = 0,
                        updated_at = ?, priority = ?,
                        payload = json_set(\(payload), '$.once', json('true'),
                            '$.later', json('true'),
                            '$.runs', COALESCE(json_extract(\(payload), '$.runs'), 0)
                                + (last_error LIKE '\(Self.leftAlone)%'))
                    WHERE id = ? AND \(Self.parked)
                    """, arguments: [now, priority, step.id])
            return db.changesCount > 0
        }
    }

    /// What the error begins with of a step that had no time while others had, and is left alone until
    /// the next start.
    public static let leftAlone = "passing: left alone: "

    /// Whether a step of this item waits or runs.
    public func hasJobsLeft(of id: ItemID, prefix: String) async throws -> Bool {
        try await pool.read { db in
            try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM jobs WHERE item_id = ?
                                   AND state IN ('queued', 'running') AND kind LIKE ? ESCAPE '\\')
                    """, arguments: [id.rawValue, Self.likePrefix(prefix)]) ?? false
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
                sql: "UPDATE jobs SET priority = MAX(priority, 40), run_after = 0 WHERE \(waits)",
                arguments: [id.rawValue])
            return db.changesCount > 0
        }
    }

    /// Whether a step of this item was given up on for a reason that may have passed.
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
    /// `jobCounts` reads them all. `besidesCalm`: other than those that wait for quiet themselves.
    public func hasJobsLeft(prefix: String, besidesCalm: Bool = false) async throws -> Bool {
        try await pool.read { db in
            try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM jobs WHERE state IN ('queued', 'running')
                                   AND kind LIKE ?1 ESCAPE '\\'
                                   AND (?2 = 0 OR json_extract(payload, '$.calm') IS NOT 1))
                    """, arguments: [Self.likePrefix(prefix), besidesCalm]) ?? false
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
