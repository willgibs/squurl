import Foundation
import ImageIO
import SquurlIngest
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// `boards.movie` and `boards.loops` in the core: what the host is handed, who may ask, and that no file
/// stays. What is seen when is the interface's to say, and the making the host's.
@Suite struct BoardMovieTests {
    final class Artist: BoardArtist {
        let asked = Mutex<[(sheet: BoardSheet, file: URL)]>([])
        let error = Mutex<BoardArtistError?>(nil)
        let stands = Mutex<[ItemID]>([])
        /// Set, a movie stands still in its middle until something comes through it.
        let waits = Mutex<AsyncStream<Void>?>(nil)

        func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
            throw BoardArtistError.failed("draws no pictures")
        }
        func drawPages(
            _ sheet: BoardSheet, title: String, to file: URL,
            drawn: @escaping @Sendable (PagesDrawn) -> Void
        ) async throws -> DrawnPages { throw BoardArtistError.failed("makes no PDF") }
        func drawMovie(
            _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
        ) async throws -> DrawnMovie {
            asked.withLock { $0.append((sheet, file)) }
            try Data("a movie".utf8).write(to: file)
            if let error = error.withLock({ $0 }) { throw error }
            drawn(MovieDrawn(done: 1, of: 4))
            if let waits = waits.withLock({ $0 }) {
                for await _ in waits { break }
                // Who quits does not wait for the encoder, which may still write.
                try? Data("the rest of it".utf8).write(to: file)
            }
            let size = try #require(sheet.size)
            return DrawnMovie(
                width: size.w, height: size.h, seconds: 4, bytes: 7,
                stands: stands.withLock { $0 })
        }
        var last: (sheet: BoardSheet, file: URL)? { asked.withLock { $0.last } }
    }

    let h: Harness
    let artist = Artist()

    init() throws {
        h = try Harness()
        h.core.draws(with: artist)
    }

    private func board(_ session: Session, items: [String] = []) async throws -> String {
        var params: [String: Any] = ["name": "Indigo"]
        if !items.isEmpty { params["itemIds"] = items }
        let made = try await session.send("boards.create", params)
        return try #require((made.result["board"] as? [String: Any])?["id"] as? String)
    }
    private var files: [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: h.core.pictures.folder.path)) ?? []
    }

    @Test func theHostGetsTheBoardItsShapeAndItsPace() async throws {
        let app = try await h.session()
        let notes = try await app.notes(["one", "two"])
        let id = try await board(app, items: notes)
        let answer = try await app.send("boards.movie", ["id": id])
        #expect(answer.result["width"] as? Int == 1920 && answer.result["height"] as? Int == 1080)
        #expect(answer.result["seconds"] as? Double == 4 && answer.result["bytes"] as? Int == 7)
        let first = try #require(artist.last)
        #expect(first.file.pathExtension == "mp4")
        #expect(first.sheet.nodes.count == 2 && first.sheet.background == .light)
        #expect(first.sheet.pace == .calm && first.sheet.loops == [:])
        #expect(files.isEmpty)
        try await app.send(
            "boards.movie",
            ["id": id, "shape": "tall", "pace": "quick", "background": "dark"])
        let second = try #require(artist.last)
        #expect(second.sheet.size == BoardSheet.Size(w: 1080, h: 1920))
        #expect(second.sheet.pace == .quick && second.sheet.background == .dark)
    }

    /// A board shows the person what it has, also what they have hidden in the library, and so does its movie.
    @Test func whatIsHiddenIsInItAsOnTheBoard() async throws {
        let app = try await h.session()
        let notes = try await app.notes(["seen", "hidden", "in a hidden collection"])
        let id = try await board(app, items: notes)
        try await app.send("items.hide", ["ids": [notes[1]]])
        let made = try await app.send("collections.create", ["name": "Private"])
        let folder = try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
        try await app.send("collections.addItems", ["id": folder, "itemIds": [notes[2]]])
        try await app.send("collections.hide", ["id": folder])
        try await app.send("boards.movie", ["id": id])
        let sheet = try #require(artist.last?.sheet)
        #expect(Set(sheet.nodes.compactMap { $0.item?.itemId?.rawValue }) == Set(notes))
        #expect(Set(sheet.records.map(\.id.rawValue)) == Set(notes))
    }

    /// Quit in the middle: neither what is there of the movie stays, nor what still comes, and nobody is
    /// handed it.
    @Test func aQuitInTheMiddleLeavesNothing() async throws {
        try await h.core.start()
        let app = try await h.session()
        let id = try #require(BoardID(try await board(app, items: try await app.notes(["one"]))))
        let (waits, go) = AsyncStream.makeStream(of: Void.self)
        artist.waits.withLock { $0 = waits }
        let (begun, begin) = AsyncStream.makeStream(of: Void.self)
        let made = Task { [core = h.core] in
            try await core.movieForApp(API.BoardsMovieParams(id: id)) { _ in begin.yield() }
        }
        for await _ in begun { break }
        #expect(files.count == 1)
        await h.core.stop()
        #expect(files.isEmpty)
        try await h.core.store.close()
        go.yield()
        await #expect(throws: BoardPictureError.self) { _ = try await made.value }
        #expect(files.isEmpty)
    }

    /// The app's own hands get the file, and hear how far it is.
    @Test func theAppGetsTheFile() async throws {
        let app = try await h.session()
        let id = try #require(BoardID(try await board(app, items: try await app.notes(["one"]))))
        let heard = Mutex<[MovieDrawn]>([])
        let (drawn, file) = try await h.core.movieForApp(
            API.BoardsMovieParams(id: id, shape: .square)
        ) { drawn in heard.withLock { $0.append(drawn) } }
        #expect(drawn.width == 1080 && drawn.height == 1080)
        #expect(try Data(contentsOf: file) == Data("a movie".utf8))
        #expect(heard.withLock { $0 } == [MovieDrawn(done: 1, of: 4)])
    }

    @Test func onlyTheAppMayAsk() async throws {
        let app = try await h.session()
        let id = try await board(app, items: try await app.notes(["one"]))
        for kind in [API.ClientKind.agent, .cli, .extension] {
            let other = try await h.session(kind, scopes: [.read, .canvas, .organize])
            for command in ["boards.movie", "boards.loops"] {
                let answer = try await other.send(command, ["id": id])
                #expect(answer.code == "SCOPE_DENIED", "\(kind)")
                #expect(answer.reason == "app_only", "\(kind)")
            }
        }
        #expect(artist.last == nil)
    }

    @Test func whatIsRefusedSaysWhy() async throws {
        let app = try await h.session()
        #expect(
            try await app.send("boards.movie", ["id": try await board(app)]).reason
                == "board_empty")
        #expect(artist.last == nil)
        let id = try await board(app, items: try await app.notes(["one"]))
        artist.error.withLock { $0 = .tooLong(200.4) }
        let long = try await app.send("boards.movie", ["id": id])
        #expect(long.code == "CONFLICT" && long.reason == "board_too_large")
        artist.error.withLock { $0 = .nothing }
        #expect(try await app.send("boards.movie", ["id": id]).reason == "board_empty")
        artist.error.withLock { $0 = .noRoom }
        #expect(try await app.send("boards.movie", ["id": id]).reason == "no_room")
        #expect(files.isEmpty)
    }

    /// What plays has a length, and what should and cannot is named: in both answers.
    @Test func whatPlaysIsSaidBeforehand() async throws {
        let app = try await h.session()
        let folder = h.dir.url.appending(path: "given")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let gif = folder.appending(path: "turns.gif")
        try Self.gif(frames: 4).write(to: gif)
        let other = folder.appending(path: "gone.gif")
        try Self.gif(frames: 6).write(to: other)
        var ids: [String] = []
        for file in [gif, other] {
            let added = try await app.send(
                "items.add", ["inputs": [["kind": "file", "path": file.path]]])
            let outcomes = added.result["outcomes"] as? [[String: Any]]
            ids.append(try #require(outcomes?.first?["id"] as? String))
        }
        let id = try await board(app, items: ids)
        let locator = MediaLocator(store: h.core.store)
        let missing = try #require(ItemID(ids[1]))
        let gone = try #require(await locator.locate(missing, .original))
        try FileManager.default.removeItem(at: gone)
        let loops = try await app.send("boards.loops", ["id": id])
        let all = try #require(loops.result["loops"] as? [[String: Any]])
        #expect(all.count == 1 && all.first?["itemId"] as? String == ids[0])
        #expect(abs((all.first?["seconds"] as? Double ?? 0) - 0.4) < 0.001)
        #expect(loops.result["stands"] as? [String] == [ids[1]])
        let movie = try await app.send("boards.movie", ["id": id])
        #expect(movie.result["stands"] as? [String] == [ids[1]])
        #expect(artist.last?.sheet.loops?.keys.sorted() == [ids[0]])
        // With a frame only what lies on it is in the movie: here the first of them.
        let nodes = try await app.send("boards.get", ["id": id]).result["nodes"]
        let first = try #require(
            (nodes as? [[String: Any]])?.first {
                ($0["item"] as? [String: Any])?["itemId"] as? String == ids[0]
            })
        let (x, y) = (first["x"] as? Double ?? 0, first["y"] as? Double ?? 0)
        let (w, height) = (first["w"] as? Double ?? 0, first["h"] as? Double ?? 0)
        let frame: [String: Any] = ["x": x, "y": y, "w": w, "h": height, "frame": ["title": ""]]
        try await app.send(
            "boards.applyOps", ["id": id, "ops": [["op": "add", "node": frame] as [String: Any]]])
        let framed = try await app.send("boards.loops", ["id": id])
        #expect((framed.result["loops"] as? [[String: Any]])?.count == 1)
        #expect(framed.result["stands"] as? [String] == [])
    }

    private static func gif(frames: Int) throws -> Data {
        let made = NSMutableData()
        let out = try #require(
            CGImageDestinationCreateWithData(made, "com.compuserve.gif" as CFString, frames, nil))
        for at in 0..<frames {
            let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
            let context = try #require(
                CGContext(
                    data: nil, width: 40, height: 30, bitsPerComponent: 8, bytesPerRow: 0,
                    space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.setFillColor(gray: Double(at) / Double(frames), alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 40, height: 30))
            CGImageDestinationAddImage(
                out, try #require(context.makeImage()),
                [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.1]]
                    as CFDictionary)
        }
        #expect(CGImageDestinationFinalize(out))
        return made as Data
    }
}
