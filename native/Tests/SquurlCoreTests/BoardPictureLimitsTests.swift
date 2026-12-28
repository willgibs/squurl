import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What a picture of a board must not do: delete or write anything outside the library, stay when
/// nobody is told of it, or give an agent more than `boards.get` and the item reads do. Temporary
/// folders only.
@Suite struct BoardPictureLimitsTests {
    /// Draws when it is let go.
    final class SlowArtist: BoardArtist {
        let begun = AsyncStream.makeStream(of: URL.self)
        let go = AsyncStream.makeStream(of: Void.self)
        let wrote = Mutex<Bool?>(nil)

        func drawMovie(
            _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
        ) async throws -> DrawnMovie { throw BoardArtistError.failed("makes no movie") }

        func drawPages(
            _ sheet: BoardSheet, title: String, to file: URL,
            drawn: @escaping @Sendable (PagesDrawn) -> Void
        ) async throws -> DrawnPages { throw BoardArtistError.failed("makes no PDF") }

        func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
            begun.continuation.yield(file)
            var first = go.stream.makeAsyncIterator()
            _ = await first.next()
            do { try Data("a picture".utf8).write(to: file) } catch {
                wrote.withLock { $0 = false }
                throw BoardArtistError.failed("the file could not be written")
            }
            wrote.withLock { $0 = true }
            return DrawnBoard(width: 300, height: 200, scale: 0.5)
        }
    }

    private func board(_ session: Session, items: [String] = []) async throws -> String {
        var params: [String: Any] = ["name": "Indigo"]
        if !items.isEmpty { params["itemIds"] = items }
        let made = try await session.send("boards.create", params)
        let id = try #require((made.result["board"] as? [String: Any])?["id"] as? String)
        if items.isEmpty {
            try await session.send("boards.applyOps", ["id": id, "ops": [BoardTests.color()]])
        }
        return id
    }

    private func files(_ core: Core) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: core.pictures.folder.path)) ?? []
    }

    /// `tmp` of the library is a link to a folder that has a `Pictures` of its own (a person's home
    /// folder has one, and the disk does not tell `Pictures` from `pictures`).
    private func linkTmp(_ h: Harness) throws -> URL {
        let root = h.core.store.package.root
        let elsewhere = h.dir.url.appending(path: "a home", directoryHint: .isDirectory)
        let theirs = elsewhere.appending(path: "Pictures", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: theirs, withIntermediateDirectories: true)
        let photo = theirs.appending(path: "wedding.jpg")
        try Data("not ours".utf8).write(to: photo)
        let tmp = root.appending(path: "tmp", directoryHint: .notDirectory)
        try? FileManager.default.removeItem(at: tmp)
        try FileManager.default.createSymbolicLink(at: tmp, withDestinationURL: elsewhere)
        return photo
    }

    @Test func openingALibraryWhoseTmpIsALinkDeletesNothingElsewhere() async throws {
        let h = try Harness()
        let photo = try linkTmp(h)
        try await h.core.start()
        #expect(FileManager.default.fileExists(atPath: photo.path), "start() followed the link")
        await h.core.stop()
    }

    @Test func closingALibraryWhoseTmpIsALinkDeletesNothingElsewhere() async throws {
        let h = try Harness()
        try await h.core.start()
        let photo = try linkTmp(h)
        await h.core.stop()
        #expect(FileManager.default.fileExists(atPath: photo.path), "stop() followed the link")
    }

    /// The library closes while a board is drawn.
    @Test func nothingIsLeftWhenTheLibraryClosesWhileABoardIsDrawn() async throws {
        let h = try Harness()
        let artist = SlowArtist()
        h.core.draws(with: artist)
        try await h.core.start()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let id = try await board(app)
        let request = Data(
            #"{"v":1,"id":"p","command":"boards.picture","params":{"id":"\#(id)"}}"#.utf8)
        let asked = Task { await agent.handle(request) }
        var begun = artist.begun.stream.makeAsyncIterator()
        let file = try #require(await begun.next())
        await h.core.stop()
        try await h.core.store.close()
        artist.go.continuation.yield()
        let reply = Reply(
            json: try JSONSerialization.jsonObject(with: await asked.value) as? [String: Any] ?? [:]
        )
        #expect(!reply.ok, "\(reply.json)")
        #expect(artist.wrote.withLock { $0 } != nil)
        #expect(!FileManager.default.fileExists(atPath: file.path))
        #expect(files(h.core).isEmpty)
    }

    /// The core has stopped and its store is still open, as between the two in `LibraryHost.close`:
    /// no picture is begun, since nobody would take it away.
    @Test func noBoardIsDrawnOnceTheLibraryCloses() async throws {
        let h = try Harness()
        let artist = BoardPictureTests.Artist()
        h.core.draws(with: artist)
        try await h.core.start()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let id = try await board(app)
        await h.core.stop()
        #expect(try await !agent.send("boards.picture", ["id": id]).ok)
        #expect(artist.asked.withLock { $0.isEmpty } && files(h.core).isEmpty)
    }

    /// More words than WebKit paints in any time worth waiting for: refused before anything is drawn.
    /// A card shows no more of a note than it has room for, so many small cards of a long one do.
    @Test func moreWordsThanCanBePaintedAreNotBegun() async throws {
        let h = try Harness()
        let artist = BoardPictureTests.Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let note = try #require(
            try await app.notes([String(repeating: "word ", count: 2000)]).first)
        func ask(side: Double) async throws -> Reply {
            let id = try await board(app)
            try await app.send(
                "boards.applyOps",
                [
                    "id": id,
                    "ops": (0..<510).map { n in
                        [
                            "op": "add",
                            "node": [
                                "x": Double(n) * (side + 20), "y": 0.0, "w": side, "h": side,
                                "item": ["itemId": note],
                            ] as [String: Any],
                        ]
                    },
                ])
            return try await app.send("boards.picture", ["id": id])
        }
        #expect(try await ask(side: 200).ok)
        #expect(artist.asked.withLock { $0.count } == 1)
        let refused = try await ask(side: 1000)
        #expect(refused.code == "INTERNAL" && "\(refused.error)".contains("one frame"))
        #expect(artist.asked.withLock { $0.count } == 1 && files(h.core).isEmpty)
    }

    /// A read that cannot be recorded is refused, never answered; its picture is no one's then.
    @Test func aPictureNobodyIsToldOfDoesNotStay() async throws {
        let h = try Harness()
        let artist = BoardPictureTests.Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let id = try await board(app)
        // Another client's batch: the read is refused after the board was drawn.
        let theirs = BatchID.generate()
        try await app.send("boards.update", ["id": id, "name": "Blue"], batch: theirs)
        let refused = try await agent.send("boards.picture", ["id": id], batch: theirs)
        #expect(refused.code == "SCOPE_DENIED" && refused.reason == "not_own_batch")
        #expect(artist.asked.withLock { $0.isEmpty }, "drawn for nobody")
        #expect(files(h.core).isEmpty, "a picture nobody was told of stays: \(files(h.core))")
    }

    /// What a picture shows of hidden items and those in the Trash, the other reads give too, to
    /// every set of scopes that gets a picture.
    @Test func aPictureGivesNoMoreThanTheOtherReads() async throws {
        let h = try Harness()
        h.core.draws(with: BoardPictureTests.Artist())
        let app = try await h.session()
        let notes = try await app.notes(["plain", "hidden words", "trashed words"])
        let id = try await board(app, items: notes)
        try await app.send("items.hide", ["ids": [notes[1]]])
        try await app.send("items.trash", ["ids": [notes[2]]])
        let all: [API.Scope] = [.read, .add, .organize, .canvas]
        for bits in 0..<16 {
            let scopes = all.enumerated().filter { bits & (1 << $0.offset) != 0 }.map(\.element)
            for boards in [true, false] {
                let agent = try await h.session(
                    .agent, scopes: scopes, options: SessionOptions(boards: boards))
                let picture = try await agent.send("boards.picture", ["id": id])
                let got = try await agent.send("boards.get", ["id": id])
                let items = try await agent.send("items.get", ["ids": notes])
                #expect(picture.ok == got.ok, "\(scopes) \(boards)")
                #expect(picture.ok == (scopes.contains(.read) && boards))
                if picture.ok {
                    let texts = (items.result["items"] as? [[String: Any]] ?? []).map {
                        "\($0["note"] ?? $0["text"] ?? $0)"
                    }
                    #expect(texts.contains { $0.contains("hidden words") }, "\(texts)")
                    #expect(texts.contains { $0.contains("trashed words") }, "\(texts)")
                    #expect((got.result["items"] as? [Any])?.count == 3)
                }
            }
        }
        // A board in the Trash, the same way.
        try await app.send("boards.trash", ["id": id])
        let agent = try await h.session(.agent, scopes: [.read])
        let picture = try await agent.send("boards.picture", ["id": id])
        let got = try await agent.send("boards.get", ["id": id])
        #expect(picture.ok == got.ok, "in the Trash: \(picture.json) against \(got.ok)")
    }

    /// A client without boards hears the same of a board that is there, one that is not, and
    /// params that make no sense.
    @Test func whoMayNotSeeBoardsLearnsNothingFromTheRefusal() async throws {
        let h = try Harness()
        h.core.draws(with: BoardPictureTests.Artist())
        let app = try await h.session()
        let id = try await board(app)
        let gone = "brd_01JD3R5V8Q2W6Y9Z0A1B2C3D4F"
        for (scopes, boards) in [([API.Scope.read], false), ([.add], true), ([], true)] {
            let agent = try await h.session(
                .agent, scopes: scopes, options: SessionOptions(boards: boards))
            var heard = Set<String>()
            for asked in [id, gone] {
                let reply = try await agent.send("boards.picture", ["id": asked])
                #expect(!reply.ok)
                heard.insert("\(reply.error as NSDictionary)")
            }
            #expect(heard.count == 1, "\(heard)")
        }
        #expect(files(h.core).isEmpty)
    }

    /// Every error a client can get, with folders that cannot be used: no path in any.
    @Test(arguments: ["readonly", "file", "gone"]) func noErrorNamesAPath(_ how: String)
        async throws
    {
        let said = Mutex<[String]>([])
        let h = try Harness(log: { line in said.withLock { $0.append(line) } })
        h.core.draws(with: BoardPictureTests.Artist())
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let id = try await board(app)
        let root = h.core.store.package.root
        let tmp = root.appending(path: "tmp", directoryHint: .notDirectory)
        try? FileManager.default.removeItem(at: tmp)
        switch how {
        case "readonly":
            try FileManager.default.setAttributes(
                [.posixPermissions: 0o500], ofItemAtPath: root.path)
        case "file": try Data("a file".utf8).write(to: tmp)
        default: break
        }
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o700], ofItemAtPath: root.path)
        }
        let reply = try await agent.send("boards.picture", ["id": id])
        #expect(reply.ok == (how == "gone"))
        if !reply.ok {
            #expect(!"\(reply.json)".contains("/"), "\(reply.json)")
            #expect(!"\(reply.json)".contains(root.lastPathComponent), "\(reply.json)")
        }
        if how == "file" { #expect(try Data(contentsOf: tmp) == Data("a file".utf8)) }
    }
}
