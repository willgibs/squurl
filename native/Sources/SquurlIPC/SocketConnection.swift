import Darwin
import Dispatch
import Foundation
import SquurlModels
import Synchronization

/// One accepted connection. The host uses it to send `control` lines (`state`, `scopes`,
/// `batch`) and to end it with `bye`.
public final class SocketConnection: Sendable {
    public let peer: SocketPeer
    /// Held strongly; the server drops the connection when it ends, which breaks the cycle.
    private let server: SocketServer
    private let channel: LineChannel
    private let state = Mutex(State())

    private struct State {
        var client: SocketClientIdentity?
        var sessionID: String?
        var hello: SocketHello?
        var session: (any SocketSession)?
        var sessionClosed = false
        /// No more requests are read or answered.
        var ended = false
        /// The peer closed its side: write what is still due, then close.
        var finishWhenIdle = false
        var inFlight: [Int: (id: String?, task: Task<Void, Never>?)] = [:]
        var nextToken = 0
        var eventPump: Task<Void, Never>?
        var reported = false
    }

    init(fd: Int32, server: SocketServer) {
        self.server = server
        let config = server.configuration
        channel = LineChannel(
            fd: fd,
            framer: LineFramer(maxLine: config.helloMaxBytes, hardCap: config.helloMaxBytes),
            limits: .init(
                highWaterBytes: config.highWaterBytes, lowWaterBytes: config.lowWaterBytes))
        let uid = Posix.peerUserID(fd) ?? UInt32.max
        let pid = Posix.peerProcessID(fd)
        peer = SocketPeer(
            userID: uid, processID: pid, executablePath: pid.flatMap(Posix.executablePath(of:)))
    }

    /// The client, once `welcome` has been sent.
    public var client: SocketClientIdentity? { state.withLock { $0.client } }
    /// The `session` value sent in `welcome`.
    public var sessionID: String? { state.withLock { $0.sessionID } }
    /// What the client said in `hello`.
    public var hello: SocketHello? { state.withLock { $0.hello } }

    /// Sends one host-made `control` line (a JSON object). False once the connection is closing.
    @discardableResult
    public func send(control line: Data) -> Bool {
        guard state.withLock({ !$0.ended }) else { return false }
        return channel.send(line)
    }

    /// Ends the connection with `bye`: nothing more is read, requests still running finish but
    /// their answers are dropped, and the socket closes once the line is written (or after the
    /// grace period if the peer does not read).
    public func bye(reason: String, message: String? = nil) {
        end(with: Control.bye(reason, message: message))
    }

    /// Unwritten bytes at their peak (tests check back-pressure with it).
    var peakPendingBytes: Int { channel.peakPendingBytes }

    // MARK: Lifecycle

    func start() {
        let thread = Thread { [self] in self.run() }
        thread.name = "squurl.socket.reader"
        thread.start()
    }

    /// Closes a connection accepted while the server was stopping.
    func discard() {
        channel.abort()
        channel.readerFinished()
    }

    private func run() {
        defer { channel.readerFinished() }
        // The peer check: anyone but this user is closed without a word.
        guard peer.userID == geteuid() else {
            state.withLock { $0.ended = true }
            channel.abort()
            report()
            return
        }
        guard handshake() else { return }
        readRequests()
    }

    /// Reads `hello` and answers it. True when the session is open.
    private func handshake() -> Bool {
        let config = server.configuration
        let timeout = config.helloTimeout.components
        let nanoseconds =
            UInt64(max(timeout.seconds, 0)) * 1_000_000_000
            + UInt64(max(timeout.attoseconds, 0) / 1_000_000_000)
        let deadline = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + nanoseconds
        let hello: SocketHello
        switch channel.read(until: deadline) {
        case .end:
            end(with: nil)
            return false
        case .timeout:
            end(with: Control.bye("hello_expected", message: "No hello within the time allowed."))
            return false
        case .frame(.tooLarge), .frame(.overflow):
            end(with: Control.bye("frame_too_large"))
            return false
        case .frame(.line(let line)):
            switch SocketHello.parse(line) {
            case .notHello:
                end(with: Control.bye("hello_expected"))
                return false
            case .refused(let refusal):
                end(with: Control.refused(refusal))
                return false
            case .hello(let parsed):
                hello = parsed
            }
        }
        state.withLock { $0.hello = hello }
        let peer = self.peer
        let server = self.server
        let authentication = Self.blocking {
            await server.authenticator.authenticate(hello, peer: peer)
        }
        let client: SocketClientIdentity
        switch authentication {
        case .refused(let refusal):
            end(with: Control.refused(refusal))
            return false
        case .client(let identity):
            client = identity
        }
        let opening = Self.blocking {
            await server.sessions.openSession(for: client, hello: hello, peer: peer)
        }
        guard case .opened(let session, let library) = opening else {
            if case .refused(let refusal) = opening { end(with: Control.refused(refusal)) }
            return false
        }
        let sessionID = "s-" + String(UInt32.random(in: 0...UInt32.max), radix: 16)
        let welcome = Control.welcome(
            session: sessionID, client: client, library: library,
            maxFrameBytes: config.maxFrameBytes, maxInFlight: config.maxInFlight)
        let open = state.withLock { state -> Bool in
            state.session = session
            guard !state.ended else { return false }
            state.client = client
            state.sessionID = sessionID
            return true
        }
        // A `bye` (server stopping) during the handshake wins; the session is closed unused.
        guard open, channel.send(welcome) else {
            closeSessionIfIdle()
            return false
        }
        channel.setReadLimits(maxLine: config.maxFrameBytes, hardCap: config.hardCapBytes)
        startEvents(session, wanted: hello.events)
        server.onChange?(.opened(self))
        return true
    }

    private func readRequests() {
        while true {
            channel.waitForCapacity()
            switch channel.read() {
            case .end, .timeout:
                peerClosed()
                return
            case .frame(.overflow):
                end(with: Control.bye("frame_too_large"))
                return
            case .frame(.tooLarge(let size)):
                let message =
                    "the line is \(size) bytes; the limit is \(server.configuration.maxFrameBytes)"
                channel.send(
                    Control.errorResponse(
                        id: nil, code: .invalid, message: message,
                        issues: [API.ValidationIssue(path: "$", message: message)],
                        reason: "too_large"))
            case .frame(.line(let line)):
                handle(line)
            }
        }
    }

    private func handle(_ line: Data) {
        let header = LineHeader.read(line)
        guard header.isObject else {
            channel.send(
                Control.errorResponse(
                    id: nil, code: .invalid, message: "the line is not a JSON object",
                    issues: [API.ValidationIssue(path: "$", message: "expected an object")]))
            return
        }
        if let control = header.control {
            if control == "cancel", let id = header.id {
                let tasks = state.withLock { $0.inFlight.values.filter { $0.id == id }.map(\.task) }
                for task in tasks { task?.cancel() }
            } else {
                channel.send(
                    Control.errorResponse(
                        id: nil, code: .invalid, message: "unexpected control message \(control)",
                        issues: [API.ValidationIssue(path: "$.control", message: "unexpected")]))
            }
            return
        }
        let maxInFlight = server.configuration.maxInFlight
        let reserved = state.withLock { state -> (Int, any SocketSession)? in
            guard !state.ended, let session = state.session,
                state.inFlight.count < maxInFlight
            else { return nil }
            let token = state.nextToken
            state.nextToken += 1
            state.inFlight[token] = (header.id, nil)
            return (token, session)
        }
        guard let (token, session) = reserved else {
            channel.send(
                Control.errorResponse(
                    id: header.id, code: .libraryLocked,
                    message:
                        "\(maxInFlight) requests are already waiting; retry when one is answered",
                    retryable: true, reason: "busy"))
            return
        }
        let channel = self.channel
        let task = Task { [self] in
            let response = await session.handle(line)
            let deliver = state.withLock { !$0.ended || $0.finishWhenIdle }
            if deliver { channel.send(response) }
            requestFinished(token)
        }
        state.withLock { state in
            if state.inFlight[token] != nil { state.inFlight[token]?.task = task }
        }
    }

    private func requestFinished(_ token: Int) {
        let finish = state.withLock { state -> Bool in
            state.inFlight.removeValue(forKey: token)
            return state.inFlight.isEmpty && state.finishWhenIdle
        }
        if finish { channel.finish() }
        closeSessionIfIdle()
    }

    private func startEvents(_ session: any SocketSession, wanted: Set<String>) {
        guard !wanted.isEmpty else { return }
        let channel = self.channel
        let pump = Task {
            for await event in session.events {
                guard let name = Self.eventName(event), wanted.contains(name) else { continue }
                guard await channel.waitForCapacity(), channel.send(event) else { break }
            }
        }
        let stopped = state.withLock { state -> Bool in
            state.eventPump = pump
            return state.ended
        }
        if stopped { pump.cancel() }
    }

    /// The peer closed its side (or the socket failed): stop reading and events, write the
    /// answers still due, then close.
    private func peerClosed() {
        let (pump, idle) = state.withLock { state -> (Task<Void, Never>?, Bool) in
            state.ended = true
            state.finishWhenIdle = true
            return (state.eventPump, state.inFlight.isEmpty)
        }
        pump?.cancel()
        if idle { channel.finish() }
        closeSessionIfIdle()
    }

    /// Stops reading and answering, sends `last` (if any) and closes after it.
    private func end(with last: Data?) {
        let (pump, already) = state.withLock { state -> (Task<Void, Never>?, Bool) in
            defer {
                state.ended = true
                state.finishWhenIdle = false
            }
            return (state.eventPump, state.ended && !state.finishWhenIdle)
        }
        pump?.cancel()
        if !already {
            channel.finish(with: last)
            let grace = server.configuration.closeGrace.components
            let delay = Double(grace.seconds) + Double(grace.attoseconds) / 1e18
            let channel = self.channel
            DispatchQueue.global().asyncAfter(deadline: .now() + delay) { channel.abort() }
        }
        closeSessionIfIdle()
    }

    /// Closes the session once the connection has ended and nothing is running; reports the
    /// connection closed once.
    private func closeSessionIfIdle() {
        let toClose = state.withLock { state -> (any SocketSession)?? in
            guard state.ended, state.inFlight.isEmpty, !state.sessionClosed else { return nil }
            state.sessionClosed = true
            return .some(state.session)
        }
        guard let session = toClose else { return }
        session?.close()
        report()
    }

    private func report() {
        let first = state.withLock { state -> Bool in
            defer { state.reported = true }
            return !state.reported
        }
        guard first else { return }
        server.connectionEnded(self)
        server.onChange?(.closed(self))
    }

    private struct EventHeader: Decodable { var event: String }

    static func eventName(_ event: Data) -> String? {
        (try? JSONDecoder().decode(EventHeader.self, from: event))?.event
    }

    /// Runs async host code from this connection's own thread.
    private static func blocking<T: Sendable>(_ body: @escaping @Sendable () async -> T) -> T {
        let result = Mutex<T?>(nil)
        let done = DispatchSemaphore(value: 0)
        Task {
            let value = await body()
            result.withLock { $0 = value }
            done.signal()
        }
        done.wait()
        return result.withLock { $0! }
    }
}
