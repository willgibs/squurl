import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// `boards.picture` in the core: what the host is handed to draw, who learns where the file is, and
/// that no file stays. The drawing itself is the host's (`BoardPainterTests`).
@Suite struct BoardPictureTests {
    /// Writes a few bytes and remembers what it was asked for.
    final class Artist: BoardArtist {
        let asked = Mutex<[(sheet: BoardSheet, file: URL, person: Bool)]>([])
        let error = Mutex<(any Error)?>(nil)

        func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
            asked.withLock { $0.append((sheet, file, person)) }
            try Data("a picture".utf8).write(to: file)
            if let error = error.withLock({ $0 }) { throw error }
            return DrawnBoard(width: 300, height: 200, scale: 0.5)
        }

        func drawMovie(
            _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
        ) async throws -> DrawnMovie { throw BoardArtistError.failed("makes no movie") }

        func drawPages(
            _ sheet: BoardSheet, title: String, to file: URL,
            drawn: @escaping @Sendable (PagesDrawn) -> Void
        ) async throws -> DrawnPages { throw BoardArtistError.failed("makes no PDF") }

        var last: (sheet: BoardSheet, file: URL, person: Bool)? { asked.withLock { $0.last } }
    }

    private static let frame = "nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4F"

    private func board(_ session: Session, items: [String] = [], ops: [[String: Any]] = [])
        async throws -> String
    {
        var params: [String: Any] = ["name": "Indigo"]
        if !items.isEmpty { params["itemIds"] = items }
        let made = try await session.send("boards.create", params)
        let id = try #require((made.result["board"] as? [String: Any])?["id"] as? String)
        if !ops.isEmpty { try await session.send("boards.applyOps", ["id": id, "ops": ops]) }
        return id
    }

    private func files(_ core: Core) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: core.pictures.folder.path)) ?? []
    }

    @Test func theHostGetsEverythingOnTheBoard() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let notes = try await app.notes(["one", "two"])
        let id = try await board(app, items: notes, ops: [BoardTests.color(x: 900)])
        try await app.send("items.trash", ["ids": [notes[1]]])
        try await app.send(
            "boards.picture", ["id": id, "scale": 2, "maxSide": 900, "background": "dark"])
        let sheet = try #require(artist.last?.sheet)
        #expect(sheet.nodes.count == 3 && sheet.items.count == 2)
        // What is in the Trash is on the board too, so its record goes along.
        #expect(Set(sheet.records.map(\.id.rawValue)) == Set(notes))
        #expect(sheet.missing.isEmpty, "a note has no file to miss")
        #expect(sheet.scale == 2 && sheet.maxSide == 900 && sheet.background == .dark)
        #expect(sheet.frameId == nil && artist.last?.person == true)
        try await app.send("boards.picture", ["id": id])
        let plain = try #require(artist.last?.sheet)
        #expect(plain.scale == 1 && plain.maxSide == 8192 && plain.background == .light)
    }

    @Test func aFrameAloneIsItselfAndWhatItHolds() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let note = try await app.notes(["outside"])
        let id = try await board(
            app, items: note,
            ops: [
                BoardTests.frame(Self.frame), BoardTests.color(frame: Self.frame),
                BoardTests.color(x: 500),
            ])
        try await app.send("boards.picture", ["id": id, "frameId": Self.frame])
        let sheet = try #require(artist.last?.sheet)
        #expect(sheet.nodes.count == 2 && sheet.frameId?.rawValue == Self.frame)
        #expect(sheet.items.isEmpty && sheet.records.isEmpty, "nothing of what is outside it")
    }

    @Test func aFileThatIsGoneIsSaidToBeMissing() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let png = Data(
            base64Encoded:
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        )!
        let added = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "base64": png.base64EncodedString(), "mime": "image/png"]
                ]
            ]
        )
        let item = try #require(
            (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        let id = try await board(app, items: [item])
        try await app.send("boards.picture", ["id": id])
        #expect(artist.last?.sheet.missing == [])
        let itemID = try #require(ItemID(item))
        let file = try #require(try await h.core.store.originalFileURL(for: itemID))
        try FileManager.default.removeItem(at: file)
        try await app.send("boards.picture", ["id": id])
        #expect(artist.last?.sheet.missing.map(\.rawValue) == [item])
    }

    @Test func onlyAProgramOnThisMacLearnsWhereTheFileIs() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let id = try await board(app, ops: [BoardTests.color()])
        let mine = try await app.send("boards.picture", ["id": id])
        #expect(mine.result["path"] == nil && mine.result["bytes"] as? Int == 9)
        #expect(files(h.core).isEmpty, "nobody could ask for it again")

        let agent = try await h.session(.agent, scopes: [.read])
        let answer = try await agent.send("boards.picture", ["id": id])
        let path = try #require(answer.result["path"] as? String)
        #expect(artist.last?.person == false)
        #expect(try Data(contentsOf: URL(filePath: path)) == Data("a picture".utf8))
        let root = h.core.store.package.root.resolvingSymlinksInPath().path + "/"
        #expect(URL(filePath: path).resolvingSymlinksInPath().path.hasPrefix(root))
        #expect(!path.contains(id), "a name nobody can guess")
        let folder = h.core.pictures.folder
        let mode = try FileManager.default.attributesOfItem(atPath: folder.path)[.posixPermissions]
        #expect(mode as? Int == 0o700)
        #expect(
            try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
                == true)

        let history = try await app.send("history.list", ["limit": 1])
        let newest = (history.result["activities"] as? [[String: Any]])?.first
        #expect(newest?["summary"] as? String == "Looked at a board")
    }

    /// A client the person allowed before boards were part of what they agreed to.
    @Test func whoMayNotSeeBoardsGetsNoPicture() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let id = try await board(app, ops: [BoardTests.color()])
        let old = try await h.core.openSession(
            id: .generate(), name: "Old", kind: .agent, scopes: [.read, .organize],
            options: SessionOptions(boards: false))
        let refused = try await old.send("boards.picture", ["id": id])
        #expect(refused.error["code"] as? String == "SCOPE_DENIED")
        let adder = try await h.session(.agent, scopes: [.add, .canvas])
        let without = try await adder.send("boards.picture", ["id": id])
        #expect(without.error["code"] as? String == "SCOPE_DENIED")
        #expect(artist.last == nil && files(h.core).isEmpty)
    }

    @Test func noPictureStays() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        let id = try await board(app, ops: [BoardTests.color()])
        for _ in 0..<(BoardPictureFiles.most + 3) {
            try await agent.send("boards.picture", ["id": id])
        }
        #expect(files(h.core).count == BoardPictureFiles.most)
        let newest = try #require(artist.last?.file)
        #expect(files(h.core).contains(newest.lastPathComponent))

        artist.error.withLock { $0 = BoardArtistError.failed("it broke") }
        let failed = try await agent.send("boards.picture", ["id": id])
        #expect(failed.error["code"] as? String == "INTERNAL")
        #expect(failed.error["message"] as? String == "the board could not be drawn")
        #expect(files(h.core).count == BoardPictureFiles.most, "half a picture is taken away")

        await h.core.stop()
        #expect(!FileManager.default.fileExists(atPath: h.core.pictures.folder.path))
    }

    @Test func aPictureGoesAfterItsTime() async throws {
        let h = try Harness()
        let files = BoardPictureFiles(package: h.core.store.package, kept: .milliseconds(30))
        let file = try files.place()
        try Data("x".utf8).write(to: file)
        #expect(files.keep(file))
        while FileManager.default.fileExists(atPath: file.path) {
            try await Task.sleep(for: .milliseconds(10))
        }
        let left = try files.place()
        try Data("x".utf8).write(to: left)
        // What a crash left is gone once the library opens again.
        BoardPictureFiles(package: h.core.store.package).removeAll(closing: false)
        #expect(!FileManager.default.fileExists(atPath: left.path))
    }

    /// A picture never lands outside the library, whatever stands in its folder's place.
    @Test(arguments: ["tmp", "tmp/pictures"]) func aLinkInTheWayIsRefused(_ place: String)
        async throws
    {
        let h = try Harness()
        h.core.draws(with: Artist())
        let agent = try await h.session(.agent, scopes: [.read])
        let app = try await h.session()
        let id = try await board(app, ops: [BoardTests.color()])
        let root = h.core.store.package.root
        let elsewhere = root.deletingLastPathComponent().appending(path: "elsewhere")
        try FileManager.default.createDirectory(
            at: elsewhere.appending(path: "pictures"), withIntermediateDirectories: true)
        let link = root.appending(path: place)
        try? FileManager.default.removeItem(at: link)
        try FileManager.default.createDirectory(
            at: link.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: link, withDestinationURL: elsewhere)
        let refused = try await agent.send("boards.picture", ["id": id])
        #expect(refused.error["code"] as? String == "INTERNAL")
        #expect(
            try FileManager.default.subpathsOfDirectory(atPath: elsewhere.path) == ["pictures"])
    }

    @Test func whyABoardWasNotDrawn() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try await board(app, ops: [BoardTests.color()])
        let nobody = try await app.send("boards.picture", ["id": id])
        #expect(nobody.error["code"] as? String == "INTERNAL")

        let artist = Artist()
        h.core.draws(with: artist)
        artist.error.withLock { $0 = BoardArtistError.busy }
        let busy = try await app.send("boards.picture", ["id": id])
        #expect(busy.error["code"] as? String == "LIBRARY_LOCKED")
        #expect((busy.error["details"] as? [String: Any])?["reason"] as? String == "busy")
        #expect(busy.error["retryable"] as? Bool == true)

        artist.error.withLock { $0 = BoardArtistError.tookTooLong }
        let slow = try await app.send("boards.picture", ["id": id])
        #expect(slow.error["code"] as? String == "INTERNAL")
        #expect((slow.error["message"] as? String)?.contains("too long") == true)
        #expect(slow.error["retryable"] as? Bool == true)
    }
}
