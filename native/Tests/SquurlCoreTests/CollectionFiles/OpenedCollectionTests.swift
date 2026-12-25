import Foundation
import SquurlIngest
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A collection file somebody looks around in before anything is added: it reads as a library does, tells
/// the person's own library nothing, and leaves nothing behind.
@Suite struct OpenedCollectionTests {
    typealias Moves = CollectionFileMoveTests

    static func ask(
        _ app: Session, _ id: API.MoveID, _ command: String, _ params: [String: Any] = [:]
    ) async throws -> Reply {
        let envelope: [String: Any] = ["v": 1, "id": "t", "command": command, "params": params]
        let answer = await app.handleOpened(
            id.rawValue, try JSONSerialization.data(withJSONObject: envelope))
        return Reply(json: try JSONSerialization.jsonObject(with: answer) as? [String: Any] ?? [:])
    }

    static func items(_ app: Session, _ id: API.MoveID) async throws -> [[String: Any]] {
        let page = try await ask(app, id, "items.query", ["limit": 500])
        #expect(page.ok, "\(page.json)")
        let rows = page.result["rows"] as? [[Any]] ?? []
        let ids = rows.compactMap { $0.first as? String }
        let got = try await ask(app, id, "items.get", ["ids": ids])
        #expect(got.ok, "\(got.json)")
        return got.result["items"] as? [[String: Any]] ?? []
    }

    @Test func itReadsAsALibraryDoesAndThePersonsOwnLearnsNothing() async throws {
        let h = try Harness()
        let app = try await h.session()
        let path = try Moves.pictures(h.dir, 3, ["inside": [["name": "Boxes"]]]) {
            ["title": "Picture \($0)", "tags": ["brass"], "in": $0 == 1 ? [0, 1] : [0]]
        }
        let move = try await Moves.open(h, path)
        let items = try await Self.items(app, move.id)
        #expect(items.map { $0["title"] as? String } == ["Picture 0", "Picture 1", "Picture 2"])
        let collections = try await Self.ask(app, move.id, "collections.list")
        let names = (collections.result["collections"] as? [[String: Any]])?
            .compactMap { $0["name"] as? String }
        #expect(names.map(Set.init) == ["Ring", "Boxes"])

        let own = try await app.send("items.query")
        #expect(own.result["total"] as? Int == 0)
        let activities = try await app.send("history.list").result["activities"] as? [Any]
        #expect(activities?.isEmpty == true)
        #expect(await h.core.openedCollection(holding: .generate()) == nil)
        let first = ItemID(unchecked: try #require(items.first?["id"] as? String))
        #expect(await h.core.openedCollection(holding: first)?.id == move.id)
        await h.core.stop()
    }

    @Test func nothingInItCanBeChangedAndNoPathIsNamed() async throws {
        let h = try Harness()
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 1))
        let id = try #require(try await Self.items(app, move.id).first?["id"] as? String)
        for (command, params) in [
            ("items.update", ["id": id, "title": "Mine"]), ("items.trash", ["ids": [id]]),
            ("items.media", ["ids": [id]]), ("collections.create", ["name": "Mine"]),
            ("moves.list", [:]), ("history.list", [:]),
        ] as [(String, [String: Any])] {
            let reply = try await Self.ask(app, move.id, command, params)
            #expect(reply.reason == "command_not_allowed", "\(command): \(reply.json)")
        }
        let tool = try await h.session(.cli)
        #expect(try await Self.ask(tool, move.id, "library.info").reason == "app_only")
        await h.core.stop()
    }

    /// The color the sender saw stands there until the picture's own is known, and only here.
    @Test func theSendersColorStandsInAndIsKeptNowhere() async throws {
        let paused = Mutex(true)
        let h = try Harness(pause: { paused.withLock { $0 } ? .thermalPressure : nil })
        let app = try await h.session()
        let path = try Moves.pictures(h.dir, 2) {
            $0 == 0 ? ["color": "#C0FFEE"] : ["color": "red"]
        }
        let move = try await Moves.open(h, path)
        func colors() async throws -> [Int?] {
            try await Self.items(app, move.id).map { $0["color"] as? Int }
        }
        #expect(try await colors() == [0xC0_FFEE, nil])

        // Added while nothing is read, it has none.
        _ = try await h.core.moves.start(move.id, .asked, by: app.caller)
        _ = try await FolderMovesTests.until(h.core.moves, move.id, [.ended])
        let added = try await h.core.store.pool.read { db in
            try Int64?.fetchAll(db, sql: "SELECT placeholder FROM items")
        }
        #expect(added == [nil, nil])

        // Looked at once more, and read this time.
        let again = try await Moves.open(h, path)
        #expect(try await Self.items(app, again.id).first?["color"] as? Int == 0xC0_FFEE)
        paused.withLock { $0 = false }
        var seen: Int?
        for _ in 0..<2000 {
            seen = try await Self.items(app, again.id).first?["color"] as? Int
            if seen == 0 { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(seen == 0)
        await h.core.stop()
    }

    /// Somebody waits for them: a Mac that saves power makes them all the same.
    @Test func itsPicturesAreMadeInLowPowerModeToo() async throws {
        let h = try Harness(pause: { .lowPower })
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 2))
        let looked = try await h.core.moves.opened(move.id)
        for _ in 0..<2000 {
            if try await Self.items(app, move.id).allSatisfy({ $0["color"] != nil }) { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(try await Self.items(app, move.id).allSatisfy { $0["color"] != nil })
        #expect(looked.id == move.id)
        await h.core.stop()
    }

    @Test func allOfALargeOneFollows() async throws {
        let h = try Harness(pause: { .thermalPressure })
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 250))
        var total = try await Self.ask(app, move.id, "items.query").result["total"] as? Int ?? 0
        #expect(total >= 100)
        for _ in 0..<4000 where total < 250 {
            try await Task.sleep(for: .milliseconds(5))
            total = try await Self.ask(app, move.id, "items.query").result["total"] as? Int ?? 0
        }
        #expect(total == 250)
        let names = try await Self.items(app, move.id).map { $0["fileName"] as? String }
        #expect(names == (0..<250).map { "p\($0).gif" })
        await h.core.stop()
    }

    @Test func whatHappensInItIsToldWithItsID() async throws {
        let h = try Harness()
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 2))
        let events = app.listenToOpened().stream
        _ = try await Self.items(app, move.id)
        for await (id, event) in events {
            #expect(id == move.id.rawValue)
            let json = try JSONSerialization.jsonObject(with: event) as? [String: Any]
            if json?["event"] as? String == "media.ready" { break }
        }
        await h.core.stop()
    }

    /// The panel over other apps listens as the window does, and is closed long before it.
    @Test func eachSessionHearsOfItWhateverBecameOfAnother() async throws {
        let h = try Harness()
        let (panel, app) = (try await h.session(), try await h.session())
        let (leaves, stays) = (panel.listenToOpened().stream, app.listenToOpened().stream)
        let listening = Task { for await _ in leaves {} }
        listening.cancel()
        await listening.value
        panel.close()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 3))
        _ = try await Self.items(app, move.id)
        var heard: [String] = []
        for await (id, event) in stays {
            #expect(id == move.id.rawValue)
            let json = try JSONSerialization.jsonObject(with: event) as? [String: Any]
            heard.append(json?["event"] as? String ?? "")
            if heard.last == "media.ready" { break }
        }
        #expect(heard.last == "media.ready", "\(heard)")
        await h.core.stop()
    }

    @Test func putAwayItIsGoneWithAllThatWasMade() async throws {
        let h = try Harness()
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 30))
        let looked = try await h.core.moves.opened(move.id)
        #expect(FileManager.default.fileExists(atPath: looked.store.package.root.path))
        _ = try await h.core.moves.stop(move.id)
        #expect(try await Moves.isEmptySoon(h))
        #expect(try await Self.ask(app, move.id, "library.info").code == "NOT_FOUND")
        #expect(try await Self.ask(app, .generate(), "library.info").code == "NOT_FOUND")
        await h.core.stop()
    }

    @Test func addedItIsGoneToo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 30))
        _ = try await Self.items(app, move.id)
        _ = try await h.core.moves.start(move.id, .asked, by: app.caller)
        let ended = try await FolderMovesTests.until(h.core.moves, move.id, [.ended])
        #expect(ended.progress.added == 30)
        #expect(try await Moves.isEmptySoon(h))
        #expect(try await Self.ask(app, move.id, "library.info").code == "NOT_FOUND")
        await h.core.stop()
    }

    @Test func theLibraryClosesWhileOneLooksAround() async throws {
        let h = try Harness()
        let app = try await h.session()
        let move = try await Moves.open(h, try Moves.pictures(h.dir, 250))
        _ = try await Self.ask(app, move.id, "library.info")
        await h.core.stop()
        #expect(Moves.waiting(h).isEmpty)
        #expect(try await Self.ask(app, move.id, "library.info").code == "NOT_FOUND")
    }
}
