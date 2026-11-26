import Darwin
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// Generous: the machine runs several builds at once. Nothing waits on it unless a test fails.
let patience: Duration = .seconds(120)

struct TestTimeout: Error, CustomStringConvertible {
    let what: String
    var description: String { "timed out waiting for \(what)" }
}

/// Runs `body`, failing after `patience`. Tests wait on explicit signals, never on speed.
func within<T: Sendable>(
    _ what: String, _ body: @escaping @Sendable () async throws -> T
) async throws -> T {
    // Not a task group: a group waits for every child, and a blocked read cannot be cancelled,
    // so the timeout would never surface. The first to finish resumes; the other is ignored.
    let once = Mutex<CheckedContinuation<T, any Error>?>(nil)
    return try await withCheckedThrowingContinuation { continuation in
        once.withLock { $0 = continuation }
        let finish: @Sendable (Result<T, any Error>) -> Void = { result in
            once.withLock { slot in
                defer { slot = nil }
                return slot
            }?.resume(with: result)
        }
        let timer = Task {
            guard (try? await Task.sleep(for: patience)) != nil else { return }
            finish(.failure(TestTimeout(what: what)))
        }
        Task {
            do { finish(.success(try await body())) } catch { finish(.failure(error)) }
            timer.cancel()
        }
    }
}

/// A counter tests can wait on.
final class Probe: Sendable {
    private let state = Mutex<(count: Int, waiters: [(Int, CheckedContinuation<Void, Never>)])>(
        (0, []))

    func hit() {
        let ready = state.withLock { state -> [CheckedContinuation<Void, Never>] in
            state.count += 1
            let ready = state.waiters.filter { $0.0 <= state.count }.map(\.1)
            state.waiters.removeAll { $0.0 <= state.count }
            return ready
        }
        for waiter in ready { waiter.resume() }
    }

    var count: Int { state.withLock { $0.count } }

    func wait(for count: Int = 1, _ what: String = "a signal") async throws {
        try await within(what) {
            await withCheckedContinuation { continuation in
                let now = self.state.withLock { state -> Bool in
                    if state.count >= count { return true }
                    state.waiters.append((count, continuation))
                    return false
                }
                if now { continuation.resume() }
            }
        }
    }
}

/// A gate requests wait on until the test opens it.
final class Gate: Sendable {
    private let state = Mutex<(open: Bool, waiters: [CheckedContinuation<Void, Never>])>(
        (false, []))

    func open() {
        let waiters = state.withLock { state in
            state.open = true
            defer { state.waiters.removeAll() }
            return state.waiters
        }
        for waiter in waiters { waiter.resume() }
    }

    func wait() async {
        await withCheckedContinuation { continuation in
            let now = state.withLock { state -> Bool in
                if state.open { return true }
                state.waiters.append(continuation)
                return false
            }
            if now { continuation.resume() }
        }
    }
}

/// A short temporary folder (socket paths must stay under 104 bytes), removed by `remove()`.
struct Place {
    let base: String
    let location: SocketLocation

    init(supportFolder: String? = nil) {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        let base = "/private/tmp/sq-" + name
        self.base = base
        mkdir(base, 0o700)
        location = SocketLocation(
            supportFolder: base + "/" + (supportFolder ?? "S"),
            fallbackFolder: base + "/F")
    }

    func remove() { try? FileManager.default.removeItem(atPath: base) }
}

final class FakeSession: SocketSession {
    let label: String
    let events: AsyncStream<Data>
    let eventSink: AsyncStream<Data>.Continuation?
    let gate: Gate
    let entered = Probe()
    let handled = Probe()
    let closed = Probe()
    let cancelled = Probe()

    init(label: String, gate: Gate, events: AsyncStream<Data>? = nil) {
        self.label = label
        self.gate = gate
        if let events {
            self.events = events
            eventSink = nil
        } else {
            let (stream, sink) = AsyncStream.makeStream(of: Data.self)
            self.events = stream
            eventSink = sink
        }
    }

    func handle(_ request: Data) async -> Data {
        defer { handled.hit() }
        let object = (try? JSONSerialization.jsonObject(with: request)) as? [String: Any] ?? [:]
        let id = object["id"] as? String ?? ""
        let command = object["command"] as? String ?? ""
        let params = object["params"] as? [String: Any] ?? [:]
        switch command {
        case "test.block":
            entered.hit()
            await gate.wait()
        case "test.cancel":
            entered.hit()
            await withTaskCancellationHandler {
                await gate.wait()
            } onCancel: {
                self.cancelled.hit()
            }
        case "test.deep":
            // An answer nested `depth` arrays deep, as a broken or impostor app might send.
            let depth = params["depth"] as? Int ?? 0
            let deep = String(repeating: "[", count: depth) + String(repeating: "]", count: depth)
            return Data(#"{"status":"ok","id":"\#(id)","result":{"deep":\#(deep)}}"#.utf8)
        default: break
        }
        var result: [String: Any] = ["client": label, "command": command]
        if let batch = object["batchId"] { result["batchId"] = batch }
        if let size = params["size"] as? Int {
            result["blob"] = String(repeating: "x", count: size)
        }
        return try! JSONSerialization.data(
            withJSONObject: ["status": "ok", "id": id, "result": result])
    }

    func close() {
        eventSink?.finish()
        closed.hit()
    }
}

/// Accepts every token except `revoked`; the identity's label and kind come from `hello`.
/// Without a token it runs the pairing exchange: `unpaired`, a `pair` line, `pairing`, then
/// `paired` once `decision` opens (pairing label `cursor` is declined). Token `slow` waits on
/// `decision` before answering.
final class FakeAuthenticator: SocketAuthenticator {
    let decision = Gate()
    let asked = Probe()
    let cancelled = Probe()

    func authenticate(
        _ hello: SocketHello, peer: SocketPeer, handshake: SocketHandshake
    ) async -> SocketAuthentication {
        if hello.token == "revoked" {
            return .refused(
                SocketRefusal(reason: "revoked", message: "Access for this tool was turned off."))
        }
        if hello.token == "slow" {
            asked.hit()
            await withTaskCancellationHandler {
                await decision.wait()
            } onCancel: {
                self.cancelled.hit()
            }
        }
        if hello.token == nil {
            handshake.send(control: Data(#"{"control":"unpaired","canRequest":true}"#.utf8))
            guard case .line(let line) = await handshake.receive(within: .seconds(30)),
                json(line)["control"] as? String == "pair"
            else {
                return .refused(SocketRefusal(reason: "pairing_timeout", message: "No pair."))
            }
            handshake.send(control: Data(#"{"control":"pairing","state":"pending"}"#.utf8))
            asked.hit()
            await decision.wait()
            if hello.label == "cursor" {
                return .refused(SocketRefusal(reason: "denied", message: "Not allowed."))
            }
            handshake.send(control: Data(#"{"control":"paired","label":"\#(hello.label)"}"#.utf8))
        }
        return .client(
            SocketClientIdentity(
                id: "cli_" + hello.label, label: hello.label, name: hello.name, kind: hello.kind,
                scopes: [.read, .add]))
    }
}

final class FakeSessions: SocketSessionProvider {
    let gate = Gate()
    let opened = Probe()
    /// Opening waits on this gate when `holdOpening` is set.
    let openingGate = Gate()
    let holdOpening: Bool
    private let made = Mutex<[FakeSession]>([])
    private let eventSource: (@Sendable () -> AsyncStream<Data>)?

    init(events: (@Sendable () -> AsyncStream<Data>)? = nil, holdOpening: Bool = false) {
        eventSource = events
        self.holdOpening = holdOpening
    }

    var sessions: [FakeSession] { made.withLock { $0 } }

    func openSession(
        for client: SocketClientIdentity, hello: SocketHello, peer: SocketPeer
    ) async -> SocketSessionOpening {
        if let library = hello.library, library != "lib_main" {
            return .refused(
                SocketRefusal(reason: "library_mismatch", message: "Another library is open."))
        }
        let session = FakeSession(label: client.label, gate: gate, events: eventSource?())
        made.withLock { $0.append(session) }
        opened.hit()
        if holdOpening { await openingGate.wait() }
        return .opened(session, library: SocketLibrary(id: "lib_main", name: "Main", root: "/r"))
    }
}

/// Connection changes in the order they were reported.
final class Changes: Sendable {
    private let list = Mutex<[String]>([])
    func add(_ change: String) { list.withLock { $0.append(change) } }
    var all: [String] { list.withLock { $0 } }
}

/// A server on a fresh place, with a recorder of connection changes.
struct Rig {
    let place: Place
    let lock: InstanceLock
    let server: SocketServer
    let sessions: FakeSessions
    let authenticator = FakeAuthenticator()
    let openedConnections = Probe()
    let closedConnections = Probe()
    /// `opened` and `closed` changes in the order they were reported.
    let changes = Changes()

    init(
        place: Place = Place(), configuration: SocketServer.Configuration = .init(),
        sessions: FakeSessions = FakeSessions()
    ) throws {
        self.place = place
        self.sessions = sessions
        lock = try InstanceLock.acquire(place.location)
        let (opened, closed, changes) = (openedConnections, closedConnections, changes)
        server = try SocketServer.start(
            location: place.location, lock: lock, authenticator: authenticator,
            sessions: sessions, configuration: configuration
        ) { change in
            switch change {
            case .opened(let connection):
                changes.add("opened \(connection.client?.label ?? "?")")
                opened.hit()
            case .closed(let connection):
                changes.add("closed \(connection.client?.label ?? "?")")
                closed.hit()
            }
        }
    }

    func hello(_ label: String = "tool", kind: API.ClientKind = .agent, events: Set<String> = [])
        -> SocketHello
    {
        SocketHello(kind: kind, label: label, name: "Tool", token: "sqt_test", events: events)
    }

    func connect(_ label: String = "tool", events: Set<String> = []) async throws -> SocketClient {
        try await within("connect \(label)") {
            try await SocketClient.connect(
                location: place.location, hello: hello(label, events: events))
        }
    }

    func finish() {
        server.stop()
        place.remove()
    }
}

func request(_ id: String, _ command: String = "test.echo", size: Int? = nil) -> Data {
    var params: [String: Any] = [:]
    if let size { params["size"] = size }
    return try! JSONSerialization.data(
        withJSONObject: ["v": 1, "id": id, "command": command, "params": params])
}

/// A request's answer, failing the test (not stalling it) if none comes.
func answer(_ client: SocketClient, _ envelope: Data) async throws -> [String: Any] {
    let line = try await within("an answer") { try await client.request(envelope) }
    return json(line)
}

/// The next element of a stream, failing the test if none comes.
func next(_ stream: AsyncStream<Data>, _ what: String = "an event") async throws -> Data? {
    try await within(what) {
        var iterator = stream.makeAsyncIterator()
        return await iterator.next()
    }
}

/// Waits for a task's value, failing the test if it never ends.
func value<T: Sendable>(_ task: Task<T, any Error>, _ what: String = "a task") async throws -> T {
    try await within(what) { try await task.value }
}

func json(_ line: Data) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
}

/// A socket driven byte by byte. Blocking calls run on their own thread, so they never hold a
/// thread of the shared pool the server's tasks need.
final class RawSocket: Sendable {
    let fd: Int32
    private let buffer = Mutex(Data())

    init(path: String) throws {
        fd = try Posix.streamSocket()
        let result = try Posix.withAddress(path) { Darwin.connect(fd, $0, $1) }
        guard result == 0 else { throw SystemCallError("connect") }
    }

    deinit { Darwin.close(fd) }

    private func offThread<T: Sendable>(_ body: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { continuation in
            Thread { continuation.resume(returning: body()) }.start()
        }
    }

    func write(_ data: Data) async throws {
        let fd = self.fd
        let failed = await offThread {
            data.withUnsafeBytes { raw in (try? Posix.writeAll(fd, raw)) == nil }
        }
        if failed { throw SystemCallError("write") }
    }

    func writeLine(_ data: Data) async throws { try await write(data + Data([0x0A])) }

    /// The next line, or nil at end of file.
    func readLine(_ what: String = "a line") async throws -> Data? {
        try await within(what) {
            await self.offThread { self.blockingReadLine() }
        }
    }

    private func blockingReadLine() -> Data? {
        var chunk = [UInt8](repeating: 0, count: 65536)
        while true {
            let line = buffer.withLock { buffer -> Data? in
                guard let index = buffer.firstIndex(of: 0x0A) else { return nil }
                let line = Data(buffer[buffer.startIndex..<index])
                buffer = Data(buffer[(index + 1)...])
                return line
            }
            if let line { return line }
            // A bounded poll first: macOS can lose the wake-up of a blocked read (see
            // `LineChannel.recheckMilliseconds`); a read after a ready poll does not block.
            while !Posix.waitReadable(fd, milliseconds: 1000) {}
            let count = chunk.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress!, $0.count) }
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { return nil }
            buffer.withLock { $0.append(contentsOf: chunk[..<count]) }
        }
    }

    /// Sends `hello` and returns the answer.
    func handshake(_ hello: SocketHello) async throws -> [String: Any] {
        try await writeLine(hello.encoded())
        return json(try #require(try await readLine()))
    }

    func shutdownWrite() {
        let result = shutdown(fd, SHUT_WR)
        let code = errno
        #expect(result == 0, "shutdown(SHUT_WR) failed: errno \(code)")
    }
}
