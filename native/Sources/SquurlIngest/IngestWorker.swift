import Foundation
import SquurlModels
import SquurlStore

/// How the worker behaves. Defaults suit the app; tests shrink the delays.
public struct IngestConfiguration: Sendable {
    /// Jobs in flight at once.
    public var concurrency: Int
    /// A job that fails this many times (transient errors) is parked as failed.
    public var maxAttempts: Int
    /// Wait before retry n (1-based); the last entry repeats.
    public var retryDelays: [TimeInterval]
    /// How often an idle worker looks for new jobs on its own.
    public var idlePoll: Duration
    /// How often a paused worker re-checks the conditions.
    public var pausedPoll: Duration
    /// How often the worker looks for items that were added without jobs.
    public var reconcileInterval: Duration
    /// The longest one decode may take before the job is failed (and retried, within
    /// `maxAttempts`). A stalled decoder is abandoned, not waited for.
    public var decodeLimit: Duration
    /// The longest an add waits for the image header probe (`measure`). Past it the item is
    /// added unsized and the worker sizes it, so a slow or loaded machine only delays the size.
    public var headerProbeLimit: Duration
    /// Non-nil pauses all work. The default watches thermal state and Low Power Mode.
    public var pauseReason: @Sendable () -> IngestPauseReason?

    public init(
        concurrency: Int = max(2, min(4, ProcessInfo.processInfo.activeProcessorCount / 2)),
        maxAttempts: Int = 3, retryDelays: [TimeInterval] = [2, 10, 60],
        idlePoll: Duration = .milliseconds(500), pausedPoll: Duration = .seconds(2),
        reconcileInterval: Duration = .seconds(5), decodeLimit: Duration = .seconds(60),
        headerProbeLimit: Duration = .seconds(2),
        pauseReason: @escaping @Sendable () -> IngestPauseReason? = IngestConfiguration
            .systemPauseReason
    ) {
        self.concurrency = max(1, concurrency)
        self.maxAttempts = max(1, maxAttempts)
        self.retryDelays = retryDelays.isEmpty ? [0] : retryDelays
        self.idlePoll = idlePoll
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
public actor IngestWorker {
    private let store: LibraryStore
    private let configuration: IngestConfiguration
    private let pipeline: IngestPipeline
    private let hub = IngestEventHub()
    private let gate = WakeGate()
    /// Woken whenever a job ends or is queued, for `waitUntilIdle`.
    private let progress = WakeGate()
    private var tasks: [Task<Void, Never>] = []
    /// Bumped by every `start()` and `stop()`, so one that suspended can tell it was overtaken.
    private var generation = 0
    private var starting = false
    private var stopping: Task<Void, Never>?
    private var pause: IngestPauseReason?

    public init(store: LibraryStore, configuration: IngestConfiguration = IngestConfiguration()) {
        self.store = store
        self.configuration = configuration
        self.pipeline = IngestPipeline(store: store, limit: configuration.decodeLimit)
    }

    public var isRunning: Bool { !tasks.isEmpty }

    /// Reads an image's size from its header at add time, within `headerProbeLimit`, so an add
    /// can lay the item out before the worker has looked at it.
    public nonisolated var measure: MediaMeasure {
        let limit = configuration.headerProbeLimit
        return { url in await MediaProbe.imageHeaderSize(url, limit: limit) }
    }

    /// Loops alive (workers plus the reconciler). For tests.
    var taskCount: Int { tasks.count }

    // MARK: Adding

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
    public func enqueue(_ ids: [ItemID]) async throws {
        try await store.enqueue(ids.map { IngestPipeline.spec(.probe, $0) })
        await gate.wake()
        await progress.wake()
    }

    /// Rebuilds derived files and colours for the given items from their originals.
    public func regenerate(_ ids: [ItemID]) async throws {
        try await store.enqueue(
            ids.map { IngestPipeline.spec(.probe, $0, payload: .init(force: true)) },
            replacingQueued: true)
        await gate.wake()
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
        await gate.wake()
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
            if let counts = try? await store.jobCounts(prefix: SquurlIngest.jobPrefix),
                counts.isIdle
            {
                return true
            }
            let remaining = deadline - ContinuousClock.now
            if remaining <= .zero { return false }
            await progress.wait(timeout: min(remaining, .seconds(1)))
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
        generation += 1
        let mine = generation
        pipeline.layout.clearTemporaries()
        try await store.recoverRunningJobs(
            prefix: SquurlIngest.jobPrefix, maxAttempts: configuration.maxAttempts)
        try await reconcile()
        guard generation == mine, stopping == nil else { return }
        for _ in 0..<configuration.concurrency {
            tasks.append(Task(priority: .utility) { [self] in await workLoop() })
        }
        tasks.append(Task(priority: .utility) { [self] in await reconcileLoop() })
    }

    /// Stops taking work and waits for the jobs in flight to finish. Whatever is still queued
    /// stays queued for the next start.
    /// Decoders in flight are abandoned rather than waited for (see `IngestExecutor`), so this
    /// returns promptly; their jobs go back in the queue uncounted.
    public func stop() async {
        if let stopping {
            await stopping.value
            return
        }
        generation += 1
        let running = tasks
        tasks = []
        let gate = self.gate
        let task = Task {
            for task in running { task.cancel() }
            await gate.wake()
            for task in running { await task.value }
        }
        stopping = task
        await task.value
        stopping = nil
        await progress.wake()
    }

    // MARK: Loops

    private func workLoop() async {
        while !Task.isCancelled {
            if let reason = configuration.pauseReason() {
                setPause(reason)
                await gate.wait(timeout: configuration.pausedPoll)
                continue
            }
            setPause(nil)
            let claimed: [JobRecord]
            do {
                claimed = try await store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 1)
            } catch {
                // The store is closing or busy; look again shortly.
                await gate.wait(timeout: configuration.idlePoll)
                continue
            }
            guard let job = claimed.first else {
                await gate.wait(timeout: await nextWait())
                continue
            }
            await process(job)
        }
    }

    /// Sleeps until the next delayed job is due, but never longer than the idle poll.
    private func nextWait() async -> Duration {
        guard let due = try? await store.nextJobTime(prefix: SquurlIngest.jobPrefix) else {
            return configuration.idlePoll
        }
        let seconds = due.timeIntervalSinceNow
        return seconds <= 0
            ? .milliseconds(5) : min(configuration.idlePoll, .seconds(seconds) + .milliseconds(5))
    }

    private func reconcileLoop() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: configuration.reconcileInterval)
            if Task.isCancelled { return }
            try? await reconcile()
        }
    }

    /// Queues the first step for items that have a file but no live job.
    private func reconcile() async throws {
        while true {
            let ids = try await store.itemsAwaitingIngest(limit: 500)
            guard !ids.isEmpty else { return }
            try await store.enqueue(ids.map { IngestPipeline.spec(.probe, $0) })
            await gate.wake()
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
        defer { Task { [progress] in await progress.wake() } }
        do {
            let outcome = try await pipeline.run(job)
            try await store.finishJob(job.id, enqueueing: outcome.next)
            for event in outcome.events { hub.send(event) }
            if outcome.next.isEmpty { await announceIdleIfDrained() }
            if !outcome.next.isEmpty { await gate.wake() }
        } catch {
            // Stopped mid-job: whatever error the decoder raised on its way out, the job goes
            // back in the queue uncounted instead of failing the item.
            if error is CancellationError || Task.isCancelled {
                try? await store.releaseJob(job.id)
                return
            }
            await handleFailure(job, error)
        }
    }

    private func handleFailure(_ job: JobRecord, _ error: any Error) async {
        let permanent = (error as? IngestError)?.isPermanent ?? false
        let message = String(describing: error)
        guard let id = job.itemID else {
            try? await store.failJob(job.id, error: message)
            return
        }
        if !permanent, job.attempts < configuration.maxAttempts {
            let index = min(job.attempts, configuration.retryDelays.count) - 1
            try? await store.retryJob(
                job.id, error: message, delay: configuration.retryDelays[max(0, index)])
            hub.send(.retrying(id, attempt: job.attempts))
            return
        }
        // Without a first thumbnail the item is a plain tile; a failed large size is not worth
        // flagging, the 256 is enough to show it. Marked before the job is parked, so anything
        // waiting for the queue to drain sees the final state.
        if job.kind != IngestPipeline.Step.large.rawValue {
            try? await store.setIngestState(id, .failed)
        }
        try? await store.failJob(job.id, error: message)
        hub.send(.failed(id, reason: message))
        await announceIdleIfDrained()
    }

    private func announceIdleIfDrained() async {
        if let counts = try? await store.jobCounts(prefix: SquurlIngest.jobPrefix),
            counts.isIdle
        {
            hub.send(.idle)
        }
    }
}

/// Lets idle workers sleep until something is queued, until a timeout, or until their task is
/// cancelled. Woken waiters cancel their timers, so nothing piles up.
actor WakeGate {
    private var waiters: [Int: (CheckedContinuation<Void, Never>, Task<Void, Never>?)] = [:]
    private var next = 0
    private var pendingWake = false

    func wait(timeout: Duration) async {
        if pendingWake {
            pendingWake = false
            return
        }
        if Task.isCancelled { return }
        let id = next
        next += 1
        await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                let timer = Task { [weak self] in
                    try? await Task.sleep(for: timeout)
                    await self?.release(id)
                }
                waiters[id] = (continuation, timer)
            }
        } onCancel: {
            Task { [weak self] in await self?.release(id) }
        }
    }

    private func release(_ id: Int) {
        guard let (continuation, timer) = waiters.removeValue(forKey: id) else { return }
        timer?.cancel()
        continuation.resume()
    }

    /// Wakes every waiter, or the next one to wait if there is none.
    func wake() {
        if waiters.isEmpty {
            pendingWake = true
            return
        }
        let all = waiters
        waiters = [:]
        for (continuation, timer) in all.values {
            timer?.cancel()
            continuation.resume()
        }
    }
}
