import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// How the worker behaves. Defaults suit the app; tests shrink the delays.
public struct IngestConfiguration: Sendable {
    /// Jobs in flight at once.
    public var concurrency: Int
    /// A job that fails this many times (transient errors) is parked as failed.
    public var maxAttempts: Int
    /// Wait before retry n (1-based); the last entry repeats.
    public var retryDelays: [TimeInterval]
    /// How long what had no time at any of these tries waits for one more, first and then each time it
    /// still has none; the last entry repeats. And the pause between two that have.
    public var laterPauses: [Duration] = [.seconds(60), .seconds(300), .seconds(900)]
    public var laterGap: Duration = .milliseconds(250)
    /// How long after a look for jobs that failed the worker looks again.
    public var errorWait: Duration
    /// How often a paused worker with a job held back re-checks the conditions. macOS says when
    /// they change (`MachineWatch`); this is for a change it did not tell.
    public var pausedPoll: Duration
    /// How long after a write to the library the worker looks for items left without jobs.
    public var reconcileInterval: Duration
    /// The longest one decode may take before it is abandoned and tried again. One that had a
    /// processor for all of it is not (`Decodes`).
    public var decodeLimit: Duration
    /// Whether there is time on this Mac now, asked where something had none. Tests, which hold back
    /// what they try, say it themselves.
    package var hasTime: @Sendable () async -> Bool = Decodes.macHasTime
    /// Called before each decode for an item, on its thread. Tests hold it back there.
    package var decodeBegins: (@Sendable (ItemID) -> Void)?
    /// Writes the previews. Tests hold it back.
    package var heic = HEICEncoder.standard
    /// The longest an add waits for the image header probe (`measure`). Past it the item is
    /// added unsized and the worker sizes it, so a slow or loaded machine only delays the size.
    public var headerProbeLimit: Duration
    /// Reads the PDFs, in a process of its own.
    public var pdfs = PDFTool.standard
    /// Draws the SVGs, in another, and the longest it may take for one.
    public var drawings = PDFTool.drawing
    public var drawingLimit: Duration = .seconds(10)
    /// Hears what a person never does, such as a helper that did not start.
    public var log: @Sendable (String) -> Void = { _ in }
    /// Non-nil pauses all work. The default watches thermal state and Low Power Mode.
    public var pauseReason: @Sendable () -> IngestPauseReason?
    /// PDFs that were in the library before their pages were read are read only while this is so
    /// (the app says no while a person is working in it), the first `backlogStart` after the
    /// library was opened and each `backlogPause` after the one before. While it is not, it is
    /// asked again after `backlogPoll`.
    public var isQuiet: @Sendable () -> Bool = { true }
    /// Whether other work that waits for quiet goes first: PDFs and palettes of an earlier version wait
    /// for that too. Nothing else does.
    public var othersFirst: @Sendable () -> Bool = { false }
    var isTimeForOlder: Bool { isQuiet() && !othersFirst() }
    public var backlogStart: Duration = .seconds(60)
    public var backlogPause: Duration = .seconds(2)
    public var backlogPoll: Duration = .seconds(15)
    /// How long after the library was opened the pictures an earlier version looked at get the tiles
    /// this one gives them (`tileOlderPictures`): once the first window has drawn.
    public var tilesStart: Duration = .seconds(3)

    public init(
        concurrency: Int = max(2, min(4, ProcessInfo.processInfo.activeProcessorCount / 2)),
        maxAttempts: Int = 3, retryDelays: [TimeInterval] = [2, 10, 60],
        errorWait: Duration = .seconds(5), pausedPoll: Duration = .seconds(300),
        reconcileInterval: Duration = .seconds(5), decodeLimit: Duration = .seconds(60),
        headerProbeLimit: Duration = .seconds(2),
        pauseReason: @escaping @Sendable () -> IngestPauseReason? = IngestConfiguration
            .systemPauseReason
    ) {
        self.concurrency = max(1, concurrency)
        self.maxAttempts = max(1, maxAttempts)
        self.retryDelays = retryDelays.isEmpty ? [0] : retryDelays
        self.errorWait = errorWait
        self.pausedPoll = pausedPoll
        self.reconcileInterval = reconcileInterval
        self.decodeLimit = decodeLimit
        self.headerProbeLimit = headerProbeLimit
        self.pauseReason = pauseReason
    }

    /// Serious or critical thermal state, or Low Power Mode.
    @Sendable public static func systemPauseReason() -> IngestPauseReason? {
        let info = ProcessInfo.processInfo
        switch info.thermalState {
        case .serious, .critical: return .thermalPressure
        default: break
        }
        return info.isLowPowerModeEnabled ? .lowPower : nil
    }
}

/// Drains the persistent `ingest.*` jobs. It never sits in the add path: adding an item only
/// writes the item and its first job, and the worker catches up at utility priority, pausing
/// under thermal pressure or Low Power Mode. State lives in the `jobs` table, so a relaunch
/// carries on where the last session stopped.
///
/// With nothing to do it does nothing: no timer runs. Work can only come from a write to the
/// library, which one process alone may open, so every write is followed by one look for what was
/// left without a job, and nothing else needs to ask.
public actor IngestWorker {
    private let store: LibraryStore
    let configuration: IngestConfiguration
    private let pipeline: IngestPipeline
    private let hub = IngestEventHub()
    /// Woken whenever there may be a job to claim, or the machine's conditions changed.
    private let gate = Wakeup()
    /// Woken by every write to the library.
    private let written = Wakeup()
    /// Woken whenever a job ends or is queued, for `waitUntilIdle`.
    private let progress = Wakeup()
    /// Woken when a step is given up on for now.
    private let parked = Wakeup()
    private var later: LaterTries
    private let conditions: MachineWatch
    private var tasks: [Task<Void, Never>] = []
    /// Bumped by every `start()` and `stop()`, so one that suspended can tell it was overtaken.
    private var generation = 0
    private var starting = false
    private var stopping: Task<Void, Never>?
    private var pause: IngestPauseReason?
    /// PDFs and SVGs that were tried again in this run because the person opened them.
    private var triedAgain: Set<ItemID> = []
    /// PDFs a program asked for (`readPDFNext`), the first one first.
    private var asked: [ItemID] = []
    /// What the person has open (`look`).
    private var looked: ItemID?

    public init(store: LibraryStore, configuration: IngestConfiguration = IngestConfiguration()) {
        self.store = store
        self.configuration = configuration
        self.later = LaterTries(
            pauses: configuration.laterPauses, gap: configuration.laterGap)
        self.pipeline = IngestPipeline(
            store: store,
            reader: PDFReader(
                configuration.pdfs, calm: true, rest: .seconds(5), log: configuration.log),
            drawings: SVGReader(
                configuration.drawings, calm: true, rest: .seconds(5), log: configuration.log),
            drawingLimit: configuration.drawingLimit, limit: configuration.decodeLimit,
            decodeBegins: configuration.decodeBegins, heic: configuration.heic,
            isQuiet: { configuration.isTimeForOlder })
        self.conditions = MachineWatch(gate)
        store.onWrite { [written] in written.wake() }
    }

    public var isRunning: Bool { !tasks.isEmpty }

    /// Reads an image's size and its maker from its header at add time, within `headerProbeLimit`, so
    /// an add can lay the item out before the worker has looked at it.
    public nonisolated var measure: MediaMeasure {
        let limit = configuration.headerProbeLimit
        // Somebody waits for the add.
        return { url in
            guard
                let size = await MediaProbe.imageHeaderSize(
                    url, limit: limit, qos: .userInitiated)
            else { return nil }
            return MediaHeader(
                width: size.width, height: size.height,
                author: await SaidMaker.read(url, limit: limit))
        }
    }

    /// The same for what a move brings, which a person watches come in: ahead of the previews that are
    /// made of what came before, and of videos and PDFs too, so that nothing in the grid takes
    /// another shape once it is there. PDFs are read one at a time by a helper of their own, so those
    /// of a group have `pdfsAhead` together; the rest get their size as they are read. The makers are
    /// asked for with `makers`: a collection somebody sent says itself who made what is in it.
    public nonisolated func measureAhead(makers: Bool) -> MediaMeasure {
        let limit = configuration.headerProbeLimit
        let reader = pipeline.reader
        let budget = TimeBudget(Self.pdfsAhead)
        return { url in
            if let size = await MediaProbe.imageHeaderSize(
                url, limit: limit, qos: .userInitiated)
            {
                return MediaHeader(
                    width: size.width, height: size.height,
                    author: makers ? await SaidMaker.read(url, limit: limit) : nil)
            }
            guard MediaProbe.mayBePDF(url) else {
                return await MediaProbe.videoSize(url, limit: limit).map {
                    MediaHeader(width: $0.width, height: $0.height)
                }
            }
            let left = min(limit, budget.left)
            guard left > .zero else { return nil }
            let from = ContinuousClock.now
            let facts = try? await reader.facts(of: url, limit: left)
            budget.spend(.now - from)
            guard case .ready(_, let sizes) = facts, let page = sizes.first else { return nil }
            return MediaHeader(
                width: Int(page.width.rounded()), height: Int(page.height.rounded()))
        }
    }
    static let pdfsAhead = Duration.seconds(1)

    /// Time that several things share.
    private final class TimeBudget: Sendable {
        private let rest: Mutex<Duration>
        init(_ all: Duration) { rest = Mutex(all) }
        var left: Duration { rest.withLock { $0 } }
        func spend(_ time: Duration) { rest.withLock { $0 -= time } }
    }

    /// What the bytes of a picture sent with a link are. A busy Mac may take its time: a link whose
    /// picture was given up on goes without it.
    public nonisolated func linkPicture(_ bytes: Data) async -> NewLinkPicture {
        let limit = max(configuration.headerProbeLimit, .seconds(15))
        do {
            let facts = try await MediaProbe.linkPicture(bytes, limit: limit)
            return facts.map { .picture(bytes, $0) } ?? .unreadable
        } catch {
            return .failed
        }
    }

    /// Loops alive (workers plus the reconciler). For tests.
    var taskCount: Int { tasks.count }

    // MARK: Adding

    /// The pictures of a move that a large window shows without scrolling.
    static let firstScreenful = 48

    /// Who adds something and waits to see it. Everything else, such as what an undo brings back, waits
    /// its turn.
    public enum Asker: Sendable {
        case person
        /// An agent, the command line, a watched folder.
        case program
    }
    /// How much of it goes first. Programs have a share of their own: one that adds thousands neither
    /// takes the Mac from its owner nor the place of what the owner adds meanwhile.
    private var persons = Share(most: firstScreenful)
    private var programs = Share(most: 12)

    /// Adds a file through the store and queues its ingest jobs. The item exists as soon as
    /// the store returns; thumbnails follow. A duplicate queues nothing.
    public func add(
        file: URL, options: AddItemOptions = AddItemOptions(), context: MutationContext? = nil
    ) async throws -> AddItemResult {
        let result = try await store.addItem(
            fromFile: file, options: options, measure: measure, context: context)
        if case .added(let id) = result { try await enqueue([id]) }
        return result
    }

    /// Queues ingest for items already in the library (the first step of the chain).
    /// `behind`: the group of a move that brought them, which waits for those before it. `after`: how
    /// many the groups before it brought. A group can be smaller than a screenful. `by`: who added
    /// them one by one and waits for them.
    public func enqueue(
        _ ids: [ItemID], behind: Int? = nil, after: Int = 0, by asker: Asker? = nil
    ) async throws {
        let first: Set<ItemID> =
            switch (behind, asker) {
            case (_?, _): Set(ids.prefix(max(0, Self.firstScreenful - after)))
            // The last is the newest, at the top of the grid.
            case (nil, .person?): Set(ids.suffix(persons.take(ids.count)))
            case (nil, .program?): Set(ids.suffix(programs.take(ids.count)))
            case (nil, nil): []
            }
        // The last queued goes first among equals, and a move brings the newest first.
        let ids = behind == nil ? ids : ids.reversed()
        try await store.enqueue(
            ids.map { id in
                var payload = IngestPipeline.Payload(behind: behind)
                if first.contains(id) {
                    payload.isFirst = true
                    if behind == nil, asker == .program { payload.isProgram = true }
                }
                return IngestPipeline.spec(.probe, id, payload: payload)
            })
        gate.wake()
        progress.wake()
    }

    /// Reads a PDF whose pages the person asked for, before anything else that waits: one saved
    /// before pages were read, or one that was set aside and is tried again. One that was given up on
    /// for a passing reason is tried once more in each run.
    public func readPDF(_ id: ItemID) async throws {
        if try await store.tryNext(id) { return gate.wake() }
        // One that was just added has its turn already.
        guard let target = try await store.ingestTarget(id),
            target.state != .pending || target.isGivenUpOn
        else { return }
        if try await store.isParked(id), !triedAgain.insert(id).inserted { return }
        try await readNext(id)
    }

    /// What was given up on, tried once more in each run when the person opens the PDF: whether it is
    /// one at all, its first picture, or the words of its pages or of one of them. Another version of
    /// Squurl or macOS may do better, and nobody else can take such a verdict back. One that still
    /// waits is the next.
    public func readPDFOnceMore(_ id: ItemID, _ known: PDFPages) async throws {
        if try await store.tryNext(id) { return gate.wake() }
        let unread = known.state == .unreadable
        let failed = try await store.ingestTarget(id)?.isGivenUpOn == true
        guard known.mayOpen, !triedAgain.contains(id) else { return }
        let parked = try await store.isParked(id)
        let passedOver = try await !store.unreadPages(id).isEmpty && known.textDone
        guard unread || failed || parked || known.gaveUpOnWords || passedOver,
            triedAgain.insert(id).inserted
        else { return }
        if unread || failed || parked { return try await readNext(id) }
        try await store.resumePageTexts(id)
        try await tryNow(IngestPipeline.spec(.pages, id, payload: .init(once: true)))
    }

    private func readNext(_ id: ItemID) async throws {
        try await tryNow(pagesSpec(id, .init(once: true)))
    }

    /// An SVG, a picture or a video that was given up on is tried once more in each run when the person
    /// opens it, as a PDF is, and an SVG that still waits is the next.
    public func makeOnceMore(_ id: ItemID) async throws {
        if try await store.tryNext(id) { return gate.wake() }
        guard let target = try await store.ingestTarget(id), target.isGivenUpOn,
            let url = target.originalURL, triedAgain.insert(id).inserted
        else { return }
        if MediaProbe.isNamedSVG(url) {
            return try await tryNow(
                IngestPipeline.spec(
                    .drawing, id, payload: .init(force: true, again: true, once: true)))
        }
        // Perhaps it was given up on because it ends Squurl. It has no helper that would end in its place,
        // so doing that once more is its last.
        try await tryNow(
            IngestPipeline.spec(
                .probe, id,
                payload: .init(
                    force: true, once: true, isFirst: true, stops: configuration.maxAttempts - 1)))
    }

    /// Queues what the person who opened it waits for, before all others.
    private func tryNow(_ spec: JobSpec) async throws {
        var spec = spec
        spec.priority = max(40, spec.priority)
        try await store.enqueue([spec], replacingQueued: true)
        gate.wake()
        progress.wake()
    }

    /// The person has opened this one, and what is still to be made of it is made next, by the workers
    /// for what somebody waits for: the others go on with theirs, however long somebody leafs through a
    /// library that is coming in. One at a time: the next one opened has its place, and it waits its own
    /// turn again. A PDF and an SVG have their own way (`readPDF`, `makeOnceMore`).
    public func look(at id: ItemID) {
        guard looked != id else { return }
        looked = id
        gate.wake()
    }

    /// Has a PDF a program asked for read before the others nothing is known of, no sooner and no
    /// faster than they would be: a program that asks for thousands keeps no Mac busy.
    public func readPDFNext(_ id: ItemID) {
        guard !asked.contains(id), asked.count < Self.askedMax else { return }
        asked.append(id)
        written.wake()
    }

    static let askedMax = 100

    /// A PDF without its first picture, or one tried again, whose reading was cut short who knows
    /// where, is taken from the start.
    private func pagesSpec(_ id: ItemID, _ payload: IngestPipeline.Payload) async throws -> JobSpec
    {
        let failed = try await store.ingestTarget(id)?.isGivenUpOn == true
        let known = try await store.pdfPages(id)?.pages != nil
        guard failed || known else { return IngestPipeline.spec(.pages, id, payload: payload) }
        return IngestPipeline.spec(.pdf, id, payload: .init(force: failed, once: payload.once))
    }

    /// Rebuilds derived files and colours for the given items from their originals.
    public func regenerate(_ ids: [ItemID]) async throws {
        try await store.enqueue(
            ids.map { IngestPipeline.spec(.probe, $0, payload: .init(force: true)) },
            replacingQueued: true)
        gate.wake()
    }

    /// Rebuilds everything in the library. Safe to call at any time; runs at utility priority.
    public func regenerateAll() async throws {
        var after: ItemID?
        while true {
            let page = try await store.itemIDsWithFiles(after: after, limit: 1000)
            guard let last = page.last else { break }
            try await regenerate(page)
            after = last
        }
    }

    /// Deletes every derived file of items deleted for good (emptied from the trash). Deletions
    /// that can still be undone keep them, as they keep the original.
    public nonisolated func removeDerived(_ ids: [ItemID]) {
        let layout = DerivedLayout(package: store.package)
        for id in ids { layout.remove(id) }
    }

    /// Queues failed jobs again.
    public func retryFailed() async throws {
        try await store.retryFailedJobs(prefix: SquurlIngest.jobPrefix)
        gate.wake()
    }

    // MARK: Progress

    /// Progress events from now on. Each call gets its own stream.
    public nonisolated func events() -> AsyncStream<IngestEvent> { hub.stream() }

    /// Calls `handler` with every event, synchronously, as the worker sends it. Unlike
    /// `events()` nothing is buffered or dropped, and once `stop()` returns every event of the
    /// jobs it waited for has been delivered. The handler must be quick and must not block.
    public nonisolated func observe(_ handler: @escaping @Sendable (IngestEvent) -> Void) {
        hub.observe(handler)
    }

    public func status() async throws -> IngestStatus {
        let counts = try await store.jobCounts(prefix: SquurlIngest.jobPrefix)
        return IngestStatus(
            queued: counts.queued, running: counts.running, failed: counts.failed, pause: pause)
    }

    /// Waits until nothing is queued or running (failed jobs do not count), for tests and for
    /// "import finished". False on timeout, which includes a pause that outlasts it.
    /// Sleeps between checks until a job ends (no polling); the one-second cap only covers
    /// jobs queued straight through the store.
    public func waitUntilIdle(timeout: Duration = .seconds(60)) async -> Bool {
        let deadline = ContinuousClock.now + timeout
        while !Task.isCancelled {
            let seen = progress.count
            if (try? await store.hasJobsLeft(prefix: SquurlIngest.jobPrefix)) == false {
                return true
            }
            let remaining = deadline - ContinuousClock.now
            if remaining <= .zero { return false }
            await progress.wait(after: seen, atMost: min(remaining, .seconds(1)))
        }
        return false
    }

    // MARK: Lifecycle

    /// Starts the workers. Jobs left running by a previous session go back in the queue first.
    /// Safe to call concurrently with itself and with `stop()`: a start waits for a stop in
    /// progress (so recovery never re-queues a job still in flight), a second start is a no-op,
    /// and a stop that comes while a start is suspended wins.
    public func start() async throws {
        if let stopping { await stopping.value }
        guard tasks.isEmpty, !starting else { return }
        starting = true
        defer { starting = false }
        later = LaterTries(pauses: configuration.laterPauses, gap: configuration.laterGap)
        generation += 1
        let mine = generation
        let wasEnded = pipeline.layout.wasEnded
        try await store.recoverRunningJobs(
            prefix: SquurlIngest.jobPrefix, maxAttempts: configuration.maxAttempts,
            wasEnded: wasEnded)
        pipeline.layout.clearTemporaries()
        pipeline.layout.beginsWork()
        try await store.tryWaitingOnce()
        let seen = written.count
        try await reconcile()
        guard generation == mine, stopping == nil else { return }
        for _ in 0..<configuration.concurrency {
            tasks.append(Task(priority: .utility) { [self] in await workLoop(drawings: false) })
            // At rest but for what somebody waits for. They fetch their own jobs too: behind the
            // others these would wait for a busy Mac as those do.
            tasks.append(
                Task(priority: .userInitiated) { [self] in
                    await IngestExecutor.$isWatched.withValue(true) {
                        await workLoop(drawings: false, watched: true)
                    }
                })
        }
        for _ in 0..<Self.drawingWorkers {
            tasks.append(Task(priority: .utility) { [self] in await workLoop(drawings: true) })
        }
        tasks.append(Task(priority: .utility) { [self] in await reconcileLoop(after: seen) })
        tasks.append(Task(priority: .utility) { [self] in await backlogLoop() })
        tasks.append(Task(priority: .utility) { [self] in await laterLoop() })
        tasks.append(
            Task(priority: .utility) { [self] in
                await tileOlderPictures()
                await renewOlderPalettes()
            })
    }

    /// Stops taking work and waits for the jobs in flight to finish. Whatever is still queued
    /// stays queued for the next start.
    /// Decoders in flight are abandoned rather than waited for (see `IngestExecutor`), and the
    /// helper that reads PDFs is ended, so this returns promptly; their jobs go back in the queue
    /// uncounted.
    public func stop() async {
        if let stopping {
            await stopping.value
            return
        }
        generation += 1
        let running = tasks
        tasks = []
        let (reader, drawings) = (pipeline.reader, pipeline.drawings)
        let task = Task {
            for task in running { task.cancel() }
            for task in running { await task.value }
            reader.close()
            drawings.close()
            // Squurl ends by itself, and not because of a decode that is still out.
            try? await store.forgetDecodesOut()
            pipeline.layout.endsWork()
        }
        stopping = task
        await task.value
        stopping = nil
        progress.wake()
    }

    // MARK: Loops

    /// They stand in line for one helper, which draws one SVG at a time. To make the previews of one
    /// takes more than twice as long as to draw it: with three the helper is never idle.
    static let drawingWorkers = 3

    /// `drawings`: sees to SVGs and does nothing else. One can take ten seconds, and no picture and no
    /// PDF is to wait behind it.
    /// `watched`: takes what somebody waits for and nothing else, which the others leave to it. What the
    /// person has open is first among that.
    private func workLoop(drawings: Bool, watched: Bool = false) async {
        let first = IngestPipeline.Step.firstScreen
        let all = watched ? first..<Int.max : Int.min..<first
        // What a person just added is little, and is made while the Mac is spared too.
        let awaited = watched ? IngestPipeline.Step.person : IngestPipeline.Step.personHelped
        let spared = awaited..<all.upperBound
        // One is left for pictures, which wait for nobody. Not more: to make a PDF's thumbnails takes as
        // long as to read it, so fewer would leave the helper idle.
        let pdfs = max(1, configuration.concurrency - 1)
        while !Task.isCancelled {
            let seen = gate.count
            do {
                let reason = configuration.pauseReason()
                setPause(reason)
                let priorities = reason == nil ? all : spared
                var next: JobRecord?
                if watched, let looked {
                    next = try await store.claimJobs(
                        prefix: SquurlIngest.jobPrefix, limit: 1, of: looked
                    ).first
                    // Made whole, or somebody else is at its last step.
                    if next == nil,
                        try await !store.hasJobsLeft(of: looked, prefix: SquurlIngest.jobPrefix),
                        self.looked == looked
                    {
                        self.looked = nil
                    }
                }
                if next == nil {
                    next = try await store.claimJobs(
                        prefix: SquurlIngest.jobPrefix, limit: 1, pdfs: pdfs, drawings: drawings,
                        priorities: priorities
                    ).first
                }
                guard let job = next else {
                    // Until the next delayed job is due, if there is one.
                    var wait = try await store.untilNextJob(
                        prefix: SquurlIngest.jobPrefix, pdfs: pdfs, drawings: drawings,
                        priorities: priorities
                    ).map { Duration.seconds(max(0, $0)) + .milliseconds(5) }
                    // With nothing held back there is nothing to look out for.
                    if reason != nil,
                        try await store.untilNextJob(
                            prefix: SquurlIngest.jobPrefix, drawings: drawings, priorities: all)
                            != nil
                    {
                        wait = min(wait ?? configuration.pausedPoll, configuration.pausedPoll)
                    }
                    await gate.wait(after: seen, atMost: wait)
                    continue
                }
                await process(job)
                // Another PDF may have waited for this one, and its worker sleeps.
                if [.pdf, .pages].contains(IngestPipeline.Step(rawValue: job.kind)) { gate.wake() }
            } catch {
                // The store is closing or busy; look again shortly.
                await gate.wait(after: gate.count, atMost: configuration.errorWait)
            }
        }
    }

    /// Looks for items left without a job, once after each burst of writes. `seen` is how many
    /// writes there had been before the last look.
    private func reconcileLoop(after seen: Int) async {
        var seen: Int? = seen
        while !Task.isCancelled {
            if let seen { await written.wait(after: seen) }
            // An add writes its items first and queues their jobs right behind.
            try? await Task.sleep(for: configuration.reconcileInterval)
            if Task.isCancelled { return }
            let now = written.count
            do {
                try await reconcile()
                seen = now
                // For a job that was queued with nobody told.
                gate.wake()
            } catch {
                seen = nil
            }
        }
    }

    /// Tries again what had no time, one step after another and behind all else, those of earlier runs
    /// among them (`LaterTries`). With none left it sleeps until there is one.
    private func laterLoop() async {
        while !Task.isCancelled {
            let seen = parked.count
            do {
                guard try await nextParked() != nil else {
                    await parked.wait(after: seen)
                    continue
                }
                try await Task.sleep(for: later.pause)
                while configuration.pauseReason() != nil {
                    try await Task.sleep(for: later.firstPause)
                }
                guard let step = try await nextParked() else { continue }
                later.trying = step.itemID
                guard try await store.tryLater(step, priority: IngestPipeline.Step.later) else {
                    continue
                }
                gate.wake()
                // Until it is known whether it had time. One can wait long: for its turn, or for quiet.
                let end = ContinuousClock.now + Self.laterPatience
                while later.trying == step.itemID, ContinuousClock.now < end,
                    try await store.hasJobsLeft(of: step.itemID, prefix: SquurlIngest.jobPrefix)
                {
                    try Task.checkCancellation()
                    await progress.wait(after: progress.count, atMost: .seconds(1))
                }
            } catch {
                // The app quits, or the store is busy.
                try? await Task.sleep(for: configuration.errorWait)
            }
        }
    }

    private static let laterPatience = Duration.seconds(900)

    private func nextParked() async throws -> ParkedStep? {
        try await store.nextParked(tried: later.order, over: later.over)
    }

    /// Takes up, one at a time, the PDFs nothing is known of: those an earlier version saved, and
    /// one a deletion's undo brought back. Only when nothing else is to be done and it is quiet;
    /// with none left it sleeps until the library is written to.
    private func backlogLoop() async {
        try? await Task.sleep(for: configuration.backlogStart)
        while !Task.isCancelled {
            let seen = written.count
            guard let id = await nextInBacklog() else {
                await written.wait(after: seen)
                try? await Task.sleep(for: configuration.reconcileInterval)
                continue
            }
            let busy = (try? await store.hasJobsLeft(prefix: SquurlIngest.jobPrefix)) != false
            guard configuration.pauseReason() == nil, configuration.isTimeForOlder, !busy else {
                try? await Task.sleep(for: configuration.backlogPoll)
                continue
            }
            asked.removeAll { $0 == id }
            if let spec = try? await pagesSpec(id, .init(calm: true, once: true)) {
                try? await store.enqueue([spec])
            }
            gate.wake()
            // Until its words are read, or put off because the person came back.
            while !Task.isCancelled,
                (try? await store.hasJobsLeft(prefix: SquurlIngest.jobPrefix)) != false
            {
                await progress.wait(after: progress.count, atMost: .seconds(1))
            }
            try? await Task.sleep(for: configuration.backlogPause)
        }
    }

    /// The rule the tiles behind pictures go by: another number has every library looked through again.
    static let tilesRule = 1

    /// Gives the pictures of an earlier version the tile they are seen on, the newest first. Once in a
    /// library's life; one that was not finished is begun again, and finds what was done.
    private func tileOlderPictures() async {
        try? await Task.sleep(for: configuration.tilesStart)
        await drawOlderSVGs()
        do {
            guard try await store.tilesRule() < Self.tilesRule else { return }
            var before: ItemID?
            while true {
                let some = try await store.maybeClear(before: before, limit: 200)
                guard let last = some.last else { break }
                for (id, color) in some {
                    try Task.checkCancellation()
                    while configuration.pauseReason() != nil {
                        try await Task.sleep(for: configuration.backlogPoll)
                    }
                    let looked = try await patiently { try await pipeline.clearAppearance(of: id) }
                    guard let now = looked else { continue }
                    // What is clear was black to whatever read the picture, so on dark nothing changed.
                    let changed = try await store.recolor(
                        id, from: color, to: now.placeholder, now.palette,
                        readAgain: now.placeholder != ClearGround.dark.rgb)
                    if changed { hub.send(.appearance(id)) }
                }
                before = last.id
            }
            try await store.setTilesRule(Self.tilesRule)
        } catch {
            // The app quits, or the store is busy: at the next start.
        }
    }

    /// The rule the vivid colors in palettes go by (`VividSpot`): another number has every library
    /// gone through again.
    static let palettesRule = 1
    /// So many pictures at a time, and then a rest (`backlogPause`).
    private static let palettesAtOnce = 20

    /// Gives the pictures of an earlier version the one vivid color their palettes lost, the newest
    /// first. Only while it is quiet and nothing else is to be done; what was looked at is remembered,
    /// so the next start goes on from there. Once in a library's life.
    private func renewOlderPalettes() async {
        try? await Task.sleep(for: configuration.backlogStart)
        do {
            let known = try await store.palettesRenewed()
            // By a later rule a newer Squurl has gone through them, or has begun to.
            guard known.rule <= Self.palettesRule else { return }
            let isBegun = known.rule == Self.palettesRule
            if isBegun, known.last == nil { return }
            var last = isBegun ? known.last : nil
            while true {
                try await quiet()
                let some = try await store.storedPalettes(before: last, limit: Self.palettesAtOnce)
                var made: [(from: LibraryStore.StoredPalette, to: [PaletteColor])] = []
                for stored in some {
                    try Task.checkCancellation()
                    let looked = try await patiently {
                        try await pipeline.vividSpot(of: stored.id)
                    }
                    guard let spot = looked else { continue }
                    let colors = spot.into(stored.colors)
                    if colors != stored.colors { made.append((stored, colors)) }
                }
                // Read meanwhile: what one that was stopped did not look at is not noted as done.
                try Task.checkCancellation()
                last = some.last?.id
                let renewed = try await store.renewPalettes(
                    made, .init(rule: Self.palettesRule, last: last))
                for id in renewed { hub.send(.palette(id)) }
                guard last != nil else { return }
                try await Task.sleep(for: configuration.backlogPause)
            }
        } catch {
            // The app quits, or the store is busy: at the next start.
        }
    }

    /// Asks again for as long as the Mac has no time: a picture that is passed over is passed over for
    /// good. So is one that had none three times on a Mac that has time, or all the older ones would wait
    /// for it at every start.
    private func patiently<T>(_ look: () async throws -> T?) async throws -> T? {
        let pauses = configuration.laterPauses.isEmpty ? [.seconds(60)] : configuration.laterPauses
        var (tries, strikes) = (0, 0)
        while true {
            do { return try await look() } catch let error as IngestError where error.hadNoTime {
                if await configuration.hasTime() { strikes += 1 }
                if strikes >= LaterTries.strikesMax { return nil }
                try await Task.sleep(for: pauses[min(tries, pauses.count - 1)])
                tries += 1
            }
        }
    }

    /// Returns once nobody is at work, nothing saves the battery and no picture waits for its previews.
    private func quiet() async throws {
        while true {
            try Task.checkCancellation()
            let busy = (try? await store.hasJobsLeft(prefix: SquurlIngest.jobPrefix)) != false
            if configuration.pauseReason() == nil, configuration.isTimeForOlder, !busy { return }
            try await Task.sleep(for: configuration.backlogPoll)
        }
    }

    /// Queues the SVGs an earlier version kept without a picture. Each is drawn or given up on, and is
    /// none of them any more after that.
    private func drawOlderSVGs() async {
        let ids = (try? await store.undrawnSVGs()) ?? []
        guard !ids.isEmpty, !Task.isCancelled else { return }
        try? await store.enqueue(
            ids.map { IngestPipeline.spec(.drawing, $0, payload: .init(once: true)) })
        gate.wake()
    }

    /// The one asked for longest ago that is still unread, else the newest unread one.
    private func nextInBacklog() async -> ItemID? {
        while let id = asked.first {
            if let known = try? await store.pdfPages(id), known.isPDF, known.pages == nil {
                return id
            }
            asked.removeFirst()
        }
        return try? await store.nextUnreadPDF()
    }

    /// Queues the first step for items that have a file but no live job.
    private func reconcile() async throws {
        while true {
            let ids = try await store.itemsAwaitingIngest(limit: 500)
            guard !ids.isEmpty else { return }
            try await store.enqueue(ids.map { IngestPipeline.spec(.probe, $0) })
            gate.wake()
            // A job that fails for good keeps the item "pending" but with a failed job, which
            // `itemsAwaitingIngest` skips, so this loop ends.
            if ids.count < 500 { return }
        }
    }

    private func setPause(_ reason: IngestPauseReason?) {
        guard reason != pause else { return }
        pause = reason
        hub.send(reason.map(IngestEvent.paused) ?? .resumed)
    }

    // MARK: One job

    private func process(_ job: JobRecord) async {
        defer { progress.wake() }
        do {
            let outcome = try await pipeline.run(job)
            try await store.finishJob(job.id, enqueueing: outcome.next)
            if let id = job.itemID, Self.hadTime(job, outcome) {
                later.made(id, isLater: IngestPipeline.payload(job).later == true)
            }
            for event in outcome.events { hub.send(event) }
            if outcome.next.isEmpty { await announceIdleIfDrained() }
            if !outcome.next.isEmpty { gate.wake() }
        } catch {
            let failure = error as? IngestPipeline.Failure
            let error = failure?.error ?? error
            // Stopped mid-job: whatever error the decoder raised on its way out, the job goes
            // back in the queue uncounted instead of failing the item.
            if error is CancellationError || Task.isCancelled {
                try? await store.releaseJob(job.id)
                return
            }
            await handleFailure(job, error, turn: failure?.turn)
        }
    }

    /// Whether a step that came to its end shows that the Mac has time for a decoder or a helper. To
    /// know what a file is takes next to none, and what is put off had none yet.
    private static func hadTime(_ job: JobRecord, _ outcome: IngestPipeline.Outcome) -> Bool {
        switch IngestPipeline.Step(rawValue: job.kind) {
        case .probe, nil: false
        case .drawing: outcome.next.isEmpty
        case .small, .large, .pdf, .pages: outcome.next.allSatisfy { $0.delay == 0 }
        }
    }

    /// `turn`: which content of the original the step was at work on; nil when it found none.
    func handleFailure(_ job: JobRecord, _ error: any Error, turn: Int?) async {
        // Whatever could not be written, a preview, a folder or a row, says nothing of the file.
        let isFull = LibraryStore.diskIsFull(after: error, at: store.package.root)
        let error: any Error = isFull ? IngestError.noRoom : error
        var permanent = (error as? IngestError)?.isPermanent ?? false
        var message = (permanent ? "" : LibraryStore.passing) + String(describing: error)
        guard let id = job.itemID else {
            await onceThereIsRoom { try await store.failJob(job.id, error: message) }
            return
        }
        let payload = IngestPipeline.payload(job)
        let isOnlyTry = payload.once == true
        if !permanent, !isOnlyTry, job.attempts < configuration.maxAttempts {
            let index = min(job.attempts, configuration.retryDelays.count) - 1
            let delay = configuration.retryDelays[max(0, index)]
            await onceThereIsRoom { try await store.retryJob(job.id, error: message, delay: delay) }
            // The others sleep until the next job is due, which is now perhaps this one.
            gate.wake()
            hub.send(.retrying(id, attempt: job.attempts))
            return
        }
        let isOut = turn.map { pipeline.decodes.isOut(id, $0) } ?? false
        let asks = payload.later == true && Self.isTime(error)
        let isFree = asks ? await configuration.hasTime() : false
        let end = endOfTries(job, id, error, payload, isOut: isOut, macHasTime: isFree)
        (permanent, message) = (end.isPermanent, end.message)
        defer { if !permanent { parked.wake() } }
        // Without a first thumbnail the item is a plain tile; a failed large size is not worth
        // flagging, the 256 is enough to show it. Marked before the job is parked, so anything
        // waiting for the queue to drain sees the final state.
        if job.kind == IngestPipeline.Step.pages.rawValue {
            // The pages can still be looked at. That there are no more words to be had is said by the
            // pipeline, which has made sure of it, and never by a job that failed.
            await onceThereIsRoom { try await store.failJob(job.id, error: message) }
            hub.send(.pages(id))
            await announceIdleIfDrained()
            return
        }
        if job.kind == IngestPipeline.Step.large.rawValue {
            await pipeline.dropLargePreviews(ofReplaced: id)
        } else {
            // Other content has come since, and its own step could not be queued behind this one.
            let isStill = try? await store.setIngestState(id, .failed, turn: turn)
            if turn != nil, isStill == false {
                let anew = IngestPipeline.spec(.probe, id, payload: .init(force: true))
                await onceThereIsRoom { try await store.finishJob(job.id, enqueueing: [anew]) }
                gate.wake()
                await announceIdleIfDrained()
                return
            }
            // Without a turn it was not there to be looked at, though it may be by now. Told as other
            // media, so that whoever shows them asks again.
            if permanent, turn != nil, await pipeline.dropPreviews(ofUnreadable: id) {
                hub.send(.metadata(id))
            }
        }
        await onceThereIsRoom { try await store.failJob(job.id, error: message, isOut: isOut) }
        hub.send(
            end.waits ? .retrying(id, attempt: job.attempts) : .failed(id, reason: message))
        await announceIdleIfDrained()
    }

    /// Writes what became of a job. While the disk is full it waits: a job that stays marked as running
    /// keeps every other of its item from its turn, and those of all PDFs when there are a few.
    private func onceThereIsRoom(_ write: () async throws -> Void) async {
        while true {
            do { return try await write() } catch {
                guard LibraryStore.diskIsFull(after: error, at: store.package.root) else { return }
            }
            // Squurl is closed: the next start takes up what is marked as running.
            do { try await Task.sleep(for: configuration.errorWait) } catch { return }
        }
    }

    /// In so many runs a file may be left alone because it had no time on a Mac that has it.
    static let runsMax = 3

    /// Whether a try ended because time did. Not where macOS itself says that something is not to be had.
    private static func isTime(_ error: any Error) -> Bool {
        if case .timedOut? = error as? IngestError { return true }
        if error as? IngestError == IngestPipeline.stillOut { return true }
        if case .notNow? = error as? PDFTrouble { return true }
        return false
    }

    /// What the last of a step's tries comes to. Whatever may pass is tried again later (`laterLoop`);
    /// what only had no time `waits` for that, and nothing is said against the file. `isOut`: a decode
    /// of it has not come back. `macHasTime`: time is what it had too little of, and there is some.
    private func endOfTries(
        _ job: JobRecord, _ id: ItemID, _ error: any Error, _ payload: IngestPipeline.Payload,
        isOut: Bool, macHasTime: Bool
    ) -> (isPermanent: Bool, waits: Bool, message: String) {
        let why = String(describing: error)
        let isLater = payload.later == true
        func forGood(_ why: String) -> (isPermanent: Bool, waits: Bool, message: String) {
            later.made(id, isLater: isLater)
            return (true, false, String(describing: IngestError.unreadable(why)))
        }
        guard (error as? IngestError)?.isPermanent != true else {
            // It was looked at in time.
            later.made(id, isLater: isLater)
            return (true, false, why)
        }
        // The first tries may have met another video that did it. This one stood in line alone.
        if isLater, error as? IngestError == .playerEnded { return forGood(why) }
        if !isLater { later.begins(id) }
        // It had its helper at work for all of its time: once in each run is enough of that.
        if let trouble = error as? PDFTrouble, trouble.passing == nil {
            later.leaves(id)
            return (false, false, LibraryStore.leftAlone + why)
        }
        let hadNoTime =
            if case .notNow? = error as? PDFTrouble { true } else {
                (error as? IngestError)?.hadNoTime == true
            }
        if isLater, later.failed(id, isStrike: macHasTime || !hadNoTime) {
            // A helper is judged by the time it had, and a decode that came back, only too late, has shown
            // that it comes to an end. What never came back, or failed by itself, has the third run in
            // which that is so as its last.
            let isHelped = [.pdf, .pages, .drawing]
                .contains(IngestPipeline.Step(rawValue: job.kind))
            let isLate = hadNoTime && !isOut
            guard !isHelped, !isLate, (payload.runs ?? 0) + 1 >= Self.runsMax else {
                return (false, false, LibraryStore.leftAlone + why)
            }
            return forGood("in \(Self.runsMax) runs: \(why)")
        }
        return (false, hadNoTime, (hadNoTime ? LibraryStore.waiting : LibraryStore.passing) + why)
    }

    private func announceIdleIfDrained() async {
        if (try? await store.hasJobsLeft(prefix: SquurlIngest.jobPrefix)) == false {
            hub.send(.idle)
        }
    }
}
