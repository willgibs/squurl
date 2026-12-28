import Foundation
import GRDB
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Boards on the real store, where the conformance scenarios (81 to 99) do not reach: what is in
/// the database afterwards, who hears of a change, and undo after anything at all.
@Suite struct BoardTests {
    static func id(_ last: Character) -> String { "nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4\(last)" }

    static func color(_ id: String? = nil, x: Double = 0, frame: String? = nil) -> [String: Any] {
        var node: [String: Any] = ["x": x, "y": 0, "w": 10, "h": 10, "color": ["color": "#112233"]]
        if let id { node["id"] = id }
        if let frame { node["frameId"] = frame }
        return ["op": "add", "node": node]
    }

    static func frame(_ id: String) -> [String: Any] {
        [
            "op": "add",
            "node": ["id": id, "x": 0, "y": 0, "w": 100, "h": 100, "frame": [String: Any]()],
        ]
    }

    private func make(_ session: Session, items: [String] = [], name: String = "Vessels")
        async throws -> (board: String, activity: String)
    {
        var params: [String: Any] = ["name": name]
        if !items.isEmpty { params["itemIds"] = items }
        let made = try await session.send("boards.create", params)
        return (
            try #require((made.result["board"] as? [String: Any])?["id"] as? String),
            try #require(made.result["activityId"] as? String)
        )
    }

    private func nodes(_ session: Session, _ board: String) async throws -> [[String: Any]] {
        try await session.send("boards.get", ["id": board]).result["nodes"] as? [[String: Any]]
            ?? []
    }

    private func undo(_ session: Session, _ activity: String) async throws -> Reply {
        try await session.send("history.undo", ["target": ["kind": "activity", "id": activity]])
    }

    private func same(_ a: [[String: Any]], _ b: [[String: Any]]) -> Bool {
        a as NSArray == b as NSArray
    }

    // MARK: What is stored

    @Test func whatAnUndoTakesBackIsStoredApart() async throws {
        let h = try Harness()
        let app = try await h.session()
        let item = try await app.notes(["a"])[0]
        let board = try await make(app, items: [item]).board
        let place = try #require(try await nodes(app, board)[0]["id"] as? String)
        let crop: [String: Any] = ["x": 0, "y": 0, "w": 1, "h": 0.5]
        let set: [String: Any] = ["x": 5, "item": ["crop": crop]]
        try await app.send(
            "boards.applyOps", ["id": board, "ops": [["op": "set", "id": place, "set": set]]])
        // The journal of a crop and a move names neither the item nor a field it did not change.
        let journal = try await h.core.store.pool.read { db in
            try String.fetchOne(
                db, sql: "SELECT forward || inverse FROM activity WHERE kind = 'boards.applyOps'")
        }
        let text = try #require(journal)
        #expect(!text.contains("itm_") && !text.contains("updated_at"))
        #expect(!text.contains("\"item_id\"") && !text.contains("\"z\""))
        #expect(text.contains("crop") && text.contains(#""columns":["data","x"]"#))
        // Nor does that of what the picture is for name the crop.
        let take: [String: Any] = ["item": ["take": ["kinds": ["mood"], "words": "wet clay"]]]
        let said = try await app.send(
            "boards.applyOps", ["id": board, "ops": [["op": "set", "id": place, "set": take]]])
        let activity = try #require(said.result["activityId"] as? String)
        let later = try await h.core.store.pool.read { db in
            try String.fetchOne(
                db, sql: "SELECT forward || inverse FROM activity WHERE id = ?",
                arguments: [activity])
        }
        #expect(later?.contains(#""columns":["take"]"#) == true && later?.contains("crop") == false)
    }

    /// The board's own row is bookkeeping: in the feed, for sync, and in no journal.
    @Test func aBoardsRevAndDateAreInTheFeedAndInNoJournal() async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        let edit = try await app.send(
            "boards.applyOps", ["id": board, "ops": [Self.color(Self.id("A"))]])
        let activity = try #require(edit.result["activityId"] as? String)
        let (feed, journal, rev) = try await h.core.store.pool.read { db in
            (
                try Row.fetchAll(
                    db, sql: "SELECT entity, seq FROM changes WHERE activity_id = ? ORDER BY seq",
                    arguments: [activity]
                ).map { "\($0["entity"] as String) \($0["seq"] as Int)" },
                try String.fetchOne(
                    db, sql: "SELECT forward || inverse FROM activity WHERE id = ?",
                    arguments: [activity]),
                try Int.fetchOne(db, sql: "SELECT rev FROM boards WHERE id = ?", arguments: [board])
            )
        }
        #expect(feed == ["board_nodes \((rev ?? 0) - 1)", "boards \(rev ?? 0)"])
        #expect(journal?.contains("\"boards\"") == false)
    }

    /// A board's cover is read without the long texts it does not show; those it shows are whole up
    /// to where they are cut.
    @Test func aCoverShowsTheWordsOfTheTextsInItsCorner() async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        func text(_ index: Int, _ words: String, side: Double) -> [String: Any] {
            let node: [String: Any] = [
                "x": index * 10, "y": 0, "w": side, "h": side, "text": ["text": words],
            ]
            return ["op": "add", "node": node]
        }
        let long = (0..<65).map {
            text($0, "\($0) " + String(repeating: "é", count: 3000), side: 90)
        }
        try await app.send(
            "boards.applyOps", ["id": board, "ops": long + [text(0, "short", side: 20)]])
        let listed = try await app.send("boards.list")
        let first = try #require((listed.result["boards"] as? [[String: Any]])?.first)
        let words = (first["preview"] as? [[String: Any]] ?? []).compactMap {
            ($0["text"] as? [String: Any])?["text"] as? String
        }
        #expect(first["nodeCount"] as? Int == 66)
        #expect(words.count == API.Limits.boardPreviewMax && words.last == "short")
        #expect(words.dropLast().allSatisfy { $0.unicodeScalars.count == 500 })
        #expect(words.first?.hasPrefix("0 éé") == true && words[58].hasPrefix("58 éé"))
    }

    /// Another version may hold more words. Whatever adds none works on such a board, its words can
    /// be made fewer, and an undo that would add some waits until there is room.
    @Test func aBoardOverItsWordsCanStillBeWorkedOn() async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        func text(_ id: String, _ words: String) -> [String: Any] {
            let node: [String: Any] = [
                "id": id, "x": 0, "y": 0, "w": 10, "h": 10, "text": ["text": words],
            ]
            return ["op": "add", "node": node]
        }
        func edit(_ op: [String: Any]) async throws -> Reply {
            try await app.send("boards.applyOps", ["id": board, "ops": [op]])
        }
        func set(_ id: String, _ set: [String: Any]) async throws -> Reply {
            try await edit(["op": "set", "id": id, "set": set])
        }
        let (long, short) = (Self.id("A"), Self.id("B"))
        try await app.send(
            "boards.applyOps", ["id": board, "ops": [text(long, "a"), text(short, "two")]])
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE board_nodes SET data = json_set(data, '$.text', ?) WHERE id = ?
                    """,
                arguments: [String(repeating: "é", count: API.Limits.boardWordsMax + 1), long])
        }

        #expect(try await nodes(app, board).count == 2)
        #expect(try await set(long, ["x": 9]).ok)
        #expect(try await set(long, ["text": ["bold": true]]).ok)
        #expect(try await edit(Self.color()).ok)
        #expect(try await set(short, ["text": ["text": "too"]]).ok)
        let fewer = try await set(short, ["text": ["text": "a"]])
        #expect(fewer.ok, "\(fewer.json)")

        let more = try await set(short, ["text": ["text": "ab"]])
        #expect(more.reason == "board_full", "\(more.json)")
        #expect(try await edit(text(Self.id("C"), "c")).reason == "board_full")
        let shortening = try #require(fewer.result["activityId"] as? String)
        #expect(try await undo(app, shortening).reason == "board_full")
        #expect(try await edit(["op": "remove", "id": long]).ok)
        let undone = try await undo(app, shortening)
        #expect(undone.ok, "\(undone.json)")
    }

    /// Where B was each time a layout was worked out, or only how many times.
    private final class Seen: Sendable { let places = Mutex<[Double]>([]) }

    /// Tidying up is worked out beside the write. When someone changes the board meanwhile it is
    /// worked out again, from what is there now, and the third time nobody can come between. That
    /// one holds up everyone, so what takes long is refused instead.
    @Test(arguments: [(0, true), (1, true), (2, true), (1, false), (2, false)])
    func whatIsWorkedOutIsWrittenOnlyOnTheBoardItSaw(changes: Int, isQuick: Bool) async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        try await app.send(
            "boards.applyOps",
            ["id": board, "ops": [Self.color(Self.id("A")), Self.color(Self.id("B"), x: 50)]])
        let store = h.core.store
        let seen = Seen()
        func tidy() async throws -> (change: BoardChange, activity: ActivityID?) {
            try await store.moveOnBoard(
                BoardID(unchecked: board), command: "boards.arrange",
                context: MutationContext(client: store.appClientID),
                patience: isQuick ? .seconds(60) : .zero
            ) { draft in
                guard var a = draft.thing(NodeID(unchecked: Self.id("A"))),
                    let b = draft.thing(NodeID(unchecked: Self.id("B")))
                else { return [] }
                let turn = seen.places.withLock {
                    $0.append(b.x)
                    return $0.count
                }
                if turn <= changes {
                    // Someone else moves B while this is being worked out.
                    try store.pool.write { db in
                        try db.execute(
                            sql: "UPDATE board_nodes SET x = x + 1 WHERE id = ?",
                            arguments: [Self.id("B")])
                        try db.execute(
                            sql: "UPDATE boards SET rev = rev + 1 WHERE id = ?", arguments: [board])
                    }
                }
                a.x = b.x + 100
                return [.spot(BoardSpot(a))]
            }
        }
        if changes == 2, !isQuick {
            let before = try await app.send("boards.get", ["id": board]).result
            let rev = try #require((before["board"] as? [String: Any])?["rev"] as? Int64)
            await #expect(throws: StoreError.staleRevision(rev + 2)) { try await tidy() }
            #expect(try await nodes(app, board).first?["x"] as? Double != 150)
        } else {
            let (change, activity) = try await tidy()
            #expect(activity != nil && change.nodes.map(\.x) == [150 + Double(changes)])
        }
        #expect(seen.places.withLock { $0.count } == (isQuick ? changes + 1 : 2))
        #expect(
            seen.places.withLock { $0 }
                == seen.places.withLock { $0.indices.map { 50 + Double($0) } })
        let b = try await nodes(app, board).first { $0["id"] as? String == Self.id("B") }
        #expect(b?["x"] as? Double == 50 + Double(changes))
    }

    /// What makes room for a frame that grows is moved and nothing else of it changes: neither when
    /// the place is worked out beside the write, nor the third time, when it is worked out on the very
    /// draft that is written and what lies there has been read.
    @Test(arguments: ["boards.addItems", "boards.arrange"], [0, 2])
    func whatMakesRoomStaysWhatItIs(_ command: String, changes: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let notes = try await app.notes((0..<10).map { "note \($0)" })
        let board = try await make(app).board
        let crop: [String: Any] = ["x": 0, "y": 0, "w": 0.5, "h": 0.5]
        func add(_ id: Character, y: Double, _ more: [String: Any]) -> [String: Any] {
            let node: [String: Any] = ["id": Self.id(id), "x": 20, "y": y, "w": 200, "h": 100]
            return ["op": "add", "node": node.merging(more) { $1 }]
        }
        func cropped(_ note: Int) -> [String: Any] { ["itemId": notes[note], "crop": crop] }
        let top: [String: Any] = ["x": 0, "w": 400, "frame": ["title": "Top"]]
        let below: [String: Any] = ["x": 0, "w": 400, "h": 300, "frame": ["title": "Below"]]
        var ops = [
            add("F", y: 0, top), add("G", y: 260, below), add("P", y: 120, ["item": cropped(0)]),
            add("Q", y: 300, ["frameId": Self.id("G"), "item": cropped(1)]),
            add("T", y: 580, ["text": ["text": "Under it", "size": "s", "bold": true]]),
            add("C", y: 700, ["color": ["color": "#1b3c6e"]]),
            add("A", y: 820, ["arrow": ["start": "bottom_right"]]),
            add("Z", y: 0, ["x": 9000, "color": ["color": "#112233"]]),
        ]
        if command == "boards.arrange" {
            ops += notes.dropFirst(2).map { note in
                let node: [String: Any] = [
                    "x": 10, "y": 10, "w": 300, "h": 200, "frameId": Self.id("F"),
                    "item": ["itemId": note],
                ]
                return ["op": "add", "node": node]
            }
        }
        let laid = try await app.send("boards.applyOps", ["id": board, "ops": ops])
        #expect(laid.ok, "\(laid.json)")
        let store = h.core.store
        let id = BoardID(unchecked: board)
        let before = try #require(try await store.board(id)).nodes
        let frame = NodeID(unchecked: Self.id("F"))
        let inside = before.filter { $0.frameId == frame }.map(\.id)
        let turns = Seen()
        _ = try await store.layOut(
            id, command: command, context: MutationContext(client: store.appClientID),
            patience: .seconds(60)
        ) { draft -> (things: [BoardPut], result: [ItemID]) in
            let turn = turns.places.withLock {
                $0.append(0)
                return $0.count
            }
            if turn <= changes {
                try store.pool.write { db in
                    try db.execute(
                        sql: "UPDATE boards SET rev = rev + 1 WHERE id = ?", arguments: [board])
                }
            }
            guard command == "boards.arrange" else {
                return try BoardHandlers.place(
                    notes.dropFirst(2).map(ItemID.init(unchecked:)), on: &draft, nil, gap: 16,
                    at: nil, frame: frame)
            }
            let params = API.BoardsArrangeParams(id: id, nodeIds: inside, layout: .rows)
            return (try BoardHandlers.arrange(params, &draft), [])
        }
        #expect(turns.places.withLock { $0.count } == changes + 1)
        let after = try #require(try await store.board(id)).nodes
        let grown = try #require(after.first { $0.id == frame })
        #expect(grown.h > 100 && grown.frame?.title == "Top")
        for was in before where was.id != frame && was.frameId != frame {
            var now = try #require(after.first { $0.id == was.id })
            #expect(was.x == 9000 ? now.y == was.y : now.y > was.y, "\(was.id)")
            now.y = was.y
            #expect(now == was)
        }
    }

    /// Items are placed beside the write too: one deleted meanwhile is not put on the board, though
    /// the board itself has not changed.
    @Test func anItemThatGoesWhileItsPlaceIsWorkedOutIsNotAdded() async throws {
        let h = try Harness()
        let app = try await h.session()
        let items = try await app.notes(["stays", "goes"]).map(ItemID.init(unchecked:))
        let board = BoardID(unchecked: try await make(app).board)
        let store = h.core.store
        let seen = Seen()
        let done = try await store.layOut(
            board, command: "boards.addItems", patience: nil
        ) { draft in
            let there = try draft.items(items)
            let turn = seen.places.withLock { places -> Int in
                places.append(0)
                return places.count
            }
            if turn == 1 {
                try store.pool.write { db in
                    try db.execute(
                        sql: "DELETE FROM items WHERE id = ?", arguments: [items[1].rawValue])
                }
            }
            let things = items.filter { there[$0] != nil }.map { item in
                BoardPut.thing(
                    API.BoardNode(
                        id: draft.newID(), x: 0, y: 0, w: 10, h: 10, z: 1,
                        item: API.BoardNodeItem(itemId: item)))
            }
            return (things, there.count)
        }
        #expect(done.result == 1 && done.change.nodes.map(\.item?.itemId) == [items[0]])
        #expect(seen.places.withLock { $0.count } == 2)
    }

    /// The same for things: a move on a board that holds too many can be taken back.
    @Test func aMoveOnABoardOverItsThingsCanBeUndone() async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        try await app.send("boards.applyOps", ["id": board, "ops": [Self.color(Self.id("A"))]])
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
                    INSERT INTO board_nodes
                        (id, board_id, kind, x, y, w, h, z, data, rev, created_at, updated_at)
                    SELECT 'nod_' || printf('%026d', i), board_id, kind, x, y, w, h, z, data, rev,
                        created_at, updated_at
                    FROM board_nodes, n WHERE board_nodes.id = ?
                    """, arguments: [API.Limits.boardNodesMax, Self.id("A")])
        }
        let moved = try await app.send(
            "boards.applyOps",
            ["id": board, "ops": [["op": "set", "id": Self.id("A"), "set": ["x": 5]]]])
        #expect(moved.ok, "\(moved.json)")
        let undone = try await undo(app, try #require(moved.result["activityId"] as? String))
        #expect(undone.ok, "\(undone.json)")
        let more = try await app.send("boards.applyOps", ["id": board, "ops": [Self.color()]])
        #expect(more.reason == "board_full")
    }

    /// A page of the log is read after every change, and one gesture on a large board writes more
    /// than a megabyte of journal.
    @Test func theActivityLogNeverReadsAJournal() {
        #expect(!LibraryStore.activityColumns.contains("forward"))
        #expect(!LibraryStore.activityColumns.contains("inverse"))
    }

    // MARK: Undo

    /// Removing a frame and what it held, in any order and in one command, comes back whole.
    @Test(arguments: ["FAB", "AFB", "ABF", "F"])
    func aFrameAndWhatItHeldComeBackTogether(_ order: String) async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        let ids = order.map(Self.id)
        try await app.send(
            "boards.applyOps",
            [
                "id": board,
                "ops": [
                    Self.frame(Self.id("F")), Self.color(Self.id("A"), frame: Self.id("F")),
                    Self.color(Self.id("B"), x: 20, frame: Self.id("F")),
                ],
            ])
        let before = try await nodes(app, board)
        let removal = try await app.send(
            "boards.applyOps", ["id": board, "ops": ids.map { ["op": "remove", "id": $0] }])
        #expect(removal.result["removedIds"] as? [String] == ids)
        let after = try await nodes(app, board)
        #expect(after.count == 3 - ids.count)
        var activity = try #require(removal.result["activityId"] as? String)
        for turn in 0..<4 {
            let undone = try await undo(app, activity)
            #expect(undone.ok, "\(undone.json)")
            activity = try #require((undone.result["activityIds"] as? [String])?.first)
            #expect(same(try await nodes(app, board), turn % 2 == 0 ? before : after))
        }
    }

    /// One command that leans on every order its rows are written in: an id used again for another
    /// thing, a frame named by a thing touched before the frame was made, a frame taken over by one
    /// of the same id.
    @Test func oneCommandMayUseAnIDAgain() async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        try await app.send(
            "boards.applyOps",
            [
                "id": board,
                "ops": [
                    Self.frame(Self.id("F")), Self.color(Self.id("A"), frame: Self.id("F")),
                    Self.color(Self.id("B")),
                ],
            ])
        let before = try await nodes(app, board)
        let edit = try await app.send(
            "boards.applyOps",
            [
                "id": board,
                "ops": [
                    ["op": "set", "id": Self.id("A"), "set": ["x": 1]],
                    ["op": "remove", "id": Self.id("F")],
                    Self.frame(Self.id("F")),
                    ["op": "set", "id": Self.id("A"), "set": ["frameId": Self.id("F")]],
                    ["op": "remove", "id": Self.id("B")],
                    Self.frame(Self.id("B")),
                    Self.color(Self.id("C"), frame: Self.id("B")),
                ],
            ])
        #expect(edit.ok, "\(edit.json)")
        let after = try await nodes(app, board)
        #expect(after.compactMap { $0["id"] as? String } == "FABC".map(Self.id))
        #expect(after.count == 4 && after[1]["frameId"] as? String == Self.id("F"))
        #expect(after.count == 4 && after[2]["frame"] != nil && after[2]["color"] == nil)
        let undone = try await undo(app, try #require(edit.result["activityId"] as? String))
        #expect(undone.ok, "\(undone.json)")
        #expect(same(try await nodes(app, board), before))
        try await undo(app, try #require((undone.result["activityIds"] as? [String])?.first))
        #expect(same(try await nodes(app, board), after))
    }

    /// A thing had no frame, and its picture no crop and nothing it is for, when it was put there (or
    /// put back). What another client gave it since is their work, and taking the thing away would
    /// lose it.
    @Test(arguments: ["frameId", "crop", "take"], [false, true])
    func anUndoNeverThrowsAwayAFrameOrACropGivenSince(_ field: String, _ putBack: Bool)
        async throws
    {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(
            .agent, scopes: [.read, .organize, .canvas], name: "Painter")
        let item = try await app.notes(["a"])[0]
        let board = try await make(app).board
        let place = Self.id("A")
        try await app.send("boards.applyOps", ["id": board, "ops": [Self.frame(Self.id("F"))]])
        let node: [String: Any] = ["id": place, "x": 0, "y": 0, "item": ["itemId": item]]
        let add = try await app.send(
            "boards.applyOps", ["id": board, "ops": [["op": "add", "node": node]]])
        var activity = try #require(add.result["activityId"] as? String)
        if putBack {
            let removal = try await app.send(
                "boards.applyOps", ["id": board, "ops": [["op": "remove", "id": place]]])
            let undone = try await undo(app, try #require(removal.result["activityId"] as? String))
            activity = try #require((undone.result["activityIds"] as? [String])?.first)
        }
        let crop: [String: Any] = ["x": 0, "y": 0, "w": 1, "h": 0.5]
        let set: [String: Any] =
            switch field {
            case "crop": ["item": ["crop": crop]]
            case "take": ["item": ["take": ["kinds": ["type"], "words": "the numerals"]]]
            default: ["frameId": Self.id("F")]
            }
        let edit = try await agent.send(
            "boards.applyOps", ["id": board, "ops": [["op": "set", "id": place, "set": set]]])
        #expect(edit.ok, "\(edit.json)")
        #expect(try await undo(app, activity).reason == "changed_since")
        #expect(try await nodes(app, board).count == 2)
        // Once the agent has taken its work back there is nothing to lose.
        let taken = try await undo(agent, try #require(edit.result["activityId"] as? String))
        #expect(taken.ok, "\(taken.json)")
        #expect(try await undo(app, activity).ok)
        #expect(try await nodes(app, board).count == 1)
    }

    /// The core emptying a place is not the person editing the agent's board.
    @Test func anEmptiedPlaceIsNoEditByThePerson() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(
            .agent, scopes: [.read, .add, .organize, .canvas], name: "Painter")
        let item = try await app.notes(["going"])[0]
        let made = try await make(agent)
        try await agent.send("boards.addItems", ["id": made.board, "itemIds": [item]])
        try await app.send("items.trash", ["ids": [item]])
        let deletion = try await app.send("items.deleteForever", ["ids": [item]])
        #expect(deletion.result["deleted"] as? Int == 1)
        let place = try #require(try await nodes(app, made.board).first)
        #expect((place["item"] as? [String: Any])?.isEmpty == true)
        // What put the item there names it and is sealed; the making of the board is not.
        let undone = try await undo(agent, made.activity)
        #expect(undone.ok, "\(undone.json)")
        #expect(try await app.send("boards.get", ["id": made.board]).code == "NOT_FOUND")
    }

    /// The same for what a frame lets go of: the thing was the agent's and still is.
    @Test func aThingLetOutOfAFrameIsNoEditEither() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(
            .agent, scopes: [.read, .organize, .canvas], name: "Painter")
        let made = try await make(agent)
        let id = made.board
        try await app.send("boards.applyOps", ["id": id, "ops": [Self.frame(Self.id("F"))]])
        try await agent.send(
            "boards.applyOps", ["id": id, "ops": [Self.color(Self.id("A"), frame: Self.id("F"))]])
        try await app.send(
            "boards.applyOps", ["id": id, "ops": [["op": "remove", "id": Self.id("F")]]])
        let undone = try await undo(agent, made.activity)
        #expect(undone.ok, "\(undone.json)")
    }

    // MARK: Events

    @Test func onlyTheAppHearsWhatIsOnABoard() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read, .canvas])
        let board = try await make(app).board
        try await agent.send("boards.applyOps", ["id": board, "ops": [Self.color()]])
        await h.core.announcer.drain()
        app.close()
        agent.close()
        func heard(_ session: Session) async -> [String] {
            var names: [String] = []
            for await event in session.events {
                let json = try? JSONSerialization.jsonObject(with: event) as? [String: Any]
                names.append(json?["event"] as? String ?? "?")
            }
            return names
        }
        #expect(await heard(app).filter { $0 == "board.changed" }.count == 2)
        let agents = await heard(agent)
        #expect(!agents.contains("board.changed") && agents.contains("changes"))
    }

    /// An activity the store no longer remembers is announced all the same, as one to read again.
    @Test func aForgottenChangeSaysToReadTheBoardAgain() async throws {
        let h = try Harness()
        let app = try await h.session()
        let board = try await make(app).board
        let edit = try await app.send("boards.applyOps", ["id": board, "ops": [Self.color()]])
        let activity = ActivityID(unchecked: try #require(edit.result["activityId"] as? String))
        _ = h.core.store.takeBoardChanges(of: activity)
        #expect(h.core.store.takeBoardChanges(of: activity) == nil)
        let change = try #require(try await h.core.store.boardsTouched(by: activity).first)
        #expect(change.truncated && change.nodes.isEmpty && change.board?.nodeCount == 1)
        #expect(change.board.map { Int64($0.rev) } == change.rev)
    }

    // MARK: Anything at all

    /// Two clients, the trash, deletions and random undos, a few hundred steps at a time: nothing
    /// ever fails for a reason the contract does not name, an undo and its redo meet where they
    /// started, and an app that only follows the events ends with the boards as they are.
    @Test(arguments: [1, 2, 3, 4, 5, 6] as [UInt64])
    func anythingAtAll(seed: UInt64) async throws {
        var random = SplitMix(state: seed)
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(
            .agent, scopes: [.read, .add, .organize, .canvas], name: "Painter")
        var items = try await app.notes((0..<6).map { "note \($0)" })
        let first = try await make(app, items: items)
        let second = try await make(agent, name: "Other")
        let boards = [first.board, second.board]
        var activities = [first.activity, second.activity]
        var refused: [String: Int] = [:]
        var undone = 0
        /// The undo that took a board away, to bring it back with.
        var goneBy: [String: String] = [:]

        for step in 0..<260 {
            let who = Bool.random(using: &random) ? app : agent
            let board = boards.randomElement(using: &random) ?? first.board
            let seen = try await app.send("boards.get", ["id": board])
            let there = seen.result["nodes"] as? [[String: Any]] ?? []
            if !seen.ok, Int.random(in: 0..<3, using: &random) == 0,
                let gone = goneBy.removeValue(forKey: board)
            {
                // Unless what was on it went meanwhile.
                let back = try await undo(app, gone)
                #expect(
                    back.ok || ["changed_since", "needs_deleted_item"].contains(back.reason),
                    "seed \(seed) step \(step): \(back.json)")
                continue
            }
            // A board in the Trash does not stay there long, or nothing more would happen to it.
            if (seen.result["board"] as? [String: Any])?["trashedAt"] != nil,
                Int.random(in: 0..<3, using: &random) > 0
            {
                try await who.send("boards.restore", ["ids": [board]])
            }
            let reply: Reply
            switch Int.random(in: 0..<20, using: &random) {
            case 0...8:
                let ops = Self.randomOps(there, items, using: &random)
                guard !ops.isEmpty else { continue }
                reply = try await who.send("boards.applyOps", ["id": board, "ops": ops])
            case 9:
                guard let item = items.randomElement(using: &random) else { continue }
                var params: [String: Any] = ["id": board, "itemIds": [item]]
                let frame = there.filter { $0["frame"] != nil }.randomElement(using: &random)
                if let frame { params["frameId"] = frame["id"] }
                reply = try await who.send("boards.addItems", params)
            case 10:
                reply = try await who.send("boards.arrange", ["id": board, "layout": "rows"])
            case 11:
                reply = try await who.send("boards.update", ["id": board, "name": "Name \(step)"])
            case 12: reply = try await who.send("boards.trash", ["ids": [board]])
            case 13:
                let input = ["kind": "note", "text": "new \(step)"]
                reply = try await who.send("items.add", ["inputs": [input]])
                items += (reply.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
                    $0["id"] as? String
                }
            case 14:
                guard let item = items.randomElement(using: &random) else { continue }
                reply = try await app.send("items.trash", ["ids": [item]])
            case 15 where step % 3 == 0:
                guard let item = items.randomElement(using: &random) else { continue }
                reply = try await app.send("items.deleteForever", ["ids": [item]])
            default:
                // Half the time one of the latest, as a person would.
                let late = Bool.random(using: &random) ? activities.suffix(6) : activities[...]
                guard let activity = late.randomElement(using: &random) else { continue }
                let before = try await everything(h)
                reply = try await app.send(
                    "history.undo",
                    [
                        "target": ["kind": "activity", "id": activity],
                        "force": Bool.random(using: &random),
                    ])
                if let redo = (reply.result["activityIds"] as? [String])?.first {
                    undone += 1
                    let after = try await everything(h)
                    let back = try await undo(app, redo)
                    #expect(back.ok, "seed \(seed) step \(step): \(back.json)")
                    #expect(try await everything(h) == before, "seed \(seed) step \(step)")
                    let again = try await app.send(
                        "history.undo",
                        ["target": ["kind": "activity", "id": activity], "force": true])
                    #expect(again.ok, "seed \(seed) step \(step): \(again.json)")
                    #expect(try await everything(h) == after, "seed \(seed) step \(step)")
                    activities.removeAll { $0 == activity }
                    for made in boards
                    where try await app.send("boards.get", ["id": made]).code == "NOT_FOUND" {
                        if goneBy[made] == nil {
                            goneBy[made] = (again.result["activityIds"] as? [String])?.first
                        }
                    }
                }
            }
            if let activity = reply.result["activityId"] as? String { activities.append(activity) }
            activities += reply.result["activityIds"] as? [String] ?? []
            if !reply.ok {
                let reason = reply.reason ?? reply.code ?? "?"
                refused[reason, default: 0] += 1
                #expect(
                    [
                        "changed_since", "depends_on_later", "already_undone", "in_trash",
                        "needs_deleted_item", "deleted_forever", "NOT_FOUND", "INVALID",
                    ].contains(reason), "seed \(seed) step \(step): \(reply.json)")
            }
            let broken = try await h.core.store.pool.read { db in
                try Row.fetchAll(db, sql: "PRAGMA foreign_key_check").count
            }
            #expect(broken == 0)
        }
        print("boards, seed \(seed): \(undone) undone, refused \(refused)")
        #expect(undone > 15)

        await h.core.announcer.drain()
        app.close()
        var follower = Follower()
        for await event in app.events {
            follower.hear(try JSONSerialization.jsonObject(with: event) as? [String: Any] ?? [:])
        }
        #expect(follower.wrong == 0)
        let reader = try await h.session()
        for board in boards {
            let now = try await reader.send("boards.get", ["id": board])
            guard now.ok else {
                #expect(follower.boards[board] == nil)
                continue
            }
            let seen = try #require(follower.boards[board])
            #expect(seen.board as NSDictionary == now.result["board"] as? NSDictionary)
            var nodes: [String: [String: Any]] = [:]
            for node in now.result["nodes"] as? [[String: Any]] ?? [] {
                nodes[node["id"] as? String ?? ""] = node
            }
            #expect(seen.nodes as NSDictionary == nodes as NSDictionary)
        }
    }

    private static func randomOps(
        _ there: [[String: Any]], _ items: [String], using random: inout SplitMix
    ) -> [[String: Any]] {
        let ids = there.compactMap { $0["id"] as? String }
        let frames = there.filter { $0["frame"] != nil }.compactMap { $0["id"] as? String }
        var ops: [[String: Any]] = []
        for _ in 0..<Int.random(in: 1...4, using: &random) {
            let id = ids.randomElement(using: &random)
            switch (Int.random(in: 0..<8, using: &random), id) {
            case (0, _):
                ops.append(color(frame: Bool.random(using: &random) ? frames.first : nil))
            case (1, _):
                let node: [String: Any] = [
                    "x": 0, "y": 0, "w": 90, "h": 90, "frame": [String: Any](),
                ]
                ops.append(["op": "add", "node": node])
            case (2, _):
                guard let item = items.randomElement(using: &random) else { continue }
                let node: [String: Any] = ["x": 3, "y": 3, "item": ["itemId": item]]
                ops.append(["op": "add", "node": node])
            case (3, let id?): ops.append(["op": "remove", "id": id])
            case (4, let id?):
                guard !frames.contains(id) else { continue }
                let frame: Any = frames.randomElement(using: &random) ?? NSNull()
                ops.append(["op": "set", "id": id, "set": ["frameId": frame]])
            case (5, let id?):
                let isPicture = there.contains { $0["id"] as? String == id && $0["item"] != nil }
                guard isPicture else { continue }
                let kinds = ["color", "type", "not_this"].filter { _ in
                    Bool.random(using: &random)
                }
                let take: Any = kinds.isEmpty ? NSNull() : ["kinds": kinds, "words": "seen"]
                ops.append(["op": "set", "id": id, "set": ["item": ["take": take]]])
            case (_, let id?):
                let field = ["x", "y", "w", "z"].randomElement(using: &random) ?? "x"
                let value = Int.random(in: 1...50, using: &random)
                ops.append(["op": "set", "id": id, "set": [field: value]])
            default: continue
            }
        }
        return ops
    }

    /// Everything a person would see of items and boards, without revs and dates.
    private func everything(_ h: Harness) async throws -> [String] {
        try await h.core.store.pool.read { db in
            try [
                "SELECT id, trashed_at IS NULL FROM items ORDER BY id",
                "SELECT id, name, trashed_at IS NULL, trashed_by_name FROM boards ORDER BY id",
                """
                SELECT id, board_id, parent_id, kind, item_id, x, y, w, h, z, data FROM board_nodes
                ORDER BY id
                """,
            ].flatMap { sql in
                try Row.fetchAll(db, sql: sql).map { row in
                    row.map { "\($0.1)" }.joined(separator: "|")
                }
            }
        }
    }

    /// The rule of the README's "Following a board", and nothing else.
    struct Follower {
        var boards: [String: (board: [String: Any], nodes: [String: [String: Any]])] = [:]
        var revs: [String: Int] = [:]
        /// Events that did not follow the one before, or were not exact.
        var wrong = 0

        mutating func hear(_ event: [String: Any]) {
            guard event["event"] as? String == "board.changed",
                let id = event["boardId"] as? String,
                let rev = event["rev"] as? Int, let previous = event["previousRev"] as? Int
            else { return }
            guard let board = event["board"] as? [String: Any] else {
                boards[id] = nil
                revs[id] = nil
                return
            }
            if board["rev"] as? Int != rev || previous != revs[id, default: 0]
                || event["truncated"] as? Bool != false
            {
                wrong += 1
            }
            var nodes = boards[id]?.nodes ?? [:]
            for node in event["nodes"] as? [[String: Any]] ?? [] {
                nodes[node["id"] as? String ?? ""] = node
            }
            for gone in event["removedIds"] as? [String] ?? [] { nodes[gone] = nil }
            boards[id] = (board, nodes)
            revs[id] = rev
        }
    }

    struct SplitMix: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }
}
