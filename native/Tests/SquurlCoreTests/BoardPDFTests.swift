import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// `boards.pdf` in the core: what the host is handed, who may ask, and that no file stays. Which pages
/// there are is the interface's to say, and the drawing the host's.
@Suite struct BoardPDFTests {
    final class Artist: BoardArtist {
        let asked = Mutex<[(sheet: BoardSheet, title: String, file: URL)]>([])
        let error = Mutex<BoardArtistError?>(nil)

        func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
            throw BoardArtistError.failed("draws no pictures")
        }
        func drawMovie(
            _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
        ) async throws -> DrawnMovie { throw BoardArtistError.failed("makes no movie") }

        func drawPages(
            _ sheet: BoardSheet, title: String, to file: URL,
            drawn: @escaping @Sendable (PagesDrawn) -> Void
        ) async throws -> DrawnPages {
            asked.withLock { $0.append((sheet, title, file)) }
            try Data("a PDF".utf8).write(to: file)
            if let error = error.withLock({ $0 }) { throw error }
            drawn(PagesDrawn(done: 2, of: 2))
            return DrawnPages(pages: 2, bytes: 5)
        }
        var last: (sheet: BoardSheet, title: String, file: URL)? { asked.withLock { $0.last } }
    }

    private func board(_ session: Session, items: [String] = []) async throws -> String {
        var params: [String: Any] = ["name": "Indigo"]
        if !items.isEmpty { params["itemIds"] = items }
        let made = try await session.send("boards.create", params)
        return try #require((made.result["board"] as? [String: Any])?["id"] as? String)
    }

    private func files(_ core: Core) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: core.pictures.folder.path)) ?? []
    }

    @Test func theHostGetsTheWholeBoardAndNothingStays() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let notes = try await app.notes(["one", "two"])
        let id = try await board(app, items: notes)
        // What is in the Trash is on the board, and so in its PDF.
        try await app.send("items.trash", ["ids": [notes[1]]])
        let answer = try await app.send("boards.pdf", ["id": id, "background": "dark"])
        #expect(answer.result["pages"] as? Int == 2 && answer.result["bytes"] as? Int == 5)
        let last = try #require(artist.last)
        #expect(last.title == "Indigo" && last.file.pathExtension == "pdf")
        #expect(last.sheet.nodes.count == 2 && last.sheet.background == .dark)
        #expect(Set(last.sheet.records.map(\.id.rawValue)) == Set(notes))
        #expect(files(h.core).isEmpty)
        #expect(!last.sheet.credits)
        try await app.send("boards.pdf", ["id": id, "credits": true])
        #expect(artist.last?.sheet.background == .light && artist.last?.sheet.credits == true)
    }

    /// The app's own hands get the file, and hear of every page.
    @Test func theAppGetsTheFile() async throws {
        let h = try Harness()
        h.core.draws(with: Artist())
        let app = try await h.session()
        let id = try #require(BoardID(try await board(app, items: try await app.notes(["one"]))))
        let heard = Mutex<[PagesDrawn]>([])
        let (drawn, file) = try await h.core.pdfForApp(API.BoardsPdfParams(id: id)) { drawn in
            heard.withLock { $0.append(drawn) }
        }
        #expect(drawn == DrawnPages(pages: 2, bytes: 5))
        #expect(try Data(contentsOf: file) == Data("a PDF".utf8))
        #expect(heard.withLock { $0 } == [PagesDrawn(done: 2, of: 2)])
    }

    @Test func onlyTheAppMayAsk() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let id = try await board(app, items: try await app.notes(["one"]))
        for kind in [API.ClientKind.agent, .cli, .extension] {
            let other = try await h.session(kind, scopes: [.read, .canvas, .organize])
            let answer = try await other.send("boards.pdf", ["id": id])
            #expect(answer.code == "SCOPE_DENIED", "\(kind)")
            #expect(answer.reason == "app_only", "\(kind)")
        }
        #expect(artist.last == nil)
    }

    @Test func whatIsRefusedSaysWhy() async throws {
        let h = try Harness()
        let artist = Artist()
        h.core.draws(with: artist)
        let app = try await h.session()
        let empty = try await board(app)
        #expect(
            try await app.send("boards.pdf", ["id": empty]).reason
                == "board_empty")
        #expect(artist.last == nil)
        let id = try await board(app, items: try await app.notes(["one"]))
        artist.error.withLock { $0 = .tooManyPages(301) }
        let long = try await app.send("boards.pdf", ["id": id])
        #expect(long.code == "CONFLICT" && long.reason == "board_too_large")
        #expect(files(h.core).isEmpty)
    }
}
