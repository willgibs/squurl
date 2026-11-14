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
        let work = Task {
            do { finish(.success(try await body())) } catch { finish(.failure(error)) }
        }
        Task {
            try? await Task.sleep(for: patience)
            finish(.failure(TestTimeout(what: what)))
            work.cancel()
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
        default: break
        }
        var result: [String: Any] = ["client": label, "command": command]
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
struct FakeAuthenticator: SocketAuthenticator {
    func authenticate(_ hello: SocketHello, peer: SocketPeer) async -> SocketAuthentication {
        if hello.token == "revoked" {
            return .refused(
                SocketRefusal(reason: "revoked", message: "Access for this tool was turned off."))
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
    private let made = Mutex<[FakeSession]>([])
    private let eventSource: (@Sendable () -> AsyncStream<Data>)?

    init(events: (@Sendable () -> AsyncStream<Data>)? = nil) { eventSource = events }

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
        return .opened(session, library: SocketLibrary(id: "lib_main", name: "Main", root: "/r"))
    }
}

/// A server on a fresh place, with a recorder of connection changes.
struct Rig {
    let place: Place
    let lock: InstanceLock
    let server: SocketServer
    let sessions: FakeSessions
    let closedConnections = Probe()

    init(
        place: Place = Place(), configuration: SocketServer.Configuration = .init(),
        sessions: FakeSessions = FakeSessions()
    ) throws {
        self.place = place
        self.sessions = sessions
        lock = try InstanceLock.acquire(place.location)
        let closed = closedConnections
        server = try SocketServer.start(
            location: place.location, lock: lock, authenticator: FakeAuthenticator(),
            sessions: sessions, configuration: configuration
        ) { change in
            if case .closed = change { closed.hit() }
        }
    }

    func hello(_ label: String = "tool", kind: API.ClientKind = .agent, events: Set<String> = [])
        -> SocketHello
    {
        SocketHello(kind: kind, label: label, name: "Tool", token: "sqt_test", events: events)
    }

    func connect(_ label: String = "tool", events: Set<String> = []) async throws -> SocketClient {
        try await SocketClient.connect(
            location: place.location, hello: hello(label, events: events))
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
    func readLine() async throws -> Data? {
        try await within("a line") {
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

    func shutdownWrite() { shutdown(fd, SHUT_WR) }
}
