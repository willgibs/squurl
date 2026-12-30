import Foundation
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A collection file against a library that a person goes on working in: while it comes in, before it goes
/// on after a quit, and before it is taken back.
@Suite struct CollectionFileMeanwhileTests {
    typealias Given = FolderMovesTests
    typealias Moves = CollectionFileMoveTests

    /// Holds a move at one of its groups until the test has done its part.
    final class Gate: Sendable {
        private let times = Mutex(0)
        private let isReached = Mutex(false)
        private let door = DispatchSemaphore(value: 0)

        /// The start asks for the free room once, and each group once more.
        func hold(_ moves: FolderMoves, atGroup group: Int) {
            moves.freeBytes.withLock {
                $0 = { [self] _ in
                    let time = times.withLock { times -> Int in
                        times += 1
                        return times
                    }
                    if time == group + 1 {
                        isReached.withLock { $0 = true }
                        door.wait()
                    }
                    return 1_000_000_000_000
                }
            }
        }
        func reached() async throws {
            for _ in 0..<24_000 {
                if isReached.withLock({ $0 }) { return }
                try await Task.sleep(for: .milliseconds(5))
            }
            Issue.record("the move did not come to its group")
            door.signal()
        }
        func open() { door.signal() }
    }

    /// The items in the order of the file.
    static func ids(_ h: Harness) async throws -> [ItemID] {
        try await h.core.store.queryLayout().rows.map(\.id)
    }

    /// Adds a file and ends Squurl after its second group.
    static func cutShort(_ h: Harness, _ app: Session, _ path: String) async throws -> API.Move {
        let move = try await Moves.open(h, path)
        try await cutShort(h, app, move)
        return move
    }
    static func cutShort(_ h: Harness, _ app: Session, _ move: API.Move) async throws {
        let gate = Gate()
        gate.hold(h.core.moves, atGroup: 2)
        _ = try await h.core.moves.start(move.id, by: app.caller)
        try await gate.reached()
        let closing = Task { await h.core.moves.close() }
        try await Task.sleep(for: .milliseconds(200))
        gate.open()
        await closing.value
    }

    /// What somebody threw away or took out of the collection before it goes on stays so.
    @Test func goneOnItLeavesWhatWasDoneMeanwhile() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let own = try await Moves.add(h, app, picture: 5)
        let path = try Moves.pictures(dir, 450)
        let move = try await Self.cutShort(h, app, path)
        let count = try await h.core.store.counts().library
        try #require((100..<450).contains(count), "\(count)")
        let ids = try await Self.ids(h)
        let ring = try #require(try await h.core.store.collectionInfos().first?.id)
        try await app.send("items.trash", ["ids": [ids[0].rawValue, own.rawValue]])
        try await app.send(
            "collections.removeItems", ["id": ring.rawValue, "itemIds": [ids[1].rawValue]])
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        let again = try await h.session()
        _ = try await h.core.moves.start(move.id, by: again.caller)
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .done)
        #expect(ended.progress.added == 449 && ended.progress.there == 1)
        let items = try await h.core.store.items([ids[0], ids[1], own])
        #expect(items.first { $0.id == own }?.trashedAt != nil, "it had only joined, and was too")
        #expect(items.first { $0.id == ids[0] }?.trashedAt != nil, "it was thrown away")
        #expect(items.first { $0.id == ids[1] }?.collectionIDs == [], "it was taken out")
        #expect(try await h.core.store.counts().library == 448)
        await h.core.stop()
    }

    /// Collections lie one within another and no deeper, also when one is moved while its file comes in.
    @Test(arguments: [false, true]) func noneComesToLieTooDeep(_ joins: Bool) async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        let outer = try await store.createCollection(named: "Outer", parent: nil, color: nil).0
        var target = FolderMoves.CollectionTarget.asked
        if joins {
            target = .into(
                try await store.createCollection(named: "Own", parent: nil, color: nil).0)
        }
        let path = try Moves.pictures(h.dir, 250, ["inside": [["name": "In"]]]) {
            ["in": [$0 < 200 ? 0 : 1]]
        }
        let move = try await Moves.open(h, path)
        let gate = Gate()
        gate.hold(h.core.moves, atGroup: 2)
        _ = try await h.core.moves.start(move.id, target, by: app.caller)
        try await gate.reached()
        let ring = try #require(
            try await store.collectionInfos().first { $0.name == (joins ? "Own" : "Ring") }?.id)
        let moved = try await app.send(
            "collections.update", ["id": ring.rawValue, "parentId": outer.rawValue])
        gate.open()
        #expect(moved.ok, "\(moved.error)")
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .done && ended.progress.added == 250)
        let all = try await store.collectionInfos()
        let nested = Set(all.filter { $0.parentID != nil }.map(\.id))
        #expect(all.allSatisfy { $0.parentID.map { !nested.contains($0) } ?? true }, "\(all)")
        #expect(try await store.collectionInfos([ring]).first?.itemCount == 250)
    }

    /// The cover of a collection somebody has is theirs to choose, however late the file names one.
    @Test func aCollectionThatWasThereGetsNoCover() async throws {
        let h = try Harness()
        let app = try await h.session()
        let own = try await h.core.store.createCollection(named: "Own", parent: nil, color: nil).0
        let path = try Moves.pictures(h.dir, 250, ["cover": 240, "color": "#112233"])
        _ = try await Moves.add(h, app, path, .into(own))
        let now = try await h.core.store.collectionInfos([own]).first
        #expect(now?.coverItemID == nil && now?.color == nil && now?.itemCount == 250)
    }

    /// One that came back from the Trash and was worked on since is somebody's again.
    @Test(arguments: [40, 450], ["note", "collection", "tag", "detail", "description", "board"])
    func whatCameBackAndWasWorkedOnStays(_ count: Int, _ work: String) async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        let trashed = try await Moves.add(h, app, picture: 1)
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        let path = try Moves.pictures(h.dir, count)
        let ended = try await Moves.add(h, app, path)
        #expect(ended.progress.restored == 1)
        let id = trashed.rawValue
        let reply: Reply
        switch work {
        case "note": reply = try await app.send("items.update", ["id": id, "note": "Mine"])
        case "collection":
            let keep = try await store.createCollection(named: "Keep", parent: nil, color: nil).0
            reply = try await app.send(
                "collections.addItems", ["id": keep.rawValue, "itemIds": [id]])
        case "tag": reply = try await app.send("tags.add", ["itemIds": [id], "name": "mine"])
        case "detail":
            reply = try await app.send(
                "details.add",
                [
                    "itemId": id, "place": ["x": 0, "y": 0, "width": 1, "height": 1],
                    "words": "Mine",
                ])
        case "description":
            reply = try await app.send(
                "descriptions.write", ["descriptions": [["id": id, "words": "Mine"]]])
        default:
            let made = try await app.send("boards.create", ["name": "Wall"])
            let board = try #require((made.result["board"] as? [String: Any])?["id"] as? String)
            reply = try await app.send(
                "boards.addItems", ["id": board, "itemIds": [id]])
        }
        try #require(reply.ok, "\(reply.error)")
        let undone = try await Moves.undo(app, ended.batchId)
        #expect(undone.code == "CONFLICT", "\(undone.json)")
        #expect(try await store.items([trashed]).first?.trashedAt == nil)
        #expect(try await store.counts().library == count)
    }

    /// So is one that is worked on while a large file is already being taken back: it stays where it was
    /// put, is counted, and everything else goes.
    @Test func whatIsWorkedOnWhileItGoesBackStays() async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        let trashed = try await Moves.add(h, app, picture: 1)
        let again = try await Moves.add(h, app, picture: 2)
        try await app.send("items.trash", ["ids": [trashed.rawValue, again.rawValue]])
        let ended = try await Moves.add(h, app, try Moves.pictures(h.dir, 450))
        #expect(ended.progress.restored == 2)
        h.core.moves.atPart.withLock {
            $0 = { part in
                guard part == 0 else { return }
                let reply = try await app.send(
                    "items.update", ["id": trashed.rawValue, "note": "Mine"])
                #expect(reply.ok, "\(reply.error)")
            }
        }
        let undone = try await Moves.undo(app, ended.batchId)
        #expect(undone.ok, "\(undone.error)")
        let items = try await store.items([trashed, again])
        let kept = try #require(items.first { $0.id == trashed })
        #expect(kept.trashedAt == nil && kept.note == "Mine")
        #expect(kept.collectionIDs == [ended.collection?.id].compactMap(\.self))
        #expect(items.first { $0.id == again }?.trashedAt != nil, "nobody touched the other")
        #expect(
            try await store.counts()
                == .init(library: 1, hidden: 0, trashed: 1, collections: 1, tags: 0))
        let move = try #require(try await h.core.moves.list().first { $0.id == ended.id })
        #expect(move.end == .takenBack && move.back?.stayed == 1)
    }

    /// What was in the collection it joins, a tag nobody used and a link without a picture are as they were
    /// once it is taken back.
    @Test(arguments: [40, 450]) func whatWasTheirsBeforeIsThereAfter(_ count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        let own = try await store.createCollection(named: "Own", parent: nil, color: "#010203").0
        let (inside, outside) = (
            try await Moves.add(h, app, picture: 1), try await Moves.add(h, app, picture: 2)
        )
        try await app.send(
            "collections.addItems", ["id": own.rawValue, "itemIds": [inside.rawValue]])
        let given = try await app.send(
            "tags.add", ["itemIds": [inside.rawValue], "name": "Brass"])
        let tag = try #require((given.result["tag"] as? [String: Any])?["id"] as? String)
        #expect(try await app.send("tags.remove", ["id": tag, "itemIds": [inside.rawValue]]).ok)
        let tags = try await store.counts().tags
        let made = try await app.send(
            "items.add",
            ["inputs": [["kind": "url", "url": "https://example.com/own", "title": "Mine"]]])
        let link = ItemID(
            unchecked: try #require(
                (made.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String))
        var items: [[String: Any]] = (0..<count).map {
            [
                "kind": "file", "file": "\($0).gif", "title": "Theirs", "tags": ["brass"],
                "note": "N",
            ]
        }
        items.append(
            [
                "kind": "link", "url": "https://example.com/own", "picture": "own.png",
                "title": "Theirs", "tags": ["brass"],
            ])
        let path = try Moves.write(
            h.dir, items: items,
            files: (0..<count).map { ("\($0).gif", Given.picture($0)) }
                + [("own.png", Pictures.png(width: 33, height: 21))])
        let before = try await store.items([inside, outside, link])
        let ended = try await Moves.add(h, app, path, .into(own))
        #expect(ended.progress.there == 3 && ended.progress.added == count - 2)
        let during = try await store.items([inside, outside, link])
        #expect(during.map(\.title) == before.map(\.title) && during.allSatisfy(\.tags.isEmpty))
        #expect(during.map(\.note) == before.map(\.note))
        #expect(try await store.originalFileURL(for: link) == nil, "nor does it get their picture")
        #expect(during.allSatisfy { $0.collectionIDs == [own] })

        #expect(try await Moves.undo(app, ended.batchId).ok)
        let after = try await store.items([inside, outside, link])
        #expect(after.count == 3 && after.allSatisfy { $0.trashedAt == nil })
        #expect(after.first { $0.id == inside }?.collectionIDs == [own])
        #expect(after.first { $0.id == outside }?.collectionIDs == [])
        #expect(try await store.counts().tags == tags)
        #expect(try await store.counts().library == 3)
        #expect(try await store.collectionInfos().map(\.color) == ["#010203"])
    }

    /// Asked to start by two at once, it comes in once.
    @Test func twoStartsAreOne() async throws {
        let h = try Harness()
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 150))
        async let one = app.send("moves.start", ["id": move.id.rawValue], id: "1")
        async let two = app.send("moves.start", ["id": move.id.rawValue], id: "2")
        let started = try await [one, two].filter(\.ok).count
        #expect(started == 1)
        _ = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(try await h.core.store.counts().library == 150)
        #expect(try await h.core.store.collectionInfos().count == 1)
    }

    /// The room ends in the middle: what is in is whole, and one undo takes it back.
    @Test func withoutRoomInTheMiddleItEndsWhole() async throws {
        let h = try Harness()
        let app = try await h.session()
        let trashed = try await Moves.add(h, app, picture: 1)
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 450))
        let times = Mutex(0)
        h.core.moves.freeBytes.withLock {
            $0 = { _ in
                let time = times.withLock { times -> Int in
                    times += 1
                    return times
                }
                return time > 3 ? 1000 : 1_000_000_000_000
            }
        }
        _ = try await h.core.moves.start(move.id, by: app.caller)
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .noRoom)
        #expect(ended.progress.done == 200)
        #expect(try await h.core.store.counts().library == 200)
        #expect(try await Moves.isEmptySoon(h))
        let undone = try await Moves.undo(app, move.batchId)
        #expect(undone.ok, "\(undone.error)")
        #expect(
            try await h.core.store.counts()
                == .init(library: 0, hidden: 0, trashed: 1, collections: 0, tags: 0))
        // Asked again, nothing more goes.
        #expect(try await !Moves.undo(app, move.batchId).ok)
        #expect(try await h.core.store.counts().trashed == 1)
    }
}
