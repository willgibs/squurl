import CoreGraphics
import CoreText
import Foundation
import GRDB
import ImageIO
import PDFKit
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// The pages of a saved PDF: counted and read in the background, drawn when asked for.
@Suite struct PDFPagesTests {
    struct Page {
        var size = CGSize(width: 612, height: 792)
        var words = ""
    }

    @discardableResult
    static func pdf(_ url: URL, _ pages: [Page]) -> URL {
        var box = CGRect(x: 0, y: 0, width: 612, height: 792)
        let context = CGContext(url as CFURL, mediaBox: &box, nil)!
        for page in pages {
            var media = CGRect(origin: .zero, size: page.size)
            let data = Data(bytes: &media, count: MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox: data] as CFDictionary)
            // Red at the top left, so that a page drawn upside down or shifted is seen.
            context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
            context.fill(CGRect(x: 0, y: page.size.height - 50, width: 50, height: 50))
            let text = NSAttributedString(
                string: page.words,
                attributes: [
                    .init(kCTFontAttributeName as String): CTFontCreateWithName(
                        "Helvetica" as CFString, 12, nil)
                ])
            let room = CGRect(
                x: 60, y: 20, width: page.size.width - 80, height: page.size.height - 80)
            CTFrameDraw(
                CTFramesetterCreateFrame(
                    CTFramesetterCreateWithAttributedString(text), CFRange(),
                    CGPath(rect: room, transform: nil), nil), context)
            context.endPDFPage()
        }
        context.closePDF()
        return url
    }

    static func added(_ h: Harness, _ url: URL) async throws -> ItemID {
        guard case .added(let id) = try await h.worker.add(file: url) else {
            throw CocoaError(.fileReadUnknown)
        }
        return id
    }

    @Test func aPDFIsCountedReadAndFound() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let words = (1...120).map { Page(words: $0 == 73 ? "A kelp poster" : "Plate \($0)") }
        let small = Page(size: CGSize(width: 300, height: 300))
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), words + [small]))
        #expect(await h.worker.waitUntilIdle())
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.count == 121 && pages.textPages == 121)
        #expect(pages.textDone && pages.deaths == 0)
        #expect(
            pages.sizes == [
                PageSizeRun(page: 1, width: 612, height: 792),
                PageSizeRun(page: 121, width: 300, height: 300),
            ])
        #expect(try await h.store.items([id]).first?.pageCount == 121)
        let texts = try await h.store.pageTexts(id, pages: [73, 121])
        #expect(texts == [73: PageWords(text: "A kelp poster", truncated: false)])
        let match = try await h.store.textMatches("poster kelp", ids: [id])[id]
        #expect(match?.fields == [.pageText])
        #expect(match?.page == PageMatch(page: 73, snippet: "A kelp poster"))
        // No page holds both words: the first that holds either.
        let either = try await h.store.textMatches("kelp plate", ids: [id])[id]
        #expect(either?.page?.page == 1)
        // Nothing is left open, and no note of it.
        #expect(h.store.openings.left().isEmpty)
    }

    @Test func whatIsNoPDFHasNoPages() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let picture = try await Self.added(
            h,
            Fixtures.write(
                Fixtures.image(width: 8, height: 8), to: h.scratch.file("a.png"), type: .png))
        #expect(await h.worker.waitUntilIdle())
        // A note has no type at all; the read must take that for an answer.
        try await h.store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET mime = NULL, original_path = NULL WHERE id = ?",
                arguments: [picture.rawValue])
        }
        let known = try #require(try await h.store.pdfPages(picture))
        #expect(!known.isPDF && known.pages == nil)
        #expect(try await h.store.pdfPages(ItemID.generate()) == nil)
    }

    @Test func deletingAPDFTakesItsWordsOutOfTheIndex() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let id = try await Self.added(
            h, Self.pdf(h.scratch.file("a.pdf"), [Page(words: "kelp"), Page(words: "straw")]))
        #expect(await h.worker.waitUntilIdle())
        _ = try await h.store.pool.write { db in
            try db.execute(sql: "DELETE FROM items WHERE id = ?", arguments: [id.rawValue])
        }
        let left = try await h.store.pool.read { db in
            (
                try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM page_text"),
                try Int.fetchOne(
                    db, sql: "SELECT COUNT(*) FROM page_search WHERE page_search MATCH 'kelp'")
            )
        }
        #expect(left.0 == 0 && left.1 == 0)
        // The index agrees with its table (an error is thrown when it does not).
        try await h.store.pool.write { db in
            try db.execute(
                sql: "INSERT INTO page_search (page_search, rank) VALUES ('integrity-check', 1)")
        }
    }

    @Test func aVeryLongPDFIsReadUpToWhatIsKept() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await Self.added(
            h, Self.pdf(h.scratch.file("a.pdf"), Array(repeating: Page(), count: 60)))
        let path = try await h.store.ingestTarget(id)?.originalPath
        #expect(
            try await h.store.recordPDF(
                id, .ready(count: 60, sizes: [PageSizeRun(page: 1, width: 612, height: 792)]),
                of: path))
        let full = PageWords(
            text: String(repeating: "a", count: LibraryStore.pageTextMax), truncated: true)
        #expect(
            try await h.store.recordPageTexts(
                id, from: 1, Array(repeating: full, count: 30), of: path))
        #expect(
            try await !h.store.recordPageTexts(
                id, from: 31, Array(repeating: full, count: 30), of: path))
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.textPages == 50 && pages.textDone && pages.textLength == 1_000_000)
        // What was read of another file than the item names by now is not kept.
        #expect(try await !h.store.recordPDF(id, .unreadable, of: "originals/other.pdf"))
        #expect(try await h.store.pdfPages(id)?.pages == pages)
    }

    @Test func wordsAreCutAtALineAndCleaned() {
        let line = String(repeating: "a", count: 9_999)
        let cut = PDFFile.clean("\n\u{1}\(line)\r\n\(line)\n\(line)\n ")
        #expect(cut.truncated && cut.text == "\(line)\n\(line)")
        let one = PDFFile.clean(String(repeating: "b", count: 30_000))
        #expect(one.truncated && one.text.count == LibraryStore.pageTextMax)
        #expect(PDFFile.clean(" \n\u{2} ") == PageWords(text: "", truncated: false))
    }

    // MARK: Awkward files

    @Test func lockedBrokenAndTurned() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let plain = Self.pdf(h.scratch.file("plain.pdf"), [Page(), Page(words: "side")])
        let document = try #require(PDFDocument(url: plain))
        let locked = h.scratch.file("locked.pdf")
        document.write(
            to: locked, withOptions: [.userPasswordOption: "x", .ownerPasswordOption: "y"])
        let owned = h.scratch.file("owned.pdf")
        document.write(to: owned, withOptions: [.ownerPasswordOption: "y"])
        let broken = h.scratch.file("broken.pdf")
        try Data(contentsOf: plain).prefix(400).write(to: broken)
        document.page(at: 1)?.rotation = 90
        document.page(at: 1)?.setBounds(
            CGRect(x: 0, y: 392, width: 306, height: 400), for: .cropBox)
        let turned = h.scratch.file("turned.pdf")
        document.write(to: turned)
        var ids: [ItemID] = []
        for url in [locked, owned, broken, turned] { ids.append(try await Self.added(h, url)) }
        #expect(await h.worker.waitUntilIdle())
        let states = try await ids.asyncMap { try await h.store.pdfPages($0)?.pages?.state }
        #expect(states == [.locked, .ready, .unreadable, .ready])
        let ingest = try await ids.asyncMap { try await h.store.ingestTarget($0)?.state }
        #expect(ingest == [.noPreview, .ready, .failed, .ready])
        #expect(
            try await h.store.pdfPages(ids[3])?.pages?.sizes.last
                == PageSizeRun(page: 2, width: 400, height: 306))
        let artist = PageArtist(store: h.store)
        #expect(await artist.picture(try #require(ask(ids[0], "page.1.w300"))) == nil)
        #expect(await artist.picture(try #require(ask(ids[2], "page.1.w300"))) == nil)
        // A quarter turn clockwise brings the crop's top left corner, the red one, to the top right.
        let image = try await drawn(artist, ids[3], "page.2.w400")
        #expect(image.width == 400 && image.height == 306)
        #expect(try red(image, x: 375, y: 25) && red(image, x: 25, y: 25) == false)
    }

    /// ImageIO would open a PDF as well: nothing hands it one, whatever the file is called.
    @Test func theImageReaderNeverGetsAPDF() async throws {
        let scratch = try Scratch()
        let pdf = Self.pdf(scratch.file("a.pdf"), [Page()])
        let named = scratch.file("a.png")
        try FileManager.default.copyItem(at: pdf, to: named)
        // A PDF may begin with a little junk.
        let late = scratch.file("late.png")
        try (Data("junk\n".utf8) + Data(contentsOf: pdf)).write(to: late)
        // After an empty line ImageIO still takes it for one.
        let line = scratch.file("line.png")
        try (Data("\n".utf8) + Data(contentsOf: pdf)).write(to: line)
        for url in [pdf, named, late, line] {
            #expect(MediaProbe.imageSource(url) == nil, "\(url.lastPathComponent)")
            #expect(await MediaProbe.imageHeaderSize(url) == nil)
            #expect(throws: (any Error).self) { try Rendering.thumbnail(of: url, maxPixel: 64) }
        }
        #expect(
            try MediaProbe.imageSource(
                Fixtures.write(
                    Fixtures.image(width: 8, height: 8), to: scratch.file("b.png"), type: .png))
                != nil)
    }

    // MARK: Drawing

    private func ask(_ id: ItemID, _ variant: String) -> PageAsk? {
        PageAsk(item: id.rawValue, variant: variant)
    }

    private func drawn(_ artist: PageArtist, _ id: ItemID, _ variant: String) async throws
        -> CGImage
    {
        let wanted = try #require(ask(id, variant))
        let data = try #require(await artist.picture(wanted))
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        return try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
    }

    /// The pixel at x, y from the top left.
    private func red(_ image: CGImage, x: Int, y: Int) throws -> Bool {
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = try #require(
            CGContext(
                data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.draw(
            image,
            in: CGRect(x: -x, y: y - image.height + 1, width: image.width, height: image.height))
        return pixel[0] > 200 && pixel[1] < 60 && pixel[2] < 60
    }

    @Test func aPageIsDrawnWholeAndInPart() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let long = Page(size: CGSize(width: 100, height: 14_000))
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page(), Page(), long]))
        #expect(await h.worker.waitUntilIdle())
        let artist = PageArtist(store: h.store)
        let whole = try await drawn(artist, id, "page.2.w1224")
        #expect(whole.width == 1224 && whole.height == 1584)
        #expect(try red(whole, x: 10, y: 10) && red(whole, x: 90, y: 90))
        #expect(try !red(whole, x: 110, y: 10) && !red(whole, x: 10, y: 110))
        // At 800% on a Retina display the red square is 800 px: its right edge is in this part.
        let part = try await drawn(artist, id, "page.2.z16000.700.100.200.50")
        #expect(part.width == 200 && part.height == 50)
        #expect(try red(part, x: 90, y: 25) && !red(part, x: 110, y: 25))
        // A page far longer than wide is drawn smaller than asked, never past the limits.
        let tall = try await drawn(artist, id, "page.3.w2000")
        #expect(tall.height <= PageAsk.sideMax && tall.width * tall.height <= PageAsk.pixelsMax)
        #expect(await artist.picture(try #require(ask(id, "page.4.w100"))) == nil)
        #expect(h.store.openings.left().isEmpty)
    }

    /// A PDF replaced outside Squurl: the same address shows the new file's page.
    @Test func aReplacedFileShowsItsOwnPages() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page()]))
        #expect(await h.worker.waitUntilIdle())
        let artist = PageArtist(store: h.store)
        #expect(try await drawn(artist, id, "page.1.w400").height == 518)
        let original = try #require(try await h.store.originalFileURL(for: id))
        Self.pdf(original, [Page(size: CGSize(width: 400, height: 300))])
        #expect(try await drawn(artist, id, "page.1.w400").height == 300)
    }

    @Test func onlyTheTwoFormsOfAnAddressAreRead() {
        let id = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
        for good in ["page.1.w1", "page.10000.w8192", "page.3.z6000.0.0.2400.1560"] {
            #expect(PageAsk(item: id, variant: good) != nil, "\(good)")
        }
        for bad in [
            "page.0.w100", "page.10001.w100", "page.1.w0", "page.1.w8193", "page.1.w-5",
            "page.1.w+5", "page.1", "page.1.w", "page..w5", "page.1.w5.", "page.1.z1.0.0.8192.8192",
            "page.1.z0.0.0.5.5", "page.1.z1.0.0.5", "page.1.z1.-1.0.5.5", "page.٣.w100",
            "page.99999999999999999999.w1", "original", "",
        ] {
            #expect(PageAsk(item: id, variant: bad) == nil, "\(bad)")
        }
        #expect(PageAsk(item: "../x", variant: "page.1.w5") == nil)
    }

    // MARK: A PDF that ended the process

    /// What a process that was killed while the item's PDF was open leaves: its note.
    private func reopened(_ h: Harness, killedAt id: ItemID) async throws -> Harness {
        await h.worker.stop()
        try await h.store.close()
        let notes = h.store.openings.folder
        try FileManager.default.createDirectory(at: notes, withIntermediateDirectories: true)
        try Data().write(to: notes.appending(path: id.rawValue))
        return Harness(scratch: h.scratch, store: try LibraryStore.open(at: h.scratch.libraryURL))
    }

    @Test func aPDFThatEndedTheProcessIsSetAside() async throws {
        var h = try Harness()
        try await h.worker.start()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page(words: "kelp")]))
        #expect(await h.worker.waitUntilIdle())
        h = try await reopened(h, killedAt: id)
        #expect(h.store.openings.left().isEmpty)
        var pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .aside && pages.deaths == 1 && pages.mayTryAgain)
        #expect(try await h.store.items([id]).first?.pageCount == nil)
        // Nothing opens it by itself: not the queue, not an order to make everything anew.
        try await h.worker.start()
        try await h.worker.regenerateAll()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages?.state == .aside)
        let artist = PageArtist(store: h.store)
        #expect(await artist.picture(try #require(ask(id, "page.1.w100"))) == nil)
        // A person asks for it: its pages were counted before, so it is there again.
        #expect(try await h.store.tryPDFAgain(id)?.state == .ready)
        #expect(await artist.picture(try #require(ask(id, "page.1.w100"))) != nil)
        // It does it a second time: from then on not even that.
        h = try await reopened(h, killedAt: id)
        pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .aside && pages.deaths == 2 && !pages.mayTryAgain)
        #expect(try await h.store.tryPDFAgain(id) == nil)
        // But for another macOS than the one it did it on: there it is tried once.
        try await h.store.pool.write { db in
            #expect(
                try String.fetchOne(db, sql: "SELECT died_on FROM item_pages")
                    == OpeningNotes.system)
            try db.execute(sql: "UPDATE item_pages SET died_on = '24A1'")
        }
        #expect(try await h.store.pdfPages(id)?.pages?.state == .aside)
        #expect(try await h.store.tryPDFAgain(id)?.state == .ready)
        h = try await reopened(h, killedAt: id)
        pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .aside && pages.deaths == 3 && !pages.mayTryAgain)
        await h.finish()
    }

    /// One an earlier version saved, with its first pictures, that ended the process while its pages
    /// were counted; and the larger pictures of one can be missing as well.
    @Test func anOlderPDFSetAsideIsReadFromTheStartWhenAsked() async throws {
        var h = try Harness()
        try await h.worker.start()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page(words: "kelp")]))
        #expect(await h.worker.waitUntilIdle())
        try await h.store.pool.write { db in
            try db.execute(sql: "DELETE FROM page_text; DELETE FROM item_pages")
        }
        let layout = DerivedLayout(package: h.store.package)
        let large = try #require(layout.existing(id, .thumb1536))
        try FileManager.default.removeItem(at: large)
        h = try await reopened(h, killedAt: id)
        try await h.worker.start()
        #expect(try await h.store.pdfPages(id)?.pages?.state == .aside)
        #expect(try await h.store.tryPDFAgain(id)?.state == .again)
        try await h.worker.readPDF(id)
        #expect(await h.worker.waitUntilIdle())
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.count == 1 && pages.textDone)
        #expect(layout.existing(id, .thumb1536) != nil)
        await h.finish()
    }

    /// A PDF by its bytes, whatever its name, whose file is a picture by now.
    @Test func aPictureInAPDFsPlaceHasNoPages() async throws {
        let h = try Harness()
        try await h.worker.start()
        let named = h.scratch.file("a.png")
        Self.pdf(named, [Page(words: "kelp")])
        let id = try await Self.added(h, named)
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.items([id]).first?.pageCount == 1)
        #expect(try await h.store.queryLayout(ItemFilter(text: "kelp")).rows.count == 1)
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Fixtures.write(Fixtures.image(width: 8, height: 8), to: original, type: .png)
        try await h.worker.regenerate([id])
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.items([id]).first?.pageCount == nil)
        #expect(try await h.store.queryLayout(ItemFilter(text: "kelp")).rows.isEmpty)
        await h.finish()
    }

    @Test func aPDFSetAsideBeforeItWasCountedIsOpenedOnceMoreWhenAsked() async throws {
        var h = try Harness()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page(words: "kelp")]))
        h = try await reopened(h, killedAt: id)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(try await h.store.tryPDFAgain(id)?.state == .again)
        try await h.worker.readPDF(id)
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages?.state == .ready)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        await h.finish()
    }

    /// How many are at work at once, and the most there were.
    private final class Inside: Sendable {
        private let counts = Mutex((now: 0, most: 0))
        var now: Int { counts.withLock { $0.now } }
        var most: Int { counts.withLock { $0.most } }

        func work(_ body: () -> Void) {
            counts.withLock { counts in
                counts.now += 1
                counts.most = max(counts.most, counts.now)
            }
            body()
            counts.withLock { $0.now -= 1 }
        }
    }

    private func noNoteIsLeft(_ h: Harness) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(30)
        while !h.store.openings.left().isEmpty, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
        }
        return h.store.openings.left().isEmpty
    }

    /// A page scrolled past while it is drawn: whoever asked is let go at once, but the drawing goes
    /// on, so its note stays and nothing else is let in until it has ended.
    @Test func whatNobodyWaitsForKeepsItsNoteAndItsTurnUntilItEnds() async throws {
        let h = try Harness()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page()]))
        let door = PDFDoor(h.store.openings)
        let (inside, began, go) = (Inside(), Wakeup(), DispatchSemaphore(value: 0))
        let dropped = Task {
            try await door.open(id, .page(1), limit: .seconds(30)) {
                inside.work {
                    began.wake()
                    go.wait()
                }
            }
        }
        await began.wait(after: 0, atMost: .seconds(30))
        dropped.cancel()
        await #expect(throws: CancellationError.self) { try await dropped.value }
        #expect(inside.now == 1)
        #expect(h.store.openings.left().map(\.id) == [id])
        let next = Task {
            try await door.open(id, .page(2), limit: .seconds(30)) { inside.work {} }
        }
        try await Task.sleep(for: .milliseconds(100))
        #expect(inside.now == 1)
        go.signal()
        try await next.value
        #expect(inside.most == 1)
        #expect(try await noNoteIsLeft(h))
        await h.finish()
    }

    /// The same, of one that never ends: it holds the others up no longer than its time.
    @Test func whatNobodyWaitsForAndHangsLetsTheNextOneIn() async throws {
        let h = try Harness()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page()]))
        let door = PDFDoor(h.store.openings)
        let (began, go) = (Wakeup(), DispatchSemaphore(value: 0))
        // Again when its time was up before it had begun, as can happen on a busy Mac.
        while began.count == 0 {
            let dropped = Task {
                try await door.open(id, .page(1), limit: .seconds(1)) {
                    began.wake()
                    go.wait()
                }
            }
            await began.wait(after: 0, atMost: .seconds(2))
            dropped.cancel()
            _ = await dropped.result
        }
        #expect(try await door.open(id, .page(2), limit: .seconds(30)) { true })
        #expect(h.store.openings.left().map(\.id) == [id])
        go.signal()
        #expect(try await noNoteIsLeft(h))
        await h.finish()
    }

    @Test func oneThatHangsKeepsItsNoteAndIsNotBegunAgainUntilItEnds() async throws {
        let h = try Harness()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page()]))
        let other = try await Self.added(h, Self.pdf(h.scratch.file("b.pdf"), [Page(), Page()]))
        let door = PDFDoor(h.store.openings)
        let hangs = DispatchSemaphore(value: 0)
        // On a busy Mac its time can be up before it has begun, and then nothing hangs yet.
        func hang(_ page: Int) async {
            let began = Wakeup()
            while began.count == 0 {
                await #expect(throws: IngestError.timedOut(.seconds(1))) {
                    try await door.open(id, .page(page), limit: .seconds(1)) {
                        began.wake()
                        hangs.wait()
                    }
                }
            }
        }
        await hang(1)
        #expect(h.store.openings.left().map(\.id) == [id])
        // Looked at again: no second thread. Its other pages may be sound, up to a limit.
        let began = Inside()
        await #expect(throws: IngestError.timedOut(.seconds(30))) {
            try await door.open(id, .page(1), limit: .seconds(30)) { began.work {} }
        }
        #expect(began.most == 0)
        #expect(try await door.open(id, .page(2), limit: .seconds(30)) { true })
        for page in 2...OpeningNotes.hangingMax { await hang(page) }
        await #expect(throws: IngestError.timedOut(.seconds(30))) {
            try await door.open(id, .page(9), limit: .seconds(30)) { began.work {} }
        }
        #expect(began.most == 0)
        // Another PDF is let in meanwhile.
        #expect(try await door.open(other, .page(1), limit: .seconds(30)) { true })
        #expect(h.store.openings.left().map(\.id) == [id])
        for _ in 1...OpeningNotes.hangingMax { hangs.signal() }
        #expect(try await noNoteIsLeft(h))
        #expect(try await door.open(id, .page(1), limit: .seconds(30)) { true })
        await h.finish()
    }

    @Test func aLibraryThatClosesTakesItsNotesBackAndOpensNoPDFAnyMore() async throws {
        let h = try Harness()
        let id = try await Self.added(h, Self.pdf(h.scratch.file("a.pdf"), [Page()]))
        let notes = h.store.openings
        try notes.begin(id)
        #expect(notes.left().map(\.id) == [id])
        #expect(notes.left().first?.system == OpeningNotes.system && !OpeningNotes.system.isEmpty)
        try await h.store.close()
        #expect(notes.left().isEmpty)
        #expect(throws: CancellationError.self) { try notes.begin(id) }
        #expect(notes.left().isEmpty)
    }

    // MARK: PDFs that were there before

    @Test func olderPDFsAreReadOneByOneAndOnlyWhenItIsQuiet() async throws {
        let scratch = try Scratch()
        let store = try LibraryStore.create(at: scratch.libraryURL, name: "Test")
        var h = Harness(scratch: scratch, store: store)
        try await h.worker.start()
        var ids: [ItemID] = []
        for n in 1...3 {
            let url = Self.pdf(scratch.file("\(n).pdf"), [Page(words: "Plate \(n)"), Page()])
            ids.append(try await Self.added(h, url))
        }
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        // As an earlier version left them: with their first pictures and nothing about pages.
        try await store.pool.write { db in
            try db.execute(sql: "DELETE FROM page_text; DELETE FROM item_pages")
        }
        let quiet = Mutex(false)
        var configuration = IngestConfiguration(
            reconcileInterval: .milliseconds(50), pauseReason: { nil })
        configuration.isQuiet = { quiet.withLock { $0 } }
        configuration.backlogStart = .zero
        configuration.backlogPause = .milliseconds(10)
        configuration.backlogPoll = .milliseconds(20)
        let worker = IngestWorker(store: store, configuration: configuration)
        try await worker.start()
        try await Task.sleep(for: .milliseconds(500))
        #expect(try await store.pdfPages(ids[0])?.pages == nil)
        // One a person opens does not wait.
        try await worker.readPDF(ids[0])
        #expect(await worker.waitUntilIdle())
        #expect(try await store.pdfPages(ids[0])?.pages?.textDone == true)
        #expect(try await store.pdfPages(ids[1])?.pages == nil)
        // One a program asks for waits as they all do, and then comes first.
        await worker.readPDFNext(ids[1])
        try await Task.sleep(for: .milliseconds(300))
        #expect(try await store.pdfPages(ids[1])?.pages == nil)
        let order = EventLog(worker.events())
        quiet.withLock { $0 = true }
        let end = ContinuousClock.now + .seconds(20)
        while try await store.nextUnreadPDF() != nil, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(await worker.waitUntilIdle())
        for id in ids { #expect(try await store.pdfPages(id)?.pages?.textPages == 2) }
        // The newest, without anyone's asking, would have been the third.
        let newest = ids[2]
        #expect(await order.waitFor { $0.contains(.pages(newest)) })
        #expect(order.events.first == .pages(ids[1]))
        await worker.stop()
        h = Harness(scratch: scratch, store: store)
        await h.finish()
    }
}

extension Sequence where Element: Sendable {
    fileprivate func asyncMap<T>(_ body: (Element) async throws -> T) async rethrows -> [T] {
        var all: [T] = []
        for element in self { all.append(try await body(element)) }
        return all
    }
}
