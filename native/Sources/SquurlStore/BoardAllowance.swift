import Foundation
import GRDB
import SquurlModels
import Synchronization

/// How much each agent may change on boards (packages/api/README.md, "How much one agent may
/// change"). What a change did is kept for thirty days so that it can be undone, so a program that
/// rearranges a full board over and over would fill the disk. What counts is the size of what is
/// kept, so nothing else has to be stored: after the library is opened, what a client has left is
/// worked out from its own activity. The person in the app is not counted.
final class BoardAllowance: Sendable {
    private struct Left {
        /// Below 0 after a change that took more than there was.
        var bytes: Double
        var at: Date
    }

    static let most = Double(API.Limits.boardBytesAtOnce)
    static let perSecond = Double(API.Limits.boardBytesPerDay) / 86_400

    private let left = Mutex([ClientID: Left]())

    static func counts(_ kind: String?) -> Bool {
        kind == ClientKind.agent.rawValue || kind == ClientKind.cli.rawValue
    }

    /// Refuses a client that has nothing left. One that has anything left may make its whole change:
    /// no change is ever done in part, and none is too large to be made at all.
    func check(_ client: ClientID, at now: Date, _ db: Database) throws {
        let kept =
            left.withLock({ $0[client] }) == nil ? try Self.fromActivity(db, client, at: now) : nil
        let bytes = left.withLock { left in
            // Another write may have come first, and has counted itself since.
            var mine = left[client] ?? kept ?? Left(bytes: Self.most, at: now)
            // Time that went backwards (a clock that was ahead, and was put right) makes nothing
            // good, and time goes on from here.
            let seconds = max(now.timeIntervalSince(mine.at), 0)
            mine = Left(bytes: min(Self.most, mine.bytes + seconds * Self.perSecond), at: now)
            left[client] = mine
            return mine.bytes
        }
        guard bytes < 1 else { return }
        throw StoreError.boardAllowanceSpent(
            retryAfterMs: Int(((1 - bytes) / Self.perSecond * 1000).rounded(.up)))
    }

    /// Takes what a committed change left in the activity record. `check` came before it.
    func take(_ bytes: Int, from client: ClientID) {
        left.withLock { $0[client]?.bytes -= Double(bytes) }
    }

    /// What is left after everything the client did to boards that is still kept, newest first: what
    /// it had at any change is at most the whole, so the scarcest of them all decides. Time is what
    /// passed from each change to the next, as it is while the library is open: where a clock was put
    /// back none passed, and a change whose time lies ahead was made now. `octet_length` reads a row's
    /// first bytes, not the journal; an undo says only in `touched` whether it was about a board.
    private static func fromActivity(_ db: Database, _ client: ClientID, at now: Date) throws
        -> Left
    {
        var next = now
        var seconds = 0.0
        var kept = 0.0
        var bytes = most
        let rows = try Row.fetchCursor(
            db,
            sql: """
                SELECT at, octet_length(forward) + octet_length(inverse) AS bytes FROM activity
                WHERE client_id = ? AND (kind LIKE 'boards.%'
                    OR (kind = 'history.undo' AND instr(touched, '"boardIds"')))
                ORDER BY rowid DESC
                """, arguments: [client.rawValue])
        while let row = try rows.next() {
            let at = Date(millis: row["at"])
            seconds += max(next.timeIntervalSince(at), 0)
            next = at
            kept += row["bytes"]
            bytes = min(bytes, most - kept + seconds * perSecond)
        }
        return Left(bytes: bytes, at: now)
    }
}

extension LibraryStore {
    /// Refuses a client that has nothing left before its command looks at anything.
    public func checkBoardAllowance(_ context: MutationContext) async throws {
        guard BoardAllowance.counts(context.clientKind?.rawValue) else { return }
        let now = clock()
        try await pool.read { [boardAllowance] db in
            try boardAllowance.check(context.client, at: now, db)
        }
    }

    /// Counts what a change to a board leaves in the activity record against the client that made
    /// it, once it is committed. Every write comes here, an undo's too, so none gets round the check.
    func countOnBoards(_ db: Database, _ tx: WriteTx, keeps bytes: Int, by kind: String?) throws {
        guard BoardAllowance.counts(kind), !tx.boards.ids.isEmpty else { return }
        try boardAllowance.check(tx.client, at: clock(), db)
        let client = tx.client
        db.afterNextTransaction(
            onCommit: { [boardAllowance] _ in boardAllowance.take(bytes, from: client) },
            onRollback: { _ in })
    }
}
