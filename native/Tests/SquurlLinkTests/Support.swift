import Darwin
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// A fake app on a socket in a temporary folder: every connection runs `script` on its own
/// thread. Reads are bounded, so a script that waits for a line the link never sends fails
/// instead of hanging the run.
final class FakeApp: Sendable {
    let base: String
    let path: String
    let location: SocketLocation
    private let listener: Int32
    private let connections = Mutex(0)
    private let script: @Sendable (Peer, Int) -> Void

    var connectionCount: Int { connections.withLock { $0 } }

    init(_ script: @escaping @Sendable (Peer, Int) -> Void) throws {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        base = "/private/tmp/sql-" + name
        mkdir(base, 0o700)
        mkdir(base + "/credentials", 0o700)
        path = base + "/core.sock"
        location = SocketLocation(supportFolder: base, fallbackFolder: nil, override: path)
        self.script = script
        listener = try Posix.streamSocket()
        let bound = try Posix.withAddress(path) { Darwin.bind(listener, $0, $1) }
        guard bound == 0, Darwin.listen(listener, 8) == 0 else { throw SystemCallError("listen") }
        let thread = Thread { [self] in acceptLoop() }
        thread.start()
    }

    /// A folder with no socket in it: the app is not running.
    static func absent() -> SocketLocation {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        return SocketLocation(
            supportFolder: "/private/tmp/sql-none-" + name, fallbackFolder: nil,
            override: "/private/tmp/sql-none-" + name + "/core.sock")
    }

    func writeToken(_ label: String, _ token: String) {
        FileManager.default.createFile(
            atPath: base + "/credentials/" + label + ".token", contents: Data((token + "\n").utf8),
            attributes: [.posixPermissions: 0o600])
    }

    func stop() {
        Darwin.shutdown(listener, SHUT_RDWR)
        Darwin.close(listener)
        try? FileManager.default.removeItem(atPath: base)
    }

    private func acceptLoop() {
        while true {
            let fd = Darwin.accept(listener, nil, nil)
            guard fd >= 0 else { return }
            let index = connections.withLock { count in
                defer { count += 1 }
                return count
            }
            let script = self.script
            Thread {
                let peer = Peer(fd: fd)
                script(peer, index)
                peer.close()
            }.start()
        }
    }
}

/// The app's end of one connection.
final class Peer: @unchecked Sendable {
    let fd: Int32
    private var buffer = Data()
    private var closed = false

    init(fd: Int32) { self.fd = fd }

    /// The next line as a JSON object, or nil at end of file or after `seconds`.
    func read(within seconds: Double = 20) -> [String: Any]? {
        let deadline = Date().addingTimeInterval(seconds)
        while true {
            if let newline = buffer.firstIndex(of: 0x0A) {
                let line = buffer[buffer.startIndex..<newline]
                buffer = Data(buffer[buffer.index(after: newline)...])
                return (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
            }
            let left = deadline.timeIntervalSinceNow
            guard left > 0, Posix.waitReadable(fd, milliseconds: Int32(min(left, 1) * 1000))
            else {
                if left <= 0 { return nil }
                continue
            }
            var chunk = [UInt8](repeating: 0, count: 65_536)
            let n = Darwin.read(fd, &chunk, chunk.count)
            if n < 0, errno == EINTR || errno == EAGAIN { continue }
            guard n > 0 else { return nil }
            buffer.append(contentsOf: chunk[0..<n])
        }
    }

    func write(_ line: String) {
        Data((line + "\n").utf8).withUnsafeBytes { _ = try? Posix.writeAll(fd, $0) }
    }

    /// Reads `hello` and answers `welcome`; returns the hello.
    @discardableResult
    func welcome(batch: String? = nil, state: String = "active") -> [String: Any]? {
        guard let hello = read(), hello["control"] as? String == "hello" else { return nil }
        let client = hello["client"] as? [String: Any] ?? [:]
        write(
            Self.welcomeLine(label: client["label"] as? String ?? "?", batch: batch, state: state))
        return hello
    }

    static func welcomeLine(label: String, batch: String? = nil, state: String = "active")
        -> String
    {
        let batchJSON = batch.map { "\"\($0)\"" } ?? "null"
        return
            #"{"control":"welcome","protocol":1,"apiVersion":"0.3.1","session":"s-1","client":{"id":"cli_01JD3S00000000000000000000","label":""#
            + label
            + #"","name":"Test Agent","kind":"agent","scopes":["read","add"]},"state":""# + state
            + #"","batchId":"# + batchJSON
            + #","library":{"id":"lib_01JD3R00000000000000000000","name":"Main","root":"/private/tmp/lib"},"limits":{"maxFrameBytes":33554432,"maxInFlight":64}}"#
    }

    func close() {
        guard !closed else { return }
        closed = true
        Posix.shutdownBoth(fd)
        Darwin.close(fd)
    }
}

func request(_ id: String, _ command: String = "library.info") -> Data {
    Data(#"{"v":1,"id":"\#(id)","command":"\#(command)","params":{}}"#.utf8)
}

func object(_ data: Data) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
}

func errorOf(_ data: Data) -> (code: String?, reason: String?, retryable: Bool?) {
    let error = object(data)["error"] as? [String: Any]
    return (
        error?["code"] as? String, (error?["details"] as? [String: Any])?["reason"] as? String,
        error?["retryable"] as? Bool
    )
}

/// One JSON object handed from a fake app's thread to the test.
final class Captured: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [String: Any]?

    var value: [String: Any]? { lock.withLock { stored } }
    func set(_ value: [String: Any]?) { lock.withLock { stored = value } }
}
