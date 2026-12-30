import CoreGraphics
import Darwin
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// PDFs that bring down, fill up or hold up whatever reads them. Made here, small, and harmless to
/// look at; read only by the helper, which has a small limit in these tests.
enum HostilePDF {
    /// A PDF of these objects, the first of which is its root.
    static func file(_ objects: [Data]) -> Data {
        var file = Data("%PDF-1.4\n".utf8)
        var table = Data("xref\n0 \(objects.count + 1)\n0000000000 65535 f \n".utf8)
        for (number, object) in objects.enumerated() {
            let place = String(file.count)
            table += Data((String(repeating: "0", count: 10 - place.count) + place).utf8)
            table += Data(" 00000 n \n".utf8)
            file += Data("\(number + 1) 0 obj".utf8) + object + Data("endobj\n".utf8)
        }
        let start = file.count
        file += table
        file += Data(
            "trailer<</Size \(objects.count + 1)/Root 1 0 R>>\nstartxref\n\(start)\n%%EOF\n".utf8)
        return file
    }

    /// Pages in pages in pages: macOS runs out of stack as it counts them.
    static let deep: Data = {
        let levels = 100_000
        var objects = [Data("<</Type/Catalog/Pages 2 0 R>>".utf8)]
        for level in 0..<levels {
            objects.append(Data("<</Type/Pages/Kids[\(level + 3) 0 R]/Count 1>>".utf8))
        }
        objects.append(Data("<</Type/Page/MediaBox[0 0 612 792]>>".utf8))
        return file(objects)
    }()

    /// Two pages. The first unpacks its content 20,000 times over, which macOS runs out of stack
    /// at; the second is sound.
    static let filters: Data = {
        let names = String(repeating: "/ASCIIHexDecode", count: 20_000)
        return file(
            [
                "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>",
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>",
                "<</Length 3/Filter[\(names)]>>stream\n41>\nendstream",
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>",
            ].map { Data($0.utf8) })
    }()

    /// A few kilobytes that unpack to 100 MB of words.
    static let words: Data = {
        let line = Data("BT /A 9 Tf 20 20 Td (seven words of nothing much at all) Tj ET\n".utf8)
        var content = Data(capacity: 100_000_000)
        while content.count < 100_000_000 { content += line }
        // The two bytes a PDF expects before what Foundation makes.
        let packed =
            Data([0x78, 0x9C]) + ((try? (content as NSData).compressed(using: .zlib)) ?? NSData())
        let stream = Data("<</Length \(packed.count)/Filter/FlateDecode>>stream\n".utf8)
        return file(
            [
                "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</A 5 0 R>>>>>>",
            ].map { Data($0.utf8) } + [
                stream + packed + Data("\nendstream".utf8),
                Data("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".utf8),
            ])
    }()

    /// So many lines that drawing them takes a while.
    static let slow: Data = {
        var content = "0.2 w\n"
        for n in 0..<30_000 {
            content += "\(n % 612) \((n * 7) % 792) m \((n * 13) % 612) \((n * 29) % 792) l S\n"
        }
        return file(
            [
                "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>",
                "<</Length \(content.utf8.count)>>stream\n\(content)\nendstream",
            ].map { Data($0.utf8) })
    }()
}

/// Collects what is logged.
private final class Log: Sendable {
    private let all = Mutex<[String]>([])
    var lines: [String] { all.withLock { $0 } }
    var add: @Sendable (String) -> Void { { line in self.all.withLock { $0.append(line) } } }
}

extension PagePicture {
    /// The JPEG, where there is one.
    var data: Data? { if case .drawn(let data) = self { data } else { nil } }
}

/// The helper that reads PDFs: the real program, started as Squurl starts it.
@Suite(.serialized) struct PDFHelperTests {
    private let scratch: Scratch
    private let limit: Duration = .seconds(60)

    init() throws { scratch = try Scratch() }

    private func reader(
        _ tool: PDFTool = .standard, megabytes: Int = 256, rest: Duration = .seconds(60),
        log: Log = Log()
    ) -> PDFReader {
        PDFReader(tool, calm: false, limit: megabytes, rest: rest, log: log.add)
    }

    private func sound(_ name: String = "a.pdf", pages: Int = 1) -> URL {
        PDFPagesTests.pdf(
            scratch.file(name), (1...pages).map { PDFPagesTests.Page(words: "Plate \($0)") })
    }

    private func written(_ data: Data, _ name: String) throws -> URL {
        let url = scratch.file(name)
        try data.write(to: url)
        return url
    }

    private func isGone(_ pid: pid_t) -> Bool { kill(pid, 0) == -1 && errno == ESRCH }

    // MARK: What it gets

    /// This fails on a macOS that no longer puts up the wall. PDFs are read there all the same, and
    /// the log says so; the decision is in docs/adr/0015.
    @Test func theWallStands() throws {
        #expect(try PDFTool().stands { _ in })
    }

    /// macOS runs a downloaded app from a folder of its own making, under a name that leads through a
    /// link. And the wall lets the helper start by its path, letter for letter, whatever the folder
    /// is called: a disk keeps "ö" as one letter or as "o" and its dots, and finds it by either.
    @Test(arguments: [
        ("Some App", "Some App"), (#"Jö's (100%) #1? & "ä:b" \ 日本 🎨 "#, nil),
        ("J\u{F6}rg", "J\u{F6}rg"), ("J\u{F6}rg", "Jo\u{308}rg"),
        ("Jo\u{308}rg", "Jo\u{308}rg"), ("Jo\u{308}rg", "J\u{F6}rg"), ("Some App", "some app"),
    ])
    func theWallStandsWhereverTheProgramLies(_ kept: String, _ asked: String?) throws {
        let start = try PDFTool().start(walled: false, as: .awaited, limit: 256)
        var folder = scratch.url.path
        // Byte for byte as it stands here, which Foundation does not promise.
        for part in ["\(kept).app", "Contents", "Helpers"] {
            folder += "/" + part
            #expect(mkdir(folder, 0o700) == 0)
        }
        #expect(
            copyfile(start.program, folder + "/squurl", nil, copyfile_flags_t(COPYFILE_ALL)) == 0)
        let copy = URL(
            fileURLWithPath: scratch.url.path + "/\(asked ?? kept).app/Contents/Helpers/squurl")
        #expect(copy.path.hasPrefix("/var/"))
        #expect(try PDFTool(helper: copy).stands { _ in })
    }

    @Test func itIsAnotherProcessWithThatOneFileAndNothingElse() async throws {
        setenv("SQUURL_TEST_SECRET", "not for the helper", 1)
        defer { unsetenv("SQUURL_TEST_SECRET") }
        let url = sound()
        let reader = reader()
        guard case .ready(1, _) = try await reader.facts(of: url, limit: limit) else {
            Issue.record("not read")
            return
        }
        let helper = try #require(reader.helper)
        #expect(helper.pid != getpid() && helper.walled)
        let (arguments, names) = try strings(of: helper.pid)
        #expect(arguments.last == "256")
        #expect(!arguments.contains { $0.contains(scratch.url.lastPathComponent) })
        let ours = Set(ProcessInfo.processInfo.environment.keys)
        #expect(ours.contains("SQUURL_TEST_SECRET") && names.isDisjoint(with: ours))
        // Its line, two ways into nothing, and the PDF.
        let real = try #require(realpath(url.path, nil).map { String(cString: $0) })
        let files = try files(of: helper.pid)
        #expect(files == ["/dev/null", "/dev/null", real], "\(files)")
        reader.close()
        #expect(isGone(helper.pid))
    }

    @Test func itStaysForTheSameFileAndGoesForAnotherAndAfterItsRest() async throws {
        let (one, two) = (sound("1.pdf", pages: 3), sound("2.pdf"))
        let reader = reader()
        #expect(
            try await reader.ask(.words(1...1), of: one, limit: limit).map(\.text) == ["Plate 1"])
        let first = try #require(reader.helper?.pid)
        #expect(
            try await reader.ask(.words(2...3), of: one, limit: limit).map(\.text)
                == ["Plate 2", "Plate 3"])
        #expect(reader.helper?.pid == first)
        _ = try await reader.facts(of: two, limit: limit)
        #expect(reader.helper?.pid != first)
        #expect(isGone(first))
        // The same name with other contents is another file.
        let second = try #require(reader.helper?.pid)
        _ = sound("2.pdf", pages: 2)
        guard case .ready(2, _) = try await reader.facts(of: two, limit: limit) else {
            Issue.record("the old file was read")
            return
        }
        #expect(isGone(second))
        reader.close()

        let short = self.reader(rest: .milliseconds(50))
        _ = try await short.facts(of: one, limit: limit)
        let end = ContinuousClock.now + .untilStuck
        while short.helper != nil, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(short.helper == nil)
    }

    // MARK: What a PDF can do to it

    @Test func aPDFThatMakesMacOSFallOverEndsOnlyItsHelper() async throws {
        let (deep, filters) = (
            try written(HostilePDF.deep, "deep.pdf"), try written(HostilePDF.filters, "f.pdf")
        )
        let reader = reader()
        await #expect(throws: PDFTrouble.ended(memory: false)) {
            try await reader.facts(of: deep, limit: limit)
        }
        #expect(reader.helper == nil)
        _ = try await reader.facts(of: filters, limit: limit)
        await #expect(throws: PDFTrouble.ended(memory: false)) {
            try await reader.ask(.words(1...1), of: filters, limit: limit)
        }
        await #expect(throws: PDFTrouble.ended(memory: false)) {
            try await reader.ask(.page(1, .whole(width: 300)), of: filters, limit: limit)
        }
        // Its sound page, and the next PDF.
        #expect(
            try await !reader.ask(.page(2, .whole(width: 300)), of: filters, limit: limit).isEmpty)
        #expect(try await reader.ask(.words(1...1), of: sound(), limit: limit).count == 1)
        reader.close()
    }

    @Test func aPDFThatTakesMemoryWithoutEndEndsAtTheLimit() async throws {
        let words = try written(HostilePDF.words, "words.pdf")
        #expect(HostilePDF.words.count < 2_000_000)
        let reader = reader(megabytes: 128)
        _ = try await reader.facts(of: words, limit: limit)
        // Asked of a second one too: what the first question left could have been the most of it.
        await #expect(throws: PDFTrouble.ended(memory: true)) {
            try await reader.ask(.words(1...1), of: words, limit: limit)
        }
        #expect(reader.helper == nil)
    }

    @Test func aPDFThatTakesTooLongIsEndedWithItsHelper() async throws {
        let slow = try written(HostilePDF.slow, "slow.pdf")
        let reader = reader(PDFTool(ownShare: 0))
        _ = try await reader.facts(of: slow, limit: limit)
        let helper = try #require(reader.helper?.pid)
        await #expect(throws: PDFTrouble.tooSlow) {
            try await reader.ask(.page(1, .whole(width: 2000)), of: slow, limit: .milliseconds(50))
        }
        #expect(isGone(helper))
    }

    /// A page scrolled past: whoever asked is let go at once, and the next one waits for its turn.
    @Test func whoeverStopsWaitingIsLetGoAndTheNextIsAnswered() async throws {
        let slow = try written(HostilePDF.slow, "slow.pdf")
        let reader = reader()
        _ = try await reader.facts(of: slow, limit: limit)
        let first = Task { [limit] in
            try await reader.ask(.page(1, .whole(width: 2000)), of: slow, limit: limit)
        }
        let second = Task { [limit] in
            try await reader.ask(.page(1, .whole(width: 1000)), of: slow, limit: limit)
        }
        try await Task.sleep(for: .milliseconds(20))
        first.cancel()
        second.cancel()
        await #expect(throws: CancellationError.self) { try await first.value }
        await #expect(throws: CancellationError.self) { try await second.value }
        guard case .ready = try await reader.facts(of: slow, limit: limit) else {
            Issue.record("no answer")
            return
        }
        // Closed in the middle, it lets go too, and starts again when it is asked again.
        let third = Task { [limit] in
            try await reader.ask(.page(1, .whole(width: 2000)), of: slow, limit: limit)
        }
        try await Task.sleep(for: .milliseconds(20))
        reader.close()
        _ = await third.result
        guard case .ready = try await reader.facts(of: slow, limit: limit) else {
            Issue.record("no answer")
            return
        }
        reader.close()
    }

    // MARK: Without a wall, without a helper

    /// What says whether there is a wall is the trial of the tool, never the end of a helper that
    /// had a PDF: a PDF cannot have it taken down.
    @Test(arguments: ["/nowhere/sandbox-exec", "/usr/bin/false"])
    func withoutTheToolPDFsAreReadAndTheLogSaysSo(_ fence: String) async throws {
        let log = Log()
        let tool = PDFTool(fence: fence)
        for _ in 1...2 {
            let reader = reader(tool, log: log)
            _ = try await reader.facts(of: sound(), limit: limit)
            #expect(reader.helper?.walled == false)
            reader.close()
        }
        #expect(log.lines.count == 1)
        #expect(log.lines.first?.contains("without a sandbox") == true)

        let walled = PDFTool()
        let reader = reader(walled, log: log)
        for _ in 1...3 {
            _ = try? await reader.facts(of: try written(HostilePDF.deep, "d.pdf"), limit: limit)
        }
        _ = try await reader.facts(of: sound(), limit: limit)
        #expect(reader.helper?.walled == true)
        reader.close()
        #expect(log.lines.count == 1)
    }

    /// Where the wall was found to stand, a helper that comes up without it is asked nothing.
    @Test func aHelperThatSlippedItsWallIsNotUsed() async throws {
        // Puts the wall up for the trial and never again.
        let (once, tool) = (scratch.file("once"), scratch.file("fence"))
        try """
        #!/bin/sh
        if [ -e '\(once.path)' ]; then shift 6; exec "$@"; fi
        : > '\(once.path)'
        exec /usr/bin/sandbox-exec "$@"
        """.write(to: tool, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o700], ofItemAtPath: tool.path)
        let log = Log()
        let reader = reader(PDFTool(fence: tool.path), log: log)
        await #expect(throws: PDFTrouble.noHelper("it started without its sandbox")) {
            try await reader.facts(of: sound(), limit: limit)
        }
        #expect(reader.helper == nil)
        #expect(log.lines == ["A PDF was not read: it started without its sandbox."])
    }

    @Test func withoutTheHelperNothingIsOpenedAndNothingIsHeldAgainstThePDF() async throws {
        let log = Log()
        let h = try Harness(pdfs: PDFTool(helper: scratch.file("squurl")), log: log.add)
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        let other = try await PDFPagesTests.added(h, sound("b.pdf", pages: 2))
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        #expect(try await h.store.pdfPages(other)?.pages == nil)
        #expect(log.lines == ["A PDF was not read: the program that reads PDFs is missing."])
        await h.worker.stop()
        // With one, a person who opens it has it read.
        let artist = PageArtist(store: h.store)
        try await artist.count(id)
        #expect(try await h.store.pdfPages(id)?.pages?.state == .ready)
        await artist.close()
        // And at the next start both have their turn by themselves.
        let again = Harness(scratch: h.scratch, store: h.store)
        try await again.worker.start()
        #expect(await again.worker.waitUntilIdle())
        for pdf in [id, other] {
            #expect(try await h.store.ingestTarget(pdf)?.state == .ready)
            #expect(try await h.store.pdfPages(pdf)?.pages?.textDone == true)
            #expect(try await !h.store.isParked(pdf))
        }
        await again.finish()
    }

    // MARK: What is remembered

    /// It brings its helper down once as it is added and once more when a person asks; then never
    /// again on this macOS.
    @Test func aPDFThatEndsItsHelperIsSetAside() async throws {
        var h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, try written(HostilePDF.deep, "deep.pdf"))
        #expect(await h.worker.waitUntilIdle())
        var pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .aside && pages.deaths == 1 && pages.mayTryAgain)
        #expect(try await h.store.ingestTarget(id)?.state == .failed)

        // Not at the next start, and not by an order to make everything anew.
        await h.worker.stop()
        try await h.store.close()
        h = Harness(scratch: h.scratch, store: try LibraryStore.open(at: h.scratch.libraryURL))
        try await h.worker.start()
        #expect(try await h.store.nextUnreadPDF() == nil)
        try await h.worker.regenerateAll()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages == pages)

        #expect(try await h.store.tryPDFAgain(id))
        let artist = PageArtist(store: h.store)
        try await artist.count(id)
        pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .aside && pages.deaths == 2 && !pages.mayTryAgain)
        #expect(try await !h.store.tryPDFAgain(id))
        // But for another macOS than the one it did it on: there it is tried once.
        try await h.store.pool.write { db in
            try db.execute(sql: "UPDATE item_pages SET died_on = 'helper 24A1'")
        }
        #expect(try await h.store.tryPDFAgain(id))
        try await artist.count(id)
        #expect(try await h.store.pdfPages(id)?.pages?.deaths == 3)
        #expect(try await !h.store.tryPDFAgain(id))
        await artist.close()
        await h.finish()
    }

    /// The first page cannot be read or drawn, the second can.
    @Test func oneBadPageTakesOnlyItselfAndTheWords() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, try written(HostilePDF.filters, "f.pdf"))
        #expect(await h.worker.waitUntilIdle())
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.count == 2 && pages.textDone && pages.deaths == 0)
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        let reader = reader()
        let artist = PageArtist(store: h.store, reader: reader)
        func ask(_ variant: String) throws -> PageAsk {
            try #require(PageAsk(item: id.rawValue, variant: variant))
        }
        #expect(await artist.picture(try ask("page.1.w300")) == .missing)
        // Looked at again, in the same size and another: known by now, so nobody is asked.
        let asked = reader.asked
        #expect(asked == 1)
        #expect(await artist.picture(try ask("page.1.w300")) == .missing)
        #expect(await artist.picture(try ask("page.1.w400")) == .missing)
        #expect(reader.asked == asked)
        #expect(await artist.picture(try ask("page.2.w300")).data != nil)
        await artist.close()
        #expect(reader.helper == nil)
        await h.finish()
    }

    /// That a PDF has no more words to be had is said by two helpers, never by a job that failed.
    @Test func wordsThatCouldNotBeReadAtTheTimeAreReadLater() async throws {
        var h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound(pages: 3))
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        try await h.store.pool.write { db in
            try db.execute(
                sql: """
                    DELETE FROM page_text;
                    UPDATE item_pages SET text_pages = 0, text_length = 0, text_done = 0
                    """)
        }
        // Three times without a helper.
        let store = h.store
        let without = IngestWorker(
            store: store,
            configuration: {
                var configuration = IngestConfiguration(
                    retryDelays: [0.01], errorWait: .milliseconds(20), pauseReason: { nil })
                configuration.pdfs = PDFTool(helper: scratch.file("nowhere"))
                return configuration
            }())
        try await store.enqueue([IngestPipeline.spec(.pages, id)])
        try await without.start()
        #expect(await without.waitUntilIdle())
        await without.stop()
        let pages = try #require(try await store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && !pages.textDone)
        #expect(try await store.isParked(id))

        h = Harness(scratch: h.scratch, store: store)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await store.pdfPages(id)?.pages?.textDone == true)
        #expect(try await store.pageTexts(id, pages: [3])[3]?.text == "Plate 3")
        await h.finish()
    }

    // MARK: A page that does not come

    /// What passes is told apart from what is final, and is asked for again with success.
    @Test func whatIsInTheWayForAMomentIsNoVerdictOnThePage() async throws {
        let h = try Harness()
        try await h.worker.start()
        let slow = try await PDFPagesTests.added(h, try written(HostilePDF.slow, "slow.pdf"))
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        let large = try #require(PageAsk(item: slow.rawValue, variant: "page.1.w2000"))
        let ask = try #require(PageAsk(item: id.rawValue, variant: "page.1.w300"))

        // Drawn too slowly it is tried once more, and then not until nobody has looked for a while.
        let hurried = reader(PDFTool(ownShare: 0))
        var artist = PageArtist(
            store: h.store, reader: hurried, limit: .milliseconds(50), rest: .seconds(1))
        #expect(await artist.picture(large) == .notNow)
        #expect(await artist.picture(large) == .missing)
        #expect(await artist.picture(large) == .missing)
        #expect(hurried.asked == 2)
        try await Task.sleep(for: .seconds(1))
        let end = ContinuousClock.now + .untilStuck
        while hurried.asked == 2, ContinuousClock.now < end {
            _ = await artist.picture(large)
            try await Task.sleep(for: .milliseconds(1100))
        }
        #expect(hurried.asked == 3)
        await artist.close()

        // No helper to ask.
        artist = PageArtist(store: h.store, tool: PDFTool(helper: scratch.file("nowhere")))
        #expect(await artist.picture(ask) == .notNow)
        #expect(await artist.picture(ask) == .notNow)
        await artist.close()

        // With time and a helper, both come. The first is slow to draw, and slower on a busy Mac.
        artist = PageArtist(store: h.store, limit: .untilStuck)
        #expect(await artist.picture(large).data != nil)
        #expect(await artist.picture(ask).data != nil)

        // The library does not answer.
        try await h.store.pool.write { db in
            try db.execute(sql: "ALTER TABLE item_pages RENAME TO gone")
        }
        #expect(await artist.picture(ask) == .notNow)
        try await h.store.pool.write { db in
            try db.execute(sql: "ALTER TABLE gone RENAME TO item_pages")
        }
        #expect(await artist.picture(ask).data != nil)
        await artist.close()
        await h.finish()
    }

    /// A picture that is no longer kept is drawn again, the same, and never given out in part.
    @Test func aPictureThatWasClearedAwayIsDrawnAgain() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        let ask = try #require(PageAsk(item: id.rawValue, variant: "page.1.w300"))
        let reader = reader()
        // Nothing has room, so each is gone before the next question.
        let artist = PageArtist(store: h.store, reader: reader, room: 1)
        let first = try #require(await artist.picture(ask).data)
        #expect(first.suffix(2).elementsEqual([0xFF, 0xD9]))
        for _ in 1...3 { #expect(await artist.picture(ask) == .drawn(first)) }
        #expect(reader.asked == 4)

        // And one whose file goes away: there is none, until it is back.
        let file = try #require(try await h.store.originalFileURL(for: id))
        let aside = scratch.file("moved.pdf")
        try FileManager.default.moveItem(at: file, to: aside)
        #expect(await artist.picture(ask) == .missing)
        try FileManager.default.moveItem(at: aside, to: file)
        #expect(await artist.picture(ask) == .drawn(first))
        await artist.close()
        await h.finish()
    }

    private func fence(_ starts: ClosedRange<Int>, _ then: String, ownShare: Double = 0.5) throws
        -> PDFTool
    {
        try StandIn.tool(in: scratch, starts, then, ownShare: ownShare)
    }

    /// What is written down about a PDF stays, so one helper that falls over proves nothing: this
    /// one does whatever it is asked, and the PDF is sound.
    @Test func oneFallenHelperIsNoVerdict() async throws {
        #expect(PDFWire.greeting == Data("squurl pdf 1".utf8))
        let log = Log()
        // At the first try, not when the job comes round again.
        let h = try Harness(
            maxAttempts: 1, pdfs: fence(2...2, StandIn.greets + "exit 11"), log: log.add)
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.deaths == 0 && pages.textDone)
        #expect(try await h.store.pageTexts(id, pages: [1])[1]?.text == "Plate 1")
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(log.lines.isEmpty)
        await h.finish()
    }

    /// A file that cannot be read through, or is another by then, is no fault of the PDF.
    @Test func aFileThatCannotBeReadIsNoVerdict() throws {
        let url = sound()
        let file = try #require(PDFIdentity(url))
        #expect(file.isReadable(within: limit))
        #expect(!file.isReadable(within: .zero))
        let bytes = try Data(contentsOf: url)
        for other in [bytes + bytes, bytes] {
            try other.write(to: url)
            #expect(!file.isReadable(within: limit))
        }
        try bytes.dropLast(10).write(to: url)
        #expect(!file.isReadable(within: limit))
        try FileManager.default.removeItem(at: url)
        #expect(!file.isReadable(within: limit))
    }

    /// The helper falls over, and the file cannot be read any more, or is another one: whose fault it
    /// was cannot be said.
    @Test(arguments: ["/bin/chmod 000", "echo >>"])
    func aFallWithTheFileGoneIsNoVerdict(_ change: String) async throws {
        let url = sound()
        let log = Log()
        let falls = try fence(2...99, StandIn.greets + "\(change) '\(url.path)'; exit 11")
        let reader = reader(falls, log: log)
        await #expect(throws: PDFTrouble.notNow("its file cannot be read now")) {
            try await reader.facts(of: url, limit: limit)
        }
        #expect(log.lines == ["A PDF was not read: its file cannot be read now."])
        reader.close()
    }

    /// One that is slow every time is set aside, and a person can have it tried again. But where its
    /// pages are counted already, it is the Mac that is slow, and the count stands.
    @Test func whatIsSlowEveryTimeIsSetAsideUnlessItIsKnown() async throws {
        // On a Mac that runs many tests it has less of a processor than a PDF would keep.
        let tool = try fence(2...99, StandIn.greets + "while :; do :; done", ownShare: 0.01)
        let other = try fence(2...99, StandIn.greets + "while :; do :; done", ownShare: 0.01)
        let h = try Harness(pdfs: tool, decodeLimit: .seconds(1))
        let id = try await PDFPagesTests.added(h, sound())
        let slow = PageArtist(store: h.store, tool: other, limit: .seconds(1))
        try await slow.count(id)
        var pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .aside && pages.deaths == 1 && pages.mayTryAgain)
        await slow.close()

        #expect(try await h.store.tryPDFAgain(id))
        let artist = PageArtist(store: h.store)
        try await artist.count(id)
        await artist.close()
        pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(try await h.store.pdfPages(id)?.pages == pages)
        await h.finish()
    }

    /// On a macOS where PDFKit falls over behind the wall, every PDF would seem to do it. The trial
    /// reads a PDF of the helper's own, so there it is the wall that does not stand.
    @Test func aWallNoPDFCanBeReadBehindDoesNotStand() async throws {
        // Behind this one there is 1 MB for anything, which is not enough for PDFKit.
        let wall = #"exec /usr/bin/sandbox-exec "$1" "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9" 1"#
        let log = Log()
        let h = try Harness(pdfs: fence(1...99, wall), log: log.add)
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.deaths == 0)
        #expect(log.lines.count == 1 && log.lines.first?.contains("without a sandbox") == true)
        await h.finish()
    }

    /// A Mac too busy to start the helper in time says nothing of the PDF.
    @Test func aHelperThatStartsTooLateIsNotHeldAgainstThePDF() async throws {
        // Puts the wall up for the trial, and never gets ready after that.
        let (once, fence) = (scratch.file("once"), scratch.file("fence"))
        try """
        #!/bin/sh
        if [ -e '\(once.path)' ]; then exec /bin/sleep 60; fi
        : > '\(once.path)'
        exec /usr/bin/sandbox-exec "$@"
        """.write(to: fence, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o700], ofItemAtPath: fence.path)
        let tool = PDFTool(fence: fence.path, startLimit: .seconds(3))
        #expect(try tool.stands { _ in })
        let log = Log()
        let reader = reader(tool, log: log)
        await #expect(throws: PDFTrouble.notNow(PDFTool.late)) {
            try await reader.facts(of: sound(), limit: limit)
        }
        #expect(log.lines == ["A PDF was not read: \(PDFTool.late)."])

        let h = try Harness()
        let id = try await PDFPagesTests.added(h, sound())
        let artist = PageArtist(store: h.store, tool: tool)
        try await artist.count(id)
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        await artist.close()
        await h.finish()
    }

    /// What the helper answers to. The second is there for tests alone, and not in a release build.
    #if DEBUG
        static let words = [PDFWire.word, PDFWire.unwatchedWord]
    #else
        static let words = [PDFWire.word]
    #endif

    /// 24 million pixels are 96 MB before anything is drawn on them; a quarter of that fits. Also when
    /// the helper is at it between two looks at its memory, or no look comes in time.
    @Test(arguments: words)
    func aPageThatTakesTooMuchMemoryIsDrawnHalfAsLarge(word: String) async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        let artist = PageArtist(
            store: h.store, reader: reader(PDFTool(word: word), megabytes: 80))
        let whole = try #require(PageAsk(item: id.rawValue, variant: "page.1.w4200"))
        let data = try #require(await artist.picture(whole).data)
        let size = try #require(PDFWire.sizeOfJPEG(data))
        #expect(size.width == 2100, "drawn \(size)")
        let part = try #require(
            PageAsk(item: id.rawValue, variant: "page.1.z8000.100.200.4800.4900"))
        let drawn = try #require(await artist.picture(part).data)
        let partly = try #require(PDFWire.sizeOfJPEG(drawn))
        #expect(partly == (2400, 2450), "drawn \(partly)")
        await artist.close()
        await h.finish()
    }

    // MARK: Looking at the process

    /// Its arguments and the names of its environment's variables, as the system keeps them (beside
    /// a few of the system's own).
    private func strings(of pid: pid_t) throws -> (arguments: [String], names: Set<String>) {
        var (name, size) = ([CTL_KERN, KERN_PROCARGS2, pid], 0)
        try #require(sysctl(&name, 3, nil, &size, nil, 0) == 0)
        var bytes = [UInt8](repeating: 0, count: size)
        try #require(sysctl(&name, 3, &bytes, &size, nil, 0) == 0)
        let count = bytes.withUnsafeBytes { Int($0.loadUnaligned(as: Int32.self)) }
        // The path it was started by, zeros, then everything, each ended by a zero.
        let rest = bytes[4..<size].drop { $0 != 0 }.drop { $0 == 0 }
        let all = rest.split(separator: 0, omittingEmptySubsequences: false).map {
            String(decoding: $0, as: UTF8.self)
        }
        let names = all.dropFirst(count).compactMap { $0.split(separator: "=").first }
        return (Array(all.prefix(count)), Set(names.map(String.init)))
    }

    /// The paths of its open files.
    private func files(of pid: pid_t) throws -> [String] {
        var all = [proc_fdinfo](repeating: proc_fdinfo(), count: 256)
        let size = proc_pidinfo(
            pid, PROC_PIDLISTFDS, 0, &all, Int32(all.count * MemoryLayout<proc_fdinfo>.stride))
        try #require(size > 0)
        return all.prefix(Int(size) / MemoryLayout<proc_fdinfo>.stride).compactMap { file in
            guard file.proc_fdtype == UInt32(PROX_FDTYPE_VNODE) else { return nil }
            var info = vnode_fdinfowithpath()
            let got = proc_pidfdinfo(
                pid, file.proc_fd, PROC_PIDFDVNODEPATHINFO, &info,
                Int32(MemoryLayout<vnode_fdinfowithpath>.size))
            guard got > 0 else { return "?" }
            return withUnsafeBytes(of: info.pvip.vip_path) { path in
                String(decoding: path.prefix { $0 != 0 }, as: UTF8.self)
            }
        }.sorted()
    }
}

/// What comes back is a stranger's word.
@Suite struct PDFWireTests {
    @Test func aQuestionArrivesAsItWasAsked() {
        for ask in [
            PDFAsk.facts, .words(51...100), .page(7, .whole(width: 2048)),
            .page(9, .part(scale: 16_000, x: 700, y: 100_000_000, width: 200, height: 50)),
            .first(longEdge: 1536),
        ] {
            #expect(ask.bytes.count == PDFWire.questionBytes)
            #expect(PDFAsk(ask.bytes) == ask)
        }
        #expect(PDFAsk(Data(count: 32)) == nil)
        #expect(PDFAsk(Data(count: 31)) == nil)
    }

    private static func numbers(_ all: Int...) -> Data {
        var data = Data()
        for number in all { data.add(number) }
        return data
    }

    private static func run(_ page: Int, _ width: Double, _ height: Double) -> Data {
        var data = numbers(page)
        data.add(width)
        data.add(height)
        return data
    }

    @Test func factsThatCannotBeAreNone() throws {
        let read = PDFQuestion<PDFFacts>.facts.read
        for facts in [
            PDFFacts.locked, .unreadable,
            .ready(
                count: 10_000,
                sizes: [
                    PageSizeRun(page: 1, width: 612, height: 792),
                    PageSizeRun(page: 9_000, width: 1, height: 1_000_000),
                ]),
        ] {
            #expect(try read(facts.bytes) == facts)
        }
        // Three pages, and what is said of their sizes.
        func ready(_ sizes: Data...) -> Data { sizes.reduce(Self.numbers(0, 3), +) }
        let good = Self.run(1, 612, 792)
        #expect(throws: Never.self) { try read(ready(good, Self.run(3, 5, 5))) }
        let heads: [Data] = [
            Data(), Data([0]), Self.numbers(3, 1), Self.numbers(1, 0, 0), Self.numbers(0, 0),
            Self.numbers(0, -1), Self.numbers(0, 10_001),
        ]
        for head in heads { #expect(throws: (any Error).self) { try read(head + good) } }
        let bad: [Data] = [
            ready(), ready(good.dropLast()), ready(good, Data([1])), ready(Self.run(2, 612, 792)),
            ready(good, Self.run(1, 5, 5)), ready(good, Self.run(4, 5, 5)),
            ready(good, Self.run(3, 5, 5), Self.run(2, 5, 5)), ready(Self.run(1, .nan, 5)),
            ready(Self.run(1, .infinity, 5)), ready(Self.run(1, 0.5, 5)),
            ready(Self.run(1, 5, -5)), ready(Self.run(1, 5, 1_000_001)),
        ]
        for facts in bad { #expect(throws: (any Error).self) { try read(facts) } }
    }

    @Test func wordsAreCleanedAndCutWhoeverSentThem() throws {
        let read = PDFQuestion<[PageWords]>.words(3...4).read
        let words = [
            PageWords(text: "kelp\nstraw", truncated: true), PageWords(text: "", truncated: false),
        ]
        #expect(try read(words[0].bytes + words[1].bytes) == words)
        // The two characters the index marks words with, and what is no text at all.
        let odd = Data("a\u{1}b\u{2}c\u{0}".utf8) + Data([0xFF, 0xC0])
        let marked = try read(Self.numbers(0, odd.count) + odd + words[1].bytes)
        #expect(!marked[0].text.unicodeScalars.contains { $0.value < 32 })
        let long = PageWords(text: String(repeating: "x", count: 30_000), truncated: false).bytes
        let cut = try read(long + words[1].bytes)
        #expect(cut[0].truncated && cut[0].text.count == LibraryStore.pageTextMax)
        let none: [Data] = [
            Data(), words[0].bytes, words[0].bytes + words[0].bytes + words[0].bytes,
            Self.numbers(0, 5) + Data("four".utf8), Self.numbers(0, -4) + Self.numbers(0, 0),
            Self.numbers(0, Int(Int32.max)) + words[1].bytes,
        ]
        for bad in none {
            #expect(throws: (any Error).self) { try read(bad) }
        }
    }

    @Test func thePixelsOfAPageAreAsManyAsItSays() throws {
        let read = PDFQuestion<CGImage>.firstPage(longEdge: 4).read
        let image = try read(Self.numbers(3, 4) + Data(repeating: 200, count: 48))
        #expect(image.width == 3 && image.height == 4)
        let none: [Data] = [
            Data(), Self.numbers(3, 4) + Data(count: 47), Self.numbers(3, 4) + Data(count: 49),
            Self.numbers(3, 3) + Data(count: 36), Self.numbers(4, 5) + Data(count: 80),
            Self.numbers(4, 0), Self.numbers(4, -4), Self.numbers(Int(Int32.max), 4),
        ]
        for bad in none {
            #expect(throws: (any Error).self) { try read(bad) }
        }
    }

    @Test func aPictureIsAJPEGOfTheSizeThatWasAskedFor() throws {
        let scratch = try Scratch()
        func jpeg(_ width: Int, _ height: Int) throws -> Data {
            try Data(
                contentsOf: Fixtures.write(
                    Fixtures.image(width: width, height: height),
                    to: scratch.file("\(UUID()).jpg"), type: .jpeg))
        }
        let good = try jpeg(60, 40)
        #expect(try #require(PDFWire.sizeOfJPEG(good)) == (60, 40))
        let whole = PDFQuestion<Data>.page(1, .whole(width: 60)).read
        let part = PDFQuestion<Data>.page(1, .part(scale: 1, x: 0, y: 0, width: 60, height: 40))
            .read
        #expect(try whole(good) == good)
        #expect(try part(good) == good)
        #expect(throws: (any Error).self) { try whole(jpeg(61, 40)) }
        // Cut short anywhere, it would show without its lower part.
        for count in stride(from: 0, to: good.count, by: 7) {
            #expect(throws: (any Error).self) { try whole(good.prefix(count)) }
        }
        #expect(throws: (any Error).self) { try part(jpeg(59, 40)) }
        #expect(throws: (any Error).self) { try whole(jpeg(50, 8_200)) }
        let png = try Data(
            contentsOf: Fixtures.write(
                Fixtures.image(width: 60, height: 40), to: scratch.file("a.png"), type: .png))
        // What says it is long, and is not; and every way of being cut short.
        let endless = Data([0xFF, 0xD8, 0xFF, 0xE0, 0xFF, 0xFF, 0x00])
        let none: [Data] = [
            Data(), png, Data("%PDF-1.4".utf8), Data([0xFF, 0xD8]), endless,
            Data([0xFF, 0xD8, 0xFF, 0xE0, 0, 0]), Data([0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 0, 40]),
        ]
        for bad in none {
            #expect(PDFWire.sizeOfJPEG(bad) == nil)
            #expect(throws: (any Error).self) { try whole(bad) }
        }
        let head = try #require(good.firstRange(of: Data([0xFF, 0xDA]))).lowerBound
        for count in 0..<min(head, 400) {
            _ = PDFWire.sizeOfJPEG(good.prefix(count))
        }
    }

    /// Whatever bytes come, they are an answer or none; nothing in them ends Squurl.
    @Test func noBytesAtAllDoHarm() throws {
        var random = SystemRandomNumberGenerator()
        let facts = PDFFacts.ready(
            count: 9, sizes: [PageSizeRun(page: 1, width: 612, height: 792)]
        ).bytes
        let words = PageWords(text: "kelp and straw", truncated: false).bytes
        let odd: [Int] = [0, 1, -1, 4, Int(Int32.max), Int(Int32.min), 65_535, 1536]
        for _ in 0..<20_000 {
            var data = [facts, words + words, Self.numbers(3, 4) + Data(count: 48)]
                .randomElement(using: &random)!
            for _ in 0..<Int.random(in: 0...3, using: &random) {
                if Bool.random(using: &random), data.count >= 4 {
                    let at = Int.random(in: 0...data.count - 4, using: &random)
                    data.replaceSubrange(at..<at + 4, with: Self.numbers(odd.randomElement()!))
                } else {
                    data = data.prefix(Int.random(in: 0...data.count, using: &random))
                }
            }
            _ = try? PDFQuestion<PDFFacts>.facts.read(data)
            _ = try? PDFQuestion<[PageWords]>.words(1...2).read(data)
            _ = try? PDFQuestion<CGImage>.firstPage(longEdge: 4).read(data)
            _ = PDFWire.sizeOfJPEG(Data([0xFF, 0xD8, 0xFF]) + data)
        }
    }

    /// It can greet and be gone before Squurl has said a word to it.
    @Test func aHelperThatIsGoneAtOnceDoesNotTakeSquurlAlong() throws {
        let (own, its) = try PDFChild.line()
        defer { close(own) }
        var (isSet, size) = (Int32(0), socklen_t(MemoryLayout<Int32>.size))
        try #require(getsockopt(own, SOL_SOCKET, SO_NOSIGPIPE, &isSet, &size) == 0 && isSet != 0)
        close(its)
        let sent = write(own, "ask", 3)
        let error = errno
        #expect(sent == -1 && error == EPIPE)
    }

    /// An answer is no longer than the longest there is to its question, whatever it says and
    /// however much comes.
    @Test func anAnswerWithoutEndIsCutOff() throws {
        func heard(_ sent: Data, most: Int, closes: Bool = true, wait: Duration = .seconds(20))
            throws -> Result<Data, PDFChild.Silence>
        {
            var pair: [Int32] = [0, 0]
            try #require(socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0)
            defer { close(pair[0]) }
            _ = sent.withUnsafeBytes { write(pair[1], $0.baseAddress, $0.count) }
            if closes { close(pair[1]) }
            defer { if !closes { close(pair[1]) } }
            let now = Duration.nanoseconds(Int64(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)))
            do throws(PDFChild.Silence) {
                return .success(
                    try PDFChild.hear(on: pair[0], most: most, until: now + wait).bytes)
            } catch { return .failure(error) }
        }
        let four = Self.numbers(0, 4) + Data("four".utf8)
        #expect(try heard(four, most: 4) == .success(Data("four".utf8)))
        #expect(try heard(four + Data(count: 1000), most: 4) == .success(Data("four".utf8)))
        #expect(try heard(four, most: 3) == .failure(.nonsense))
        #expect(try heard(Self.numbers(0, -1), most: 3) == .failure(.nonsense))
        #expect(try heard(four.dropLast(), most: 4) == .failure(.gone))
        #expect(try heard(Data(), most: 4) == .failure(.gone))
        // Said to be two billion bytes long: no room is made for them.
        #expect(
            try heard(Self.numbers(0, Int(Int32.max)) + four, most: Int(Int32.max))
                == .failure(.gone))
        #expect(
            try heard(four.dropLast(), most: 4, closes: false, wait: .milliseconds(50))
                == .failure(.tooSlow))
    }
}
