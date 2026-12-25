import CoreGraphics
import Foundation
import GRDB
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A saved PDF has the colors and the likeness of its first page, and the words of its pages.
@Suite(.serialized) struct PDFPictureTests {
    /// Says of each picture that it holds the same words, as a reader of text would that misreads
    /// a little; what it is given is kept.
    private final class Misreader: PictureAnalyzing {
        let given = Mutex<[[String]]>([])
        var method: String { "misreads/v1" }
        var count: Int { given.withLock { $0.count } }

        func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
            given.withLock { $0.append(pictures.map(\.lastPathComponent)) }
            guard !pictures.isEmpty else { return .failed("no picture") }
            return .done(
                AnalysisResult(
                    text: "Lantern", textMethod: method, languages: ["en"], vector: Data([1]),
                    vectorMethod: method, vectorDimensions: 1, labels: ["boat", "printed page"]))
        }
    }

    /// One page of one color, with a word on it.
    static func pdf(_ color: String, _ words: String, extra: String = "") -> Data {
        let content =
            "\(color) rg 0 0 400 300 re f 1 1 1 rg BT /F 60 Tf 30 120 Td (\(words)) Tj ET"
        var file = "%PDF-1.4\n"
        var places: [Int] = []
        for object in [
            "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 300]/Resources<</Font<</F 5 0 R>>>>/Contents 4 0 R>>",
            "<</Length \(content.utf8.count)>>stream\n\(content)\nendstream",
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        ] {
            places.append(file.utf8.count)
            file += "\(places.count) 0 obj\(object)endobj\n"
        }
        let table = file.utf8.count
        file += "xref\n0 6\n0000000000 65535 f \n"
        for place in places {
            file += String((String(repeating: "0", count: 10) + "\(place)").suffix(10))
            file += " 00000 n \n"
        }
        file += "trailer<</Size 6/Root 1 0 R\(extra)>>\nstartxref\n\(table)\n%%EOF\n"
        return Data(file.utf8)
    }

    private static let orange = "0.85 0.42 0.08"
    private static let blue = "0.12 0.3 0.7"

    private func added(_ data: Data, _ name: String, _ app: Session) async throws -> String {
        let reply = try await app.send(
            "items.add",
            [
                "inputs": [
                    [
                        "kind": "data", "mime": "application/pdf", "fileName": name,
                        "base64": data.base64EncodedString(),
                    ]
                ]
            ])
        return try #require(
            (reply.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
    }

    private func item(_ id: String, _ app: Session) async throws -> [String: Any] {
        let reply = try await app.send("items.get", ["ids": [id]])
        return try #require((reply.result["items"] as? [[String: Any]])?.first)
    }

    private func rows(_ params: [String: Any], _ app: Session, _ command: String = "items.query")
        async throws -> [String]
    {
        let reply = try await app.send(command, params)
        return (reply.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
    }

    private func harness(_ reader: any PictureAnalyzing, reopening: TempDir? = nil) throws
        -> Harness
    {
        try Harness(
            analysis: AnalysisConfiguration(
                analyzer: reader, errorWait: .milliseconds(50), pauseReason: { nil }),
            reopening: reopening)
    }

    /// Its words are those of its pages, however the picture of the first reads: once, spelled as
    /// they are there, and ranked by them.
    @Test func noWordsAreReadFromThePictureOfItsPage() async throws {
        let reader = Misreader()
        let h = try harness(reader)
        try await h.core.start()
        let app = try await h.session()
        let picture = Pictures.png(width: 80, height: 60, bands: [(0x336699, 1)])
        let reply = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": picture.base64EncodedString()]
                ]
            ])
        let png = try #require(
            (reply.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        // Later than the picture, so that only how well it fits puts it behind.
        let pdf = try await added(Self.pdf(Self.orange, "Lanterns"), "a.pdf", app)
        // One that is saved under a picture's name is a PDF all the same.
        let named = try await added(Self.pdf(Self.blue, "Lanterns"), "b.png", app)
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await h.waitUntilAnalysed())

        for id in [pdf, named] {
            let item = try await item(id, app)
            #expect(item["analysis"] as? String == "done")
            #expect(item["imageTextLength"] as? Int == 0)
            #expect(item["pageCount"] as? Int == 1)
            // Every page of text gets the other label.
            #expect(item["labels"] as? [String] == ["boat"])
            let matches = try await app.send("items.matches", ["text": "lanterns", "ids": [id]])
            let match = (matches.result["matches"] as? [[String: Any]])?.first
            #expect(match?["fields"] as? [String] == ["pageText"])
        }
        #expect(try await rows(["filter": ["text": "printed"]], app) == [png])
        let text = try await app.send("items.imageText", ["ids": [pdf, png]])
        #expect(text.result["none"] as? [String] == [pdf])
        // "lantern" is a whole word in the picture and the beginning of one on the pages.
        let query: [String: Any] = ["filter": ["text": "lantern"], "sort": "best_match"]
        #expect(try await rows(query, app) == [png, named, pdf])
        // It is shown the previews of its page and never the PDF.
        #expect(reader.given.withLock { $0.count } == 3)
        #expect(reader.given.withLock { $0.joined().allSatisfy { !$0.hasSuffix(".pdf") } })
        await h.core.stop()
    }

    private struct Slow: ImageVectorizing {
        let method = "slow/v1"
        func vector(for image: CGImage) async throws -> ImageVector {
            try await Task.sleep(for: .seconds(60))
            throw AnalysisFailure(.failed, "too late")
        }
    }

    /// A Mac too busy to work out what a page looks like in time says nothing of the PDF: it is read
    /// again at the next start, as a picture whose text took too long is.
    @Test func aPageThatRanOutOfTimeIsReadAgain() async throws {
        let dir = try TempDir()
        let page = dir.url.appending(path: "page.png")
        try Pictures.png(width: 80, height: 60, bands: [(0x336699, 1)]).write(to: page)
        let analyzer = VisionPictureAnalyzer(
            analyzer: ItemAnalyzer(vectorizer: Slow(), limits: .init(vector: 0.05)))
        guard case .failed(let reason) = try await analyzer.analyze(page: [page]) else {
            Issue.record("taken as read")
            return
        }
        // What the queue goes by (`AnalysisBacklog.Need.readingAgain`).
        #expect(reason.hasPrefix("timedOut:"))
    }

    /// The PDFs that have no picture, and what their jobs say: a helper that this Mac had no time for
    /// leaves "passing: ...", one that was ended over the PDF, or took too long, leaves no job. Either
    /// looks like a PDF without colors to all that is asked below.
    private func undrawn(_ h: Harness) async throws -> [String] {
        try await h.core.store.pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT concat_ws(' ', i.original_name, i.ingest_state, ifnull(j.last_error, 'no job'))
                    FROM items i LEFT JOIN jobs j ON j.item_id = i.id
                    WHERE i.ingest_state != 'ready' ORDER BY i.rid
                    """)
        }
    }

    /// The real reading: found by its color, laid out by it, and like the picture that looks like it.
    @Test func itIsFoundByItsColorsAndItsLikeness() async throws {
        let h = try Harness(analysis: AnalysisVisionTests.vision())
        try await h.core.start()
        let app = try await h.session()
        let orange = try await added(Self.pdf(Self.orange, "Kiln"), "kiln.pdf", app)
        let same = try await added(Self.pdf(Self.orange, "Kilns"), "kilns.pdf", app)
        let blue = try await added(Self.pdf(Self.blue, "Ferry"), "ferry.pdf", app)
        let white = try await added(Self.pdf("1 1 1", ""), "white.pdf", app)
        let locked = try await added(
            Data("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n".utf8), "broken.pdf", app)
        #expect(await h.core.waitUntilIngestIdle())
        let without = try await undrawn(h)
        #expect(without == ["broken.pdf failed unreadable: not a valid PDF"], "\(without)")
        #expect(try await h.waitUntilAnalysed())
        let color: [String: Any] = ["filter": ["color": 0xD96B14]]
        #expect(Set(try await rows(color, app)) == [orange, same])
        let order = try await rows(["sort": "by_color"], app)
        #expect(
            Set(order.prefix(2)) == [orange, same]
                && Array(order.dropFirst(2)) == [blue, white, locked])
        let palette = try #require(try await item(orange, app)["palette"] as? [[String: Any]])
        #expect(AnalysisVisionTests.close(try #require(palette.first?["color"] as? Int), 0xD96B14))
        #expect(try await rows(["id": orange], app, "items.similar").first == same)
        #expect(try await item(locked, app)["analysis"] as? String == "failed")
        let methods = try await h.core.store.analysisMethods(of: ItemID(unchecked: orange))
        #expect(methods["vector"] == VisionFeaturePrinter.method && methods["text"] == "pages")
        await h.core.stop()
    }

    /// PDFs that an earlier version saved were never read for their look. They are, once, after the
    /// start, with nobody asking.
    @Test func thePDFsOfAnOlderLibraryAreReadOnce() async throws {
        var reader = Misreader()
        var h = try harness(reader)
        try await h.core.start()
        var app = try await h.session()
        var ids: [String] = []
        for n in 1...3 {
            ids.append(try await added(Self.pdf("0.\(n) 0.5 0.5", "Plate"), "\(n).pdf", app))
        }
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await h.waitUntilAnalysed())
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: "DELETE FROM item_analysis; DELETE FROM embeddings; DELETE FROM item_text")
        }
        for expected in [3, 0] {
            await h.core.stop()
            try await h.core.store.close()
            reader = Misreader()
            h = try harness(reader, reopening: h.dir)
            try await h.core.start()
            #expect(try await h.waitUntilAnalysed())
            #expect(reader.count == expected)
        }
        app = try await h.session()
        for id in ids {
            let item = try await item(id, app)
            #expect(item["analysis"] as? String == "done")
            #expect((item["palette"] as? [Any])?.isEmpty == false)
        }
        await h.core.stop()
    }

    /// An earlier version read the text in the picture of a PDF that is saved under a picture's name.
    /// It goes at the next start: the words are on its page.
    @Test func whatWasReadInThePictureOfAPageIsForgotten() async throws {
        var h = try harness(Misreader())
        try await h.core.start()
        let id = try await added(Self.pdf(Self.orange, "Kilns"), "a.png", h.session())
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await h.waitUntilAnalysed())
        _ = try await h.core.store.recordAnalysis(
            ItemID(unchecked: id), AnalysisResult(text: "Lantern", textMethod: "vision/v1"))
        #expect(try await rows(["filter": ["text": "lantern"]], h.session()) == [id])
        await h.core.stop()
        try await h.core.store.close()
        let reader = Misreader()
        h = try harness(reader, reopening: h.dir)
        try await h.core.start()
        let app = try await h.session()
        let end = ContinuousClock.now + .seconds(60)
        while try await !rows(["filter": ["text": "lantern"]], app).isEmpty,
            ContinuousClock.now < end
        {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await rows(["filter": ["text": "lantern"]], app) == [])
        #expect(try await rows(["filter": ["text": "kilns"]], app) == [id])
        #expect(reader.count == 1)
        await h.core.stop()
    }

    /// Thousands may wait after an update, and the first window is not to share the Mac with them. A
    /// picture that is added is not kept waiting for that.
    @Test func whatWaitedBeforeTheStartIsLeftUntilTheWindowHasDrawn() async throws {
        let reader = Misreader()
        var analysis = AnalysisConfiguration(
            analyzer: reader, errorWait: .milliseconds(50), pauseReason: { nil })
        analysis.afterStart = .seconds(3600)
        let h = try Harness(analysis: analysis)
        let app = try await h.session()
        _ = try await added(Self.pdf(Self.orange, "Kiln"), "kiln.pdf", app)
        try await h.core.ingest.start()
        #expect(await h.core.waitUntilIngestIdle())
        await h.core.ingest.stop()
        try await h.core.start()
        try await Task.sleep(for: .milliseconds(300))
        #expect(reader.count == 0)
        _ = try await added(Self.pdf(Self.blue, "Ferry"), "ferry.pdf", app)
        #expect(try await h.waitUntilAnalysed())
        #expect(reader.count == 2)
        await h.core.stop()
    }

    /// A PDF that another app wrote anew has the colors of what it holds now, and one that cannot be
    /// shown any more has none.
    @Test func aPDFChangedOutsideSquurlIsReadAnew() async throws {
        let h = try harness(Misreader())
        try await h.core.start()
        let app = try await h.session()
        let id = try await added(Self.pdf(Self.orange, "Kiln"), "kiln.pdf", app)
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await h.waitUntilAnalysed())
        let original = try await OriginalsWatcherTests.original(id, h)
        func color() async throws -> Int? {
            let palette = try await item(id, app)["palette"] as? [[String: Any]]
            return palette?.first?["color"] as? Int
        }
        func eventually(_ holds: () async throws -> Bool) async throws -> Bool {
            let end = ContinuousClock.now + .seconds(60)
            while ContinuousClock.now < end {
                if try await holds() { return true }
                try await Task.sleep(for: .milliseconds(30))
            }
            return false
        }
        #expect(AnalysisVisionTests.close(try #require(try await color()), 0xD96B14))
        try Self.pdf(Self.blue, "Ferry").write(to: original)
        #expect(
            try await eventually {
                try await color().map { AnalysisVisionTests.close($0, 0x1F4DB3) } ?? false
            })
        try Data("%PDF-1.4\nnothing".utf8).write(to: original)
        #expect(
            try await eventually { try await item(id, app)["analysis"] as? String == "failed" })
        #expect(try await color() == nil)
        await h.core.stop()
    }
}
