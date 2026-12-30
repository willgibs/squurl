import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A move is taken back: what it brought goes, whatever its size, and nothing else does.
@Suite(.timeLimit(.minutes(5))) struct MoveBackTests {
    typealias Given = FolderMovesTests

    /// Brings a folder in and waits for the end.
    private static func bring(_ h: Harness, _ folder: URL, by app: Session) async throws -> API.Move
    {
        let move = try await Given.ready(h, folder)
        _ = try await h.core.moves.start(move.id, by: app.caller)
        return try await Given.until(h.core.moves, move.id, [.ended])
    }

    @discardableResult
    private static func undo(
        _ app: Session, _ batch: BatchID, force: Bool = false
    ) async throws -> Reply {
        try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": batch.rawValue], "force": force])
    }

    @discardableResult
    private static func undo(_ app: Session, activity: String) async throws -> Reply {
        try await app.send("history.undo", ["target": ["kind": "activity", "id": activity]])
    }

    /// The activities an undo of the batch wrote; nil when it was refused.
    private static func undone(_ app: Session, _ batch: BatchID) async throws -> [String]? {
        try await undo(app, batch).result["activityIds"] as? [String]
    }

    private static func listed(_ h: Harness, _ id: API.MoveID) async throws -> API.Move? {
        try await h.core.moves.list().first { $0.id == id }
    }

    private static func items(_ h: Harness, in collection: String? = nil) async throws -> [String] {
        let within = Set([collection].compactMap(\.self).map(CollectionID.init(unchecked:)))
        return try await h.core.store.queryLayout(
            ItemFilter(collections: within), limit: 5000
        ).rows.map(\.id.rawValue)
    }

    private static func pictures(in folder: URL) throws -> Int {
        try FileManager.default.subpathsOfDirectory(atPath: folder.path)
            .count { $0.hasSuffix(".gif") }
    }

    /// What was told of moves; and a sign for a task to end.
    private final class Heard: Sendable {
        let moves = Mutex<[API.Move]>([])
        let isEnough = Mutex(false)
    }

    // MARK: Large

    @Test func aLargeOneGoesInPartsAndLeavesWhatWasThere() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(450))
        // One of its pictures was there before, and one of its collections with that in it.
        let own = h.dir.url.appending(path: "mine.gif")
        try Given.picture(7).write(to: own)
        let added = try await app.send(
            "items.add", ["inputs": [["kind": "file", "path": own.path]]])
        let outcome = (added.result["outcomes"] as? [[String: Any]])?.first
        let mine = try #require(outcome?["id"] as? String)
        let there = try await h.core.store.createCollection(named: "3", parent: nil, color: nil).0
        try await app.send("collections.addItems", ["id": there.rawValue, "itemIds": [mine]])
        let heard = Heard()
        let events = Task {
            for await data in app.events {
                guard
                    case .moveChanged(let event)? = try? APICoders.decoder().decode(
                        API.Event.self, from: data), let move = event.move
                else { continue }
                heard.moves.withLock { $0.append(move) }
            }
        }
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        #expect(move.progress.added == 449)
        #expect(move.progress.there == 1)

        let reply = try await Self.undo(app, move.batchId)
        #expect((reply.result["undone"] as? [Any])?.count == 5, "an activity each")
        #expect(try await Self.items(h) == [mine])
        let collections = try await h.core.store.collections()
        #expect(collections.map(\.id) == [there])
        #expect(collections.first?.itemCount == 1)
        let back = try #require(try await Self.listed(h, move.id))
        #expect(back.state == .ended)
        #expect(back.end == .takenBack)
        #expect(back.back == API.MoveBack(total: 449, done: 449, stayed: 0))
        #expect(try await h.core.store.moveNotes().isEmpty)
        events.cancel()
        let onTheWay = heard.moves.withLock { $0.filter { $0.state == .takingBack } }
        #expect(onTheWay.contains { $0.back?.total == 449 })

        // It cannot be done again, and says so in the log.
        let ids = try #require(reply.result["activityIds"] as? [String])
        #expect(try await Self.undo(app, activity: ids[0]).reason == "bring_in_again")
        let listed = try await app.send("history.list", ["limit": 1])
        let newest = (listed.result["activities"] as? [[String: Any]])?.first
        #expect(newest?["cannotUndo"] as? String == "bring_in_again")
        #expect(newest?["undoesSummary"] as? String != nil)

        // The folder can be brought in again.
        let again = try await Self.bring(h, root.appending(path: "Years"), by: app)
        #expect(again.progress.added == 449)
    }

    @Test func itsRoomComesBackAtOnce() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(310))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let originals = h.core.store.package.originalsURL
        let before = try Self.pictures(in: originals)
        #expect(before == 310)
        try await Self.undo(app, move.batchId)
        let end = ContinuousClock.now + .seconds(60)
        while try Self.pictures(in: originals) > 0, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
        }
        let (after, own) = (try Self.pictures(in: originals), try Self.pictures(in: root))
        #expect(after == 0)
        #expect(own == 310, "the person's own stay")
    }

    // MARK: What somebody changed

    @Test(arguments: [3, 350])
    func whatSomebodyAddedToItKeepsAllOfIt(count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(count))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let id = try #require(try await Self.items(h).last)
        let made = try #require(try await h.core.store.collections().first).id.rawValue
        let note = try await app.notes(["mine"])[0]
        let board = try await app.send("boards.create", ["name": "Wall"])
        let wall = try #require((board.result["board"] as? [String: Any])?["id"] as? String)
        let ways: [(String, [String: Any], String?, String)] = [
            ("items.update", ["id": id, "title": "Teal chair"], "itemId", id),
            ("tags.add", ["name": "teal", "itemIds": [id]], "itemId", id),
            ("boards.addItems", ["id": wall, "itemIds": [id]], "itemId", id),
            ("collections.addItems", ["id": made, "itemIds": [note]], "collectionId", made),
            ("collections.create", ["name": "Within", "parentId": made], "collectionId", made),
            ("collections.update", ["id": made, "name": "Mine"], "collectionId", made),
            ("collections.update", ["id": made, "coverItemId": id], "collectionId", made),
            ("collections.removeItems", ["id": made, "itemIds": [""]], "itemId", ""),
            ("collections.delete", ["id": made], nil, ""),
        ]
        let filed = try #require(try await Self.items(h, in: made).first)
        for (command, given, noun, on) in ways {
            var (params, thing) = (given, on)
            if thing.isEmpty, noun != nil { (params["itemIds"], thing) = ([filed], filed) }
            let change = try await app.send(command, params)
            let activity = try #require(change.result["activityId"] as? String, "\(command)")
            let refused = try await Self.undo(app, move.batchId)
            #expect(refused.reason == "changed_since", "\(command)")
            if let noun {
                let details = refused.error["details"] as? [String: Any]
                #expect(details?[noun] as? String == thing, "\(command): \(details ?? [:])")
            }
            #expect(try await h.core.store.counts().library == count + 1, "\(command)")
            #expect(try await Self.undo(app, activity: activity).ok, "\(command)")
        }
        // An agent's tag is refused by a name of its own, and goes when the person says so.
        let agent = try await h.session(.agent)
        try await agent.send("tags.add", ["name": "mid-century", "itemIds": [id]])
        #expect(try await Self.undo(app, move.batchId).reason == "depends_on_later")
        #expect(try await Self.undo(app, move.batchId, force: true).ok)
        #expect(try await Self.items(h) == [note])
        #expect(try await h.core.store.collections().isEmpty)
    }

    @Test func whatSomebodyChangesMeanwhileStays() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        // The newest go last, so these are still there when the first part has gone.
        let last = Array(try await Self.items(h).prefix(3))
        h.core.moves.atPart.withLock {
            $0 = { at in
                guard at == 1 else { return }
                try await app.send("items.update", ["id": last[0], "title": "Teal chair"])
                try await app.send("tags.add", ["name": "teal", "itemIds": [last[1]]])
                try await app.send("items.trash", ["ids": [last[2]]])
            }
        }
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(Set(try await Self.items(h)) == Set(last.prefix(2)))
        #expect(try await h.core.store.counts().trashed == 0, "the Trash is no change")
        #expect(
            try await h.core.store.collections().map(\.itemCount) == [1, 1],
            "with the collections they are in")
        #expect(
            try await Self.listed(h, move.id)?.back
                == API.MoveBack(total: 420, done: 420, stayed: 2))
        #expect(try await h.core.store.moveNotes().isEmpty)
    }

    /// Every row of what a person keeps, but for bookkeeping.
    private static func kept(_ store: LibraryStore) async throws -> [String] {
        try await store.pool.read { db in
            try [
                "items", "collections", "collection_items", "tags", "item_tags", "item_details",
                "boards",
                "board_nodes", "external_refs",
            ].flatMap { table in
                try Row.fetchAll(db, sql: "SELECT * FROM \(table)").map { row in
                    let columns = row.filter { !["rid", "ingest_state"].contains($0.0) }
                    return "\(table) \(columns.map { "\($0.0)=\($0.1)" }.joined(separator: " "))"
                }.sorted()
            }
        }
    }

    /// What the folder holds as well was there before: in a collection, in the Trash, hidden, on a
    /// board, as a cover.
    @Test func afterItEverythingIsAsItWasBefore() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let mine = try await app.send(
            "items.add",
            [
                "inputs": [5, 105, 205, 305, 405].map { n in
                    ["kind": "file", "path": root.appending(path: "Years/\(n % 7)/\(n).gif").path]
                }
            ])
        let ids = (mine.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        #expect(ids.count == 5)
        let there = try await h.core.store.createCollection(named: "3", parent: nil, color: nil).0
        let board = try await app.send("boards.create", ["name": "Wall"])
        let wall = try #require((board.result["board"] as? [String: Any])?["id"] as? String)
        let ways: [(String, [String: Any])] = [
            ("collections.addItems", ["id": there.rawValue, "itemIds": [ids[0]]]),
            ("collections.update", ["id": there.rawValue, "coverItemId": ids[0]]),
            ("tags.add", ["name": "teal", "itemIds": ids]),
            ("items.update", ["id": ids[1], "title": "Teal chair", "note": "Mine"]),
            ("items.trash", ["ids": [ids[2]]]),
            ("items.hide", ["ids": [ids[3]]]),
            ("boards.addItems", ["id": wall, "itemIds": [ids[4]]]),
        ]
        for (command, params) in ways {
            #expect(try await app.send(command, params).ok, "\(command)")
        }

        let before = try await Self.kept(h.core.store)
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        #expect(move.progress.there == 5)
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(try await Self.kept(h.core.store) == before)
        _ = try await h.core.store.giveBackUndoneMoves()
        let files = try Self.pictures(in: h.core.store.package.originalsURL)
        #expect(files == 5)
    }

    /// Whoever hangs something on it meanwhile, and wherever.
    @Test func whatIsHungOnItMeanwhileKeepsItByWhomeverItIs() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let root = try Given.fill(h.dir, Given.many(420))
        let own = try await h.core.store.createCollection(named: "Mine", parent: nil, color: nil).0
        let board = try await app.send("boards.create", ["name": "Wall"])
        let wall = try #require((board.result["board"] as? [String: Any])?["id"] as? String)
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let last = Array(try await Self.items(h).prefix(6))
        h.core.moves.atPart.withLock {
            $0 = { at in
                guard at == 1 else { return }
                let changes: [(Session, String, [String: Any])] = [
                    (agent, "tags.add", ["name": "mid-century", "itemIds": [last[0]]]),
                    (agent, "collections.addItems", ["id": own.rawValue, "itemIds": [last[1]]]),
                    (app, "boards.addItems", ["id": wall, "itemIds": [last[2]]]),
                    (app, "collections.update", ["id": own.rawValue, "coverItemId": last[3]]),
                    (agent, "items.update", ["id": last[4], "note": "A chair"]),
                ]
                for (who, command, params) in changes {
                    let reply = try await who.send(command, params)
                    #expect(reply.ok, "\(command)")
                }
            }
        }
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(Set(try await Self.items(h)) == Set(last.prefix(5)))
        #expect(try await Self.items(h, in: own.rawValue) == [last[1]])
        #expect(try await Self.listed(h, move.id)?.back?.stayed == 5)
        _ = try await h.core.store.giveBackUndoneMoves()
        let files = try Self.pictures(in: h.core.store.package.originalsURL)
        #expect(files == 5)
    }

    /// Squurl ends in the middle, and a version that knows nothing of moves opens the library before
    /// this one does again.
    @Test func whatWasDoneBetweenTwoStartsStays() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let root = try Given.fill(dir, Given.many(550))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let core = h.core
        let last = Array(try await Self.items(h).prefix(200))
        core.moves.atPart.withLock {
            $0 = { at in
                guard at == 2 else { return }
                Task { await core.moves.close() }
                while await !core.moves.isClosing { try await Task.sleep(for: .milliseconds(1)) }
            }
        }
        #expect(try await Self.undo(app, move.batchId).reason == "taking_back")
        await core.stop()
        try await core.store.close()

        // The store alone does nothing by itself, as that version does.
        let library = dir.url.appending(path: "Test.squurllibrary")
        let store = try LibraryStore.open(at: library)
        let ids = last.map(ItemID.init(unchecked:))
        _ = try await store.updateItemDetails(ids[0], ItemDetailsPatch(title: .set("Teal chair")))
        _ = try await store.tagItems(named: "teal", [ids[1]])
        try await store.trash([ids[2]])
        let made = try #require(try await store.collections().first).id
        let (added, _) = try await store.addItems(
            [NewItem(.note("mine"))], collection: made)
        guard case .added(let note)? = added.first else { throw CancellationError() }
        try await store.close()

        h = try Harness(reopening: dir)
        try await h.core.start()
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .takenBack)
        #expect(ended.back == API.MoveBack(total: 550, done: 550, stayed: 2))
        #expect(Set(try await Self.items(h)) == Set([ids[0], ids[1], note].map(\.rawValue)))
        #expect(try await Self.items(h, in: made.rawValue).contains(note.rawValue))
        #expect(try await h.core.store.moveNotes().isEmpty)
        await h.core.stop()
    }

    /// Previews are made of it, and the palettes of older pictures anew, all the while it goes.
    @Test func whatIsBeingReadOfItGoesAsWell() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let store = h.core.store
        let heard = Heard()
        let renewing = Task {
            var renewed = 0
            while !heard.isEnough.withLock({ $0 }) {
                let some = try await store.storedPalettes(before: nil, limit: 20)
                let made = some.map { palette in
                    (from: palette, to: Array(palette.colors.reversed()))
                }
                renewed += try await store.renewPalettes(made, .init(rule: 1, last: some.last?.id))
                    .count
                await Task.yield()
            }
            return renewed
        }
        while try await store.storedPalettes(before: nil, limit: 40).count < 40 {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(try await Self.undo(app, move.batchId).ok)
        heard.isEnough.withLock { $0 = true }
        #expect(try await renewing.value > 0)
        #expect(
            try await Self.listed(h, move.id)?.back
                == API.MoveBack(total: 420, done: 420, stayed: 0))
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(120)))
        #expect(try await store.counts().library == 0)
        #expect(try await store.storedPalettes(before: nil, limit: 1).isEmpty)
        _ = try await store.giveBackUndoneMoves()
        // No preview of a picture that went is left.
        let derived = store.package.root.appending(path: "derived").path
        let end = ContinuousClock.now + .seconds(60)
        // A listing fails while folders go from under it: that is no answer, and it is asked again.
        func previews() -> [String]? {
            try? FileManager.default.subpathsOfDirectory(atPath: derived)
                .filter { $0.contains("itm_") }
        }
        var left = previews()
        while left != [], ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(50))
            left = previews()
        }
        #expect(left == [])
        await h.core.stop()
    }

    @Test func whatIsDeletedForeverMeanwhileDoesNotStopIt() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let last = try #require(try await Self.items(h).first)
        h.core.moves.atPart.withLock {
            $0 = { at in
                guard at == 1 else { return }
                try await app.send("items.trash", ["ids": [last]])
                try await app.send("items.deleteForever", ["ids": [last]])
            }
        }
        #expect(try await Self.undo(app, move.batchId).ok)
        // The part it was in lost its journal with it.
        #expect(try await Self.items(h).count == 99)
        #expect(
            try await Self.listed(h, move.id)?.back
                == API.MoveBack(total: 420, done: 420, stayed: 99))
    }

    // MARK: Cut short, and asked twice

    @Test func aCloseInTheMiddleIsFinishedAtTheNextStart() async throws {
        var h = try Harness()
        let dir = h.dir
        var app = try await h.session()
        let root = try Given.fill(dir, Given.many(550))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let closing = Mutex<Task<Void, Never>?>(nil)
        let core = h.core
        core.moves.atPart.withLock {
            $0 = { at in
                guard at == 2 else { return }
                closing.withLock { $0 = Task { await core.moves.close() } }
                while await !core.moves.isClosing { try await Task.sleep(for: .milliseconds(1)) }
            }
        }
        #expect(try await Self.undo(app, move.batchId).reason == "taking_back", "it is no failure")
        await closing.withLock { $0 }?.value
        // Two parts had gone, the 50 of the last group among them; the one in hand is ended.
        let left = try await core.store.counts().library
        #expect(left < 550 && left > 0)
        await core.stop()
        try await core.store.close()

        h = try Harness(reopening: dir)
        #expect(
            try await h.core.store.moveNotes().first?.back?.done == 550 - left,
            "the count is in the commit of the part")
        try await h.core.start()
        app = try await h.session()
        // Asked again, it joins what goes on; or that is over by then.
        let again = try await Self.undo(app, move.batchId)
        #expect(again.ok || again.code == "NOT_FOUND")
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .takenBack)
        #expect(ended.names == ["Years"])
        #expect(ended.back == API.MoveBack(total: 550, done: 550, stayed: 0))
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.collections().isEmpty)
        #expect(try await h.core.store.moveNotes().isEmpty)
        await h.core.stop()
    }

    @Test func askedAgainItIsTheSameUndo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let (gate, open) = AsyncStream.makeStream(of: Void.self)
        h.core.moves.atPart.withLock { $0 = { at in if at == 1 { for await _ in gate {} } } }
        // The first gives up waiting.
        let first = Task { try await Self.undone(app, move.batchId) }
        _ = try await Given.until(h.core.moves, move.id, [.takingBack])
        first.cancel()
        let second = Task { try await Self.undone(app, move.batchId) }
        #expect(try await app.send("moves.stop", ["id": move.id.rawValue]).reason == "taking_back")
        let next = try await Given.ready(h, root.appending(path: "Years"))
        #expect(
            try await app.send("moves.start", ["id": next.id.rawValue]).reason == "move_running")
        #expect(await h.core.moves.goingBack.count == 1)
        open.finish()
        let undone = [try await first.value, try await second.value]
        #expect(undone[0]?.count == 5)
        #expect(undone[0] == undone[1])
        #expect(try await h.core.store.counts().library == 0)
        #expect(
            try await h.core.store.activity(limit: 500).count { $0.kind == "history.undo" } == 5)
    }

    @Test(arguments: [250, 900])
    func whileItStillComesInItIsStoppedFirst(count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(count))
        let move = try await Given.ready(h, root.appending(path: "Years"))
        _ = try await h.core.moves.start(move.id, by: app.caller)
        while try await h.core.store.counts().library == 0 {
            try await Task.sleep(for: .milliseconds(1))
        }
        #expect(try await Self.undo(app, move.batchId).ok)
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .takenBack)
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.collections().isEmpty)
        #expect(try await h.core.store.moveNotes().isEmpty)
    }

    /// Brings in the first `brought` files of a folder; then Squurl ends.
    private static func bringUntilCutShort(
        _ h: Harness, _ folder: URL, _ brought: Int, _ app: Session
    ) async throws -> API.Move {
        let move = try await Given.ready(h, folder)
        let (moves, store) = (h.core.moves, h.core.store)
        // Asked as it is counted, as it starts, and before each group.
        let asked = Mutex(0)
        moves.freeBytes.withLock {
            $0 = { _ in
                let times: Int = asked.withLock { times in
                    times += 1
                    return times
                }
                if times == brought / 100 + 3 {
                    Task { await moves.close() }
                    Thread.sleep(forTimeInterval: 0.2)
                }
                return 1_000_000_000_000
            }
        }
        _ = try await moves.start(move.id, by: app.caller)
        while try await store.counts().library < brought {
            try await Task.sleep(for: .milliseconds(1))
        }
        await moves.close()
        await h.core.stop()
        try await store.close()
        return move
    }

    @Test(arguments: [100, 400])
    func oneThatWasCutShortGoesToo(brought: Int) async throws {
        var h = try Harness()
        let dir = h.dir
        let root = try Given.fill(dir, Given.many(600))
        var app = try await h.session()
        let move = try await Self.bringUntilCutShort(
            h, root.appending(path: "Years"), brought, app)

        h = try Harness(reopening: dir)
        app = try await h.session()
        #expect(try await Self.listed(h, move.id)?.state == .cutShort)
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(try await Self.listed(h, move.id)?.end == .takenBack)
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.moveNotes().isEmpty, "it does not come back as cut short")
        #expect(try await app.send("moves.start", ["id": move.id.rawValue]).reason == "not_ready")
    }

    /// The library is put back to a copy made while a move went: that is how a person gets it back.
    @Test func aCopyMadeOnTheWayDoesNotGoOnTakingItBack() async throws {
        var h = try Harness()
        let dir = h.dir
        var app = try await h.session()
        let root = try Given.fill(dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let made = Mutex<(copy: Snapshot, items: Int)?>(nil)
        var store = h.core.store
        h.core.moves.atPart.withLock {
            $0 = { [store] at in
                guard at == 2 else { return }
                let left = try await store.counts().library
                let copy = try store.snapshot()
                made.withLock { $0 = (copy, left) }
            }
        }
        #expect(try await Self.undo(app, move.batchId).ok)
        _ = try await store.giveBackUndoneMoves()
        await h.core.stop()
        try await store.close()
        let (copy, left) = try #require(made.withLock { $0 })
        #expect(left == 300)
        try LibraryStore.restore(
            libraryAt: dir.url.appending(path: "Test.squurllibrary"), from: copy)

        h = try Harness(reopening: dir)
        store = h.core.store
        try await h.core.start()
        app = try await h.session()
        #expect(try await app.send("moves.list").ok)
        for one in await h.core.moves.goingBack.values { _ = try? await one.value }
        let shown = try await Self.items(h)
        #expect(shown.count == left)
        for id in shown {
            let file = try await store.originalFileURL(for: ItemID(unchecked: id))
            #expect(FileManager.default.fileExists(atPath: file?.path ?? ""))
        }
        // It can still be taken back, when the person says so again.
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(try await store.counts().library == 0)
        #expect(try await store.moveNotes().isEmpty)
        await h.core.stop()
    }

    @Test func whatCouldNotGoOnEndsBeforeAnotherStarts() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let years = try Given.fill(dir, Given.many(420)).appending(path: "Years")
        let move = try await Self.bring(h, years, by: app)
        let isFull = Mutex(true)
        h.core.moves.atPart.withLock {
            $0 = { at in
                if at == 2, isFull.withLock({ $0 }) { throw CocoaError(.fileWriteOutOfSpace) }
            }
        }
        #expect(try await !Self.undo(app, move.batchId).ok)
        #expect(try await Self.listed(h, move.id)?.end == .failed)
        isFull.withLock { $0 = false }

        // The same folder again: half of it is still there, and on its way out.
        let next = try await Given.ready(h, years)
        let first = try await app.send("moves.start", ["id": next.id.rawValue])
        #expect(first.reason == "move_running")
        if !first.ok {
            #expect(try await Given.until(h.core.moves, move.id, [.ended]).end == .takenBack)
            #expect(try await app.send("moves.start", ["id": next.id.rawValue]).ok)
        }
        _ = try await Given.until(h.core.moves, next.id, [.ended])
        #expect(try await h.core.store.counts().library == 420)
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        try await h.core.start()
        _ = try await h.core.moves.list()
        for one in await h.core.moves.goingBack.values { _ = try? await one.value }
        #expect(try await h.core.store.counts().library == 420, "what was brought in since stays")
        await h.core.stop()
    }

    @Test func askedAgainAfterAFailureItGoesOnWhateverWasChanged() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let isFull = Mutex(true)
        h.core.moves.atPart.withLock {
            $0 = { at in
                if at == 3, isFull.withLock({ $0 }) { throw CocoaError(.fileWriteOutOfSpace) }
            }
        }
        #expect(try await !Self.undo(app, move.batchId).ok)
        isFull.withLock { $0 = false }
        // As few are left as go in one piece otherwise.
        let left = try await Self.items(h)
        #expect(left.count == 200)
        try await app.send("items.update", ["id": left[0], "title": "Teal chair"])
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(try await Self.items(h) == [left[0]])
        #expect(
            try await Self.listed(h, move.id)?.back
                == API.MoveBack(total: 420, done: 420, stayed: 1))
        #expect(try await h.core.store.moveNotes().isEmpty)
    }

    @Test func inABatchOfAnotherClientItIsRefusedBeforeItBegins() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(420))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let agent = try await h.session(.agent)
        let theirs = BatchID.generate()
        let made = try await agent.send("collections.create", ["name": "Chairs"], batch: theirs)
        #expect(made.ok)
        let refused = try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": move.batchId.rawValue]],
            batch: theirs)
        #expect(!refused.ok)
        #expect(try await Self.listed(h, move.id)?.end == .done)
        #expect(try await h.core.store.moveNotes().allSatisfy { $0.state == .cameIn })
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(try await h.core.store.counts().library == 0)
    }

    @Test func itDoesNotGoOnComingInWhileItIsLookedThrough() async throws {
        var h = try Harness()
        let dir = h.dir
        let root = try Given.fill(dir, Given.many(600))
        var app = try await h.session()
        let move = try await Self.bringUntilCutShort(h, root.appending(path: "Years"), 400, app)

        h = try Harness(reopening: dir)
        app = try await h.session()
        let moves = h.core.moves
        _ = try await moves.list()
        let undoing = Task { [app] in try await Self.undo(app, move.batchId).ok }
        while await moves.goingBack.isEmpty { await Task.yield() }
        let started = try await app.send("moves.start", ["id": move.id.rawValue])
        #expect(started.reason == "move_running")
        #expect(try await undoing.value)
        if started.ok { _ = try? await moves.stop(move.id) }
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.moveNotes().isEmpty)
        #expect(try await Self.listed(h, move.id)?.end == .takenBack)
    }

    /// Undone, done again, and undone once more, as Command-Z does it: by the batch of what is there.
    @Test func whatSomebodyAddedSinceItWasDoneAgainKeepsItToo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(3))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        func batch(of undo: Reply) async throws -> BatchID {
            let id = try #require((undo.result["activityIds"] as? [String])?.first)
            return try #require(try await h.core.store.activityRecord(.init(unchecked: id))).batchID
        }
        let undo = try await batch(of: Self.undo(app, move.batchId))
        let redo = try await batch(of: Self.undo(app, undo))
        let id = try #require(try await Self.items(h).first)
        let tagged = try await app.send("tags.add", ["name": "teal", "itemIds": [id]])
        #expect(try await Self.undo(app, redo).reason == "changed_since")
        #expect(try await Self.items(h).count == 3)
        let activity = try #require(tagged.result["activityId"] as? String)
        #expect(try await Self.undo(app, activity: activity).ok)
        #expect(try await Self.undo(app, redo).ok)
        #expect(try await Self.items(h).isEmpty)
    }

    @Test func aSmallOneCanBeDoneAgain() async throws {
        let h = try Harness()
        let app = try await h.session()
        let root = try Given.fill(h.dir, Given.many(120))
        let move = try await Self.bring(h, root.appending(path: "Years"), by: app)
        let undo = try await Self.undo(app, move.batchId)
        #expect(
            try await Self.listed(h, move.id)?.back
                == API.MoveBack(total: 120, done: 120, stayed: 0))
        for id in try #require(undo.result["activityIds"] as? [String]).reversed() {
            #expect(try await Self.undo(app, activity: id).ok)
        }
        #expect(try await h.core.store.counts().library == 120)
        #expect(try await h.core.store.collections().count == 7)
        #expect(try await Self.listed(h, move.id) == nil)
        // And taken back once more, though every row was written by a redo.
        #expect(try await Self.undo(app, move.batchId).ok)
        #expect(try await h.core.store.counts().library == 0)
    }
}
