import CoreGraphics
import Darwin
import Foundation
import ImageIO
import SquurlModels
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// Stands in for the tool that puts up the wall, and so for whatever can happen to a helper.
struct StandIn {
    /// Greets as a helper behind its wall does, and waits for a question.
    static let greets =
        "printf '\\001\\0\\0\\0\\014\\0\\0\\0squurl pdf 1' >&0; "
        + "/bin/dd bs=1 count=1 of=/dev/null; "

    /// Does what `then` says at the starts of these numbers (the first is the trial of the wall),
    /// and at every other what it is told to.
    static func tool(
        in scratch: Scratch, _ starts: ClosedRange<Int>, _ then: String,
        ownShare: Double = 0.5
    ) throws -> PDFTool {
        let (count, tool) = (scratch.file("\(UUID())"), scratch.file("\(UUID())"))
        try """
        #!/bin/sh
        echo x >> '\(count.path)'
        n=$(/usr/bin/grep -c x '\(count.path)')
        if [ $n -ge \(starts.lowerBound) ] && [ $n -le \(starts.upperBound) ]; then
          \(then)
        fi
        exec /usr/bin/sandbox-exec "$@"
        """.write(to: tool, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o700], ofItemAtPath: tool.path)
        return PDFTool(fence: tool.path, ownShare: ownShare)
    }
}

/// What may be held against a PDF, and what is the Mac's, the helper's or a moment's.
@Suite(.serialized) struct PDFVerdictTests {
    private let scratch: Scratch
    private let limit: Duration = .seconds(60)

    init() throws { scratch = try Scratch() }

    private func sound(_ name: String = "a.pdf", pages: Int = 1) -> URL {
        PDFPagesTests.pdf(
            scratch.file(name), (1...pages).map { PDFPagesTests.Page(words: "Plate \($0)") })
    }

    /// A helper that got no processor to work with was not kept by the PDF: a Mac with too much to
    /// do writes nothing off, neither the PDF nor its first page nor its words.
    @Test func aMacThatIsTooBusyIsNoVerdict() async throws {
        let waits = StandIn.greets + "exec /bin/sleep 60"
        let h = try Harness(
            maxAttempts: 1, pdfs: StandIn.tool(in: scratch, 2...99, waits),
            decodeLimit: .milliseconds(300))
        let id = try await PDFPagesTests.added(h, sound())
        let artist = PageArtist(
            store: h.store, tool: try StandIn.tool(in: scratch, 2...99, waits),
            limit: .milliseconds(300))
        try await artist.count(id)
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        await artist.close()
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        #expect(try await h.store.isParked(id))
        await h.finish()
    }

    /// What a page may take is too short for the whole PDF: opened by a person, it has more.
    @Test func aPDFThatIsOpenedHasMoreTimeThanOneOfItsPages() async throws {
        let h = try Harness()
        let id = try await PDFPagesTests.added(h, sound())
        let limit = Duration.seconds(1)
        let artist = PageArtist(
            store: h.store,
            tool: try StandIn.tool(in: scratch, 2...99, StandIn.greets + "exec /bin/sleep 60"),
            limit: limit)
        let took = try await ContinuousClock().measure { try await artist.count(id) }
        #expect(took >= limit * 3)
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        await artist.close()
        await h.finish()
    }

    /// Signals that a program brings on itself are its own end, whichever thread they came to; the
    /// others came from outside.
    @Test func aSignalOfItsOwnIsItsOwnEnd() async throws {
        for (signal, own) in [("SEGV", true), ("BUS", true), ("ABRT", true), ("KILL", false)] {
            let falls = try StandIn.tool(
                in: scratch, 2...99, StandIn.greets + "kill -\(signal) $$; sleep 5")
            let reader = PDFReader(falls, calm: false, rest: .seconds(60))
            do {
                _ = try await reader.ask(.facts, of: sound(), limit: limit)
                Issue.record("an answer")
            } catch let trouble as PDFTrouble {
                #expect((trouble == .ended(memory: false)) == own, "\(signal): \(trouble)")
            }
            reader.close()
        }
    }

    /// The trial of the wall fails for a moment's reason: that is no word on the wall, and no PDF is
    /// opened without one for it.
    @Test func aTrialThatWasStoppedIsNoWordOnTheWall() async throws {
        let tool = try StandIn.tool(in: scratch, 1...2, "kill -KILL $$")
        let reader = PDFReader(tool, calm: false, rest: .seconds(60))
        let url = sound()
        for _ in 1...3 { _ = try? await reader.facts(of: url, limit: limit) }
        #expect(reader.helper?.walled == true)
        reader.close()
    }

    /// A helper that did not get at the file's bytes says so, and not that they are no PDF.
    @Test func aFileThatDidNotReachTheHelperIsNoVerdict() async throws {
        let h = try Harness(
            maxAttempts: 1,
            pdfs: StandIn.tool(in: scratch, 2...99, #"exec /usr/bin/sandbox-exec "$@" 3<&-"#))
        let id = try await PDFPagesTests.added(h, sound())
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        await h.finish()
    }

    /// While one PDF keeps its helper, pictures that are added get their thumbnails.
    @Test func picturesDoNotWaitForPDFs() async throws {
        let spins = StandIn.greets + "while :; do :; done"
        let h = try Harness(
            concurrency: 2, pdfs: StandIn.tool(in: scratch, 2...99, spins),
            decodeLimit: .seconds(20))
        for n in 1...4 { _ = try await PDFPagesTests.added(h, sound("\(n).pdf", pages: n)) }
        try await h.worker.start()
        let end = ContinuousClock.now + .seconds(15)
        while try await h.store.jobCounts(prefix: "ingest.pdf").running == 0 {
            try #require(ContinuousClock.now < end)
            try await Task.sleep(for: .milliseconds(10))
        }
        try await Task.sleep(for: .milliseconds(300))
        let picture = try await PDFPagesTests.added(
            h,
            Fixtures.write(
                Fixtures.image(width: 60, height: 40), to: scratch.file("p.png"), type: .png))
        while try await h.store.ingestTarget(picture)?.state != .ready,
            ContinuousClock.now < end
        {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await h.store.ingestTarget(picture)?.state == .ready)
        await h.finish()
    }

    /// Bytes a decoder skips between the marks of a JPEG, and a size that comes after them, are not
    /// skipped over here: the picture would be shown at another size than was looked at.
    @Test func aJPEGHasTheSizeItsDecoderSees() throws {
        let scratch = try Scratch()
        let large = try Data(
            contentsOf: Fixtures.write(
                Fixtures.image(width: 900, height: 700), to: scratch.file("l.jpg"), type: .jpeg))
        // The large one's own frame behind a byte that fills, which taken for a mark of its own
        // jumps to a small frame farther on.
        let at = try #require(large.firstRange(of: Data([0xFF, 0xC0]))).lowerBound
        var lies = large.prefix(at) + Data([0xFF]) + large[at...]
        let jump = lies.startIndex + at + 2 + 0xC000 + Int(large[at + 2])
        lies.insert(contentsOf: Data(count: max(0, jump + 40 - lies.count)), at: lies.endIndex)
        lies.replaceSubrange(
            jump..<jump + 11, with: Data([0xFF, 0xC0, 0, 17, 8, 0, 40, 0, 60, 3, 1]))
        lies.append(contentsOf: [0xFF, 0xD9])
        let decoded = try #require(
            CGImageSourceCreateWithData(lies as CFData, nil).flatMap {
                CGImageSourceCreateImageAtIndex($0, 0, nil)
            })
        #expect(decoded.width == 900)
        let said = PDFWire.sizeOfJPEG(lies)
        #expect(said == nil || said! == (900, 700), "\(String(describing: said))")
    }

    /// An empty page, and after it pages with so many words each.
    private func book(pages: Int, labels: Int) throws -> URL {
        let words = (0..<labels).map {
            "1 0 0 1 \($0 * 37 % 600) \($0 * 61 % 780) Tm (Street \($0) of the old town) Tj\n"
        }.joined()
        let content = "BT /A 6 Tf \(words) ET"
        let kids = (0..<pages).map { "\(5 + $0) 0 R" }.joined(separator: " ")
        let objects =
            [
                "<</Type/Catalog/Pages 2 0 R>>",
                "<</Type/Pages/Kids[4 0 R \(kids)]/Count \(pages + 1)>>",
                "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>",
            ]
            + (0..<pages).map { _ in
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents \(5 + pages) 0 R"
                    + "/Resources<</Font<</A 3 0 R>>>>>>"
            } + ["<</Length \(content.utf8.count)>>stream\n\(content)\nendstream"]
        let url = scratch.file("book.pdf")
        try HostilePDF.file(objects.map { Data($0.utf8) }).write(to: url)
        return url
    }

    /// The Mac has no time for the words of a PDF. What was had of it before is kept, and only they
    /// are read later.
    @Test func whatWasReadBeforeTheMacWasTooBusyIsKept() async throws {
        // Whatever is too slow here was kept by the Mac. Words are asked for page by page, and one of
        // these pages needs far more than it gets; all else has the time it always has.
        let tool = PDFTool(ownShare: 1e6) { ask, given in
            if case .words = ask { .milliseconds(1) } else { given }
        }
        let h = try Harness(maxAttempts: 1, pdfs: tool)
        let id = try await PDFPagesTests.added(h, book(pages: 49, labels: 25_000))
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.count == 50 && !pages.textDone)
        #expect(try await h.store.isParked(id))
        await h.finish()
    }

    /// PDFKit keeps what it read of a page, so many dense ones at once would seem to be a PDF that
    /// takes memory without end.
    @Test func aBookOfDensePagesKeepsItsWords() async throws {
        let book = try book(pages: 40, labels: 3000)
        let reader = PDFReader(.standard, calm: true, limit: 200, rest: .seconds(60))
        let words = try await reader.ask(.words(1...40), of: book, limit: limit)
        #expect(words.count == 40 && words.dropFirst().allSatisfy { $0.text.contains("Street") })
        reader.close()
    }

    /// Another PDF takes the place of one that is just being read: what the helper says of the old one,
    /// and that it fell over it, is not written down for the new.
    @Test(arguments: ["", "exit 11"])
    func whatIsSaidOfAPDFThatWasReplacedMeanwhileIsNotKept(_ then: String) async throws {
        let (reached, go) = (scratch.file("reached"), scratch.file("go"))
        // It has the old file in hand when it waits.
        let waits = """
            [ -e '\(go.path)' ] || {
              : > '\(reached.path)'
              while ! [ -e '\(go.path)' ]; do /bin/sleep 0.02; done
              \(then.isEmpty ? ":" : StandIn.greets + then)
            }
            """
        let h = try Harness(pdfs: StandIn.tool(in: scratch, 2...2, waits))
        let id = try await PDFPagesTests.added(h, sound())
        try await h.worker.start()
        let end = ContinuousClock.now + .seconds(60)
        while !FileManager.default.fileExists(atPath: reached.path) {
            try #require(ContinuousClock.now < end)
            try await Task.sleep(for: .milliseconds(10))
        }
        let original = try #require(try await h.store.originalFileURL(for: id))
        #expect(rename(sound("b.pdf", pages: 3).path, original.path) == 0)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        try await h.worker.regenerate([id])
        try Data().write(to: go)
        #expect(await h.worker.waitUntilIdle())
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.count == 3 && pages.textDone && pages.deaths == 0)
        #expect(try await h.store.pageTexts(id, pages: [3])[3]?.text == "Plate 3")
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        await h.finish()
    }

    /// Nothing of the earlier picture stands for a PDF whose first page cannot be drawn.
    @Test func aPDFThatCannotBeDrawnShowsNothingOfWhatLayThereBefore() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        let locator = MediaLocator(store: h.store)
        #expect(await locator.locate(id, .thumb256) != nil)
        let original = try #require(try await h.store.originalFileURL(for: id))
        try HostilePDF.filters.write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        try await h.worker.regenerate([id])
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages?.count == 2)
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(await locator.locate(id, .thumb256) == nil)
        await h.finish()
    }

    // MARK: The way back

    /// What was given up on for good is looked at once more in each run when the person opens it.
    @Test func openingAPDFTakesAVerdictBackThatWasWrong() async throws {
        let h = try Harness()
        try await h.worker.start()
        let ids = [
            try await PDFPagesTests.added(h, sound("1.pdf")),
            try await PDFPagesTests.added(h, sound("2.pdf", pages: 2)),
            try await PDFPagesTests.added(h, sound("3.pdf", pages: 3)),
        ]
        #expect(await h.worker.waitUntilIdle())
        /// As if nothing could be read in the first, no page be drawn of the second, and no words
        /// be had of the third after its first page.
        func writeOff() async throws {
            _ = try await h.store.recordPDF(
                ids[0], .unreadable, of: h.store.ingestTarget(ids[0])?.originalPath)
            for id in ids.prefix(2) { try await h.store.setIngestState(id, .failed) }
            try await h.store.pool.write { db in
                try db.execute(
                    sql: """
                        DELETE FROM page_text WHERE item_id = ?1 AND page > 1;
                        """, arguments: [ids[2].rawValue])
                try db.execute(
                    sql: "UPDATE item_pages SET text_pages = 1, text_length = 7 WHERE item_id = ?",
                    arguments: [ids[2].rawValue])
            }
        }
        func open() async throws {
            for id in ids {
                let known = try #require(try await h.store.pdfPages(id)?.pages)
                try await h.worker.readPDFOnceMore(id, known)
            }
            #expect(await h.worker.waitUntilIdle())
        }
        try await writeOff()
        try await open()
        for (count, id) in ids.enumerated() {
            let pages = try #require(try await h.store.pdfPages(id)?.pages)
            #expect(pages.state == .ready && pages.textPages == count + 1 && pages.textDone)
            #expect(try await h.store.ingestTarget(id)?.state == .ready)
        }
        #expect(try await h.store.pageTexts(ids[2], pages: [3])[3]?.text == "Plate 3")
        // Once: a verdict that is right costs no more than that.
        try await writeOff()
        try await open()
        #expect(try await h.store.pdfPages(ids[0])?.pages?.state == .unreadable)
        #expect(try await h.store.ingestTarget(ids[1])?.state == .failed)
        #expect(try await h.store.pdfPages(ids[2])?.pages?.textPages == 1)
        await h.finish()
    }

    // MARK: The wall, from inside

    /// What the helper could do if a PDF took it over, tried by a shell in its place.
    @Test func behindTheWallThereIsNothingToGet() throws {
        let start = try PDFTool(helper: URL(filePath: "/bin/bash"))
            .start(walled: true, as: .awaited, limit: 256)
        let file = scratch.file("secret.txt")
        try Data("secret\n".utf8).write(to: file)
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        // A port of this process's own, so that being let through would be seen.
        let door = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(door) }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = UInt32(0x7F00_0001).bigEndian
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(door, $0, size) == 0 && listen(door, 8) == 0
                    && getsockname(door, $0, &size) == 0
            }
        }
        try #require(bound)
        let port = UInt16(bigEndian: address.sin_port)
        let tries = [
            "a file": "read x < '\(file.path)'",
            "a folder": "compgen -G '\(home)/*' > /dev/null",
            "a name in the home folder": "[ -e '\(home)/Library' ]",
            "writing": ": > '\(scratch.file("written").path)'",
            "writing for everyone": ": > /private/tmp/squurl-wall-\(getpid())",
            "the network": ": 2>/dev/null 3<>/dev/tcp/127.0.0.1/\(port)",
            "a program": "/usr/bin/true",
            "a copy of itself": "(:)",
            "a signal": "kill -0 \(getpid())",
        ]
        func done(_ program: String, _ before: [String]) throws -> Set<String> {
            var done: Set<String> = []
            for (name, what) in tries {
                let process = Process()
                process.executableURL = URL(filePath: program)
                process.arguments = before + ["-c", "{ \(what); } 2>/dev/null && exit 7; exit 3"]
                process.standardError = FileHandle.nullDevice
                try process.run()
                process.waitUntilExit()
                if process.terminationStatus == 7 { done.insert(name) }
            }
            return done
        }
        #expect(try done(start.program, Array(start.arguments[1...].dropLast(3))) == [])
        // Without it each of them goes, or this would show nothing.
        #expect(try done("/bin/bash", []) == Set(tries.keys))
        try? FileManager.default.removeItem(atPath: "/private/tmp/squurl-wall-\(getpid())")
    }

    /// Nor does it see the other programs that run. Asked of macOS about a helper at work.
    @Test func behindTheWallOtherProgramsAreNotSeen() async throws {
        typealias Check = @convention(c) (pid_t, UnsafePointer<CChar>?, Int32) -> Int32
        // Among everything that is loaded.
        let found = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "sandbox_check")
        let check = unsafeBitCast(try #require(found), to: Check.self)
        // Without a word to the log.
        func may(_ pid: pid_t, _ what: String) -> Bool { check(pid, what, 0x4000_0000) == 0 }
        let reader = PDFReader(.standard, calm: false, rest: .seconds(60))
        _ = try await reader.facts(of: sound(), limit: limit)
        let helper = try #require(reader.helper?.pid)
        for what in [
            "process-info-listpids", "process-fork", "network-outbound", "file-write-create",
        ] {
            #expect(!may(helper, what), "\(what)")
            #expect(may(getpid(), what), "\(what)")
        }
        reader.close()
    }

    // MARK: A helper that lies

    /// A question of its whole PDF is always answered; a helper that says it cannot is no helper.
    @Test func aHelperThatWillNotCountIsAFallenOne() async throws {
        let will = StandIn.greets + "printf '\\001\\0\\0\\0\\0\\0\\0\\0' >&0; exec /bin/sleep 5"
        let h = try Harness(maxAttempts: 1, pdfs: StandIn.tool(in: scratch, 2...99, will))
        let id = try await PDFPagesTests.added(h, sound())
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages?.state == .aside)
        await h.finish()
    }
}
