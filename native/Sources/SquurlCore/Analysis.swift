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
    /// The same for the first page of a PDF, whose words are known: no text need be read, and none
    /// is kept (`AnalysisWorker.ofPage`).
    func analyze(page pictures: [URL]) async throws -> PictureOutcome
    /// What the first of `pictures` that loads shows, for a picture read before labels were
    /// kept; empty when no picture loads or the system cannot read it (no later try differs).
    /// Throws `CancellationError`, or any other error when the reading failed or ran out of
    /// time: then no row is written and it is tried again at most once per launch.
    func labels(_ pictures: [URL]) async throws -> [String]
    /// What a picture that is not saved looks like, measured as a saved one is; nil when it cannot be
    /// told. Throws when there was no answer in time, or `CancellationError`.
    func vector(of image: CGImage) async throws -> ImageVector?
}

extension PictureAnalyzing {
    public func vector(of image: CGImage) async throws -> ImageVector? { nil }

    public func labels(_ pictures: [URL]) async throws -> [String] { [] }

    public func analyze(page pictures: [URL]) async throws -> PictureOutcome {
        try await analyze(pictures)
    }
}

/// How the analysis queue behaves. Defaults suit the app; tests inject an analyser and shrink
/// the delays.
public struct AnalysisConfiguration: Sendable {
    public var analyzer: any PictureAnalyzing
    /// Finds the things in a picture when someone asks for them (`CutOutDesk`); never in the queue.
    public var subjects: any SubjectFinding = VisionSubjectFinder()
    /// The longest one item may take before it is given up on for now.
    public var itemLimit: Double
    /// How long one that ran out of time waits for each of its next readings while the core runs; after
    /// the last it waits for the next start.
    public var latePauses: [Duration] = [.seconds(300), .seconds(900), .seconds(3600)]
    /// How long after a read or a write of the library that failed the queue goes on.
    public var errorWait: Duration
    /// How often a paused queue with pictures left re-checks the conditions. macOS says when they
    /// change (`MachineWatch`); this is for a change it did not tell.
    public var pausedPoll: Duration
    /// How long after the start the pictures that waited before it are left, unless one is added
    /// meanwhile. The app gives its first window that time: an update can have thousands to read.
    public var afterStart: Duration = .zero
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
        var result = Self.result(found, textMethod: text.method)
        // Kept without it, the picture would never be like any other, nor have a tag suggested.
        let late = [found.vector.failure, found.tags.failure].compactMap(\.self)
            .first { $0.kind == .timedOut }
        result.late = late?.description
        (result.text, result.textTruncated) = (text.text, text.truncated)
        result.languages = text.languages
        return .done(result)
    }

    public func analyze(page pictures: [URL]) async throws -> PictureOutcome {
        let (image, problem) = Self.load(pictures)
        guard let image else { return .failed(problem) }
        let found = try await analyzer.analyze(image: image, parts: [.vector, .tags])
        // What it looks like is what it is read for: when only the time ran out it is tried again.
        if let failure = found.vector.failure, failure.kind == .timedOut {
            return .failed(failure.description)
        }
        return .done(Self.result(found, textMethod: LibraryStore.wordsOnPages))
    }

    /// All but the text.
    private static func result(_ found: ItemAnalysis, textMethod: String) -> AnalysisResult {
        let tags = found.tags.value.flatMap { try? JSONEncoder().encode($0) }
        return AnalysisResult(
            text: "", textMethod: textMethod,
            tags: tags.flatMap { String(data: $0, encoding: .utf8) },
            tagsMethod: found.tags.value?.method, vector: found.vector.value?.bytes,
            vectorMethod: found.vector.value?.method,
            vectorDimensions: found.vector.value?.dimension ?? 0,
            labels: Self.labels(from: found.labels))
    }

    public func labels(_ pictures: [URL]) async throws -> [String] {
        guard let image = Self.load(pictures).image else { return [] }
        let part = try await analyzer.analyze(image: image, parts: .tags).labels
        if let labels = Self.labels(from: part) { return labels }
        throw part.failure ?? AnalysisFailure(.failed, "no labels reading")
    }

    public func vector(of image: CGImage) async throws -> ImageVector? {
        let part = try await analyzer.analyze(image: image, parts: .vector).vector
        if let failure = part.failure, failure.kind == .timedOut { throw failure }
        return part.value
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
/// ingest has finished with it. The one a person has open goes first (`look`). An add never waits for it. Pending is "has a picture and no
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
    /// What the person has open and is still to be read.
    private let looked = Mutex<ItemID?>(nil)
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

    /// The person has opened this one: it is read next, once ingest has finished with it. One at a time,
    /// as `IngestWorker.look`, and at most every second turn while others wait: who leafs through a
    /// library that is coming in does not hold it up.
    func look(at id: ItemID) {
        looked.withLock { $0 = id }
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
        if configuration.afterStart > .zero {
            await wakeup.wait(after: wakeup.count, atMost: configuration.afterStart)
        }
        var backlog: AnalysisBacklog?
        var late = LateReadings(pauses: configuration.latePauses)
        var announcedIdle = false
        var hadItsTurn = false
        while !Task.isCancelled {
            let seen = wakeup.count
            var opened: Int64?
            do {
                backlog = try await upToDate(backlog)
                opened = try await openedAndUnread()
            } catch {
                if Task.isCancelled { return }
                log("analysis could not read its queue: \(error)")
                backlog = nil
                await wakeup.wait(after: wakeup.count, atMost: configuration.errorWait)
                continue
            }
            for (row, need) in late.due() { backlog?.insert(row, need) }
            var turn = backlog?.next
            if let opened, !hadItsTurn || turn == nil { turn = (opened, .reading) }
            guard let next = turn else {
                paused.withLock { $0 = nil }
                if !announcedIdle { finished(nil) }
                announcedIdle = true
                await wakeup.wait(after: seen, atMost: late.untilNext)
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
                    let isLabels = next.need == .labels
                    switch try await isLabels ? readLabels(item, pictures) : read(item, pictures) {
                    case .whole: break
                    case .labelsLeft: backlog?.insert(next.row, .labels)
                    case .late: late.note(next.row, isLabels ? .labels : .readingAgain)
                    }
                }
                // Whatever came of it, only what had no time is read again in this launch.
                backlog?.remove(next.row, next.need)
                hadItsTurn = next.row == opened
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
        for (row, replaced) in try await store.unreadRows(among: new) {
            backlog.insert(row, .reading, urgent: replaced)
        }
        return backlog
    }

    /// The row of what the person has open, if it can be read now and never was. One that had no time is
    /// read again with the others that had none.
    private func openedAndUnread() async throws -> Int64? {
        guard let id = looked.withLock({ $0 }) else { return nil }
        return try await store.unreadRows(among: [id]).first?.row
    }

    /// The item's pictures, best first.
    private static func pictures(of item: AnalysisCandidate, _ locator: MediaLocator) async
        -> [URL]
    {
        // A PDF is opened by ingest alone, which drew its first page.
        let own: [MediaVariant] = item.isPDF ? [] : [item.kind == .video ? .poster : .original]
        var pictures: [URL] = []
        let previews: [MediaVariant] = [.thumb1536, .thumb768, .thumb256]
        for variant in item.previewsAreEarlier ? (item.isPDF ? [] : [.original]) : own + previews {
            if let url = await locator.locate(item.id, variant) { pictures.append(url) }
        }
        return pictures
    }

    /// What is kept of the reading of a PDF's first page: no text, since a search would find its words
    /// here and on the page, as often misread as not; and no label that all pages of text have.
    private static func ofPage(_ found: AnalysisResult) -> AnalysisResult {
        var result = found
        (result.text, result.textTruncated, result.languages) = ("", false, [])
        result.textMethod = LibraryStore.wordsOnPages
        result.labels = found.labels.map(PictureLabels.ofPage)
        return result
    }

    private enum Reading { case whole, labelsLeft, late }

    /// Reads a picture and stores what came of it. Throws `CancellationError` when stopped, and
    /// what the store threw.
    private func read(_ item: AnalysisCandidate, _ pictures: [URL]) async throws -> Reading {
        let analyzer = configuration.analyzer
        let outcome: PictureOutcome
        do {
            outcome = try await Bounded.run(within: configuration.itemLimit) {
                try await item.isPDF
                    ? analyzer.analyze(page: pictures) : analyzer.analyze(pictures)
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            outcome = .failed(String(describing: error))
        }
        try Task.checkCancellation()
        switch outcome {
        case .done(let found):
            let result = item.isPDF ? Self.ofPage(found) : found
            if try await store.recordAnalysis(
                item.id, result, of: item.originalPath, turn: item.turn)
            {
                finished(item.id)
            }
            if result.late != nil { return .late }
            return result.labels == nil ? .labelsLeft : .whole
        case .failed(let reason):
            if try await store.recordAnalysisFailure(
                item.id, method: analyzer.method, reason: reason, of: item.originalPath,
                turn: item.turn)
            {
                finished(item.id)
            }
            return reason.hasPrefix(LibraryStore.outOfTime) ? .late : .whole
        }
    }

    /// Reads the labels of a picture with a done reading and no labels row, and stores them, empty
    /// when the picture cannot be read. A reading that failed or ran out of time stores nothing.
    /// Throws as `read` does.
    private func readLabels(_ item: AnalysisCandidate, _ pictures: [URL]) async throws -> Reading {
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
            let kind = (error as? AnalysisFailure)?.kind
            guard kind == .unreadableImage else { return kind == .timedOut ? .late : .whole }
            labels = []
        }
        try Task.checkCancellation()
        if try await store.recordLabels(
            item.id, item.isPDF ? PictureLabels.ofPage(labels) : labels, of: item.originalPath,
            turn: item.turn)
        {
            finished(item.id)
        }
        return .whole
    }
}

/// The pictures whose reading ran out of time, and when each is read again.
private struct LateReadings {
    private struct Late {
        var need: AnalysisBacklog.Need
        var times: Int
        /// Nil while it is being read.
        var at: ContinuousClock.Instant?
    }
    private let pauses: [Duration]
    private var all: [Int64: Late] = [:]

    init(pauses: [Duration]) { self.pauses = pauses }

    mutating func note(_ row: Int64, _ need: AnalysisBacklog.Need) {
        let times = all[row]?.times ?? 0
        let at = pauses.indices.contains(times) ? ContinuousClock.now + pauses[times] : nil
        all[row] = Late(need: need, times: times + 1, at: at)
    }

    mutating func due() -> [(Int64, AnalysisBacklog.Need)] {
        let now = ContinuousClock.now
        let due = all.filter { $0.value.at.map { $0 <= now } ?? false }
        for row in due.keys { all[row]?.at = nil }
        return due.map { ($0.key, $0.value.need) }
    }

    /// Nil when none waits.
    var untilNext: Duration? { all.values.compactMap(\.at).min().map { max(.zero, $0 - .now) } }
}
