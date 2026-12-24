import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// The words of a PDF's pages when some of them cannot be read.
@Suite(.serialized) struct PDFWordsTests {
    private let scratch: Scratch

    init() throws { scratch = try Scratch() }

    /// What is on a page of a made PDF.
    private enum Page {
        case words(String)
        /// macOS falls over as it unpacks it.
        case falls
        /// So many words that it takes a good part of a second.
        case dense
    }

    private func pdf(_ pages: [Page]) throws -> URL {
        var objects = [
            "<</Type/Catalog/Pages 2 0 R>>",
            "<</Type/Pages/Kids[\((0..<pages.count).map { "\(4 + $0 * 2) 0 R" }.joined(separator: " "))]"
                + "/Count \(pages.count)>>",
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        ]
        let dense = (0..<60_000).map {
            "1 0 0 1 \($0 * 37 % 600) \($0 * 61 % 780) Tm (Street \($0)) Tj\n"
        }.joined()
        for (index, page) in pages.enumerated() {
            objects.append(
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents \(5 + index * 2) 0 R"
                    + "/Resources<</Font<</A 3 0 R>>>>>>")
            switch page {
            case .words(let words):
                objects.append(Self.stream("BT /A 12 Tf 60 700 Td (\(words)) Tj ET"))
            case .dense: objects.append(Self.stream("BT /A 6 Tf \(dense) ET"))
            case .falls:
                let names = String(repeating: "/ASCIIHexDecode", count: 20_000)
                objects.append("<</Length 3/Filter[\(names)]>>stream\n41>\nendstream")
            }
        }
        let url = scratch.file("\(UUID()).pdf")
        try HostilePDF.file(objects.map { Data($0.utf8) }).write(to: url)
        return url
    }

    private static func stream(_ content: String) -> String {
        "<</Length \(content.utf8.count)>>stream\n\(content)\nendstream"
    }

    private func plates(_ count: Int, but odd: [Int: Page] = [:]) throws -> URL {
        try pdf((1...count).map { odd[$0] ?? .words("Plate \($0)") })
    }

    /// The pages whose words were asked for, one by one, and how long some of them may take.
    private final class Asked: Sendable {
        private let all = Mutex<[Int]>([])
        var pages: [Int] { all.withLock { $0 } }
        func times(_ page: Int) -> Int { pages.count { $0 == page } }

        /// `limit`: for a page and how often it was asked for by now, nil for what is given. Of less
        /// than nothing no answer is waited for, however soon it comes.
        func tool(ownShare: Double = 0.5, _ limit: @escaping @Sendable (Int, Int) -> Duration?)
            -> PDFTool
        {
            PDFTool(ownShare: ownShare) { ask, given in
                guard case .words(let pages) = ask else { return .seconds(60) }
                self.all.withLock { $0.append(pages.lowerBound) }
                return limit(pages.lowerBound, self.times(pages.lowerBound)) ?? given
            }
        }
    }

    private func read(_ url: URL, _ tool: PDFTool) async throws -> (
        Harness, ItemID
    ) {
        let h = try Harness(pdfs: tool)
        let id = try await PDFPagesTests.added(h, url)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(120)))
        return (h, id)
    }

    private func found(_ h: Harness, _ words: String) async throws -> Int {
        try await h.store.queryLayout(ItemFilter(text: words)).total
    }

    /// The words of its group and of every page after it are read all the same. It is asked for
    /// twice, and then not again: not in this run, and not at the next start.
    @Test func aPageThatEndsItsHelperCostsItsOwnWordsOnly() async throws {
        let asked = Asked()
        let (h, id) = try await read(
            plates(120, but: [7: .falls, 60: .falls, 120: .falls]), asked.tool { _, _ in nil })
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.count == 120 && pages.deaths == 0)
        #expect(pages.textPages == 120 && pages.textDone && !pages.gaveUpOnWords)
        let texts = try await h.store.pageTexts(id, pages: Array(1...120))
        #expect(Set(1...120).subtracting(texts.keys) == [7, 60, 120])
        #expect(texts[8]?.text == "Plate 8" && texts[119]?.text == "Plate 119")
        #expect(try await found(h, "plate 6") == 1)
        #expect(try await found(h, "plate 119") == 1)
        #expect(pages.textLength == texts.values.reduce(0) { $0 + $1.text.unicodeScalars.count })
        for page in [7, 60, 120] { #expect(asked.times(page) == 2, "page \(page)") }
        #expect(asked.pages.count == 123)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)

        await h.worker.stop()
        let again = Harness(scratch: h.scratch, store: h.store)
        try await again.worker.start()
        #expect(await again.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages == pages)
        await again.finish()
    }

    /// The same for one that takes too long.
    @Test func aPageThatTakesTooLongCostsItsOwnWordsOnly() async throws {
        let asked = Asked()
        let tool = asked.tool(ownShare: 0) { page, _ in page == 3 ? .milliseconds(20) : nil }
        let (h, id) = try await read(plates(60, but: [3: .dense]), tool)
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.textPages == 60 && pages.textDone)
        let texts = try await h.store.pageTexts(id, pages: Array(1...60))
        #expect(Set(1...60).subtracting(texts.keys) == [3])
        #expect(asked.times(3) == 2)
        await h.finish()
    }

    /// However many such pages there are, they keep a helper for as long as two questions without an
    /// answer do, and no longer.
    @Test func manyPagesThatTakeTooLongEndItsWords() async throws {
        let h = try Harness()
        let id = try await PDFPagesTests.added(
            h, pdf([.words("Plate 1")] + Array(repeating: .dense, count: 30)))
        // Up to its first page's words by one that has time for all else, the previews too.
        let busy = Asked().tool(ownShare: 1e9) { page, _ in page == 1 ? nil : .nanoseconds(1) }
        try await run(
            h,
            IngestPipeline(
                store: h.store, reader: reader(busy), drawings: h.pipeline.drawings)
        ) {
            try await h.store.pdfPages(id)?.pages?.textPages == 1
        }
        let asked = Asked()
        let short = IngestPipeline(
            store: h.store, reader: reader(asked.tool(ownShare: 0) { _, _ in nil }),
            drawings: h.pipeline.drawings, limit: .milliseconds(100))
        try await run(h, short) { try await h.store.pdfPages(id)?.pages?.textDone == true }
        #expect(asked.pages == [2, 3])
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.gaveUpOnWords)
        #expect(try await h.store.pageTexts(id, pages: [1])[1]?.text == "Plate 1")
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        await h.finish()
    }

    private func reader(_ tool: PDFTool) -> PDFReader {
        PDFReader(tool, calm: true, rest: .seconds(5))
    }

    /// Runs the steps one by one until `isDone`.
    private func run(
        _ h: Harness, _ pipeline: IngestPipeline, until isDone: () async throws -> Bool
    ) async throws {
        while try await !isDone() {
            let job = try #require(
                try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 1).first)
            let next = try await pipeline.run(job).next
            try await h.store.finishJob(job.id, enqueueing: next)
        }
    }

    /// Nor do those that bring it down at once start one helper after the other without end.
    @Test func manyPagesThatFallEndItsWords() async throws {
        let asked = Asked()
        let (h, id) = try await read(
            pdf([.words("Plate 1")] + Array(repeating: .falls, count: 60)),
            asked.tool { _, _ in nil })
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.textDone && pages.gaveUpOnWords)
        #expect(asked.pages.count == 12, "\(asked.pages)")
        #expect(try await h.store.pageTexts(id, pages: [1])[1]?.text == "Plate 1")
        await h.finish()
    }

    /// A Mac with too much to do gives a page no time. It keeps what was read before, blames no page
    /// and goes on from there.
    @Test func aBusyMacCostsNoWords() async throws {
        let asked = Asked()
        // Whatever is too slow here was kept by the Mac.
        let tool = asked.tool(ownShare: 1e9) { page, times in
            page == 9 && times < 3 ? .nanoseconds(1) : nil
        }
        let (h, id) = try await read(plates(60), tool)
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.textPages == 60 && pages.textDone)
        #expect(try await h.store.pageTexts(id, pages: Array(1...60)).count == 60)
        #expect(try await h.store.unreadPages(id) == [])
        #expect(asked.times(8) == 1 && asked.times(9) == 3 && asked.times(10) == 1)
        await h.finish()
    }

    /// However often that happens on the way through it.
    @Test func aMacThatIsBusyAgainAndAgainCostsNoWords() async throws {
        let asked = Asked()
        let tool = asked.tool(ownShare: 1e9) { page, times in
            page % 3 == 0 && times == 1 ? .nanoseconds(1) : nil
        }
        let (h, id) = try await read(plates(60), tool)
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.textPages == 60 && pages.textDone && !pages.gaveUpOnWords)
        #expect(try await h.store.pageTexts(id, pages: Array(1...60)).count == 60)
        #expect(asked.pages.count == 80)
        await h.finish()
    }

    /// A page that failed for a moment's reason has its words after all: a fresh helper reads them
    /// when the others are done.
    @Test func aPageThatFailedOnceIsReadAfterTheOthers() async throws {
        let asked = Asked()
        let tool = asked.tool(ownShare: 0) { page, times in
            [2, 60].contains(page) && times == 1 ? .seconds(-1) : nil
        }
        let (h, id) = try await read(plates(60), tool)
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        let texts = try await h.store.pageTexts(id, pages: Array(1...60))
        #expect(texts.count == 60 && texts[2]?.text == "Plate 2" && texts[60]?.text == "Plate 60")
        #expect(pages.textDone && pages.textPages == 60)
        #expect(pages.textLength == texts.values.reduce(0) { $0 + $1.text.unicodeScalars.count })
        #expect(asked.pages.suffix(2) == [2, 60])
        #expect(try await found(h, "plate 60") == 1)
        #expect(try await h.store.unreadPages(id) == [])
        await h.finish()
    }

    /// Another version of Squurl or macOS may read what this one could not, so a page that was passed
    /// over is looked at once more in each run when the person opens the PDF.
    @Test func openingAPDFLooksOnceMoreAtAPageThatWasPassedOver() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, plates(4))
        #expect(await h.worker.waitUntilIdle())
        func passOver() async throws {
            try await h.store.pool.write { db in
                try db.execute(sql: "UPDATE page_text SET text = '' WHERE page = 3")
                try db.execute(sql: "UPDATE item_pages SET text_length = text_length - 7")
            }
        }
        func open() async throws {
            let known = try #require(try await h.store.pdfPages(id)?.pages)
            try await h.worker.readPDFOnceMore(id, known)
            #expect(await h.worker.waitUntilIdle())
        }
        try await open()
        try await passOver()
        try await open()
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.textDone && pages.textPages == 4 && pages.textLength == 28)
        #expect(try await h.store.pageTexts(id, pages: [3])[3]?.text == "Plate 3")
        try await passOver()
        try await open()
        #expect(try await h.store.pageTexts(id, pages: [3]) == [:])
        await h.finish()
    }

    /// Asked page by page, a book of dense pages needs no more memory than asked at once.
    @Test func manyDensePagesOneByOneStayWithinTheLimit() async throws {
        let line = (0..<3000).map {
            "1 0 0 1 \($0 * 37 % 600) \($0 * 61 % 780) Tm (Street \($0) of the old town) Tj\n"
        }.joined()
        let book = try pdf((1...40).map { _ in .words(") Tj \(line) (") })
        let reader = PDFReader(.standard, calm: true, limit: 200, rest: .seconds(60))
        let heard = try await reader.holding(book, limit: .seconds(300)) {
            try await $0.words(1...40)
        }
        #expect(heard.trouble == nil && heard.words.count == 40)
        #expect(heard.words.allSatisfy { $0.text.contains("old town") })
        reader.close()
    }
}
