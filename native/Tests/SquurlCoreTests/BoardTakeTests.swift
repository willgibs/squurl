import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What a picture is on a board for, where the shared lists (scenarios 174 and 175,
/// layout-pairs.json) do not reach: the room the core keeps for its caption, and the colors of a
/// part measured in a real picture.
@Suite struct BoardTakeTests {
    private func board(_ session: Session, _ items: [String]) async throws -> String {
        let made = try await session.send("boards.create", ["name": "Vessels", "itemIds": items])
        return try #require((made.result["board"] as? [String: Any])?["id"] as? String)
    }

    private func nodes(_ session: Session, _ board: String) async throws -> [API.BoardNode] {
        let reply = try await session.send("boards.get", ["id": board])
        let data = try JSONSerialization.data(withJSONObject: reply.result["nodes"] ?? [])
        return try APICoders.decoder().decode([API.BoardNode].self, from: data)
    }

    private func set(_ session: Session, _ board: String, _ id: String, _ set: [String: Any])
        async throws
    {
        let reply = try await session.send(
            "boards.applyOps", ["id": board, "ops": [["op": "set", "id": id, "set": set]]])
        #expect(reply.ok, "\(reply.json)")
    }

    private static var take: [String: Any] {
        [
            "kinds": ["type"],
            "words": "how the numerals sit on the line, and the space before the unit",
        ]
    }
    private static func reach(_ node: API.BoardNode) -> Double {
        let box = BoardLayout.Box(node, node.item?.take)
        return box.y + box.h
    }

    /// Tidied, what is under a picture starts below its caption, and a second time nothing moves.
    @Test(arguments: ["rows", "columns", "grid"])
    func aTidiedBoardHasRoomForItsCaptions(_ layout: String) async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await board(app, try await app.notes((0..<9).map { "note \($0)" }))
        for node in try await nodes(app, board) {
            try await set(app, board, node.id.rawValue, ["item": ["take": Self.take]])
        }
        let tidied = try await app.send("boards.arrange", ["id": board, "layout": layout])
        #expect(tidied.ok, "\(tidied.json)")
        let tidy = try await nodes(app, board)
        for a in tidy {
            for b in tidy where b.id != a.id && b.y > a.y {
                let isBeside = b.x >= a.x + a.w || a.x >= b.x + b.w
                #expect(isBeside || b.y >= Self.reach(a), "\(layout): \(a.id) reaches into \(b.id)")
            }
        }
        try await app.send("boards.arrange", ["id": board, "layout": layout])
        #expect(try await nodes(app, board) == tidy)
    }

    /// What is put on a board that has captions stands clear of them, and a frame is as high as its
    /// lowest one needs.
    @Test func whatComesAfterStandsClearOfTheCaptions() async throws {
        let h = try Harness()
        let app = try await h.session()
        let notes = try await app.notes(["one", "two"])
        let board = try await board(app, [notes[0]])
        let first = try #require(try await nodes(app, board).first)
        try await set(app, board, first.id.rawValue, ["item": ["take": Self.take]])
        let captioned = try #require(try await nodes(app, board).first)
        #expect(Self.reach(captioned) > captioned.y + captioned.h)
        try await app.send("boards.addItems", ["id": board, "itemIds": [notes[1]]])
        let second = try #require(try await nodes(app, board).first { $0.id != first.id })
        #expect(second.y >= Self.reach(captioned) || second.x >= captioned.x + captioned.w)

        let frame = BoardTests.id("F")
        let framed: [String: Any] = [
            "id": frame, "x": 3000, "y": 0, "w": 440, "h": 200, "frame": [String: Any](),
        ]
        try await app.send(
            "boards.applyOps", ["id": board, "ops": [["op": "add", "node": framed]]])
        for node in [first, second] {
            try await set(
                app, board, node.id.rawValue,
                ["x": 3020, "y": 20, "frameId": frame, "item": ["take": Self.take]])
        }
        let inside = [first, second].map(\.id.rawValue)
        let tidied = try await app.send(
            "boards.arrange", ["id": board, "layout": "columns", "nodeIds": inside])
        #expect(tidied.ok, "\(tidied.json)")
        let after = try await nodes(app, board)
        let box = try #require(after.first { $0.id.rawValue == frame })
        let lowest = try #require(after.filter { $0.frameId != nil }.map(Self.reach).max())
        #expect(box.y + box.h >= lowest)
    }

    /// Nothing of what a picture is for is lost with its item: it goes into the Trash and comes back.
    @Test func itStaysWithItsPlaceThroughTheTrash() async throws {
        let h = try Harness()
        let app = try await h.session()
        let notes = try await app.notes(["one"])
        let board = try await board(app, notes)
        let place = try #require(try await nodes(app, board).first).id.rawValue
        try await set(app, board, place, ["item": ["take": Self.take]])
        let before = try await nodes(app, board)
        try await app.send("items.trash", ["ids": notes])
        try await app.send("items.restore", ["ids": notes])
        #expect(try await nodes(app, board) == before)
        try await app.send("boards.trash", ["ids": [board]])
        try await app.send("boards.restore", ["ids": [board]])
        #expect(try await nodes(app, board) == before)
    }

    // MARK: The colors of a part

    private func colors(_ session: Session, _ parts: [[String: Any]]) async throws
        -> [API.PartColors]
    {
        let reply = try await session.send("items.partColors", ["parts": parts])
        #expect(reply.ok, "\(reply.json)")
        let data = try JSONSerialization.data(withJSONObject: reply.result)
        return try APICoders.decoder().decode(API.ItemsPartColorsResult.self, from: data).parts
    }

    /// How far a color is from another, the largest of its three differences.
    private func off(_ color: Int, _ rgb: Int) -> Int {
        [16, 8, 0].map { abs(((color >> $0) & 0xFF) - ((rgb >> $0) & 0xFF)) }.max() ?? 0
    }

    @Test func aPartHasTheColorsThatAreInItAndNoOther() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read], name: "Reader")
        let brick: UInt32 = 0xB8432F
        let kelp: UInt32 = 0x1F6B52
        let picture = Pictures.png(bands: [(brick, 0.5), (kelp, 0.5)])
        let added = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": picture.base64EncodedString()]
                ]
            ])
        let outcome = try #require((added.result["outcomes"] as? [[String: Any]])?.first)
        let id = try #require(outcome["id"] as? String)
        try await h.core.ingest.start()
        #expect(await h.core.ingest.waitUntilIdle())
        let left: [String: Any] = ["x": 0, "y": 0, "w": 0.5, "h": 1]
        let right: [String: Any] = ["x": 0.5, "y": 0.25, "w": 0.5, "h": 0.5]
        let parts = try await colors(
            agent, [["id": id], ["id": id, "crop": left], ["id": id, "crop": right]])
        #expect(
            parts.map(\.id.rawValue) == [id, id, id] && parts.allSatisfy { $0.state == .ready })
        let near = { (part: Int, rgb: UInt32) in
            parts[part].palette.contains { (entry: API.PaletteEntry) in
                self.off(Int(entry.color), Int(rgb)) <= 16
            }
        }
        #expect(near(0, brick) && near(0, kelp))
        #expect(near(1, brick) && !near(1, kelp))
        #expect(near(2, kelp) && !near(2, brick))
        // As thin as a crop may be, at the far edges: the last row or column of the picture.
        let slivers: [[String: Any]] = [
            ["x": 0, "y": 0.999, "w": 0.5, "h": 0.001], ["x": 0.999, "y": 0, "w": 0.001, "h": 1],
            ["x": 0.999, "y": 0.999, "w": 0.001, "h": 0.001],
        ]
        let thin = try await colors(agent, slivers.map { ["id": id, "crop": $0] })
        #expect(thin.map(\.state) == [.ready, .ready, .ready])
        for (part, rgb) in zip(thin, [brick, kelp, kelp]) {
            let color = try #require(part.palette.first?.color)
            #expect(part.palette.count == 1 && off(Int(color), Int(rgb)) <= 16)
        }
    }

    /// Whoever may not read the library gets no color of it.
    @Test func whoMayNotReadGetsNoColors() async throws {
        let h = try Harness()
        let app = try await h.session()
        let adder = try await h.session(.agent, scopes: [.add], name: "Adder")
        let note = try await app.notes(["one"])[0]
        let reply = try await adder.send("items.partColors", ["parts": [["id": note]]])
        #expect(!reply.ok)
    }
}
