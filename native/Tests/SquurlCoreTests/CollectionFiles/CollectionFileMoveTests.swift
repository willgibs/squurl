import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A collection file that is opened, added and taken back: what the conformance scenarios, which play
/// the order of things, cannot show.
@Suite struct CollectionFileMoveTests {
    typealias Given = FolderMovesTests

    /// A file of `count` pictures, the first `kept` of `Given.picture`.
    static func write(
        _ h: TempDir, _ name: String = "Ring", _ record: [String: Any] = [:],
        items: [[String: Any]], files: [(String, Data)] = []
    ) throws -> String {
        var record = record
        record["name"] = record["name"] ?? name
        record["items"] = items
        let url = h.url.appending(path: "\(name).squurl")
        try MadeZip(record, files).made().write(to: url)
        return url.path
    }

    /// `count` pictures, with what `more` says of each.
    static func pictures(
        _ dir: TempDir, _ count: Int, _ record: [String: Any] = [:],
        _ more: (Int) -> [String: Any] = { _ in [:] }
    ) throws -> String {
        try write(
            dir, "Ring", record,
            items: (0..<count).map {
                ["kind": "file", "file": "\($0).gif", "fileName": "p\($0).gif"]
                    .merging(more($0)) { _, new in new }
            }, files: (0..<count).map { ("\($0).gif", Given.picture($0)) })
    }

    static func open(_ h: Harness, _ path: String) async throws -> API.Move {
        let move = try await h.core.moves.look([path], into: nil)
        #expect(move.state == .looking)
        return try await Given.until(h.core.moves, move.id, [.ready])
    }

    static func add(
        _ h: Harness, _ app: Session, _ path: String,
        _ target: FolderMoves.CollectionTarget = .asked
    ) async throws -> API.Move {
        let move = try await open(h, path)
        _ = try await h.core.moves.start(move.id, target, by: app.caller)
        return try await Given.until(h.core.moves, move.id, [.ended])
    }

    static func undo(_ app: Session, _ batch: BatchID) async throws -> Reply {
        try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": batch.rawValue]])
    }

    static func waiting(_ h: Harness) -> [String] {
        let folder = h.core.store.package.root.appending(path: "tmp/opened")
        return (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    }

    /// What is taken away in the background is gone soon.
    static func isEmptySoon(_ h: Harness) async throws -> Bool {
        for _ in 0..<2000 where !waiting(h).isEmpty { try await Task.sleep(for: .milliseconds(5)) }
        return waiting(h).isEmpty
    }

    static func add(_ h: Harness, _ app: Session, picture n: Int) async throws -> ItemID {
        let file = h.dir.url.appending(path: "own\(n).gif")
        try Given.picture(n).write(to: file)
        let reply = try await app.send(
            "items.add", ["inputs": [["kind": "file", "path": file.path]]])
        let outcome = (reply.result["outcomes"] as? [[String: Any]])?.first
        return ItemID(unchecked: try #require(outcome?["id"] as? String))
    }

    // MARK: Waiting

    @Test func whatIsOpenedWaitsBesideTheLibraryUntilItIsPutAway() async throws {
        let h = try Harness()
        let app = try await h.session()
        let path = try Self.pictures(h.dir, 3)
        let move = try await Self.open(h, path)
        #expect(move.from == .collection)
        #expect(move.found.images == 3)
        #expect(move.found.bytes == 3 * Given.picture(0).count)
        #expect(move.progress.total == 3)
        #expect(try await h.core.store.counts().library == 0)
        #expect(Self.waiting(h) == [move.id.rawValue])
        let folder = h.core.store.package.root.appending(path: "tmp/opened")
        for one in [folder, folder.appending(path: move.id.rawValue)] {
            var info = stat()
            #expect(stat(one.path, &info) == 0 && info.st_mode & 0o777 == 0o700)
        }
        #expect(
            try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
                == true)

        _ = try await h.core.moves.stop(move.id)
        #expect(try await h.core.moves.list().isEmpty)
        #expect(try await Self.isEmptySoon(h))

        // Another takes its place, and so does a folder.
        let second = try await Self.open(h, path)
        let third = try await h.core.moves.look([path], into: nil)
        #expect(try await h.core.moves.list().map(\.id) == [third.id])
        _ = try await Given.until(h.core.moves, third.id, [.ready])
        #expect(second.id != third.id)
        let root = try Given.fill(h.dir, ["In/a.gif"])
        _ = try await Given.ready(h, root)
        #expect(try await Self.isEmptySoon(h))

        // Closed, nothing is left; nor after an end that nobody saw coming.
        _ = try await Self.open(h, path)
        await h.core.moves.close()
        #expect(Self.waiting(h).isEmpty)
        try FileManager.default.createDirectory(
            at: folder.appending(path: "mov_old"), withIntermediateDirectories: true)
        try await h.core.start()
        #expect(Self.waiting(h).isEmpty)
        _ = app
        await h.core.stop()
    }

    @Test func withoutRoomNothingIsOpened() async throws {
        let h = try Harness()
        let path = try Self.pictures(h.dir, 3)
        h.core.moves.freeBytes.withLock { $0 = { _ in 1000 } }
        let reply = try await h.session().send("moves.look", ["paths": [path]])
        #expect(reply.code == "CONFLICT" && reply.reason == "no_room")
        #expect(try await h.core.moves.list().isEmpty)
        #expect(Self.waiting(h).isEmpty)

        // The room went while it was open.
        h.core.moves.freeBytes.withLock { $0 = { _ in 1_000_000_000_000 } }
        let move = try await Self.open(h, path)
        #expect(move.blocked == nil)
        h.core.moves.freeBytes.withLock { $0 = { _ in 1_000_000_000 } }
        let started = try await h.session().send("moves.start", ["id": move.id.rawValue])
        #expect(started.reason == "no_room")
    }

    @Test func oneOfWhichNothingCanBeReadSaysSo() async throws {
        let h = try Harness()
        let path = try Self.write(
            h.dir, items: [["kind": "file", "file": "a"], ["kind": "song"]],
            files: [("a", Data("words".utf8))])
        let move = try await Self.open(h, path)
        #expect(move.blocked == .nothingFound)
        #expect(move.leftOut.other == 1)
        #expect(move.leftOut.unreadable == 1)
        #expect(move.collection?.items == 0)
    }

    // MARK: Adding

    @Test func itComesInWithAllItSays() async throws {
        let h = try Harness()
        let app = try await h.session()
        let png = Pictures.png(width: 30, height: 20)
        let path = try Self.write(
            h.dir, "Ring",
            [
                "color": "#112233",
                "inside": [["name": "Empty"], ["name": "In", "color": "#445566"]],
            ],
            items: [
                [
                    "kind": "link", "url": "https://example.com/a?token=1", "picture": "a.png",
                    "title": "A page", "tags": ["Web"], "in": [2], "note": "Mine",
                    "details": [["x": 0, "y": 0, "width": 0.5, "height": 0.5, "words": "Here"]],
                ],
                [
                    "kind": "file", "file": "b.png", "in": [0, 2],
                    "details": [
                        ["x": 0, "y": 0, "width": 0.5, "height": 0.5, "words": "One"],
                        ["x": 0, "y": 0, "width": 0.5, "height": 0.5, "words": "Two", "page": 3],
                        ["x": 0.5, "y": 0, "width": 0.5, "height": 0.5, "words": "Three"],
                    ],
                ],
            ], files: [("a.png", png), ("b.png", Pictures.png(width: 31, height: 20))])
        let mark = "0083;5f5e1000;Mail;"
        #expect(setxattr(path, FromElsewhere.attribute, mark, mark.utf8.count, 0, 0) == 0)
        let ended = try await Self.add(h, app, path)
        #expect(ended.end == .done)
        #expect(
            ended.progress
                == .init(total: 2, done: 2, added: 2, there: 0, restored: 0, failed: 0))
        let all = try await h.core.store.collectionInfos()
        #expect(all.map(\.name).sorted() == ["In", "Ring"], "one that holds nothing does not come")
        #expect(ended.found.folders == 2)
        let ring = try #require(all.first { $0.name == "Ring" })
        #expect(ended.collection?.id == ring.id)
        let page = try await h.core.store.queryLayout()
        let items =
            try await app.send(
                "items.get", ["ids": page.rows.map(\.id.rawValue)]
            ).result["items"] as? [[String: Any]]
        let link = try #require(items?.first)
        #expect(link["url"] as? String == "https://example.com/a?token=1")
        #expect(link["note"] as? String == "Mine")
        #expect((link["details"] as? [[String: Any]])?.first?["words"] as? String == "Here")
        #expect(try await h.core.store.originalFileURL(for: page.rows[0].id) != nil)
        let picture = try #require(items?.last)
        #expect(
            (picture["details"] as? [[String: Any]])?.map { $0["words"] as? String } == [
                "One", "Three",
            ], "in their order, and without the one on a page of a picture")
        #expect(picture["fileName"] == nil && picture["title"] == nil)
        // macOS goes on knowing where they come from.
        for row in page.rows {
            let file = try #require(try await h.core.store.originalFileURL(for: row.id))
            if row.id == page.rows[1].id {
                #expect(
                    getxattr(file.path, FromElsewhere.attribute, nil, 0, 0, 0) == mark.utf8.count)
            }
        }
        #expect(try await Self.isEmptySoon(h))
    }

    @Test func itJoinsTheOneThatIsNamedOrStandsBesideIt() async throws {
        let h = try Harness()
        let app = try await h.session()
        let path = try Self.pictures(
            h.dir, 4, ["color": "#112233", "cover": 0, "inside": [["name": "In"], ["name": "in"]]]
        ) { ["in": [$0 % 3]] }
        let store = h.core.store
        let there = try await store.createCollection(named: "RING", parent: nil, color: nil).0
        let within = try await store.createCollection(named: "Deep", parent: there, color: nil).0

        let asked = try await Self.open(h, path)
        #expect(asked.collection?.sameName == [.init(id: there, items: 0, shared: 0)])
        let refused = try await app.send("moves.start", ["id": asked.id.rawValue])
        #expect(refused.reason == "name_taken")

        // Into one within another: everything goes there itself.
        let first = try await Self.add(h, app, path, .into(within))
        #expect(first.progress.added == 4 && first.collection?.id == within)
        #expect(try await store.collectionInfos().count == 2)
        #expect(try await store.collectionInfos().first { $0.id == within }?.coverItemID == nil)

        // Joined by its name: its color and cover stay, and one inside is made for both of a name.
        let second = try await Self.add(h, app, path, .into(there))
        #expect(second.progress.there == 4)
        let joined = try #require(try await store.collectionInfos().first { $0.id == there })
        #expect(joined.color == nil && joined.coverItemID == nil)
        #expect(try await store.collectionInfos().map(\.name).sorted() == ["Deep", "In", "RING"])

        let third = try await Self.add(h, app, path, .asNew)
        let made = try #require(
            try await store.collectionInfos().first { $0.id == third.collection?.id })
        #expect(made.name == "Ring 2" && made.color == "#112233" && made.coverItemID != nil)
    }

    /// A note is known by the words it was added with. In a file are those it has by now.
    @Test func aNoteThatWasEditedIsStillTheSame() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try #require(try await app.notes([" Four legs "]).first)
        let path = try Self.write(
            h.dir,
            items: [["kind": "note", "text": "Four legs"], ["kind": "note", "text": "Three"]])
        #expect(try await Self.open(h, path).collection?.already?.items == 1)
        try await app.send("items.update", ["id": id, "note": "Three"])
        let ended = try await Self.add(h, app, path)
        #expect(ended.progress.there == 1 && ended.progress.added == 1)
        #expect(try await h.core.store.counts().library == 2)
    }

    // MARK: Taking it back

    /// Of 450 pictures one was in the Trash, one hidden, one simply there; the covers come late.
    @Test(arguments: [40, 450]) func allOfItGoesBackWhateverItsSize(_ count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let (trashed, hidden, there) = (
            try await Self.add(h, app, picture: 1), try await Self.add(h, app, picture: 2),
            try await Self.add(h, app, picture: count - 2)
        )
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        try await app.send("items.hide", ["ids": [hidden.rawValue]])
        let path = try Self.pictures(
            h.dir, count,
            ["cover": count - 1, "inside": [["name": "In", "cover": count - 2]]]
        ) {
            [
                "in": $0 % 2 == 0 ? [0, 1] : [0], "tags": ["t\($0 % 5)"], "note": "n\($0)",
                "details": [["x": 0, "y": 0, "width": 1, "height": 1, "words": "d"]],
                "description": ["words": "shows \($0)", "by": $0 % 2 == 0 ? "agent" : "person"],
            ]
        }
        let open = try await Self.open(h, path)
        #expect(open.collection?.already == .init(items: 3, hidden: 1, trashed: 1))
        _ = try await h.core.moves.start(open.id, by: app.caller)
        let ended = try await Given.until(h.core.moves, open.id, [.ended])
        #expect(
            ended.progress
                == .init(
                    total: count, done: count, added: count - 3, there: 3, restored: 1, failed: 0))
        let store = h.core.store
        #expect(try await store.counts().trashed == 0)
        #expect(try await store.counts().hidden == 1)
        let made = try await store.collectionInfos()
        #expect(made.first { $0.name == "Ring" }?.coverItemID != nil)
        #expect(made.first { $0.name == "In" }?.coverItemID == there)
        let own = try #require(try await store.items([there]).first)
        #expect(own.note == nil, "what was here keeps its own")

        let undone = try await Self.undo(app, open.batchId)
        #expect(undone.ok, "\(undone.error)")
        #expect(
            try await store.counts()
                == .init(library: 1, hidden: 1, trashed: 1, collections: 0, tags: 0))
        let move = try #require(try await h.core.moves.list().first { $0.id == open.id })
        #expect(move.end == .takenBack)
        #expect(move.back?.stayed == 0)
        #expect(try await store.moveNotes().isEmpty)

        guard count < API.Limits.moveWholeMax else { return }
        // Done again, and undone again.
        let undo = try #require((undone.result["activityIds"] as? [String])?.first)
        let again = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": undo]])
        #expect(again.ok, "\(again.error)")
        #expect(try await store.counts().trashed == 0)
        #expect(try await store.collectionInfos().count == 2)
        let last = try await Self.undo(app, open.batchId)
        #expect(last.ok, "\(last.error)")
        #expect(try await store.counts().library == 1)
    }

    @Test(arguments: [40, 450]) func whatSomebodyDidSinceKeepsIt(_ count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let trashed = try await Self.add(h, app, picture: 1)
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        let path = try Self.pictures(h.dir, count, ["cover": count - 1]) {
            ["details": [["x": 0, "y": 0, "width": 1, "height": 1, "words": "d\($0)"]]]
        }
        let ended = try await Self.add(h, app, path)
        let store = h.core.store
        let ring = try #require(ended.collection?.id)
        func refused() async throws {
            let before = try await store.counts()
            let reply = try await Self.undo(app, ended.batchId)
            #expect(reply.code == "CONFLICT", "\(reply.json)")
            #expect(try await store.counts() == before, "nothing of it went")
        }
        // A cover of the person's own choice.
        let cover = try #require(
            try await store.collectionInfos().first { $0.id == ring }?.coverItemID)
        try await app.send(
            "collections.update", ["id": ring.rawValue, "coverItemId": trashed.rawValue])
        try await refused()
        try await app.send(
            "collections.update",
            ["id": ring.rawValue, "coverItemId": cover.rawValue])
        // Trashed again.
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        try await refused()
        try await app.send("items.restore", ["ids": [trashed.rawValue]])
        // A detail in other words, and one that was removed.
        let got = try await app.send("items.get", ["ids": [cover.rawValue]])
        let details = (got.result["items"] as? [[String: Any]])?.first?["details"]
        let id = try #require((details as? [[String: Any]])?.first?["id"] as? String)
        try await app.send("details.update", ["id": id, "words": "Other"])
        try await refused()
        try await app.send("details.remove", ["id": id])
        try await refused()
    }

    // MARK: Going on

    @Test func cutShortItGoesOnInTheSameCollection() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let trashed = try await Self.add(h, app, picture: 1)
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        let path = try Self.pictures(
            dir, 450, ["cover": 449, "inside": [["name": "In"]]]
        ) { ["in": [$0 % 2]] }
        let move = try await Self.open(h, path)
        let moves = h.core.moves
        let asked = Mutex(0)
        moves.freeBytes.withLock {
            $0 = { _ in
                let times: Int = asked.withLock { times in
                    times += 1
                    return times
                }
                if times == 3 {
                    Task { await moves.close() }
                    Thread.sleep(forTimeInterval: 0.2)
                }
                return 1_000_000_000_000
            }
        }
        _ = try await moves.start(move.id, by: app.caller)
        while try await h.core.store.counts().library < 100 {
            try await Task.sleep(for: .milliseconds(1))
        }
        await moves.close()
        try #require(try await h.core.store.counts().library < 450, "it was not cut short")
        let ring = try #require(
            try await h.core.store.collectionInfos().first { $0.name == "Ring" }?.id)
        try await app.send("collections.update", ["id": ring.rawValue, "name": "Other"])
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        let again = try await h.session()
        let cut = try #require(try await h.core.moves.list().first)
        #expect(cut.state == .cutShort && cut.from == .collection)
        #expect(cut.collection?.id == ring)

        // Another file lies there by now.
        let away = dir.url.appending(path: "Away.squurl").path
        try FileManager.default.moveItem(atPath: path, toPath: away)
        #expect(
            try await again.send("moves.start", ["id": move.id.rawValue]).reason == "folder_gone")
        try HostileCollections.plain().made().write(to: URL(filePath: path))
        _ = try await h.core.moves.start(move.id, by: again.caller)
        #expect(try await Given.until(h.core.moves, move.id, [.ended]).end == .folderGone)
        await h.core.stop()
    }

    @Test func goneOnItHasCountedEachOnce() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let trashed = try await Self.add(h, app, picture: 1)
        try await app.send("items.trash", ["ids": [trashed.rawValue]])
        let path = try Self.pictures(dir, 450, ["cover": 449])
        let move = try await Self.open(h, path)
        _ = try await h.core.moves.start(move.id, by: app.caller)
        while try await h.core.store.counts().library < 100 {
            try await Task.sleep(for: .milliseconds(1))
        }
        await h.core.moves.close()
        try #require(try await h.core.store.counts().library < 450, "it was not cut short")
        let ring = try #require(try await h.core.store.collectionInfos().first?.id)
        try await app.send("collections.update", ["id": ring.rawValue, "name": "Other"])
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        let again = try await h.session()
        _ = try await h.core.moves.start(move.id, by: again.caller)
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .done)
        #expect(
            ended.progress
                == .init(total: 450, done: 450, added: 449, there: 1, restored: 1, failed: 0))
        let all = try await h.core.store.collectionInfos()
        #expect(all.map(\.name) == ["Other"], "renamed meanwhile, it is the same one")
        #expect(all.first?.coverItemID != nil)
        #expect(try await Self.isEmptySoon(h))
        await h.core.stop()
    }
}
