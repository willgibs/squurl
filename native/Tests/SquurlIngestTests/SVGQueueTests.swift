import Foundation
import SquurlModels
import SquurlStore
import Synchronization
import Testing

@testable import SquurlIngest

/// In which order SVGs are drawn, and that there is an end to trying again.
@Suite(.serialized) struct SVGQueueTests {
    let scratch = try! Scratch()

    private func file(_ name: String, _ text: String) throws -> URL {
        let url = scratch.file(name)
        try Data(text.utf8).write(to: url)
        return url
    }

    /// How many tries the SVGs have had, each of which fails: there is no helper.
    private final class Tries: Sendable {
        private let count = Mutex(0)
        func listen(to worker: IngestWorker) {
            worker.observe { [self] event in
                switch event {
                case .retrying, .failed: count.withLock { $0 += 1 }
                default: break
                }
            }
        }
        func taken() -> Int {
            count.withLock { count in
                defer { count = 0 }
                return count
            }
        }
    }

    @Test func oneThatWaitsWhenSquurlStartsHasOneTryInThatRun() async throws {
        let none = PDFTool(helper: nil, word: SVGWire.word, greeting: SVGWire.greeting)
        let h = try Harness(drawings: none)
        let tries = Tries()
        tries.listen(to: h.worker)
        try await h.worker.start()
        let id = try await h.worker.add(file: try file("a.svg", SVGTests.Drawing.logo)).itemID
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
            try await h.worker.drawOnceMore(id)
            #expect(await h.worker.waitUntilIdle())
            #expect(tries.taken() == expected)
        }
        await h.finish()
    }

    @Test func whatWaitedAtTheStartComesAfterWhatIsSavedNowUnlessItIsOpened() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        for name in ["old", "older", "new"] {
            let text = SVGTests.Drawing.logo + "<!--\(name)-->"
            ids.append(try await h.store.addItem(fromFile: try file("\(name).svg", text)).itemID)
        }
        let (old, older, new) = (ids[0], ids[1], ids[2])
        try await h.store.enqueue([old, older].map { IngestPipeline.spec(.drawing, $0) })
        try await h.store.drawWaitingOnce()
        try await h.store.enqueue([IngestPipeline.spec(.drawing, new)])
        func next() async throws -> JobRecord {
            let jobs = try await h.store.claimJobs(
                prefix: SquurlIngest.jobPrefix, limit: 1, drawings: true)
            return try #require(jobs.first)
        }
        let first = try await next()
        #expect(first.itemID == new && IngestPipeline.payload(first).once == nil)
        try await h.worker.drawOnceMore(old)
        let second = try await next()
        #expect(second.itemID == old && IngestPipeline.payload(second).once == true)
        #expect(try await next().itemID == older)
        await h.finish()
    }

    /// Harmful ones cost the others a short try each, not all the time an SVG may take.
    @Test func theOthersDoNotWaitForAllTheTimeAHarmfulOneHas() async throws {
        let h = try Harness(drawingLimit: .seconds(90))
        try await h.worker.start()
        // Far more than half a minute of work, over several filters: one of many more steps is not
        // drawn at all.
        let endless = SVGTests.Drawing.svg(
            #"<filter id="f">"#
                + String(repeating: #"<feMorphology radius="90"/>"#, count: 60) + "</filter>"
                + (0..<12).map {
                    ##"<rect x="\##($0)" width="200" height="200" filter="url(#f)"/>"##
                }.joined())
        let slow = try await h.worker.add(file: try file("slow.svg", endless)).itemID
        while try await h.store.jobCounts(prefix: SquurlIngest.jobPrefix).running == 0 {
            try await Task.sleep(for: .milliseconds(5))
        }
        let logo = try await h.worker.add(file: try file("logo.svg", SVGTests.Drawing.logo)).itemID
        let began = ContinuousClock.now
        while try await h.store.ingestTarget(logo)?.state != .ready {
            try await Task.sleep(for: .milliseconds(10))
            try #require(ContinuousClock.now - began < .seconds(60))
        }
        #expect(try await h.store.ingestTarget(slow)?.state == .pending)
        await h.finish()
    }
}
