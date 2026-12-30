import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// PDFs that could not be read for a passing reason: when they are tried again, and that there is an
/// end to it in every run.
@Suite(.serialized) struct PDFQueueTests {
    private let scratch = try! Scratch()

    private func sound(_ name: String = "a.pdf", pages: Int = 1) -> URL {
        PDFPagesTests.pdf(
            scratch.file(name), (1...pages).map { PDFPagesTests.Page(words: "Plate \($0)") })
    }

    /// The same library without a helper.
    private func without(_ h: Harness) -> IngestWorker {
        var configuration = IngestConfiguration(
            retryDelays: [0.01], errorWait: .milliseconds(20), pauseReason: { nil })
        configuration.pdfs = PDFTool(helper: scratch.file("nowhere"))
        return IngestWorker(store: h.store, configuration: configuration)
    }

    @Test func oneThatWaitsWhenSquurlStartsHasOneTryInThatRun() async throws {
        let h = try Harness(pdfs: PDFTool(helper: scratch.file("nowhere")))
        let tries = Tries(of: h.worker)
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound())
        #expect(await h.worker.waitUntilIdle())
        // Saved in this run, it has three.
        #expect(tries.taken() == 3)
        for _ in 0..<2 {
            await h.worker.stop()
            try await h.worker.start()
            #expect(await h.worker.waitUntilIdle())
            #expect(tries.taken() == 1)
        }
        // The person who opens it has it tried once more, and once only.
        for expected in [1, 0] {
            try await h.worker.readPDF(id)
            #expect(await h.worker.waitUntilIdle())
            #expect(tries.taken() == expected)
        }
        #expect(try await h.store.isParked(id))
        await h.finish()
    }

    /// The words of a PDF whose pages can be looked at go by the same rule.
    @Test func soDoItsWords() async throws {
        let h = try Harness()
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
        try await h.store.enqueue([IngestPipeline.spec(.pages, id)])
        let worker = without(h)
        let tries = Tries(of: worker)
        for _ in 0..<2 {
            try await worker.start()
            #expect(await worker.waitUntilIdle())
            #expect(tries.taken() == 1)
            await worker.stop()
        }
        try await worker.start()
        #expect(await worker.waitUntilIdle())
        #expect(tries.taken() == 1)
        let known = try #require(try await h.store.pdfPages(id)?.pages)
        for expected in [1, 0] {
            try await worker.readPDFOnceMore(id, known)
            #expect(await worker.waitUntilIdle())
            #expect(tries.taken() == expected)
        }
        await worker.stop()
        let again = Harness(scratch: h.scratch, store: h.store)
        try await again.worker.start()
        #expect(await again.worker.waitUntilIdle())
        #expect(try await h.store.pdfPages(id)?.pages?.textDone == true)
        await again.finish()
    }

    /// The Mac was busy when it was saved and busy still at the next start. At the one after that all
    /// of it comes: its picture, its colors and the words of its pages.
    @Test func aSoundOneComesRightWhenTheMacHasTimeAgain() async throws {
        let waits = StandIn.greets + "exec /bin/sleep 60"
        let h = try Harness(
            pdfs: StandIn.tool(in: scratch, 2...999, waits), decodeLimit: .milliseconds(300))
        let tries = Tries(of: h.worker)
        try await h.worker.start()
        let id = try await PDFPagesTests.added(h, sound(pages: 60))
        #expect(await h.worker.waitUntilIdle())
        #expect(tries.taken() == 3)
        await h.worker.stop()
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(tries.taken() == 1)
        // Nothing is said against it: its picture is still to come.
        let target = try #require(try await h.store.ingestTarget(id))
        #expect(target.state == .pending && target.isGivenUpOn)
        #expect(try await h.store.pdfPages(id)?.pages == nil)
        await h.worker.stop()

        let again = Harness(scratch: h.scratch, store: h.store)
        try await again.worker.start()
        #expect(await again.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        let pages = try #require(try await h.store.pdfPages(id)?.pages)
        #expect(pages.state == .ready && pages.textPages == 60 && pages.textDone)
        #expect(try await h.store.pageTexts(id, pages: [60])[60]?.text == "Plate 60")
        #expect(try await !h.store.palette(of: id).isEmpty)
        for variant in [MediaVariant.thumb256, .thumb768, .thumb1536] {
            #expect(again.pipeline.layout.existing(id, variant) != nil)
        }
        #expect(try await !h.store.hasJobsLeft(prefix: SquurlIngest.jobPrefix))
        #expect(try await !h.store.isParked(id))
        await again.finish()
    }

    @Test func whatWaitedAtTheStartComesAfterWhatIsSavedNowUnlessItIsOpened() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        for (count, name) in ["old", "older", "words", "new"].enumerated() {
            let url = sound("\(name).pdf", pages: count + 1)
            ids.append(try await h.store.addItem(fromFile: url).itemID)
        }
        let (old, older, words, new) = (ids[0], ids[1], ids[2], ids[3])
        try await h.store.enqueue([old, older].map { IngestPipeline.spec(.pdf, $0) })
        try await h.store.enqueue([IngestPipeline.spec(.pages, words)])
        try await h.store.tryWaitingOnce()
        // Even the last of what is saved now, the words of the other pages, comes first.
        try await h.store.enqueue([IngestPipeline.spec(.pages, new)])
        func next() async throws -> JobRecord {
            try #require(
                try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 1).first)
        }
        let first = try await next()
        #expect(first.itemID == new && IngestPipeline.payload(first).once == nil)
        try await h.worker.readPDF(old)
        let second = try await next()
        #expect(second.itemID == old && IngestPipeline.payload(second).once == true)
        #expect(try await next().itemID == older)
        // What a step hands on keeps its place behind what is saved now.
        let handedOn = IngestPipeline.spec(.pages, older, payload: .init(once: true))
        #expect(handedOn.priority < IngestPipeline.Step.pages.priority)
        #expect(try await next().itemID == words)
        await h.finish()
    }

    /// Libraries of earlier versions hold PDFs that were given up on after three tries, and say nothing
    /// of a single one.
    @Test func whatAnEarlierVersionGaveUpOnHasItsOneTry() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        let old: [(step: String, payload: String?, error: String)] = [
            ("ingest.pdf", #"{"force":false,"media":"pdf"}"#, "passing: noHelper"),
            ("ingest.pdf", nil, "stopped while running"),
            ("ingest.pages", #"{"force":false,"calm":true}"#, "passing: tooSlow"),
            ("ingest.pdf", "not a payload", "passing: timedOut"),
            ("ingest.pdf", #"{"force":false}"#, "unreadable: not a valid PDF"),
        ]
        for (count, job) in old.enumerated() {
            let url = sound("\(count).pdf", pages: count + 1)
            let id = try await h.store.addItem(fromFile: url).itemID
            ids.append(id)
            try await h.store.setIngestState(id, .failed)
            try await h.store.enqueue([
                JobSpec(
                    kind: job.step, itemID: id, dedupeKey: "\(job.step):\(id.rawValue)",
                    payload: job.payload, priority: 15)
            ])
            try await h.store.pool.write { db in
                try db.execute(
                    sql: """
                        UPDATE jobs SET state = 'failed', attempts = 3, last_error = ?
                        WHERE item_id = ?
                        """, arguments: [job.error, id.rawValue])
            }
        }
        let worker = without(h)
        let tries = Tries(of: worker)
        try await worker.start()
        #expect(await worker.waitUntilIdle())
        await worker.stop()
        // One each, and none for the one that is no PDF.
        #expect(tries.taken() == 4)
        for id in ids.prefix(4) { #expect(try await h.store.isParked(id)) }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        for id in ids.prefix(4) {
            #expect(try await h.store.pdfPages(id)?.pages?.textDone == true)
            #expect(try await !h.store.isParked(id))
        }
        #expect(try await h.store.pdfPages(ids[4])?.pages == nil)
        await h.finish()
    }
}
