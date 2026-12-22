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
    /// How long after a read or a write of the library that failed the queue goes on.
    public var errorWait: Duration
    /// How often a paused queue with pictures left re-checks the conditions. macOS says when they
    /// change (`MachineWatch`); this is for a change it did not tell.
    public var pausedPoll: Duration
    /// Non-nil pauses the queue: Low Power Mode, a serious or critical thermal state.
    public var pauseReason: @Sendable () -> IngestPauseReason?

    public init(
        analyzer: any PictureAnalyzing = VisionPictureAnalyzer(), itemLimit: Double = 30,
        errorWait: Duration = .seconds(10), pausedPoll: Duration = .seconds(300),
        pauseReason: @escaping @Sendable () -> IngestPauseReason? = IngestConfiguration
            .systemPauseReason
    ) {
        self.analyzer = analyzer
        self.itemLimit = itemLimit
        self.errorWait = errorWait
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
///
/// It looks through the library for what waits once, when it starts. After that ingest names each
/// picture it has finished with (`arrived`), so a picture read costs a few lookups by key, and a
/// queue with nothing left does nothing at all.
final class AnalysisWorker: Sendable {
    private let store: LibraryStore
    private let configuration: AnalysisConfiguration
    private let wakeup = Wakeup()
    private let conditions: MachineWatch
    /// Items named since the queue last looked: their pictures may wait to be read.
    private let named = Mutex<[ItemID]>([])
    private let task = Mutex<Task<Void, Never>?>(nil)
    private let paused = Mutex<IngestPauseReason?>(nil)
    private let log: @Sendable (String) -> Void
    /// Called with each item that left pending, and with nil when the queue goes idle.
    private let finished: @Sendable (ItemID?) -> Void

    init(
        store: LibraryStore, configuration: AnalysisConfiguration,
        log: @escaping @Sendable (String) -> Void,
        finished: @escaping @Sendable (ItemID?) -> Void
    ) {
        self.store = store
        self.configuration = configuration
        self.log = log
        self.finished = finished
        self.conditions = MachineWatch(wakeup)
    }

    /// Why nothing is read now although pictures are left.
    var pauseReason: IngestPauseReason? { paused.withLock { $0 } }

    func start() {
        task.withLock { task in
            guard task == nil else { return }
            task = Task(priority: .utility) { [self] in await loop() }
        }
    }

    /// Reads the pictures of `ids` too, if they have not been read (ingest finished with them).
    func arrived(_ ids: [ItemID]) {
        guard !ids.isEmpty else { return }
        named.withLock { $0 += ids }
        wakeup.wake()
    }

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
        var backlog: AnalysisBacklog?
        var announcedIdle = false
        while !Task.isCancelled {
            let seen = wakeup.count
            do {
                backlog = try await upToDate(backlog)
            } catch {
                if Task.isCancelled { return }
                log("analysis could not read its queue: \(error)")
                backlog = nil
                await wakeup.wait(after: wakeup.count, atMost: configuration.errorWait)
                continue
            }
            guard let next = backlog?.next else {
                paused.withLock { $0 = nil }
                if !announcedIdle { finished(nil) }
                announcedIdle = true
                await wakeup.wait(after: seen)
                continue
            }
            if let reason = configuration.pauseReason() {
                paused.withLock { $0 = reason }
                finished(nil)
                await wakeup.wait(after: seen, atMost: configuration.pausedPoll)
                continue
            }
            paused.withLock { $0 = nil }
            announcedIdle = false
            do {
                if let item = try await store.analysisCandidate(next.row, next.need) {
                    let pictures = await Self.pictures(of: item, locator)
                    if next.need == .labels {
                        try await readLabels(item, pictures)
                    } else if try await read(item, pictures) == .labelsLeft {
                        backlog?.insert(next.row, .labels)
                    }
                }
                // Whatever came of it, it is not read again in this launch.
                backlog?.remove(next.row, next.need)
            } catch is CancellationError {
                return
            } catch {
                log("analysis could not store a result: \(error)")
                await wakeup.wait(after: wakeup.count, atMost: configuration.errorWait)
            }
        }
    }

    /// The backlog with the items named since it was last looked at; asked from the library the
    /// first time, and after a look that failed (which may have lost some).
    private func upToDate(_ backlog: AnalysisBacklog?) async throws -> AnalysisBacklog {
        let new = named.withLock { named in
            defer { named = [] }
            return named
        }
        guard var backlog else { return try await store.analysisBacklog() }
        guard !new.isEmpty else { return backlog }
        for row in try await store.unreadRows(among: new) { backlog.insert(row, .reading) }
        return backlog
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

    private enum Reading { case whole, labelsLeft }

    /// Reads a picture and stores what came of it. Throws `CancellationError` when stopped, and
    /// what the store threw.
    private func read(_ item: AnalysisCandidate, _ pictures: [URL]) async throws -> Reading {
        let analyzer = configuration.analyzer
        let outcome: PictureOutcome
        do {
            outcome = try await Bounded.run(within: configuration.itemLimit) {
                try await analyzer.analyze(pictures)
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            outcome = .failed(String(describing: error))
        }
        try Task.checkCancellation()
        switch outcome {
        case .done(let result):
            if try await store.recordAnalysis(item.id, result) { finished(item.id) }
            return result.labels == nil ? .labelsLeft : .whole
        case .failed(let reason):
            if try await store.recordAnalysisFailure(
                item.id, method: analyzer.method, reason: reason)
            {
                finished(item.id)
            }
            return .whole
        }
    }

    /// Reads the labels of a picture with a done reading and no labels row, and stores them, empty
    /// when the picture cannot be read. A reading that failed or ran out of time stores nothing.
    /// Throws as `read` does.
    private func readLabels(_ item: AnalysisCandidate, _ pictures: [URL]) async throws {
        let analyzer = configuration.analyzer
        let labels: [String]
        do {
            labels = try await Bounded.run(within: configuration.itemLimit) {
                try await analyzer.labels(pictures)
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            log("analysis could not read the labels of \(item.id.rawValue): \(error)")
            // Cannot load at all (no picture, or the system cannot read it): no try differs.
            guard (error as? AnalysisFailure)?.kind == .unreadableImage else { return }
            labels = []
        }
        try Task.checkCancellation()
        if try await store.recordLabels(item.id, labels) { finished(item.id) }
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
