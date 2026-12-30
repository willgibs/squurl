import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import SquurlTestKit
import Synchronization

@testable import SquurlCore

/// A temporary folder removed when the value is released.
final class TempDir: Sendable {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-core-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

/// A core over a fresh library, with helpers to send requests as JSON.
struct Harness {
    let dir: TempDir
    let core: Core

    /// Downloads go to the conformance fake unless a test passes another fetcher: no test
    /// reaches the network.
    /// Pictures are read by a stand-in that finds no text unless a test passes another
    /// configuration: Vision runs only in the tests that are about it.
    init(
        fetcher: MediaFetcher = MediaFetcher(transport: FakeFetchTransport()),
        analysis: AnalysisConfiguration = AnalysisConfiguration(
            analyzer: StubAnalyzer(), errorWait: .milliseconds(50), pauseReason: { nil }),
        pause: @escaping @Sendable () -> IngestPauseReason? = { nil },
        quiet: @escaping @Sendable () -> Bool = { true },
        originals: OriginalsPace = .test(), reopening: TempDir? = nil,
        visitor: LinkVisitor? = nil,
        adjust: (inout IngestConfiguration) -> Void = { _ in },
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) throws {
        dir = try reopening ?? TempDir()
        let library = dir.url.appending(path: "Test.squurllibrary")
        let store =
            reopening == nil
            ? try LibraryStore.create(at: library, name: "Test")
            : try LibraryStore.open(at: library)
        // Never paused by the machine's thermal state, and quick to retry. The header probe's
        // limit is a bound on a stalled read, not a speed check: under load a 2-pixel PNG has
        // outlasted the 2 s default, so tests that expect an add to be sized give it minutes.
        // The unsized path is tested on its own (SystemWriteTests).
        var ingest = IngestConfiguration(
            concurrency: 2, retryDelays: [0.05], errorWait: .milliseconds(50),
            pausedPoll: .milliseconds(50), reconcileInterval: .milliseconds(200),
            headerProbeLimit: .seconds(300), pauseReason: pause)
        ingest.isQuiet = quiet
        adjust(&ingest)
        core = Core(
            store: store, ingest: ingest,
            analysis: analysis, fetcher: fetcher, visitor: visitor, originals: originals,
            log: log)
    }

    static let allScopes: [API.Scope] = [.read, .add, .organize, .canvas, .settings, .destroy]

    func session(
        _ kind: API.ClientKind = .app, scopes: [API.Scope]? = nil, name: String? = nil,
        options: SessionOptions = SessionOptions()
    ) async throws -> Session {
        try await core.openSession(
            id: kind == .app ? core.store.appClientID : .generate(), name: name ?? kind.rawValue,
            kind: kind,
            scopes: scopes ?? (kind == .app ? Self.allScopes : [.read, .add, .organize]),
            options: options)
    }

    /// Adds a file and queues what is done with it.
    func addForIngest(_ file: URL) async throws -> ItemID {
        let id = try await core.store.addItem(fromFile: file, measure: core.ingest.measure).itemID
        try await core.ingest.enqueue([id])
        return id
    }
}

/// A decoded response envelope.
struct Reply {
    let json: [String: Any]

    var ok: Bool { json["status"] as? String == "ok" }
    var result: [String: Any] { json["result"] as? [String: Any] ?? [:] }
    var error: [String: Any] { json["error"] as? [String: Any] ?? [:] }
    var code: String? { error["code"] as? String }
    var reason: String? { (error["details"] as? [String: Any])?["reason"] as? String }
    var issues: [[String: Any]] { error["issues"] as? [[String: Any]] ?? [] }
    var id: Any? { json["id"] }
}

extension Session {
    /// Sends `{v, id, command, params}` and decodes the reply.
    @discardableResult
    func send(
        _ command: String, _ params: [String: Any] = [:], id: String = "t", batch: BatchID? = nil
    ) async throws -> Reply {
        var envelope: [String: Any] = ["v": 1, "id": id, "command": command, "params": params]
        if let batch { envelope["batchId"] = batch.rawValue }
        return try await raw(JSONSerialization.data(withJSONObject: envelope))
    }

    func raw(_ data: Data) async throws -> Reply {
        let reply = await handle(data)
        return Reply(json: try JSONSerialization.jsonObject(with: reply) as? [String: Any] ?? [:])
    }

    /// Adds notes and returns their ids.
    func notes(_ texts: [String]) async throws -> [String] {
        let reply = try await send(
            "items.add", ["inputs": texts.map { ["kind": "note", "text": $0] }])
        let outcomes = reply.result["outcomes"] as? [[String: Any]] ?? []
        return outcomes.compactMap { $0["id"] as? String }
    }
}

extension OriginalsPace {
    /// Quick, and with no look at every original unless a test asks for one.
    static func test(launch: Duration = .seconds(3600)) -> OriginalsPace {
        var pace = OriginalsPace()
        (pace.still, pace.apart, pace.launchDelay) = (
            .milliseconds(300), .milliseconds(300), launch
        )
        (pace.stepPause, pace.quietPoll) = (.zero, .milliseconds(20))
        return pace
    }
}

/// Reads no picture: every item is done with no text, at once.
struct StubAnalyzer: PictureAnalyzing {
    var method: String { "stub/v1" }
    func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        .done(AnalysisResult(text: "", textMethod: method))
    }
}

/// Keeps what an announcer sent.
final class Sent<Event: Sendable>: Sendable {
    private let events = Mutex<[Event]>([])
    func add(_ event: Event) { events.withLock { $0.append(event) } }
    var isEmpty: Bool { events.withLock { $0.isEmpty } }

    /// What was sent since the last take.
    func take() -> [Event] {
        events.withLock { events in
            defer { events = [] }
            return events
        }
    }
}

/// Counts what something does unasked.
final class Doings: Sendable {
    private let done = Mutex(0)

    var count: Int { done.withLock { $0 } }
    func note() { done.withLock { $0 += 1 } }

    /// Whether a time as long as `quiet` comes in which nothing is done. Waits up to a minute for
    /// it, so that a busy Mac which is late with something only makes the wait longer.
    func cease(for quiet: Duration) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        var (last, since) = (count, ContinuousClock.now)
        while ContinuousClock.now < end {
            let now = count
            if now != last { (last, since) = (now, .now) }
            if ContinuousClock.now - since >= quiet { return true }
            try await Task.sleep(for: .milliseconds(20))
        }
        return false
    }
}

extension LibraryStore {
    /// The items whose pictures wait for `need`, in the order the queue takes them.
    func waiting(for need: AnalysisBacklog.Need) async throws -> [ItemID] {
        var backlog = try await analysisBacklog()
        var found: [ItemID] = []
        while let next = backlog.next {
            backlog.remove(next.row, next.need)
            guard next.need == need else { continue }
            if let item = try await analysisCandidate(next.row, need) { found.append(item.id) }
        }
        return found
    }
}
