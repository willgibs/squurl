import Foundation
import GRDB
import SquurlModels
import Synchronization

/// How much each agent may change on boards (packages/api/README.md, "How much one agent may
/// change"). What a change did is kept for thirty days so that it can be undone, so a program that
/// rearranges a full board over and over would fill the disk. The person in the app is not counted.
final class BoardAllowance: Sendable {
    private struct Left {
        /// Below 0 after a change that took more than there was.
        var things: Double
        var at: Date
    }

    static let most = Double(API.Limits.boardChangesAtOnce)
    static let perSecond = Double(API.Limits.boardChangesPerDay) / 86_400

    private let left = Mutex([ClientID: Left]())

    static func counts(_ kind: String?) -> Bool {
        kind == ClientKind.agent.rawValue || kind == ClientKind.cli.rawValue
    }

    /// Refuses a client that has nothing left. One that has anything left may make its whole change:
    /// no change is ever done in part, and none is too large to be made at all.
    func check(_ client: ClientID, at now: Date) throws {
        let things = left.withLock { Self.things($0[client], at: now) }
        guard things < 1 else { return }
        throw StoreError.boardAllowanceSpent(
            retryAfterMs: Int(((1 - things) / Self.perSecond * 1000).rounded(.up)))
    }

    /// Takes what a committed change changed.
    func take(_ count: Int, from client: ClientID, at now: Date) {
        left.withLock { left in
            left[client] = Left(things: Self.things(left[client], at: now) - Double(count), at: now)
        }
    }

    private static func things(_ left: Left?, at now: Date) -> Double {
        guard let left else { return most }
        // A clock set back makes nothing good, and takes nothing.
        let seconds = max(now.timeIntervalSince(left.at), 0)
        return min(most, left.things + seconds * perSecond)
    }
}

extension LibraryStore {
    /// Refuses a change to what is on a board before anything is worked out for it.
    func checkBoardAllowance(_ context: MutationContext?) throws {
        guard let context, BoardAllowance.counts(context.clientKind?.rawValue) else { return }
        try boardAllowance.check(context.client, at: clock())
    }

    /// Counts what a write changed on boards against the client that made it, once it is committed.
    /// Every write comes here, an undo's too, so none gets round the check.
    func countOnBoards(_ db: Database, _ tx: WriteTx, by kind: String?) throws {
        guard BoardAllowance.counts(kind) else { return }
        let changed = tx.forward.count { $0.isOfThing }
        guard changed > 0 else { return }
        let now = clock()
        try boardAllowance.check(tx.client, at: now)
        let client = tx.client
        db.afterNextTransaction(
            onCommit: { [boardAllowance] _ in boardAllowance.take(changed, from: client, at: now) },
            onRollback: { _ in })
    }
}

extension RowOp {
    /// Whether it adds, changes or removes a thing on a board.
    fileprivate var isOfThing: Bool {
        switch self {
        case .insert(let table, _), .update(let table, _, _, _), .delete(let table, _),
            .link(let table, _, _, _):
            table == "board_nodes"
        case .updates: true
        }
    }
}
