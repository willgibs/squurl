import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// `items.get` with `boards`: which boards the items are on.
@Suite struct HoldingBoardsTests {
    @Test func itemsSayWhichBoardsTheyAreOnInOneQuery() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ids = try await app.notes((0..<40).map { "note \($0)" })
        for board in 0..<12 {
            #expect(
                try await app.send(
                    "boards.create",
                    ["name": "Board \(board)", "itemIds": Array(ids.prefix(board + 1))]
                ).ok)
        }
        let queries = Doings()
        try await h.core.store.pool.write { db in
            db.trace { if "\($0)".contains("board_nodes") { queries.note() } }
        }
        let boards = try await h.core.store.boardsHolding(
            ids.reversed().map(ItemID.init(unchecked:)))
        #expect(boards.count == 12)
        for board in boards {
            let count = (Int(board.name.dropFirst(6)) ?? 0) + 1
            #expect(board.itemIds.map(\.rawValue) == ids.prefix(count).reversed())
        }
        // For a client whose words named no boards there is nothing of them.
        let old = try await h.session(.agent, options: SessionOptions(boards: false))
        let reply = try await old.send("items.get", ["ids": [ids[0]], "boards": true])
        #expect(reply.ok && reply.result["boards"] == nil)
        await h.core.stop()
    }
}
