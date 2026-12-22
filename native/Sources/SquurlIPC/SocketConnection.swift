import Darwin
import Dispatch
import Foundation
import SquurlModels
import Synchronization

/// A session whose client can be paused. While `eventsHeld` is true its connection writes no
/// event line; `control` lines still go out, so the client learns it is paused and resumed.
protocol SocketEventHold: AnyObject, Sendable {
    var eventsHeld: Bool { get }
}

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
        var inFlight: [Int: (id: String?, bytes: Int, task: Task<Void, Never>?)] = [:]
        var inFlightBytes = 0
        /// The ids of answers taken off `inFlight` but not yet queued; the channel is not finished
        /// under them.
        var answering: [Int: String?] = [:]
        var nextToken = 0
        var eventPump: Task<Void, Never>?
        /// Event lines dropped because the client was paused when each was due.
        var heldEvents = 0
        /// Host code the handshake is waiting on (authenticator, session provider); cancelled
        /// when the connection ends so a pairing prompt can be withdrawn.
        var hostTask: Task<Void, Never>?
        var reported = false
        /// `.opened` has been reported; `.closed` is reported only after it.
        var openReported = false
        /// The connection ended while `.opened` was being reported.
        var closeDeferred = false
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
    /// The session the provider opened, once there is one.
    var session: (any SocketSession)? { state.withLock { $0.session } }
    /// What the client said in `hello`.
    public var hello: SocketHello? { state.withLock { $0.hello } }
    /// Event lines dropped so far because the client was paused (tests wait on it).
    var heldEvents: Int { state.withLock { $0.heldEvents } }

    /// Sends one host-made `control` line (a JSON object) to a client that has had `welcome`.
    /// False before `welcome` (the authenticator talks through `SocketHandshake` instead) and
    /// once the connection is closing.
    @discardableResult
    public func send(control line: Data) -> Bool {
        guard state.withLock({ !$0.ended && $0.client != nil }) else { return false }
        return channel.send(line)
    }

    /// Ends the connection with `bye`: nothing more is read, requests still running finish but
    /// their answers are dropped, and the socket closes once the line is written (or once the
    /// peer has read nothing for the grace period).
    public func bye(reason: String, message: String? = nil) {
        end(with: Control.bye(reason, message: message))
    }

    /// Unwritten bytes at their peak (tests check back-pressure with it).
    var peakPendingBytes: Int { channel.peakPendingBytes }
    /// The socket has been shut down and will write nothing more.
    var isClosed: Bool { channel.isWriterDone }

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
        let deadline = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + config.helloTimeout.nanoseconds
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
            case .frameRefused(let message):
                end(with: Control.bye("frame_too_large", message: message))
                return false
            case .hello(let parsed):
                hello = parsed
            }
        }
        state.withLock { $0.hello = hello }
        let peer = self.peer
        let server = self.server
        // Closing a client's connections (revoke, agents off) races with a handshake already
        // under way; the server refuses this one at `admit` if the close came after this point.
        let epoch = server.handshakeEpoch()
        let conversation = SocketHandshake(channel: channel) { [self] in
            end(with: Control.bye("frame_too_large"))
        }
        let authentication = host(serving: conversation) {
            await server.authenticator.authenticate(hello, peer: peer, handshake: conversation)
        }
        // Ended meanwhile (bye, peer gone, a line too long): its line has been sent.
        guard !isEnded else { return closeAfterHandshake() }
        let client: SocketClientIdentity
        switch authentication {
        case .refused(let refusal):
            end(with: Control.refused(refusal))
            return false
        case .closed:
            end(with: nil)
            return false
        case .client(let identity):
            client = identity
        }
        if let refusal = server.admit(self, clientID: client.id, since: epoch) {
            end(with: Control.refused(refusal))
            return false
        }
        let opening = host {
            await server.sessions.openSession(for: client, hello: hello, peer: peer)
        }
        let session: any SocketSession
        let library: SocketLibrary
        switch opening {
        case .refused(let refusal):
            end(with: Control.refused(refusal))
            return false
        case .opened(let opened, let openedLibrary):
            session = opened
            library = openedLibrary
        }
        let sessionID = "s-" + String(UInt32.random(in: 0...UInt32.max), radix: 16)
        let welcome = Control.welcome(
            session: sessionID, client: client, library: library,
            maxFrameBytes: config.maxFrameBytes, maxInFlight: config.maxInFlight)
        // The session is recorded even when the connection ended meanwhile, so it is closed
        // exactly once: here if the end already ran, by the end otherwise.
        let open = state.withLock { state -> Bool? in
            if state.ended && state.sessionClosed { return nil }
            state.session = session
            guard !state.ended else { return false }
            state.client = client
            state.sessionID = sessionID
            return true
        }
        guard let open else {
            session.close()
            return false
        }
        // A `bye` (server stopping, client revoked) during the handshake wins.
        guard open, channel.send(welcome) else {
            closeSessionIfIdle()
            return false
        }
        channel.setReadLimits(maxLine: config.maxFrameBytes, hardCap: config.hardCapBytes)
        startEvents(session, wanted: hello.events)
        server.onChange?(.opened(self))
        let closeNow = state.withLock { state -> Bool in
            state.openReported = true
            return state.closeDeferred
        }
        if closeNow { server.onChange?(.closed(self)) }
        return true
    }

    private var isEnded: Bool { state.withLock { $0.ended } }

    /// The connection ended while host code ran.
    private func closeAfterHandshake() -> Bool {
        end(with: nil)
        return false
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
        // Counted before any parse (the session parses again, recursively): a line nested past
        // the contract's limit is answered unread, with its id when one can be scanned. The size
        // is the framer's.
        if let refusal = JSONGuard.check(line, maxBytes: .max) {
            let message = "the line \(refusal)"
            channel.send(
                Control.errorResponse(
                    id: idOfUnread(line), code: .invalid, message: message,
                    issues: [API.ValidationIssue(path: "$", message: message)],
                    reason: refusal.reason))
            return
        }
        let header = LineHeader.read(line)
        guard header.isObject else {
            channel.send(Control.unreadable(id: idOfUnread(line)))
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
        // `header` is read leniently (it does not look inside other strings and numbers). A line the
        // session could not read is refused under its own id, but not under one that is waiting.
        if let id = header.id, isUnanswered(id), Control.object(line) == nil {
            channel.send(Control.unreadable(id: nil))
            return
        }
        let maxInFlight = server.configuration.maxInFlight
        let maxBytes = server.configuration.maxInFlightBytes
        // Bounded by count and by the bytes held for requests still running, so 64 requests of
        // 32 MiB each cannot pin 2 GiB per connection.
        let reserved = state.withLock { state -> (Int, any SocketSession)? in
            guard !state.ended, let session = state.session,
                state.inFlight.count < maxInFlight,
                state.inFlight.isEmpty || state.inFlightBytes + line.count <= maxBytes
            else { return nil }
            let token = state.nextToken
            state.nextToken += 1
            state.inFlight[token] = (header.id, line.count, nil)
            state.inFlightBytes += line.count
            return (token, session)
        }
        guard let (token, session) = reserved else {
            channel.send(
                Control.errorResponse(
                    id: header.id, code: .libraryLocked,
                    message: "too many requests are already waiting; retry when one is answered",
                    retryable: true, reason: "busy"))
            return
        }
        let channel = self.channel
        let task = Task { [self] in
            let response = await session.handle(line)
            // The slot is free before the answer is queued, so a client that sends its next
            // request as soon as it reads this answer is never told `busy`.
            let deliver = state.withLock { state -> Bool in
                if let removed = state.inFlight.removeValue(forKey: token) {
                    state.inFlightBytes -= removed.bytes
                }
                state.answering.updateValue(header.id, forKey: token)
                return !state.ended || state.finishWhenIdle
            }
            if deliver { channel.send(response) }
            answered(token)
        }
        state.withLock { state in
            if state.inFlight[token] != nil { state.inFlight[token]?.task = task }
        }
    }

    /// The id to refuse a line under that was not read as a request, when it is certain. Never the
    /// id of a request whose own answer is still to come: its caller would take the refusal for that
    /// answer (a `cancel` line carries such an id too).
    private func idOfUnread(_ line: Data) -> String? {
        JSONGuard.topLevelID(line).flatMap { isUnanswered($0) ? nil : $0 }
    }

    private func isUnanswered(_ id: String) -> Bool {
        state.withLock { state in
            state.inFlight.values.contains { $0.id == id } || state.answering.values.contains(id)
        }
    }

    private func answered(_ token: Int) {
        let finish = state.withLock { state -> Bool in
            state.answering.removeValue(forKey: token)
            return state.inFlight.isEmpty && state.answering.isEmpty && state.finishWhenIdle
        }
        if finish { finishChannel(with: nil) }
        closeSessionIfIdle()
    }

    private func startEvents(_ session: any SocketSession, wanted: Set<String>) {
        guard !wanted.isEmpty else { return }
        let channel = self.channel
        let hold = session as? any SocketEventHold
        // True while the client is paused: the line is counted as dropped, never kept for later.
        let held: @Sendable () -> Bool = { [weak self] in
            guard hold?.eventsHeld == true else { return false }
            self?.state.withLock { $0.heldEvents += 1 }
            return true
        }
        let pump = Task {
            for await event in session.events {
                guard let name = Self.eventName(event), wanted.contains(name) else { continue }
                // Asked before waiting for room, so a paused client's events are dropped as they
                // come and never back up behind a full channel, and again as the line is
                // written, so nothing reaches a client paused while the pump waited.
                if held() { continue }
                guard await channel.waitForCapacity() else { break }
                if held() { continue }
                guard channel.send(event) else { break }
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
            return (state.eventPump, state.inFlight.isEmpty && state.answering.isEmpty)
        }
        pump?.cancel()
        if idle { finishChannel(with: nil) }
        closeSessionIfIdle()
    }

    /// Stops reading and answering, sends `last` (if any) and closes after it.
    private func end(with last: Data?) {
        let (pump, hostTask, already) = state.withLock {
            state -> (Task<Void, Never>?, Task<Void, Never>?, Bool) in
            defer {
                state.ended = true
                state.finishWhenIdle = false
            }
            return (state.eventPump, state.hostTask, state.ended && !state.finishWhenIdle)
        }
        pump?.cancel()
        hostTask?.cancel()
        if !already { finishChannel(with: last) }
        closeSessionIfIdle()
    }

    /// Writes what is queued (and `last`), then closes; a peer that stops reading is dropped
    /// after the grace period without progress.
    private func finishChannel(with last: Data?) {
        channel.finish(with: last)
        channel.abortWhenStalled(period: server.configuration.closeGrace)
    }

    /// Closes the session once the connection has ended and nothing is running; reports the
    /// connection closed once.
    private func closeSessionIfIdle() {
        let toClose = state.withLock { state -> (any SocketSession)?? in
            guard state.ended, state.inFlight.isEmpty, state.answering.isEmpty, !state.sessionClosed
            else { return nil }
            state.sessionClosed = true
            return .some(state.session)
        }
        guard let session = toClose else { return }
        session?.close()
        report()
    }

    private func report() {
        let (first, opened) = state.withLock { state -> (Bool, Bool) in
            defer { state.reported = true }
            if !state.reported && !state.openReported && state.client != nil {
                // Welcome went out and `.opened` is on its way: `.closed` follows it.
                state.closeDeferred = true
            }
            return (!state.reported, state.openReported)
        }
        guard first else { return }
        server.connectionEnded(self)
        if opened { server.onChange?(.closed(self)) }
    }

    private struct EventHeader: Decodable { var event: String }

    static func eventName(_ event: Data) -> String? {
        (try? JSONDecoder().decode(EventHeader.self, from: event))?.event
    }

    /// Runs async host code from this connection's own thread, serving `conversation` while
    /// it runs. The task is cancelled if the connection ends meanwhile; its result is returned
    /// anyway (an opened session must still be closed).
    private func host<T: Sendable>(
        serving conversation: SocketHandshake? = nil,
        _ body: @escaping @Sendable () async -> T
    ) -> T {
        let result = Mutex<T?>(nil)
        let done = DispatchSemaphore(value: 0)
        let task = Task {
            let value = await body()
            result.withLock { $0 = value }
            conversation?.finish()
            done.signal()
        }
        let ended = state.withLock { state -> Bool in
            state.hostTask = task
            return state.ended
        }
        if ended { task.cancel() }
        conversation?.serve()
        done.wait()
        state.withLock { $0.hostTask = nil }
        return result.withLock { $0! }
    }
}

/// The exchange between `hello` and `welcome`, for the authenticator: the pairing flow sends
/// `unpaired`, reads `pair`, sends `pairing` and `paired` through it. Lines read here are at most
/// the `hello` limit; a longer one ends the connection with `bye frame_too_large`.
///
/// The connection's reader thread does the reading, one `receive` at a time, so nothing else
/// ever reads the socket.
public final class SocketHandshake: @unchecked Sendable {
    public enum Input: Sendable, Equatable {
        /// One line, without its newline.
        case line(Data)
        /// The peer closed, or the connection ended.
        case closed
        /// Nothing arrived in the time given.
        case timeout
    }

    private let channel: LineChannel
    private let overflowed: @Sendable () -> Void
    private let condition = NSCondition()
    // Guarded by `condition`.
    private var request: (deadline: UInt64, reply: CheckedContinuation<Input, Never>)?
    private var finished = false
    /// Touched only by the reader thread.
    private var atEnd = false

    init(channel: LineChannel, overflowed: @escaping @Sendable () -> Void) {
        self.channel = channel
        self.overflowed = overflowed
    }

    /// Sends one `control` line (a JSON object). False once the connection is closing.
    @discardableResult
    public func send(control line: Data) -> Bool { channel.send(line) }

    /// The client's next line. One call at a time; a second concurrent call gets `.closed`.
    public func receive(within timeout: Duration) async -> Input {
        let deadline = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + timeout.nanoseconds
        return await withCheckedContinuation { continuation in
            condition.lock()
            guard !finished, request == nil else {
                condition.unlock()
                continuation.resume(returning: .closed)
                return
            }
            request = (deadline, continuation)
            condition.broadcast()
            condition.unlock()
        }
    }

    /// The authenticator returned.
    func finish() {
        condition.lock()
        finished = true
        let orphan = request
        request = nil
        condition.broadcast()
        condition.unlock()
        orphan?.reply.resume(returning: .closed)
    }

    /// Reader thread: answers `receive` calls until `finish`.
    func serve() {
        while true {
            condition.lock()
            while !finished && request == nil { condition.wait() }
            guard !finished, let (deadline, _) = request else {
                condition.unlock()
                return
            }
            condition.unlock()
            let input = atEnd ? .closed : read(until: deadline)
            condition.lock()
            let reply = request?.reply
            request = nil
            condition.unlock()
            reply?.resume(returning: input)
        }
    }

    private func read(until deadline: UInt64) -> Input {
        switch channel.read(until: deadline) {
        case .timeout: return .timeout
        case .end:
            atEnd = true
            return .closed
        case .frame(.line(let line)): return .line(line)
        case .frame(.tooLarge), .frame(.overflow):
            atEnd = true
            overflowed()
            return .closed
        }
    }
}
