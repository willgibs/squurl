import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// What somebody just added and waits to see is made before everything else, within a share.
@Suite struct AwaitedTests {
    private func pictures(_ h: Harness, _ count: Int, _ name: String) async throws -> [ItemID] {
        var ids: [ItemID] = []
        for n in 0..<count {
            let url = try Fixtures.write(
                Fixtures.image(width: 40 + ids.count, height: 30 + name.count, seed: n),
                to: h.scratch.file("\(name)\(n).png"), type: .png)
            ids.append(try await h.store.addItem(fromFile: url).itemID)
        }
        return ids
    }

    private func claimed(_ h: Harness, _ priorities: Range<Int>) async throws -> [ItemID] {
        try await h.store.claimJobs(prefix: "ingest.", limit: 999, priorities: priorities)
            .compactMap(\.itemID)
    }

    @Test func whatAPersonAddsGoesFirstAndProgramsHaveAShareOfTheirOwn() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        // An agent adds a great many, one after another, and then a person a hundred at once.
        let agents = try await pictures(h, 40, "agent")
        let persons = try await pictures(h, 60, "a person")
        for id in agents { try await h.worker.enqueue([id], by: .program) }
        try await h.worker.enqueue(persons, by: .person)
        let (first, person) = (IngestPipeline.Step.firstScreen, IngestPipeline.Step.person)

        #expect(try await claimed(h, person..<Int.max) == persons.suffix(48).reversed())
        let shared = try await claimed(h, first..<person)
        // And one more for each second this took.
        #expect((12..<agents.count).contains(shared.count))
        #expect(Set(shared).isSuperset(of: agents.prefix(12)))
        #expect(
            Set(try await claimed(h, Int.min..<first))
                == Set(agents).subtracting(shared).union(persons.prefix(12)))
    }

    @Test func aShareFillsUpAgain() {
        var share = Share(most: 3)
        let now = ContinuousClock.now
        #expect(share.take(2, at: now) == 2)
        #expect(share.take(9, at: now) == 1)
        #expect(share.take(1, at: now + .milliseconds(900)) == 0)
        #expect(share.take(5, at: now + .seconds(2)) == 2)
        #expect(share.take(9, at: now + .seconds(3600)) == 3)
    }

    /// A card shows the 768.
    @Test func theCardOfWhatWasPastedHasItsPictureAtOnce() async throws {
        let h = try Harness(concurrency: 1)
        defer { Task { await h.finish() } }
        let log = EventLog(h.worker.events())
        let url = try Fixtures.write(
            Fixtures.image(width: 1600, height: 900), to: h.scratch.file("p.jpg"), type: .jpeg)
        let id = try await h.store.addItem(fromFile: url).itemID
        try await h.worker.enqueue([id], by: .person)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(await log.waitFor { $0.contains(.variant(id, .thumb1536)) })
        let order = log.events.filter {
            switch $0 {
            case .variant, .appearance: true
            default: false
            }
        }
        #expect(
            order == [
                .variant(id, .thumb768), .variant(id, .thumb256), .appearance(id),
                .variant(id, .thumb1536),
            ])
    }

    /// In Low Power Mode, which can last for days, the queue stands still. What a person adds then is
    /// little, and has its picture all the same; its large preview waits.
    @Test func whatAPersonAddsIsMadeWhileTheMacIsSpared() async throws {
        let isSpared = Mutex(true)
        let h = try Harness(pause: { isSpared.withLock { $0 } ? .lowPower : nil })
        defer { Task { await h.finish() } }
        try await h.worker.start()
        let ids = try await pictures(h, 2, "p")
        let page = try await h.store.addItem(
            fromFile: PDFPagesTests.pdf(
                h.scratch.file("a.pdf"), [PDFPagesTests.Page(words: "Plate")])
        ).itemID
        try await h.worker.enqueue([ids[0]], by: .program)
        try await h.worker.enqueue([ids[1], page], by: .person)
        let end = ContinuousClock.now + .seconds(60)
        for id in [ids[1], page] {
            while try await h.store.ingestTarget(id)?.state != .ready, ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(10))
            }
            #expect(try await h.store.ingestTarget(id)?.state == .ready)
        }
        let layout = h.pipeline.layout
        #expect(layout.existing(ids[1], .thumb768) != nil)
        #expect(layout.existing(ids[1], .thumb1536) == nil)
        #expect(try await h.store.ingestTarget(ids[0])?.state == .pending)
        #expect(try await h.worker.status().pause == .lowPower)
        isSpared.withLock { $0 = false }
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(ids[0])?.state == .ready)
        #expect(layout.existing(ids[1], .thumb1536) != nil)
    }
}
