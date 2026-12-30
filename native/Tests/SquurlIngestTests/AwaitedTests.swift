import Darwin
import Foundation
import SquurlModels
import SquurlTestKit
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
        let end = ContinuousClock.now + .untilStuck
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

    private func isMade(_ h: Harness, _ id: ItemID) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        while h.pipeline.layout.existing(id, .thumb1536) == nil {
            guard ContinuousClock.now < end else { return false }
            try await Task.sleep(for: .milliseconds(10))
        }
        return try await h.store.ingestTarget(id)?.state == .ready
    }

    /// Here all the others stand still: what is open never waits for them, down to its large preview.
    @Test func whatAPersonOpensIsMadeNextWhateverElseWaits() async throws {
        let h = try Harness(pause: { .lowPower }, concurrency: 1)
        defer { Task { await h.finish() } }
        let ids = try await pictures(h, 6, "came in")
        try await h.worker.enqueue(ids)
        try await h.worker.start()
        await h.worker.look(at: ids[0])
        #expect(try await isMade(h, ids[0]))
        await h.worker.look(at: ids[3])
        #expect(try await isMade(h, ids[3]))
        for id in [ids[1], ids[2], ids[4], ids[5]] {
            #expect(try await h.store.ingestTarget(id)?.state == .pending)
        }
    }

    /// One at a time: the one opened before waits its own turn again.
    @Test func theNextOneOpenedHasThePlaceOfTheOneBefore() async throws {
        let h = try Harness(pause: { .lowPower }, concurrency: 1)
        defer { Task { await h.finish() } }
        let ids = try await pictures(h, 3, "came in")
        try await h.worker.enqueue(ids)
        for id in ids { await h.worker.look(at: id) }
        try await h.worker.start()
        #expect(try await isMade(h, ids[2]))
        #expect(try await h.store.ingestTarget(ids[0])?.state == .pending)
        #expect(try await h.store.ingestTarget(ids[1])?.state == .pending)
    }

    /// The other way round: the one that is open does not get on here, and all the others have their turn.
    @Test func whatComesInGoesOnWhileAPersonLooksAtOne() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let ids = try await pictures(h, 12, "came in")
        let open = ids[6]
        let state = Mutex((isHeld: true, begun: Set<ItemID>()))
        defer { state.withLock { $0.isHeld = false } }
        var configuration = IngestConfiguration(
            concurrency: 1, errorWait: .milliseconds(20), pausedPoll: .milliseconds(20),
            reconcileInterval: .milliseconds(200), decodeLimit: .seconds(600), pauseReason: { nil })
        // None goes on before the open one has begun, and that one not at all: the only worker there is
        // for the others would stand still with it, were it the one to take it.
        configuration.decodeBegins = { id in
            state.withLock { _ = $0.begun.insert(id) }
            while state.withLock({ $0.isHeld && (id == open || !$0.begun.contains(open)) }) {
                usleep(1000)
            }
        }
        let worker = IngestWorker(store: h.store, configuration: configuration)
        try await worker.enqueue(ids)
        await worker.look(at: open)
        try await worker.start()
        let end = ContinuousClock.now + .seconds(120)
        while state.withLock({ $0.begun.count }) < ids.count, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(state.withLock { $0.begun } == Set(ids))
        #expect(try await h.store.ingestTarget(open)?.state == .pending)
        state.withLock { $0.isHeld = false }
        await worker.stop()
    }

    /// A PDF can keep its helper for minutes, and those who wait for pictures are not to stand behind it.
    @Test func aPDFThatIsOpenKeepsItsOwnWay() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let page = try await h.store.addItem(
            fromFile: PDFPagesTests.pdf(
                h.scratch.file("a.pdf"), [PDFPagesTests.Page(words: "Plate")])
        ).itemID
        try await h.store.enqueue([IngestPipeline.spec(.pdf, page)])
        #expect(try await h.store.claimJobs(prefix: "ingest.", limit: 9, of: page).isEmpty)
        #expect(
            try await h.store.claimJobs(prefix: "ingest.", limit: 9).map(\.itemID) == [page])
    }
}
