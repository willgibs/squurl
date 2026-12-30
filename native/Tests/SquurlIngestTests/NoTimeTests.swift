import AVFoundation
import Darwin
import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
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
        pauses: [Duration] = [.milliseconds(20)],
        hasTime: @escaping @Sendable () -> Bool = { false },
        pause: @escaping @Sendable () -> IngestPauseReason? = { nil }
    ) -> IngestWorker {
        var configuration = IngestConfiguration(
            retryDelays: [0.01], errorWait: .milliseconds(20), pausedPoll: .milliseconds(20),
            reconcileInterval: .milliseconds(200), decodeLimit: limit, pauseReason: pause)
        configuration.laterPauses = pauses
        configuration.laterGap = .milliseconds(1)
        configuration.decodeBegins = { hold($0) }
        configuration.hasTime = { hasTime() }
        return IngestWorker(store: store, configuration: configuration)
    }

    private func picture(_ h: Harness, _ name: String, _ seed: Int = 0) async throws -> ItemID {
        let url = try Fixtures.write(
            Fixtures.image(width: 90 + seed, height: 60, seed: seed), to: h.scratch.file(name),
            type: .png)
        return try await h.store.addItem(fromFile: url).itemID
    }

    private func eventually(_ holds: () async throws -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .untilStuck
        while ContinuousClock.now < end {
            if try await holds() { return true }
            try await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    /// What the rows say, which is what a Squurl reads that does not know of waiting.
    private func rows(_ h: Harness, _ id: ItemID, in store: LibraryStore? = nil) async throws
        -> [String]
    {
        try await (store ?? h.store).pool.read { db in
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

    /// The Mac has time and one picture has not, again and again: it is left alone until the next start,
    /// and in the third run for good. A decode that never comes back costs one thread in each.
    @Test func oneThatNeverComesBackIsLeftAloneInTheEnd() async throws {
        let h = try Harness()
        let stuck = try await picture(h, "stuck.png")
        let hold = Hold(only: [stuck])
        defer { hold.letGo() }
        try await h.store.enqueue([IngestPipeline.spec(.probe, stuck)])
        for run in 1...3 {
            let hasTime = Spared()
            hasTime.set(true)
            let worker = worker(h.store, hold, hasTime: { hasTime.now })
            try await worker.start()
            // What the last run said of it goes with its first try in this one.
            #expect(try await eventually { hold.begun(stuck) == run })
            let end = run < 3 ? "left alone" : "unreadable"
            #expect(
                try await eventually { try await rows(h, stuck).first?.contains(end) == true },
                "run \(run)")
            #expect(try await h.store.ingestTarget(stuck)?.state == .failed)
            #expect(await worker.waitUntilIdle())
            // Others have theirs meanwhile, however long this Mac takes for them.
            hasTime.set(false)
            let other = try await picture(h, "\(run).png", run)
            try await worker.enqueue([other])
            #expect(
                try await eventually { try await h.store.ingestTarget(other)?.state == .ready })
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
        let pipeline = IngestPipeline(
            store: h.store, reader: PDFReader(.standard, calm: true, rest: .seconds(5)),
            drawings: SVGReader(.drawing, calm: true, rest: .seconds(5)),
            limit: .seconds(3), decodeBegins: { hold($0) })
        await #expect(throws: IngestError.timedOut(.seconds(3))) {
            _ = try await pipeline.clearAppearance(of: id)
        }
        // The first is still out, and gets no second beside it.
        await #expect(throws: IngestPipeline.stillOut) {
            _ = try await pipeline.vividSpot(of: id)
        }
        #expect(hold.begun(id) == 1)
        await h.finish()
    }

    /// What is said of `id` when a later try comes to nothing, as the worker takes it, while other
    /// items are made ready before each.
    private func afterLaterTries(
        _ h: Harness, _ id: ItemID, _ error: any Error, times: Int, runs: Int = 0,
        others: Int = 0, hasTime: Bool = false
    ) async throws -> String? {
        try await h.store.enqueue([IngestPipeline.spec(.small, id)])
        let row = try #require(
            try await h.store.claimJobs(prefix: "ingest.", limit: 1).first { $0.itemID == id })
        let job = JobRecord(
            id: row.id, kind: row.kind, itemID: id,
            payload: #"{"force":false,"once":true,"later":true,"runs":\#(runs)}"#, attempts: 1,
            priority: IngestPipeline.Step.later)
        try await h.store.failJob(row.id, error: LibraryStore.waiting + "\(error)")
        let worker = worker(
            h.store, Hold(only: []), limit: .seconds(60), pauses: [.seconds(600)],
            hasTime: { hasTime })
        try await worker.start()
        for n in 0..<times {
            if n < others {
                let other = try await picture(h, "other\(n).png", n + 1)
                try await worker.enqueue([other])
                #expect(await worker.waitUntilIdle())
            }
            await worker.handleFailure(job, error, turn: 0)
        }
        await worker.stop()
        return try await rows(h, id).first
    }

    /// A great many had no time at once. The first that passes lets all others follow, one after another;
    /// what a person adds meanwhile goes before them.
    @Test func oneThatPassesLetsAllTheOthersFollow() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        for n in 0..<80 { ids.append(try await picture(h, "\(n).png", n)) }
        try await h.store.enqueue(ids.map { IngestPipeline.spec(.small, $0) })
        for id in ids { try await h.store.setIngestState(id, .failed) }
        let waits = LibraryStore.waiting + "decoding took longer than 60.0 seconds"
        try await h.store.pool.write { db in
            try db.execute(
                sql: "UPDATE jobs SET state = 'failed', attempts = 3, last_error = ?",
                arguments: [waits])
        }
        // After one that had no time none would be tried for ten minutes.
        let begun = Mutex<[ItemID]>([])
        var configuration = IngestConfiguration(
            retryDelays: [0.01], errorWait: .milliseconds(20), pauseReason: { nil })
        configuration.laterPauses = [.milliseconds(20), .seconds(600)]
        configuration.laterGap = .milliseconds(1)
        configuration.hasTime = { false }
        let (waiting, half) = (Set(ids), ids[40])
        configuration.decodeBegins = { id in
            begun.withLock { if !$0.contains(id) { $0.append(id) } }
            // Half way they stop until somebody else's has begun, a minute at most.
            var left = 60_000
            while id == half, left > 0, begun.withLock({ waiting.isSuperset(of: $0) }) {
                usleep(1000)
                left -= 1
            }
        }
        let worker = IngestWorker(store: h.store, configuration: configuration)
        try await worker.start()
        #expect(try await eventually { begun.withLock { $0.contains(half) } })
        let new = try await picture(h, "new.png", 85)
        try await worker.enqueue([new], by: .person)
        #expect(
            try await eventually {
                try await h.store.pool.read { db in
                    try Int.fetchOne(
                        db, sql: "SELECT count(*) FROM items WHERE ingest_state <> 'ready'")
                } == 0
            })
        #expect(begun.withLock { $0.firstIndex(of: new) } == 40)
        // The newest first, and none before the one before it had its time.
        #expect(begun.withLock { $0.filter { $0 != new } } == ids.reversed())
        await worker.stop()
        await h.finish()
    }

    /// Small pictures pass on a busy Mac where a heavy one does not. That is no word on the heavy one: it
    /// is still told as to come, and tried again.
    @Test func thatOthersPassedIsNotHeldAgainstOne() async throws {
        let h = try Harness()
        let id = try await picture(h, "heavy.png")
        let said = try await afterLaterTries(
            h, id, IngestError.timedOut(.seconds(240)), times: 6, runs: 2, others: 6)
        #expect(said?.hasPrefix("failed failed passing: not now: ") == true, "\(said ?? "")")
        #expect(try await h.store.ingestTarget(id)?.state == .pending)
        await h.finish()
    }

    /// Three runs in which the Mac had time and it had not say nothing for good of a picture whose
    /// decodes came to their end, only too late.
    @Test func oneThatOnlyComesTooLateIsNeverGivenUpOnForGood() async throws {
        let h = try Harness()
        let id = try await picture(h, "slow.png")
        let said = try await afterLaterTries(
            h, id, IngestError.timedOut(.seconds(240)), times: 4, runs: 2, hasTime: true)
        #expect(said?.hasPrefix("failed failed passing: left alone: ") == true, "\(said ?? "")")
        #expect(try await h.store.nextParked(tried: [], over: []) != nil)
        await h.finish()
    }

    /// A file that comes to nothing by itself each time ends, also in a library nothing is added to and
    /// on a Mac that never has time.
    @Test func oneThatFailsByItselfEnds() async throws {
        let h = try Harness()
        for (runs, end) in [(0, "passing: left alone: "), (2, "unreadable: ")] {
            let id = try await picture(h, "odd\(runs).png", runs)
            let said = try await afterLaterTries(
                h, id, IngestError.encodeFailed("jpg encoding failed"), times: 3, runs: runs)
            #expect(said?.hasPrefix("failed failed " + end) == true, "\(said ?? "")")
        }
        await h.finish()
    }

    /// A full disk is nobody's fault, in no run and after any number of tries: there will be room again.
    @Test func aFullDiskIsNeverHeldAgainstAPicture() async throws {
        let h = try Harness()
        let errors: [any Error] = [
            POSIXError(.ENOSPC), POSIXError(.EDQUOT), CocoaError(.fileWriteOutOfSpace),
            CocoaError(
                .fileWriteUnknown, userInfo: [NSUnderlyingErrorKey: POSIXError(.ENOSPC)]),
            DatabaseError(resultCode: .SQLITE_FULL),
        ]
        for (n, error) in errors.enumerated() {
            let id = try await picture(h, "\(n).png", n)
            let said = try await afterLaterTries(h, id, error, times: 30, runs: 2, hasTime: true)
            #expect(said?.hasPrefix("failed failed passing: not now: ") == true, "\(said ?? "")")
            #expect(try await h.store.ingestTarget(id)?.state == .pending)
            #expect(try await h.store.isParked(id))
        }
        await h.finish()
    }

    /// From here on nothing can be written to the rows of the jobs while `isFull` says so, as SQLite
    /// answers it.
    private func fill(_ store: LibraryStore, while isFull: Spared) async throws {
        try await store.pool.write { db in
            db.add(
                function: DatabaseFunction("room", argumentCount: 0) { _ in
                    if isFull.now { throw DatabaseError(resultCode: .SQLITE_FULL) }
                    return nil
                })
            for change in ["INSERT", "UPDATE", "DELETE"] {
                try db.execute(
                    sql: """
                        CREATE TEMP TRIGGER full_\(change) BEFORE \(change) ON main.jobs
                        BEGIN SELECT room(); END
                        """)
            }
        }
    }

    /// With the disk full, that a try came to nothing cannot be written either. The picture is made as
    /// soon as there is room, without a new start.
    @Test func whatHadNoRoomGoesOnOnceThereIs() async throws {
        let h = try Harness()
        let isFull = Spared()
        try await fill(h.store, while: isFull)
        let id = try await picture(h, "a.png")
        let begun = Spared()
        var configuration = IngestConfiguration(
            retryDelays: [0.01], errorWait: .milliseconds(20), pausedPoll: .milliseconds(20),
            reconcileInterval: .milliseconds(200))
        configuration.decodeBegins = { _ in
            guard !begun.now else { return }
            begun.set(true)
            isFull.set(true)
        }
        let worker = IngestWorker(store: h.store, configuration: configuration)
        try await worker.start()
        #expect(try await eventually { begun.now })
        // Long enough for its step to end, and for some tries to say so.
        try await Task.sleep(for: .milliseconds(500))
        isFull.set(false)
        #expect(try await eventually { try await !h.store.hasJobsLeft(prefix: "ingest.") })
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        await worker.stop()
        await h.finish()
    }

    /// Squurl is closed while the disk is full, again and again. It did not end because of the picture.
    @Test func quittingWithAFullDiskIsNotHeldAgainstAPicture() async throws {
        let h = try Harness()
        let isFull = Spared()
        try await fill(h.store, while: isFull)
        let id = try await picture(h, "a.png")
        for _ in 0..<5 {
            isFull.set(false)
            let begun = Spared()
            var configuration = IngestConfiguration(
                retryDelays: [0.01], errorWait: .milliseconds(20), pausedPoll: .milliseconds(20),
                reconcileInterval: .milliseconds(200))
            configuration.decodeBegins = { _ in
                isFull.set(true)
                begun.set(true)
            }
            let worker = IngestWorker(store: h.store, configuration: configuration)
            try await worker.start()
            #expect(try await eventually { begun.now })
            await worker.stop()
            #expect(try await h.store.hasJobsLeft(prefix: "ingest."))
        }
        isFull.set(false)
        let worker = IngestWorker(store: h.store)
        try await worker.start()
        #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        await worker.stop()
        await h.finish()
    }

    /// What was given up on for good before its ends were counted has one try more, and a second only
    /// when that one did not end Squurl.
    @Test(arguments: [false, true])
    func whatWasGivenUpOnBeforeHasOneMoreTry(endsSquurl: Bool) async throws {
        let h = try Harness()
        let id = try await picture(h, "a.png")
        try await h.store.enqueue([IngestPipeline.spec(.small, id)])
        try await h.store.setIngestState(id, .failed)
        try await h.store.pool.write { db in
            try db.execute(
                sql: "UPDATE jobs SET state = 'failed', last_error = 'stopped while running'")
        }
        let tries = Mutex(0)
        /// A start of Squurl. One that is ended leaves its rows as they are.
        func start() async throws {
            _ = try await h.store.recoverRunningJobs(prefix: "ingest.", maxAttempts: 3)
            while let step = try await h.store.nextParked(tried: [], over: []) {
                #expect(try await h.store.tryLater(step, priority: IngestPipeline.Step.later))
                let jobs = try await h.store.claimJobs(prefix: "ingest.", limit: 1)
                let job = try #require(jobs.first)
                tries.withLock { $0 += 1 }
                if endsSquurl { return }
                try await h.store.finishJob(job.id)
            }
        }
        for _ in 0..<4 { try await start() }
        #expect(tries.withLock { $0 } == 1)
        let left = try await h.store.jobCounts(prefix: "ingest.")
        #expect(left == JobCounts(failed: endsSquurl ? 1 : 0))
        await h.finish()
    }

    /// What was given up on for good is tried once more in each run when the person opens it. One that
    /// ends Squurl at that is not tried again by itself.
    @Test func whatIsOpenedIsTriedOnceMoreInEachRun() async throws {
        let h = try Harness()
        let id = try await picture(h, "a.png")
        try await h.store.enqueue([IngestPipeline.spec(.small, id)])
        try await h.store.setIngestState(id, .failed)
        try await h.store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE jobs SET state = 'failed', last_error = 'stopped while running',
                        payload = json_set(payload, '$.stops', 3)
                    """)
        }
        /// The kinds of the steps that are tried, each of which ends Squurl.
        func tried() async throws -> [String] {
            let jobs = try await h.store.claimJobs(prefix: "ingest.", limit: 5)
            _ = try await h.store.recoverRunningJobs(prefix: "ingest.", maxAttempts: 3)
            return jobs.map(\.kind)
        }
        #expect(try await tried().isEmpty)
        try await h.worker.makeOnceMore(id)
        try await h.worker.makeOnceMore(id)
        #expect(try await tried() == ["ingest.probe"])
        #expect(try await tried().isEmpty)
        try await h.worker.makeOnceMore(id)
        #expect(try await tried().isEmpty)
        // Squurl is opened again, and the file is one that can be shown.
        let next = IngestWorker(store: h.store)
        try await next.start()
        try await next.makeOnceMore(id)
        #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        await next.stop()
        await h.finish()
    }

    /// A picture that was at work when Squurl was ended has all its tries again at its next step. One
    /// that was given up on before has one for all its steps.
    @Test func howOftenItWasEndedIsEachStepsOwn() async throws {
        let h = try Harness()
        for (once, left) in [(nil, 2), (true, 0)] as [(Bool?, Int)] {
            let id = try await picture(h, "\(left).png", left)
            var payload = IngestPipeline.Payload(once: once, stops: 2)
            payload.media = "image"
            try await h.store.enqueue([IngestPipeline.spec(.small, id, payload: payload)])
            var ends = 0
            while try await !h.store.claimJobs(prefix: "ingest.", limit: 1).isEmpty {
                ends += 1
                _ = try await h.store.recoverRunningJobs(prefix: "ingest.", maxAttempts: 3)
            }
            #expect(ends == left + 1)
        }
        await h.finish()
    }

    /// What a preview is written with says that the disk is full, and leaves nothing half done.
    @Test func aPreviewThatHadNoRoomSaysSo() throws {
        let scratch = try Scratch()
        // Nothing is written where no library lies.
        try FileManager.default.createDirectory(
            at: scratch.libraryURL, withIntermediateDirectories: true)
        let layout = DerivedLayout(package: LibraryPackage(root: scratch.libraryURL))
        let id = ItemID.generate()
        #expect(throws: POSIXError(.ENOSPC)) {
            try DerivedEncoder.write(
                Fixtures.image(width: 90, height: 60), layout: layout, id: id, variant: .thumb256,
                quality: 0.7,
                put: { bytes, file in
                    try bytes.prefix(bytes.count / 2).write(to: file)
                    throw POSIXError(.ENOSPC)
                })
        }
        #expect(layout.existing(id, .thumb256) == nil)
        let left = try FileManager.default.contentsOfDirectory(atPath: layout.temporaryFolder.path)
        #expect(left.isEmpty)
    }

    /// What macOS itself says it has none of just now comes back, however long that takes.
    @Test func aDecoderThatIsNotToBeHadIsWaitedFor() async throws {
        let h = try Harness()
        let id = try await picture(h, "video.png")
        let said = try await afterLaterTries(
            h, id, IngestError.notNow("no decoder for the video"), times: 30, hasTime: true)
        #expect(said?.hasPrefix("failed failed passing: not now: ") == true, "\(said ?? "")")
        await h.finish()
    }

    /// What plays videos may have ended because of another that was looked at beside this one. Alone in
    /// its later try, it was this one: it does not end it again and again.
    @Test func aVideoThatEndsWhatPlaysItIsTriedOnceMoreAlone() async throws {
        let h = try Harness()
        let id = try await picture(h, "ends.png")
        let said = try await afterLaterTries(h, id, IngestError.playerEnded, times: 1)
        #expect(said?.hasPrefix("failed failed unreadable: ") == true, "\(said ?? "")")
        await h.finish()
    }

    /// On a Mac that has no time the looks wait for it, longer than any number of tries: no picture is
    /// passed over.
    @Test func olderPicturesWaitForTime() async throws {
        let h = try Harness()
        let id = try await RenewedPalettesTests.older(h, [RenewedPalettesTests.radio()])[0]
        let count = try await h.store.palette(of: id).count
        let hold = Hold()
        defer { hold.letGo() }
        let asked = Mutex(0)
        let worker = RenewedPalettesTests.worker(
            h.store,
            adjust: {
                $0.decodeLimit = .seconds(4)
                $0.laterPauses = [.milliseconds(5)]
                $0.hasTime = {
                    asked.withLock { $0 += 1 }
                    return false
                }
                $0.decodeBegins = { hold($0) }
            })
        try await worker.start()
        #expect(try await eventually { asked.withLock { $0 } > 10 })
        #expect(try await h.store.palettesRenewed().rule == 0)
        hold.letGo()
        try await RenewedPalettesTests.waitUntilDone(h.store)
        #expect(try await h.store.palette(of: id).count == count + 1)
        await worker.stop()
        await h.finish()
    }

    /// Whether there is time is asked for a tenth of a second, and is no long wait on any Mac.
    @Test func toAskForTimeTakesNone() async {
        let took = await ContinuousClock().measure { _ = await Decodes.macHasTime() }
        #expect(took >= .milliseconds(100) && took < .seconds(30))
    }

    /// Somebody waits for the link that brings a picture, so it is looked at before what is made in the
    /// background.
    @Test func thePictureOfALinkIsLookedAtFirst() async throws {
        let seen = Mutex<qos_class_t?>(nil)
        let decodes = Decodes(most: .seconds(60)) { seen.withLock { $0 = qos_class_self() } }
        let scratch = try Scratch()
        let file = try Fixtures.write(
            Fixtures.image(width: 90, height: 60), to: scratch.file("a.png"), type: .png)
        let bytes = try Data(contentsOf: file)
        let facts = try await IngestExecutor.$decodes.withValue(decodes) {
            try await MediaProbe.linkPicture(bytes, limit: .seconds(60))
        }
        #expect(facts != nil)
        #expect(seen.withLock { $0 } == QOS_CLASS_USER_INITIATED)
    }

    /// Given up on, a decode still goes on to its end. By then other content lies there and has its
    /// previews, or the library lies in another place: what comes too late changes nothing.
    @Test func whatComesTooLateLeavesNothingBehind() async throws {
        let scratch = try Scratch()
        let package = LibraryPackage(root: scratch.libraryURL)
        // A library is where its `library.json` is; nothing is made where there is none.
        try FileManager.default.createDirectory(
            at: package.root, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: package.root.appending(path: "library.json"))
        let layout = DerivedLayout(package: package)
        let id = ItemID.generate()
        let (old, new) = (
            Fixtures.image(width: 300, height: 200), Fixtures.image(width: 90, height: 60)
        )
        let (isUp, begun, ended) = (Spared(), Spared(), Spared())
        func late() async throws {
            for flag in [begun, ended] { flag.set(false) }
            isUp.set(true)
            let decode = Task {
                try await IngestExecutor.run(limit: .seconds(300)) { awaited in
                    defer { ended.set(true) }
                    // Decoded, and then without a processor.
                    begun.set(true)
                    while isUp.now { usleep(1000) }
                    _ = try DerivedEncoder.write(
                        old, layout: layout, id: id, variant: .thumb256, quality: 0.7,
                        awaited: awaited)
                }
            }
            #expect(try await eventually { begun.now })
            decode.cancel()
            await #expect(throws: CancellationError.self) { try await decode.value }
        }
        try await late()
        _ = try DerivedEncoder.write(
            new, layout: layout, id: id, variant: .thumb256, quality: 0.7)
        let file = try #require(layout.existing(id, .thumb256))
        let before = try Data(contentsOf: file)
        isUp.set(false)
        #expect(try await eventually { ended.now })
        #expect(try Data(contentsOf: file) == before)

        try await late()
        try FileManager.default.moveItem(
            at: scratch.libraryURL, to: scratch.file("Moved.squurllibrary"))
        isUp.set(false)
        #expect(try await eventually { ended.now })
        #expect(!FileManager.default.fileExists(atPath: scratch.libraryURL.path))
    }

    /// The looks through older pictures: one whose preview never comes back is passed over once others
    /// had time and it had not, and the older ones have theirs.
    @Test func oneOlderPictureDoesNotHoldUpAllTheOthers() async throws {
        let h = try Harness()
        let ids = try await RenewedPalettesTests.older(
            h, [RenewedPalettesTests.radio(), RenewedPalettesTests.radio(0x2B_6C_E0)])
        let count = try await h.store.palette(of: ids[0]).count
        // The newest first, so this one is in the way.
        let hold = Hold(only: [ids[1]])
        defer { hold.letGo() }
        let worker = RenewedPalettesTests.worker(
            h.store,
            adjust: {
                // Time enough for the other one, on any Mac.
                $0.decodeLimit = .seconds(4)
                $0.laterPauses = [.milliseconds(20)]
                $0.hasTime = { true }
                $0.decodeBegins = { hold($0) }
            })
        try await worker.start()
        try await RenewedPalettesTests.waitUntilDone(h.store)
        #expect(try await h.store.palette(of: ids[0]).count == count + 1)
        #expect(hold.begun(ids[1]) == 1)
        await worker.stop()
        await h.finish()
    }

    /// A picture that ends Squurl itself, long after it was given up on for now: Squurl ends with it at
    /// three starts, and not at each.
    @Test func onePictureEndsSquurlThreeTimesAtMost() async throws {
        let h = try Harness()
        let id = try await picture(h, "ends.png")
        try await h.store.enqueue([IngestPipeline.spec(.probe, id)])
        var store = h.store
        var ends = 0
        for run in 1...7 {
            let hold = Hold(only: [id])
            let worker = worker(
                store, hold, limit: .milliseconds(500), pauses: [.milliseconds(20), .seconds(600)])
            try await worker.start()
            let isKnown = try await eventually {
                let said = try await rows(h, id, in: store).first
                return hold.begun(id) > 0 || said?.contains("stopped while running") == true
            }
            #expect(isKnown, "run \(run)")
            let isBegun = hold.begun(id) > 0
            if isBegun {
                ends += 1
                #expect(
                    try await eventually {
                        try await rows(h, id, in: store).first?.contains(
                            "failed passing: not now: ") == true
                    })
            }
            // What the disk holds in the moment Squurl is gone.
            let copy = h.scratch.file("\(run).squurllibrary")
            try FileManager.default.copyItem(at: store.package.root, to: copy)
            let database = LibraryPackage(root: copy).databaseURL
            for end in ["", "-wal", "-shm"] {
                try? FileManager.default.removeItem(atPath: database.path + end)
            }
            try await store.pool.writeWithoutTransaction { db in
                try db.execute(sql: "VACUUM INTO ?", arguments: [database.path])
            }
            hold.letGo()
            await worker.stop()
            try? await store.close()
            store = try LibraryStore.open(at: copy)
            if !isBegun { break }
        }
        #expect(ends == 3)
        #expect(try await rows(h, id, in: store) == ["failed failed stopped while running"])
        try? await store.close()
    }

    /// Quitting while a decode is out is no such end, however often: the picture is not to blame.
    @Test func quittingWhileADecodeIsOutIsNotHeldAgainstIt() async throws {
        let h = try Harness()
        let id = try await picture(h, "a.png")
        try await h.store.enqueue([IngestPipeline.spec(.probe, id)])
        for run in 1...4 {
            let hold = Hold(only: [id])
            let worker = worker(
                h.store, hold, limit: .milliseconds(500),
                pauses: [.milliseconds(20), .seconds(600)])
            try await worker.start()
            #expect(try await eventually { hold.begun(id) > 0 }, "run \(run)")
            #expect(
                try await eventually {
                    try await rows(h, id).first?.contains("failed passing: not now: ") == true
                }, "run \(run)")
            await worker.stop()
            hold.letGo()
        }
        let worker = worker(h.store, Hold(only: []), limit: .seconds(60))
        try await worker.start()
        #expect(try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        await worker.stop()
        await h.finish()
    }

    /// An add that is taken back and brought again while its picture waits for time: the step that
    /// waited went with the item, and nothing else would ever make it.
    @Test func whatWasBroughtBackWhileItWaitedHasItsPictureToo() async throws {
        let h = try Harness()
        let hold = Hold()
        defer { hold.letGo() }
        let id = try await picture(h, "a.png")
        let first = worker(h.store, hold, pauses: [.seconds(600)])
        try await first.enqueue([id])
        try await first.start()
        #expect(
            try await eventually { try await rows(h, id).first?.contains("passing") == true })
        await first.stop()
        let add = try #require(try await h.store.activity().first { $0.kind == "items.add" })
        let undo = try #require(try await h.store.undo(add.id))
        try await h.store.undo(undo)
        hold.letGo()
        try await h.worker.start()
        #expect(
            try await eventually { try await h.store.ingestTarget(id)?.state == .ready })
        await h.finish()
    }

    /// One item's step may be between two decodes while another's begins. Its next decode is known of
    /// all the same, or one that never comes back would get another thread at each try.
    @Test func whatIsAtWorkIsKnownOfWhenAnotherItemIsTakenUp() async throws {
        func target(_ id: ItemID) -> IngestTarget {
            IngestTarget(
                id: id, kind: .image, originalURL: nil, originalPath: "originals/\(id.rawValue)",
                fileExtension: "png", state: .pending, isGivenUpOn: false, turn: 0, isShown: false)
        }
        let (a, b) = (target(.generate()), target(.generate()))
        let hold = Hold()
        defer { hold.letGo() }
        let book = DecodeBook(most: .seconds(60)) { hold($0) }
        let decodes = book.of(a.id, a)
        _ = book.of(b.id, b)
        Thread.detachNewThread { decodes.doing {} }
        #expect(try await eventually { hold.begun(a.id) == 1 })
        #expect(book.of(a.id, a).isOut)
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
        let reset = AVError(_nsError: NSError(domain: AVFoundationErrorDomain, code: -11819))
        #expect(MediaProbe.failure(reset) == .playerEnded)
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
            _ = tries.failed(a, isStrike: false)
            pauses.append(tries.pause)
        }
        #expect(pauses == [1, 1, 5, 15, 15].map { .seconds($0) })
        tries.made(b, isLater: true)
        #expect(tries.pause == .milliseconds(1))
        _ = tries.failed(a, isStrike: false)
        #expect(tries.pause == .seconds(1))
    }

    @Test func onlyStrikesAreHeldAgainstOne() {
        var tries = tries()
        for _ in 0..<200 {
            let isOver = tries.failed(a, isStrike: false)
            #expect(!isOver)
        }
        #expect(tries.order == [a] && tries.over.isEmpty)
        for round in 1...3 {
            let isOver = tries.failed(a, isStrike: true)
            #expect(isOver == (round == 3))
        }
        #expect(tries.order.isEmpty && tries.over == [a])
        // It was saved anew.
        tries.begins(a)
        #expect(tries.over.isEmpty)
    }

    @Test func theOneThatWaitedLongestIsNext() {
        var tries = tries()
        for id in [a, b, a] { _ = tries.failed(id, isStrike: false) }
        #expect(tries.order == [b, a])
    }
}
