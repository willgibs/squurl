import CoreGraphics
import Foundation
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore
import Synchronization

/// What one reading of a picture gave.
public enum PictureOutcome: Sendable, Hashable {
    case done(AnalysisResult)
    case failed(String)
}

/// Reads an item's picture. The Vision one is the default; tests inject others.
public protocol PictureAnalyzing: Sendable {
    /// Recorded with a failure, so a later method can try again.
    var method: String { get }
    /// Reads the first of `pictures` that loads (best first). Throws only `CancellationError`.
    func analyze(_ pictures: [URL]) async throws -> PictureOutcome
    /// What the first of `pictures` that loads shows, for a picture read before labels were
    /// kept; empty when no picture loads or the system cannot read it (no later try differs).
    /// Throws `CancellationError`, or any other error when the reading failed or ran out of
    /// time: then no row is written and it is tried again at most once per launch.
    func labels(_ pictures: [URL]) async throws -> [String]
}

extension PictureAnalyzing {
    public func labels(_ pictures: [URL]) async throws -> [String] { [] }
}

/// How the analysis queue behaves. Defaults suit the app; tests inject an analyser and shrink
/// the delays.
public struct AnalysisConfiguration: Sendable {
    public var analyzer: any PictureAnalyzing
    /// The longest one item may take before it is recorded as failed (not tried again).
    public var itemLimit: Double
    /// How often an idle queue looks for new pictures on its own (it is also woken by ingest).
    public var idlePoll: Duration
    /// How often a paused queue re-checks the conditions.
    public var pausedPoll: Duration
    /// Non-nil pauses the queue: Low Power Mode, a serious or critical thermal state.
    public var pauseReason: @Sendable () -> IngestPauseReason?

    public init(
        analyzer: any PictureAnalyzing = VisionPictureAnalyzer(), itemLimit: Double = 30,
        idlePoll: Duration = .seconds(10), pausedPoll: Duration = .seconds(2),
        pauseReason: @escaping @Sendable () -> IngestPauseReason? = IngestConfiguration
            .systemPauseReason
    ) {
        self.analyzer = analyzer
        self.itemLimit = itemLimit
        self.idlePoll = idlePoll
        self.pausedPoll = pausedPoll
        self.pauseReason = pauseReason
    }
}

/// The on-device reading: the text, the vector and the suggested tags in one pass (each with
/// its method), one Vision request at a time (`VisionLane`). It opens no connection.
public struct VisionPictureAnalyzer: PictureAnalyzing {
    let analyzer: ItemAnalyzer

    public init(analyzer: ItemAnalyzer = ItemAnalyzer()) { self.analyzer = analyzer }

    public var method: String { analyzer.textRecognizer.method }

    public func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        let (image, problem) = Self.load(pictures)
        guard let image else { return .failed(problem) }
        let found = try await analyzer.analyze(image: image)
        guard let text = found.text.value else {
            return .failed(found.text.failure?.description ?? "no text reading")
        }
        let tags = found.tags.value.flatMap { try? JSONEncoder().encode($0) }
        return .done(
            AnalysisResult(
                text: text.text, textMethod: text.method, textTruncated: text.truncated,
                languages: text.languages,
                tags: tags.flatMap { String(data: $0, encoding: .utf8) },
                tagsMethod: found.tags.value?.method, vector: found.vector.value?.bytes,
                vectorMethod: found.vector.value?.method,
                vectorDimensions: found.vector.value?.dimension ?? 0,
                labels: Self.labels(from: found.labels)))
    }

    public func labels(_ pictures: [URL]) async throws -> [String] {
        guard let image = Self.load(pictures).image else { return [] }
        let part = try await analyzer.analyze(image: image, parts: .tags).labels
        if let labels = Self.labels(from: part) { return labels }
        throw part.failure ?? AnalysisFailure(.failed, "no labels reading")
    }

    /// The labels to store from what the labels part answered: empty when the picture itself
    /// could not be read (no later try differs); nil, so no row is written and it is tried
    /// again, when it failed, ran out of time or did not answer.
    static func labels(from part: PartOutcome<[String]>) -> [String]? {
        if let labels = part.value { return labels }
        return part.failure?.kind == .unreadableImage ? [] : nil
    }

    private static func load(_ pictures: [URL]) -> (image: CGImage?, problem: String) {
        var problem = "no picture"
        for url in pictures {
            do {
                return (try ImageInput.load(url), problem)
            } catch {
                problem = error.description
            }
        }
        return (nil, problem)
    }
}

/// Reads every saved picture once, newest first, one at a time, at utility priority, after
/// ingest has finished with it. An add never waits for it. Pending is "has a picture and no
/// stored result", so a queue stopped by quitting resumes when the library next opens. With
/// nothing pending it reads, one at a time, the labels of pictures read before labels were kept
/// (their reading and `rev` stay as they are), and names each in `analysis.ready`. It pauses
/// under Low Power Mode or a serious thermal state and resumes by itself.
final class AnalysisWorker: Sendable {
    private let store: LibraryStore
    private let configuration: AnalysisConfiguration
    private let wakeup = Wakeup()
    private let task = Mutex<Task<Void, Never>?>(nil)
    private let paused = Mutex<IngestPauseReason?>(nil)
    private let log: @Sendable (String) -> Void
    /// Called with each item that left pending, and with nil when the queue goes idle.
    private let finished: @Sendable (ItemID?) -> Void
    /// What this launch must not read again (memory only): readings that failed in it or were
    /// read again in it, and labels that failed or ran out of time in it. Only failures go in,
    /// so neither grows with the library (each becomes a `NOT IN` list in its query).
    private let readAgain = Mutex<Set<ItemID>>([])
    private let labelsTried = Mutex<Set<ItemID>>([])

    init(
        store: LibraryStore, configuration: AnalysisConfiguration,
        log: @escaping @Sendable (String) -> Void,
        finished: @escaping @Sendable (ItemID?) -> Void
    ) {
        self.store = store
        self.configuration = configuration
        self.log = log
        self.finished = finished
    }

    var pauseReason: IngestPauseReason? { paused.withLock { $0 } }

    func start() {
        task.withLock { task in
            guard task == nil else { return }
            task = Task(priority: .utility) { [self] in await loop() }
        }
    }

    /// Looks for work now (ingest finished a picture).
    func wake() { wakeup.wake() }

    /// Stops after the item in hand; a stalled Vision request is left behind, not waited for.
    func stop() async {
        let running = task.withLock { task in
            defer { task = nil }
            return task
        }
        running?.cancel()
        await running?.value
    }

    private func loop() async {
        let locator = MediaLocator(store: store)
        var announcedIdle = false
        while !Task.isCancelled {
            if let reason = configuration.pauseReason() {
                paused.withLock { $0 = reason }
                finished(nil)
                await wakeup.wait(configuration.pausedPoll)
                continue
            }
            paused.withLock { $0 = nil }
            var next: AnalysisCandidate?
            do {
                next = try await store.analysisCandidates(limit: 1).first
                // After the pending ones: a reading that ran out of time at an earlier launch.
                if next == nil {
                    let done = readAgain.withLock { $0 }
                    next = try await store.timedOutAnalysisCandidates(limit: 1, excluding: done)
                        .first
                    // Read again at most once in this launch, whatever its outcome.
                    if let next { readAgain.withLock { _ = $0.insert(next.id) } }
                }
            } catch {
                log("analysis could not read its queue: \(error)")
                await wakeup.wait(configuration.idlePoll)
                continue
            }
            guard let next else {
                switch await readEarlierLabels(locator) {
                case .some(true):
                    announcedIdle = false
                    continue
                case .some(false): break
                case .none: return
                }
                if !announcedIdle { finished(nil) }
                announcedIdle = true
                await wakeup.wait(configuration.idlePoll)
                continue
            }
            announcedIdle = false
            let analyzer = configuration.analyzer
            let found = await Self.pictures(of: next, locator)
            let outcome: PictureOutcome
            do {
                outcome = try await Bounded.run(within: configuration.itemLimit) {
                    try await analyzer.analyze(found)
                }
            } catch is CancellationError {
                return
            } catch {
                outcome = .failed(String(describing: error))
            }
            if Task.isCancelled { return }
            do {
                let kept: Bool
                switch outcome {
                case .done(let result): kept = try await store.recordAnalysis(next.id, result)
                case .failed(let reason):
                    // A first reading that failed is not read again in this launch. Only
                    // failures go in the set, so it stays small and so does its query.
                    readAgain.withLock { _ = $0.insert(next.id) }
                    kept = try await store.recordAnalysisFailure(
                        next.id, method: analyzer.method, reason: reason)
                }
                if kept { finished(next.id) }
            } catch {
                log("analysis could not store a result: \(error)")
                await wakeup.wait(configuration.idlePoll)
            }
        }
    }

    /// The item's pictures, best first.
    private static func pictures(of item: AnalysisCandidate, _ locator: MediaLocator) async
        -> [URL]
    {
        let first: MediaVariant = item.kind == .video ? .poster : .original
        var pictures: [URL] = []
        for variant in [first, .thumb1536, .thumb768, .thumb256] {
            if let url = await locator.locate(item.id, variant) { pictures.append(url) }
        }
        return pictures
    }

    /// Reads the labels of one picture with a done reading and no labels row. True when one was
    /// handled (stored, empty when the picture cannot be read; nothing stored when the reading
    /// failed or ran out of time, and not picked again in this launch), false when none waits
    /// or the queue could not be read, nil when cancelled.
    private func readEarlierLabels(_ locator: MediaLocator) async -> Bool? {
        let next: AnalysisCandidate
        do {
            let tried = labelsTried.withLock { $0 }
            guard let found = try await store.labelCandidates(limit: 1, excluding: tried).first
            else { return false }
            next = found
        } catch {
            log("analysis could not read the pictures waiting for labels: \(error)")
            return false
        }
        let analyzer = configuration.analyzer
        let found = await Self.pictures(of: next, locator)
        let labels: [String]
        do {
            labels = try await Bounded.run(within: configuration.itemLimit) {
                try await analyzer.labels(found)
            }
        } catch is CancellationError {
            return nil
        } catch {
            log("analysis could not read the labels of \(next.id.rawValue): \(error)")
            // Cannot load at all (no picture, or the system cannot read it): no try differs.
            guard (error as? AnalysisFailure)?.kind == .unreadableImage else {
                // No row: not picked again in this launch. Only these go in the set (a stored
                // row leaves the candidates by itself), so it stays small and so does its query.
                labelsTried.withLock { _ = $0.insert(next.id) }
                return true
            }
            labels = []
        }
        if Task.isCancelled { return nil }
        do {
            if try await store.recordLabels(next.id, labels) { finished(next.id) }
            return true
        } catch {
            log("analysis could not store labels: \(error)")
            return false
        }
    }
}

/// Lets the queue sleep until woken, until a timeout, or until its task is cancelled. A wake
/// with nobody waiting is kept for the next wait.
final class Wakeup: Sendable {
    private struct State {
        var pending = false
        var waiter: CheckedContinuation<Void, Never>?
    }

    private let state = Mutex(State())

    func wake() {
        let waiter = state.withLock { s -> CheckedContinuation<Void, Never>? in
            guard let waiter = s.waiter else {
                s.pending = true
                return nil
            }
            s.waiter = nil
            return waiter
        }
        waiter?.resume()
    }

    func wait(_ timeout: Duration) async {
        let timer = Task { [weak self] in
            try? await Task.sleep(for: timeout)
            if !Task.isCancelled { self?.wake() }
        }
        await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                let now = state.withLock { s -> Bool in
                    if s.pending {
                        s.pending = false
                        return true
                    }
                    s.waiter = continuation
                    return false
                }
                if now { continuation.resume() }
            }
        } onCancel: {
            wake()
        }
        timer.cancel()
    }
}

/// Gathers finished analyses into `analysis.ready`, as `MediaAnnouncer` gathers ingest's events: at
/// most 1000 ids, sent at 1000 or a quarter second after the first, and whatever has gathered when
/// the queue goes idle or pauses. Pictures are read one at a time and the next may take as long as
/// a reading may (`itemLimit`), so the quarter second does not wait for it: `overdue`.
final class AnalysisAnnouncer: Sendable {
    /// How long a finished item may wait for others.
    static let gathering = Duration.milliseconds(250)

    private struct Gathered {
        var ids: [ItemID] = []
        var seen = Set<ItemID>()
        var since: ContinuousClock.Instant?

        mutating func take() -> API.AnalysisReadyEvent? {
            defer { self = Gathered() }
            guard !ids.isEmpty else { return nil }
            return API.AnalysisReadyEvent(
                at: Date(), itemIds: Array(ids.prefix(1000)), truncated: ids.count > 1000)
        }
    }

    private let gathered = Mutex(Gathered())

    /// Notes one finished item (nil: the queue is idle or paused); returns an event to send
    /// when it is time to.
    func note(_ id: ItemID?) -> API.AnalysisReadyEvent? {
        gathered.withLock { g in
            guard let id else { return g.take() }
            if g.seen.insert(id).inserted { g.ids.append(id) }
            if g.since == nil { g.since = .now }
            if let since = g.since,
                g.ids.count >= 1000 || ContinuousClock.now - since > Self.gathering
            {
                return g.take()
            }
            return nil
        }
    }

    /// What has gathered for the whole quarter second, for the one who noted it and then waited.
    func overdue() -> API.AnalysisReadyEvent? {
        gathered.withLock { g in
            guard let since = g.since, ContinuousClock.now - since >= Self.gathering else {
                return nil
            }
            return g.take()
        }
    }

    func flush() -> API.AnalysisReadyEvent? { gathered.withLock { $0.take() } }
}
