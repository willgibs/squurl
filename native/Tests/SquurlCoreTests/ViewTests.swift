import Foundation
import SquurlCore
import SquurlModels
import Synchronization
import Testing

/// What is open and selected in the window (packages/api/README.md, "What is selected or open"). What
/// both cores answer is in the conformance scenarios 168 to 170; the mock holds the same test names
/// (packages/core-mock/src/view.test.ts).
@Suite struct ViewTests {
    let h: Harness
    init() throws { h = try Harness() }

    /// A window on a board with one thing on it, and an app that was allowed before boards.
    private func onABoard() async throws -> (
        app: Session, before: Session, item: String, node: String, board: String
    ) {
        let app = try await h.session()
        let item = try await app.notes(["One"])[0]
        let made = try await app.send(
            "boards.create", ["name": "Secret plans", "itemIds": [item]])
        let board = try #require((made.result["board"] as? [String: Any])?["id"] as? String)
        let node = try #require((made.result["nodes"] as? [[String: Any]])?.first?["id"] as? String)
        let before = try await h.core.openSession(
            id: .generate(), name: "Before", kind: .agent, scopes: [.read],
            options: SessionOptions(boards: false))
        return (app, before, item, node, board)
    }

    private func asked(_ session: Session, _ params: [String: Any] = [:]) async throws
        -> NSDictionary
    {
        let got = try await session.send("view.get", params)
        #expect(got.ok, "\(got.error)")
        return got.result as NSDictionary
    }

    @Test("an app that may not see boards is told the same whether one is open or not")
    func withoutBoards() async throws {
        let (app, before, item, node, board) = try await onABoard()
        try await app.send("view.set", [:])
        let nothing = try await asked(before)
        #expect(
            nothing
                == [
                    "window": true, "total": 0, "itemIds": [String](), "cursor": NSNull(),
                    "boardsNotAllowed": true,
                ])
        try await app.send(
            "view.set", ["boardId": board, "selected": ["kind": "nodes", "ids": [node]]])
        #expect(try await asked(before) == nothing)
        // An item that is open large it may see, wherever that was opened from.
        try await app.send("view.set", ["boardId": board, "itemId": item])
        let large = try await asked(before)
        #expect(large["itemId"] as? String == item)
        #expect(large["board"] == nil)
    }

    @Test("one window that closes takes only what it said itself")
    func closed() async throws {
        let (app, _, item, _, _) = try await onABoard()
        let agent = try await h.session(.agent, scopes: [.read])
        let second = try await h.session()
        try await app.send("view.set", [:])
        try await second.send("view.set", ["itemId": item])
        app.close()
        #expect(try await asked(agent)["itemId"] as? String == item)
        second.close()
        let after = try await asked(agent)
        #expect(after["window"] as? Bool == false)
        #expect(after["itemId"] == nil)
    }

    @Test("a closed window is none, and what was selected is there again with it")
    func closedAndShownAgain() async throws {
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let item = try await app.notes(["One"])[0]
        try await app.send("view.set", ["selected": ["kind": "items", "ids": [item]]])
        let open = Mutex(false)
        h.core.looksForWindow { open.withLock { $0 } }
        let closed = try await asked(agent)
        #expect(closed["window"] as? Bool == false)
        #expect(closed["total"] as? Int == 0)
        open.withLock { $0 = true }
        #expect(try await asked(agent)["itemIds"] as? [String] == [item])
    }

    @Test("nothing of it is written into the library")
    func neverStored() async throws {
        let (app, _, item, node, board) = try await onABoard()
        let before = try await app.send("library.info").result["latestCursor"] as? NSDictionary
        try await app.send(
            "view.set",
            ["boardId": board, "itemId": item, "selected": ["kind": "nodes", "ids": [node]]])
        #expect(
            try await app.send("library.info").result["latestCursor"] as? NSDictionary == before)
        let list = try await app.send("history.list", ["limit": 1])
        let newest = (list.result["activities"] as? [[String: Any]])?.first
        #expect(newest?["command"] as? String == "boards.create")
    }

    @Test("everything selected is found once and kept while it is selected")
    func paged() async throws {
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let ids = try await app.notes((0..<12).map { "Note \($0)" })
        try await app.send(
            "view.set",
            ["selected": ["kind": "all", "query": ["sort": "oldest"], "except": [ids[3]]]])
        let first = try await asked(agent, ["limit": 5])
        #expect(first["total"] as? Int == 11)
        // What comes in meanwhile was not selected.
        let late = try await app.notes(["Late"])
        let cursor = try #require(first["cursor"] as? String)
        let rest = try await asked(agent, ["limit": 50, "cursor": cursor])
        let all = (first["itemIds"] as? [String] ?? []) + (rest["itemIds"] as? [String] ?? [])
        #expect(Set(all) == Set(ids).subtracting([ids[3]]))
        #expect(all.count == 11 && !all.contains(late[0]))
        #expect(rest["cursor"] is NSNull)
        try await app.send("view.set", [:])
        let gone = try await agent.send("view.get", ["cursor": cursor])
        #expect(gone.error["code"] as? String == "CURSOR_EXPIRED")
    }
}
