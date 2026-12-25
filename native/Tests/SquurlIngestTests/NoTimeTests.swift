import AVFoundation
import Foundation
import GRDB
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// A Mac with no time for a decoder: what is saved meanwhile gets its picture once there is time, by
/// itself, and nothing is said against it until then.
@Suite(.serialized) struct NoTimeTests {
    /// Holds back the decodes of some items, each on its thread, until it is let go.
    private final class Hold: Sendable {
        private let state = Mutex((isUp: true, only: Set<ItemID>?.none, begun: [ItemID: Int]()))
        /// Whether what is held back keeps a processor busy, as a file made to does.
        private let spins: Bool

        init(only: Set<ItemID>? = nil, spins: Bool = false) {
            self.spins = spins
            state.withLock { $0.only = only }
        }

        func only(_ ids: Set<ItemID>) { state.withLock { $0.only = ids } }
        func letGo() { state.withLock { $0.isUp = false } }
        func begun(_ id: ItemID) -> Int { state.withLock { $0.begun[id] ?? 0 } }

        func callAsFunction(_ id: ItemID) {
            state.withLock { $0.begun[id, default: 0] += 1 }
            while state.withLock({ $0.isUp && $0.only?.contains(id) != false }) {
                if !spins { usleep(1000) }
            }
        }
    }

    private final class Spared: Sendable {
        private let state = Mutex(false)
        var now: Bool { state.withLock { $0 } }
        func set(_ on: Bool) { state.withLock { $0 = on } }
    }

    private func worker(
        _ store: LibraryStore, _ hold: Hold, limit: Duration = .milliseconds(200),
        pause: @escaping @Sendable () -> IngestPauseReason? = { nil }
    ) -> IngestWorker {
        var configuration = IngestConfiguration(
            retryDelays: [0.01], errorWait: .milliseconds(20), pausedPoll: .milliseconds(20),
            reconcileInterval: .milliseconds(200), decodeLimit: limit, pauseReason: pause)
        configuration.laterPauses = [.milliseconds(20)]
        configuration.laterGap = .milliseconds(1)
        configuration.decodeBegins = { hold($0) }
        return IngestWorker(store: store, configuration: configuration)
    }

    private func picture(_ h: Harness, _ name: String, _ seed: Int = 0) async throws -> ItemID {
        let url = try Fixtures.write(
            Fixtures.image(width: 90 + seed, height: 60, seed: seed), to: h.scratch.file(name),
            type: .png)
        return try await h.store.addItem(fromFile: url).itemID
    }

    private func eventually(_ holds: () async throws -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        while ContinuousClock.now < end {
            if try await holds() { return true }
            try await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    /// What the rows say, which is what a Squurl reads that does not know of waiting.
    private func rows(_ h: Harness, _ id: ItemID) async throws -> [String] {
        try await h.store.pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT concat_ws(' ', i.ingest_state, j.state, j.last_error) FROM items i
                    LEFT JOIN jobs j ON j.item_id = i.id WHERE i.id = ?
                    """, arguments: [id.rawValue])
        }
    }

    @Test func aPictureComesByItselfWhenTheMacHasTimeAgain() async throws {
        let h = try Harness()
        let hold = Hold()
        let worker = worker(h.store, hold)
        defer { hold.letGo() }
        let log = EventLog(worker.events())
        let id = try await picture(h, "a.png")
        try await worker.enqueue([id])
        try await worker.start()
        #expect(
            try await eventually { try await h.store.ingestTarget(id)?.isGivenUpOn == true })
        // Tried again and again, it takes no second thread, and it is told as still to come.
        #expect(try await eventually { hold.begun(id) == 1 })
        try await Task.sleep(for: .milliseconds(300))
        #expect(hold.begun(id) == 1)
        #expect(try await h.store.ingestTarget(id)?.state == .pending)
        // At rest its row and its step say what they always did.
        #expect(
            try await eventually {
                try await rows(h, id).first?.hasPrefix("failed failed passing: ") == true
            })
        let failed = log.events.contains { if case .failed = $0 { true } else { false } }
        #expect(!failed)

        hold.letGo()
        #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        #expect(await worker.waitUntilIdle())
        let layout = h.pipeline.layout
        #expect(try await eventually { layout.existing(id, .thumb1536) != nil })
        #expect(layout.existing(id, .thumb768) != nil && layout.existing(id, .thumb256) != nil)
        #expect(try await eventually { try await rows(h, id) == ["ready"] })
        await worker.stop()
        await h.finish()
    }

    /// The large previews are nobody's loss that a tile would tell of, so they are easily forgotten.
    @Test func soDoItsLargePreviews() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await picture(h, "a.png")
        try await h.worker.enqueue([id])
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        let layout = h.pipeline.layout
        layout.remove(id, .thumb1536)
        let hold = Hold()
        defer { hold.letGo() }
        let worker = worker(h.store, hold)
        try await h.store.enqueue([
            IngestPipeline.spec(.large, id, payload: .init(media: "image"))
        ])
        try await worker.start()
        #expect(
            try await eventually { try await rows(h, id).first?.contains("passing") == true })
        #expect(layout.existing(id, .thumb1536) == nil)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        hold.letGo()
        #expect(try await eventually { layout.existing(id, .thumb1536) != nil })
        await worker.stop()
        await h.finish()
    }

    @Test func aPDFComesInTheSameRunToo() async throws {
        let scratch = try Scratch()
        // Three tries find no time, and the first of the later ones neither.
        let tool = try StandIn.tool(in: scratch, 2...5, StandIn.greets + "exec /bin/sleep 60")
        let h = try Harness(
            pdfs: tool, decodeLimit: .seconds(1), laterPauses: [.milliseconds(20)])
        try await h.worker.start()
        let id = try await PDFPagesTests.added(
            h, PDFPagesTests.pdf(scratch.file("a.pdf"), [PDFPagesTests.Page(words: "Plate")]))
        #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        #expect(
            try await eventually { try await h.store.pdfPages(id)?.pages?.textDone == true })
        await h.finish()
    }

    /// Others have time and one has not, again and again: it is left alone until the next start, and in
    /// the third run for good. A decode that never comes back costs one thread in each.
    @Test func oneThatNeverComesBackIsLeftAloneInTheEnd() async throws {
        let h = try Harness()
        let stuck = try await picture(h, "stuck.png")
        let hold = Hold(only: [stuck])
        defer { hold.letGo() }
        try await h.store.enqueue([IngestPipeline.spec(.probe, stuck)])
        var others = 0
        for run in 1...3 {
            let worker = worker(h.store, hold)
            try await worker.start()
            // What the last run said of it goes with its first try in this one.
            #expect(try await eventually { hold.begun(stuck) == run })
            let end = run < 3 ? "left alone" : "unreadable"
            for _ in 0..<200 where try await rows(h, stuck).first?.contains(end) != true {
                others += 1
                let other = try await picture(h, "\(others).png", others)
                try await worker.enqueue([other])
                #expect(
                    try await eventually {
                        try await h.store.ingestTarget(other)?.state == .ready
                    })
                try await Task.sleep(for: .milliseconds(50))
            }
            #expect(try await rows(h, stuck).first?.contains(end) == true, "run \(run)")
            #expect(try await h.store.ingestTarget(stuck)?.state == .failed)
            #expect(await worker.waitUntilIdle())
            try await Task.sleep(for: .milliseconds(200))
            #expect(hold.begun(stuck) == run)
            await worker.stop()
        }
        #expect(try await h.store.nextParked(tried: [], over: []) == nil)
        await h.finish()
    }

    /// One that has had a processor for all the time there is was not kept by the Mac.
    @Test func oneThatKeepsAProcessorIsTheFilesFault() async throws {
        let h = try Harness()
        let id = try await picture(h, "spins.png")
        let hold = Hold(only: [id], spins: true)
        defer { hold.letGo() }
        let worker = worker(h.store, hold)
        try await worker.enqueue([id])
        try await worker.start()
        #expect(
            try await eventually {
                try await rows(h, id).first?.hasPrefix("failed failed unreadable: ") == true
            })
        #expect(hold.begun(id) == 1)
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(try await h.store.nextParked(tried: [], over: []) == nil)
        await worker.stop()
        await h.finish()
    }

    /// Pictures that earlier versions gave up on because of time have their try, those of before there
    /// was a word for it too. What was damaged, or may have ended Squurl, has none.
    @Test func whatEarlierVersionsGaveUpOnForTimeIsTriedOnce() async throws {
        let h = try Harness()
        let errors = [
            "passing: decoding took longer than 60.0 seconds",
            "decoding took longer than 60.0 seconds", "unreadable: image header is damaged",
            "stopped while running",
        ]
        var ids: [ItemID] = []
        for (n, error) in errors.enumerated() {
            let id = try await picture(h, "\(n).png", n)
            ids.append(id)
            try await h.store.setIngestState(id, .failed)
            try await h.store.enqueue([
                JobSpec(
                    kind: "ingest.small", itemID: id, dedupeKey: "ingest.small:\(id.rawValue)",
                    payload: #"{"force":false,"media":"image"}"#, priority: 20)
            ])
            try await h.store.pool.write { db in
                try db.execute(
                    sql: """
                        UPDATE jobs SET state = 'failed', attempts = 3, last_error = ?
                        WHERE item_id = ?
                        """, arguments: [error, id.rawValue])
            }
        }
        let hold = Hold()
        hold.letGo()
        let worker = worker(h.store, hold, limit: .seconds(60))
        try await worker.start()
        for id in ids.prefix(2) {
            #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        }
        #expect(await worker.waitUntilIdle())
        try await Task.sleep(for: .milliseconds(100))
        for (id, error) in zip(ids, errors).suffix(2) {
            #expect(try await rows(h, id) == ["failed failed \(error)"])
            #expect(hold.begun(id) == 0)
        }
        await worker.stop()
        await h.finish()
    }

    /// The looks through older pictures are noted as done for good. One that had no time is no look.
    @Test func anOlderPictureThatWasNotLookedAtInTimeIsNotPassedOver() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await picture(h, "a.png")
        try await h.worker.enqueue([id])
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        let hold = Hold()
        defer { hold.letGo() }
        let decodes = Decodes(most: .seconds(60), begins: { hold(id) })
        let pipeline = IngestPipeline(
            store: h.store, reader: PDFReader(.standard, calm: true, rest: .seconds(5)),
            drawings: SVGReader(.drawing, calm: true, rest: .seconds(5)),
            limit: .milliseconds(50))
        await IngestExecutor.$decodes.withValue(decodes) {
            await #expect(throws: IngestError.timedOut(.milliseconds(50))) {
                _ = try await pipeline.clearAppearance(of: id)
            }
            await #expect(throws: IngestError.timedOut(.milliseconds(50))) {
                _ = try await pipeline.vividSpot(of: id)
            }
        }
        await h.finish()
    }

    /// A Mac that saves its battery or is too hot is not asked to try again.
    @Test func whileTheMacIsSparedNothingIsTriedAgain() async throws {
        let h = try Harness()
        let hold = Hold()
        let isSpared = Spared()
        defer { hold.letGo() }
        let worker = worker(h.store, hold, pause: { isSpared.now ? .lowPower : nil })
        let id = try await picture(h, "a.png")
        try await worker.enqueue([id])
        try await worker.start()
        #expect(
            try await eventually { try await rows(h, id).first?.contains("passing") == true })
        isSpared.set(true)
        hold.letGo()
        try await Task.sleep(for: .milliseconds(200))
        let begun = hold.begun(id)
        try await Task.sleep(for: .milliseconds(300))
        #expect(hold.begun(id) == begun)
        isSpared.set(false)
        #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        await worker.stop()
        await h.finish()
    }
}

/// What macOS says that is no word on the file.
@Suite struct PassingFailureTests {
    @Test func aDecoderThatIsNotThereIsNotTheVideosFault() {
        for code in [AVError.Code.decoderTemporarilyUnavailable, .outOfMemory] {
            #expect(MediaProbe.failure(AVError(code))?.hadNoTime == true)
        }
        #expect(MediaProbe.failure(AVError(.fileFormatNotRecognized)) == nil)
        #expect(MediaProbe.failure(AVError(.decodeFailed)) == nil)
    }

    @Test func tooManyOpenFilesAreNotThePicturesFault() {
        #expect(MediaProbe.failure(opening: EMFILE)?.hadNoTime == true)
        #expect(MediaProbe.failure(opening: ENOENT) == nil)
        #expect(MediaProbe.failure(opening: EACCES) == nil)
    }
}

@Suite struct LaterTriesTests {
    private let a = ItemID.generate()
    private let b = ItemID.generate()

    private func tries() -> LaterTries {
        LaterTries(pauses: [.seconds(1), .seconds(5), .seconds(15)], gap: .milliseconds(1))
    }

    @Test func thePausesGrowUntilOnePasses() {
        var tries = tries()
        var pauses = [tries.pause]
        for _ in 0..<4 {
            _ = tries.failed(a)
            pauses.append(tries.pause)
        }
        #expect(pauses == [1, 1, 5, 15, 15].map { .seconds($0) })
        tries.made(b, isLater: true)
        #expect(tries.pause == .milliseconds(1))
        _ = tries.failed(a)
        #expect(tries.pause == .seconds(1))
    }

    @Test func onlyOthersThatHadTimeAreHeldAgainstOne() {
        var tries = tries()
        for _ in 0..<20 {
            let isOver = tries.failed(a)
            #expect(!isOver)
        }
        #expect(tries.order == [a] && tries.over.isEmpty)
        for round in 1...3 {
            tries.made(b, isLater: false)
            let isOver = tries.failed(a)
            #expect(isOver == (round == 3))
        }
        #expect(tries.order.isEmpty && tries.over == [a])
        // It was saved anew.
        tries.begins(a)
        #expect(tries.over.isEmpty)
    }

    @Test func theOneThatWaitedLongestIsNext() {
        var tries = tries()
        for id in [a, b, a] { _ = tries.failed(id) }
        #expect(tries.order == [b, a])
    }
}
