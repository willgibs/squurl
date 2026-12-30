import Foundation
import SquurlIPC
import SquurlModels
import Synchronization

/// How the server behaves; every wait is injectable so tests never depend on the clock.
public struct MCPConfiguration: Sendable {
    /// `--client` or `SQUURL_CLIENT`, already checked with `SocketProtocol.isValidLabel`.
    public var label: String?
    /// Reported as `serverInfo.version`.
    public var serverVersion: String
    /// How long Flow B waits for the user to allow this agent.
    public var pairingTimeout: Duration
    /// Read tools retry LIBRARY_LOCKED after these waits.
    public var lockedRetryDelays: [Duration]
    public var sleep: @Sendable (Duration) async -> Void
    /// The longest line read from the agent (a whole `add_items` call with images fits).
    public var maxLineBytes: Int
    /// Diagnostics for stderr; never library text.
    public var log: @Sendable (String) -> Void
    /// The tool-call rate limit: `toolCallBurst` calls at once, refilled at
    /// `toolCallsPerSecond` (the app-level service's own numbers, `RateLimit`). Over it a call is
    /// the RATE_LIMITED tool error, with `retryAfterMs`.
    public var toolCallBurst: Int
    public var toolCallsPerSecond: Double
    public var now: @Sendable () -> ContinuousClock.Instant

    public init(
        label: String? = nil, serverVersion: String = AppVersion.current,
        pairingTimeout: Duration = .seconds(60),
        lockedRetryDelays: [Duration] = [.milliseconds(500), .seconds(2)],
        sleep: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) },
        maxLineBytes: Int = API.Limits.maxRequestBytes + 1_048_576,
        log: @escaping @Sendable (String) -> Void = { _ in },
        toolCallBurst: Int = RateLimit.burst, toolCallsPerSecond: Double = RateLimit.perSecond,
        now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }
    ) {
        self.label = label
        self.serverVersion = serverVersion
        self.pairingTimeout = pairingTimeout
        self.lockedRetryDelays = lockedRetryDelays
        self.sleep = sleep
        self.maxLineBytes = maxLineBytes
        self.log = log
        self.toolCallBurst = toolCallBurst
        self.toolCallsPerSecond = toolCallsPerSecond
        self.now = now
    }
}

/// Lets one caller at a time through for each key.
actor Turns {
    /// Those waiting behind the one that has its turn; a key nobody is at is absent.
    private var lines: [String: [CheckedContinuation<Void, Never>]] = [:]

    nonisolated func take<T: Sendable>(
        _ key: String, _ body: () async throws -> T
    ) async throws -> T {
        await begin(key)
        do {
            let result = try await body()
            await end(key)
            return result
        } catch {
            await end(key)
            throw error
        }
    }

    private func begin(_ key: String) async {
        if lines[key] == nil {
            lines[key] = []
        } else {
            await withCheckedContinuation { lines[key]?.append($0) }
        }
    }

    private func end(_ key: String) {
        guard let line = lines[key], !line.isEmpty else {
            lines[key] = nil
            return
        }
        lines[key]?.removeFirst().resume()
    }
}

/// Which picture of an item the agent was shown last: the marks that came with the pictures, by the
/// item's id. `describe_pictures` sends them with the words, so an agent has none to carry over.
final class SeenPictures: Sendable {
    private static let most = 10_000
    private let marks = Mutex<[String: String]>([:])

    /// `shown`: what the core said of pictures that went to the agent.
    func note(_ shown: [JSON]) {
        marks.withLock { marks in
            if marks.count > Self.most { marks = [:] }
            for one in shown {
                guard let id = one["id"]?.string, let mark = one["pictureVersion"]?.string
                else { continue }
                marks[id] = mark
            }
        }
    }

    func mark(of id: String) -> String? { marks.withLock { $0[id] } }
}

/// What a tool handler works with: a connected session and a way to call the core.
struct Context: Sendable {
    let link: any CoreLink
    let session: LinkSession
    let configuration: MCPConfiguration
    let ids: RequestIDs
    /// Whose turn it is on a board.
    let turns: Turns
    let seen: SeenPictures

    /// Runs one Core API command and returns its result, or throws the mapped tool error. Read
    /// commands retry LIBRARY_LOCKED; nothing that writes is ever sent twice.
    func call(_ command: String, _ params: JSON = [:]) async throws -> JSON {
        let mutates = API.Commands.info(named: command)?.mutates ?? true
        var delays = mutates ? [] : configuration.lockedRetryDelays
        while true {
            try Task.checkCancellation()
            let id = ids.next()
            let envelope: JSON = [
                "v": 1, "id": .string(id), "command": .string(command), "params": params,
            ]
            let link = self.link
            let reply = await withTaskCancellationHandler {
                await link.send(envelope.data)
            } onCancel: {
                Task { await link.cancel(id: id) }
            }
            try Task.checkCancellation()
            guard let response = JSON.parse(reply) else {
                configuration.log("the app answered \(command) with something that is not JSON")
                throw ToolError.fromCore(["code": "INTERNAL", "message": "unreadable reply"])
            }
            if response["status"]?.string == "ok", let result = response["result"] {
                return result
            }
            let error = response["error"] ?? ["code": "INTERNAL", "message": "unreadable reply"]
            if error["code"]?.string == "LIBRARY_LOCKED", !delays.isEmpty {
                await configuration.sleep(delays.removeFirst())
                continue
            }
            if error["code"]?.string == "INTERNAL" {
                configuration.log("Squurl reported an internal error for \(command)")
            }
            throw ToolError.fromCore(error)
        }
    }

    /// The client's batch after a write: the app sends `batch` before the response, so the
    /// link already knows it.
    func currentBatch() async -> BatchID? {
        if case .connected(let fresh) = await link.connect() { return fresh.batchID }
        return session.batchID
    }
}

/// Request ids for the core, unique for the life of the process.
final class RequestIDs: Sendable {
    private let counter = Mutex(0)

    func next() -> String {
        counter.withLock {
            $0 += 1
            return "mcp-\($0)"
        }
    }
}
