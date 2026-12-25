import Darwin
import Foundation
import SquurlModels
import Synchronization

/// Why a client could not connect, or why a request got no answer.
public enum SocketClientError: Error, Sendable, Hashable, CustomStringConvertible {
    /// No socket answered: Squurl is not open (or not this build).
    case appNotRunning
    /// The socket belongs to another user; the client closed it.
    case untrustedServer
    /// The app refused the handshake; show `message` as is.
    case refused(SocketRefusal)
    /// The app does not know this client. Pairing (phase 2) continues from here.
    case unpaired(canRequest: Bool)
    /// No handshake answer in the time allowed.
    case handshakeTimeout
    /// The connection ended: `reason` is the `bye` reason, nil when it closed without one.
    case closed(reason: String?, message: String?)
    /// The request was not sent (no string id, a duplicate id, or over the size limit).
    case invalidRequest(String)
    /// The caller's task was cancelled; a `cancel` was sent and a late answer is ignored.
    case cancelled

    /// The API error code a client reports for this failure.
    public var code: API.ErrorCode {
        switch self {
        case .appNotRunning, .handshakeTimeout: .appNotRunning
        case .closed(let reason, _):
            reason == "agents_off" || reason == "revoked" ? .accessDenied : .appNotRunning
        case .refused, .unpaired, .untrustedServer: .accessDenied
        case .invalidRequest: .invalid
        case .cancelled: .internal
        }
    }

    /// The `details.reason` a client reports with `code`, when there is one.
    public var reason: String? {
        switch self {
        case .unpaired: "not_paired"
        case .refused(let refusal): refusal.reason
        case .closed(let reason, _): reason
        default: nil
        }
    }

    /// True when trying again later may work. A mutating request is never re-sent after a drop:
    /// it may have run.
    public var retryable: Bool { code == .appNotRunning }

    public var description: String {
        switch self {
        case .appNotRunning: "Squurl is not running"
        case .untrustedServer: "the socket belongs to another user"
        case .refused(let refusal): refusal.message
        case .unpaired: "this client is not paired with Squurl"
        case .handshakeTimeout: "Squurl did not answer the handshake"
        case .closed(let reason, let message):
            message ?? "the connection closed (\(reason ?? "no reason"))"
        case .invalidRequest(let why): why
        case .cancelled: "canceled"
        }
    }
}

/// What `welcome` said.
public struct SocketWelcome: Sendable, Hashable {
    public var session: String
    public var client: SocketClientIdentity
    public var library: SocketLibrary
    /// `library.root` is sent to `agent` and `cli` sessions only.
    public var libraryHasRoot: Bool
    public var maxFrameBytes: Int
    public var maxInFlight: Int
    public var apiVersion: String?
    /// The whole line, for fields this version does not read.
    public var raw: Data
}

/// The client end used by the CLI, the MCP shim and the native host: connect, handshake, send
/// requests and await their answers, receive events.
public final class SocketClient: Sendable {
    /// The socket path that answered.
    public let path: String
    public let welcome: SocketWelcome
    /// Event lines, in the order the app sent them, until the connection ends.
    public let events: AsyncStream<Data>
    /// `control` lines after `welcome` (`state`, `scopes`, `batch`, `bye`) and responses that
    /// match no waiting request (an error with `id: null` goes to the one request waiting, if there
    /// is only one).
    public let notices: AsyncStream<Data>
    private let channel: LineChannel
    private let state: Mutex<State>
    private let eventSink: AsyncStream<Data>.Continuation
    private let noticeSink: AsyncStream<Data>.Continuation
    private let onControl: (@Sendable (Data) -> Void)?

    /// The longest line read before `welcome`, the same as the app's `hello` limit.
    static let handshakeMaxBytes = 64 * 1024
    /// The longest line read after `welcome`: 64 MiB, the line at which the app itself ends a
    /// connection (`socket.md`, "Size"). Answers are bounded by the commands' own limits, far
    /// below it; a longer line ends the connection, discarded as it streams.
    static let answerMaxBytes = SocketProtocol.hardCapBytes

    private struct State {
        var pending: [String: CheckedContinuation<Data, any Error>] = [:]
        /// Requests no one waits for any more whose answer may still come.
        var abandoned: Set<String> = []
        var closed: SocketClientError?
    }

    private init(
        path: String, welcome: SocketWelcome, channel: LineChannel,
        onControl: (@Sendable (Data) -> Void)?
    ) {
        self.path = path
        self.welcome = welcome
        self.channel = channel
        self.onControl = onControl
        state = Mutex(State())
        (events, eventSink) = AsyncStream.makeStream(of: Data.self)
        (notices, noticeSink) = AsyncStream.makeStream(of: Data.self)
    }

    /// Connects to the running app: the override, or the primary path and then the fallback.
    /// `pair` is the `pair` line to send if the app answers `unpaired` with `canRequest`; the
    /// wait for the person's answer then gets `pairingTimeout` more. `onControl` sees each
    /// `control` line after `welcome` on the reading thread, before any later line is handled,
    /// so a `batch` line is applied before the response that follows it is returned.
    public static func connect(
        location: SocketLocation = .standard(), hello: SocketHello,
        timeout: Duration = .seconds(30), pair: Data? = nil,
        pairingTimeout: Duration = .seconds(150),
        onControl: (@Sendable (Data) -> Void)? = nil
    ) async throws(SocketClientError) -> SocketClient {
        try await connect(
            paths: location.candidates, hello: hello, timeout: timeout, pair: pair,
            pairingTimeout: pairingTimeout, onControl: onControl)
    }

    /// Connects to the first of `paths` that accepts. A path that fails (missing, refused,
    /// too long, not a socket) moves on to the next; when none accepts the app is not running.
    public static func connect(
        paths: [String], hello: SocketHello, timeout: Duration = .seconds(30), pair: Data? = nil,
        pairingTimeout: Duration = .seconds(150),
        onControl: (@Sendable (Data) -> Void)? = nil
    ) async throws(SocketClientError) -> SocketClient {
        var connected: (Int32, String)?
        for path in paths {
            guard let fd = try? Posix.streamSocket() else { continue }
            let result = (try? Posix.withAddress(path) { Darwin.connect(fd, $0, $1) }) ?? -1
            if result == 0 {
                connected = (fd, path)
                break
            }
            Darwin.close(fd)
        }
        guard let (fd, path) = connected else { throw .appNotRunning }
        guard Posix.peerUserID(fd) == geteuid() else {
            Darwin.close(fd)
            throw .untrustedServer
        }
        // Handshake lines are short, so they get the hello's own cap until `welcome`; after it the
        // app's lines are bounded by the commands' own limits, with no smaller cap here.
        let channel = LineChannel(
            fd: fd,
            framer: LineFramer(maxLine: Self.handshakeMaxBytes, hardCap: Self.handshakeMaxBytes),
            limits: .init(highWaterBytes: 8 * 1024 * 1024, lowWaterBytes: 1024 * 1024))
        channel.send(hello.encoded())
        let deadline = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + timeout.nanoseconds
        // Handed over through a lock as well as the continuation, so the new client's fields
        // are published by a lock the thread sanitizer sees.
        let handover = Mutex<Result<SocketClient, SocketClientError>?>(nil)
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let thread = Thread {
                let result = Self.handshake(
                    channel: channel, path: path, deadline: deadline, pair: pair,
                    pairingWait: pairingTimeout.nanoseconds, onControl: onControl)
                handover.withLock { $0 = result }
                continuation.resume()
                if case .success(let client) = result {
                    client.readLoop()
                } else {
                    channel.abort()
                    channel.readerFinished()
                }
            }
            thread.name = "squurl.socket.client"
            thread.start()
        }
        return try handover.withLock { $0! }.get()
    }

    /// Sends one request envelope and waits for the response with the same id.
    public func request(_ envelope: Data) async throws(SocketClientError) -> Data {
        guard envelope.count <= API.Limits.maxRequestBytes else {
            throw .invalidRequest(
                "the request is \(envelope.count) bytes; the limit is \(API.Limits.maxRequestBytes)"
            )
        }
        let header = LineHeader.read(envelope)
        guard header.isObject else {
            throw .invalidRequest("the request cannot be read as a JSON object")
        }
        guard header.control == nil, let id = header.id else {
            throw .invalidRequest("a request needs a string id of 1 to 64 characters")
        }
        let channel = self.channel
        do {
            return try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { continuation in
                    let refused = state.withLock { state -> SocketClientError? in
                        if let closed = state.closed { return closed }
                        if state.pending[id] != nil {
                            return .invalidRequest("a request with id \(id) is already waiting")
                        }
                        state.pending[id] = continuation
                        return nil
                    }
                    if let refused {
                        continuation.resume(throwing: refused)
                    } else if Task.isCancelled {
                        cancel(id)
                        // Never sent, so no answer to it is due.
                        _ = state.withLock { $0.abandoned.remove(id) }
                    } else {
                        channel.send(envelope)
                    }
                }
            } onCancel: {
                cancel(id)
            }
        } catch let error as SocketClientError {
            throw error
        } catch {
            throw .cancelled
        }
    }

    /// Sends a host-made `control` line (such as `cancel`). False once the connection is closing.
    @discardableResult
    public func send(control line: Data) -> Bool { channel.send(line) }

    /// Closes the connection. Waiting requests fail with `.closed(reason: nil)`.
    public func close() { channel.abort() }

    /// True once the connection has ended; every later request fails at once.
    public var isClosed: Bool { state.withLock { $0.closed != nil } }

    /// Why the connection ended, once it has.
    public var ending: SocketClientError? { state.withLock { $0.closed } }

    /// Stops waiting for request `id`: sends `cancel` and fails the waiting call with
    /// `.cancelled`. Nothing happens when no request with that id is waiting.
    public func cancel(id: String) { cancel(id) }

    /// Requests waiting for an answer (tests wait on it).
    var waitingCount: Int { state.withLock { $0.pending.count } }

    // MARK: Internals

    private func cancel(_ id: String) {
        let waiting = state.withLock { state in
            let waiting = state.pending.removeValue(forKey: id)
            if waiting != nil { state.abandoned.insert(id) }
            return waiting
        }
        guard let waiting else { return }
        channel.send(Control.serialize(["control": "cancel", "id": id]))
        waiting.resume(throwing: SocketClientError.cancelled)
    }

    private static func handshake(
        channel: LineChannel, path: String, deadline start: UInt64, pair: Data?,
        pairingWait: UInt64, onControl: (@Sendable (Data) -> Void)?
    ) -> Result<SocketClient, SocketClientError> {
        var deadline = start
        var paired = false
        while true {
            let line: Data
            switch channel.read(until: deadline) {
            case .timeout: return .failure(.handshakeTimeout)
            case .end, .frame(.tooLarge), .frame(.overflow):
                return .failure(.closed(reason: nil, message: nil))
            case .frame(.line(let read)): line = read
            }
            // Counted before any parse: whatever squats the socket path cannot end this process.
            if let refusal = JSONGuard.check(line, maxBytes: .max) {
                return .failure(.closed(reason: nil, message: "a handshake line \(refusal)"))
            }
            guard let object = Control.object(line), let control = object["control"] as? String
            else { return .failure(.closed(reason: nil, message: nil)) }
            switch control {
            case "unpaired":
                let canRequest = object["canRequest"] as? Bool ?? false
                guard canRequest, !paired, let pair, channel.send(pair) else {
                    return .failure(.unpaired(canRequest: canRequest))
                }
                paired = true
            case "pairing":
                // The person is being asked; their answer may take a while.
                deadline = max(deadline, clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + pairingWait)
            case "paired":
                continue
            case "welcome":
                guard let welcome = parseWelcome(object, raw: line) else {
                    return .failure(.closed(reason: nil, message: "unreadable welcome"))
                }
                channel.setReadLimits(maxLine: answerMaxBytes, hardCap: answerMaxBytes)
                return .success(
                    SocketClient(
                        path: path, welcome: welcome, channel: channel, onControl: onControl))
            case "refused":
                return .failure(
                    .refused(
                        SocketRefusal(
                            reason: object["reason"] as? String ?? "",
                            message: object["message"] as? String ?? "",
                            supported: (object["supported"] as? [Any])?.compactMap(Control.integer),
                            why: object["why"] as? String)
                    ))
            case "bye":
                return .failure(
                    .closed(
                        reason: object["reason"] as? String, message: object["message"] as? String))
            default:
                return .failure(.closed(reason: nil, message: "unexpected \(control)"))
            }
        }
    }

    private static func parseWelcome(_ object: [String: Any], raw: Data) -> SocketWelcome? {
        guard let session = object["session"] as? String,
            let client = object["client"] as? [String: Any],
            let id = client["id"] as? String, let label = client["label"] as? String,
            let name = client["name"] as? String,
            let kind = (client["kind"] as? String).flatMap(API.ClientKind.init(rawValue:)),
            let library = object["library"] as? [String: Any],
            let libraryID = library["id"] as? String, let libraryName = library["name"] as? String
        else { return nil }
        let scopes = (client["scopes"] as? [String] ?? []).compactMap(API.Scope.init(rawValue:))
        let limits = object["limits"] as? [String: Any] ?? [:]
        let root = library["root"] as? String
        return SocketWelcome(
            session: session,
            client: SocketClientIdentity(
                id: id, label: label, name: name, kind: kind, scopes: scopes,
                state: (object["state"] as? String).flatMap(SocketClientIdentity.State.init)
                    ?? .active,
                batchID: object["batchId"] as? String),
            library: SocketLibrary(id: libraryID, name: libraryName, root: root ?? ""),
            libraryHasRoot: root != nil,
            maxFrameBytes: Control.integer(limits["maxFrameBytes"]) ?? SocketProtocol.maxFrameBytes,
            maxInFlight: Control.integer(limits["maxInFlight"]) ?? SocketProtocol.maxInFlight,
            apiVersion: object["apiVersion"] as? String, raw: raw)
    }

    /// The request that an error with `id: null` answers: the app could not tell which line it
    /// refused, and only one is unanswered. Nil when that is not certain, a request given up
    /// on included, since the refusal may be of that one.
    private func onlyWaiting() -> (id: String, waiting: CheckedContinuation<Data, any Error>)? {
        state.withLock { state in
            guard state.pending.count == 1, state.abandoned.isEmpty,
                let (id, waiting) = state.pending.first
            else { return nil }
            state.pending.removeAll()
            return (id, waiting)
        }
    }

    /// An error envelope with its `id: null` made `id`; the line as it was if it cannot be read.
    private static func named(_ line: Data, _ id: String) -> Data {
        guard var object = Control.object(line) else { return line }
        object["id"] = id
        return Control.serialize(object)
    }

    private struct Header: Decodable {
        var status: String?
        var id: String?
        /// The line says `id: null`, as an answer to a request the app could not identify does.
        var idIsNull: Bool
        var event: String?
        var control: String?
        var reason: String?
        var message: String?

        private enum Key: String, CodingKey { case status, id, event, control, reason, message }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: Key.self)
            func text(_ key: Key) -> String? {
                try? container.decodeIfPresent(String.self, forKey: key)
            }
            status = text(.status)
            id = text(.id)
            idIsNull = (try? container.decodeNil(forKey: .id)) ?? false
            event = text(.event)
            control = text(.control)
            reason = text(.reason)
            message = text(.message)
        }
    }

    private func readLoop() {
        var bye: (String?, String?)?
        reading: while true {
            guard case .frame(let frame) = channel.read() else { break }
            guard case .line(let line) = frame else {
                // Discarded as it streamed: memory stays at one read, and the connection ends.
                bye = (nil, "a line from the app is longer than \(Self.answerMaxBytes) bytes")
                break reading
            }
            // The app never nests this deep; whatever sent it is refused and the connection ends.
            if let refusal = JSONGuard.check(line, maxBytes: .max) {
                bye = (nil, "a line from the app \(refusal)")
                break reading
            }
            guard let header = try? JSONDecoder().decode(Header.self, from: line) else { continue }
            if header.status != nil {
                let waiting = header.id.flatMap { id in
                    state.withLock { state in
                        state.abandoned.remove(id)
                        return state.pending.removeValue(forKey: id)
                    }
                }
                if let waiting {
                    waiting.resume(returning: line)
                } else if header.status == "error", header.idIsNull, let only = onlyWaiting() {
                    only.waiting.resume(returning: Self.named(line, only.id))
                } else {
                    noticeSink.yield(line)
                }
            } else if header.event != nil {
                eventSink.yield(line)
            } else if let control = header.control {
                onControl?(line)
                noticeSink.yield(line)
                if control == "bye" {
                    bye = (header.reason, header.message)
                    break reading
                }
            }
        }
        let error = SocketClientError.closed(reason: bye?.0, message: bye?.1)
        let waiting = state.withLock { state -> [CheckedContinuation<Data, any Error>] in
            state.closed = error
            defer { state.pending.removeAll() }
            return Array(state.pending.values)
        }
        for continuation in waiting { continuation.resume(throwing: error) }
        eventSink.finish()
        noticeSink.finish()
        channel.abort()
        channel.readerFinished()
    }
}
