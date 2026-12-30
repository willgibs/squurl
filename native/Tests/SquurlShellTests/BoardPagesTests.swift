import Foundation
import PDFKit
import SquurlCore
import SquurlModels
import Synchronization
import Testing

@testable import SquurlShell

/// A board printed page by page in a web view of no window (`Easel.printPages`), on a page of the
/// test's own. What the interface lays out is for smoke to say.
@MainActor @Suite(.serialized, .timeLimit(.minutes(5))) struct BoardPagesTests {
    let dir: TempDir
    var file: URL { dir.url.appending(path: "out.pdf") }

    init() throws { dir = try TempDir() }

    /// `titles` and what `layPage(at)` does, in the page's own script.
    private func painter(_ titles: String, _ lay: String, limit: Duration? = nil) throws
        -> BoardPainter
    {
        let folder = dir.url.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try """
        <!doctype html><meta charset="utf-8"><style>body { margin: 0 }</style>
        <body><script type="module" src="page.js"></script>
        """.write(to: folder.appending(path: "index.html"), atomically: true, encoding: .utf8)
        try """
        window.squurlPicture = Promise.resolve({
          pagesOf: (board) => JSON.stringify(\(titles)),
          layPage: async (at) => { \(lay) },
        });
        """.write(to: folder.appending(path: "page.js"), atomically: true, encoding: .utf8)
        return BoardPainter(interfaceRoot: folder, resolver: NoMediaResolver(), limit: limit)
    }

    private static let words = """
        const [width, height] = [600 + at * 100, 400];
        document.body.innerHTML =
          `<div style="font: 40px ui-serif; width: ${width}px; height: ${height}px;` +
          `background: #fff">Page ${at} says <b>so</b></div>`;
        const link = { url: `https://example.com/${at}`, x: 10, y: 20, w: 100, h: 30 };
        const bad = { url: "file:///etc/hosts", x: 0, y: 0, w: 10, h: 10 };
        return JSON.stringify({ width, height, links: [link, bad] });
        """
    private let sheet = BoardSheet(nodes: [], items: [], records: [])

    @Test func eachPageHasItsOwnShapeItsWordsAndItsLinks() async throws {
        let heard = Mutex<[PagesDrawn]>([])
        let drawn = try await painter(#"["One", "", "Three"]"#, Self.words).drawPages(
            sheet, title: "Board", to: file
        ) { drawn in heard.withLock { $0.append(drawn) } }
        #expect(drawn.pages == 3)
        #expect(drawn.bytes == (try Data(contentsOf: file)).count)
        #expect(heard.withLock { $0.map(\.done) } == [0, 1, 2, 3])
        #expect(heard.withLock { $0.allSatisfy { $0.of == 3 } })
        let pdf = try #require(PDFDocument(url: file))
        #expect(pdf.pageCount == 3)
        for at in 0..<3 {
            let page = try #require(pdf.page(at: at))
            #expect(
                page.bounds(for: .mediaBox)
                    == CGRect(x: 0, y: 0, width: 600 + at * 100, height: 400))
            #expect(
                page.string?.trimmingCharacters(in: .whitespacesAndNewlines) == "Page \(at) says so"
            )
            // What Squurl itself would not open is no link in its file either.
            #expect(
                page.annotations.map { $0.url?.absoluteString } == ["https://example.com/\(at)"])
        }
        #expect(pdf.outlineRoot?.numberOfChildren == 3)
    }

    /// The longest page there can be is one page, down to its last word.
    @Test func aVeryLongPageIsOne() async throws {
        let lay = """
            document.body.innerHTML = '<div style="position:absolute;top:0;width:500px;' +
              'height:14400px;background:#fff"><p style="position:absolute;top:14340px;margin:0">' +
              'The end</p></div>';
            return JSON.stringify({ width: 500, height: 14400, links: [] });
            """
        let drawn = try await painter(#"[""]"#, lay).drawPages(sheet, title: "", to: file) { _ in }
        #expect(drawn.pages == 1)
        let pdf = try #require(PDFDocument(url: file))
        #expect(pdf.pageCount == 1 && pdf.page(at: 0)?.bounds(for: .mediaBox).height == 14400)
        #expect(pdf.page(at: 0)?.string?.contains("The end") == true)
    }

    @Test func tooManyPagesAreSaidBeforeAnyIsDrawn() async throws {
        let painter = try painter("Array(301).fill('')", "throw new Error('laid out');")
        await #expect(throws: BoardArtistError.tooManyPages(301)) {
            _ = try await painter.drawPages(sheet, title: "", to: file) { _ in }
        }
    }

    /// The limit is for one page, not for all of them together.
    @Test func aPageThatHangsIsGivenUpAndManyThatDoNotAreDrawn() async throws {
        let slow = "await new Promise((done) => setTimeout(done, 200));" + Self.words
        let drawn = try await painter("Array(12).fill('')", slow, limit: .seconds(2)).drawPages(
            sheet, title: "", to: file
        ) { _ in }
        #expect(drawn.pages == 12)
        let stuck = try painter(
            #"["", ""]"#, "if (at === 1) await new Promise(() => {});" + Self.words,
            limit: .milliseconds(700))
        await #expect(throws: BoardArtistError.tookTooLong) {
            _ = try await stuck.drawPages(sheet, title: "", to: file) { _ in }
        }
    }

    /// The first page is in the file by then, and nothing is under way that would be waited for.
    @Test func onePageThatFailsLeavesNoFile() async throws {
        let painter = try painter(
            #"["", ""]"#, "if (at === 1) throw new Error('no such page');" + Self.words)
        await #expect(throws: BoardArtistError.self) {
            _ = try await painter.drawPages(sheet, title: "", to: file) { _ in }
        }
        #expect(painter.leaving.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }

    @Test func oneThatIsStoppedEndsAtOnceAndTheNextIsDrawn() async throws {
        let painter = try painter(
            "Array(300).fill('')", "await new Promise((done) => setTimeout(done, 50));" + Self.words
        )
        let (begun, go) = AsyncStream.makeStream(of: Void.self)
        let long = Task {
            try await painter.drawPages(sheet, title: "", to: file) { drawn in
                if drawn.done == 2 { go.yield() }
            }
        }
        for await _ in begun { break }
        let before = ContinuousClock.now
        long.cancel()
        await #expect(throws: (any Error).self) { _ = try await long.value }
        #expect(ContinuousClock.now - before < .seconds(2))
        while !painter.leaving.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }
}
