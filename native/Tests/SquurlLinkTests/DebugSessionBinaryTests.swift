import Foundation
import Synchronization
import Testing

#if DEBUG
    private let debugSessionBuild = true
#else
    private let debugSessionBuild = false
#endif

/// A whole debug session from the BUILT helpers, pointed at a temporary folder by
/// `SQUURL_SUPPORT` alone (no `SQUURL_SOCKET`): `squurl rpc --service` stands in for the app,
/// the debug `squurl` reaches it, and the debug `SquurlNativeHost` relays a framed `items.add`
/// to it, then spools into `<folder>/Inbox` once nothing listens. Nothing here touches the
/// person's support folder: a release build of the tests skips the suite, and the helpers must
/// carry the override's name before either is started (a release helper would ignore it and
/// reach the person's socket and Inbox).
@Suite(.enabled(if: debugSessionBuild, "the helpers honour SQUURL_SUPPORT only in a debug build"))
struct DebugSessionBinaryTests {
    static let origin = "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"

    /// The built `squurl` and `SquurlNativeHost`, only when both are debug builds that carry the
    /// override's name; otherwise the test fails before starting either.
    static func debugHelpers() throws -> (squurl: String, host: String) {
        let squurl = try #require(MCPCommandTests.executable, "squurl beside the tests")
        let host = try #require(Self.nativeHost, "SquurlNativeHost beside the tests")
        for binary in [squurl, host] {
            let bytes = try Data(contentsOf: URL(fileURLWithPath: binary))
            try #require(
                bytes.range(of: Data("SQUURL_SUPPORT\u{0}".utf8)) != nil,
                "\(binary) is not a debug build; it would ignore SQUURL_SUPPORT")
        }
        return (squurl, host)
    }

    /// `SquurlNativeHost` beside the tests, as `squurl` is.
    static var nativeHost: String? {
        MCPCommandTests.executable.map {
            ($0 as NSString).deletingLastPathComponent + "/SquurlNativeHost"
        }.flatMap { FileManager.default.isExecutableFile(atPath: $0) ? $0 : nil }
    }

    /// The debug helpers hold the override's name as plain bytes; the build checks the release
    /// ones do not, so this proves that check looks for something real.
    @Test func theDebugHelpersCarryTheOverrideNames() throws {
        for binary in try [Self.debugHelpers().squurl, Self.debugHelpers().host] {
            let bytes = try Data(contentsOf: URL(fileURLWithPath: binary))
            #expect(bytes.range(of: Data("SQUURL_SOCKET\u{0}".utf8)) != nil, "\(binary)")
        }
    }

    @Test func theDebugToolAndHostUseTheSessionFolder() async throws {
        let (squurl, nativeHost) = try Self.debugHelpers()
        let base = "/private/tmp/sqd-" + String(UInt32.random(in: 0...UInt32.max), radix: 36)
        try FileManager.default.createDirectory(
            atPath: base, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(atPath: base) }
        let support = base + "/s"
        // SQUURL_SUPPORT alone names the session. The home is moved too (`NSHomeDirectory`
        // follows CFFIXED_USER_HOME, not HOME), so even a helper that dropped the variable would
        // land in this folder's `Squurl Debug`, never the person's.
        var environment = ProcessInfo.processInfo.environment
        environment["SQUURL_SOCKET"] = nil
        environment["SQUURL_SUPPORT"] = support
        environment["CFFIXED_USER_HOME"] = base + "/home"

        let service = Process()
        service.executableURL = URL(fileURLWithPath: squurl)
        service.arguments = [
            "rpc", "--stdio", "--library", base + "/lib", "--service", support,
            "--extension-origin", Self.origin,
        ]
        service.environment = environment
        let input = Pipe()
        let output = Pipe()
        service.standardInput = input
        service.standardOutput = output
        service.standardError = FileHandle.nullDevice
        let received = Mutex(Data())
        output.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            // Nothing to read is the end; a handler left in place there is called without pause.
            if chunk.isEmpty { handle.readabilityHandler = nil }
            received.withLock { $0.append(chunk) }
        }
        try service.run()
        defer {
            output.fileHandleForReading.readabilityHandler = nil
            if service.isRunning { service.terminate() }
        }
        func send(_ line: String) { input.fileHandleForWriting.write(Data((line + "\n").utf8)) }
        send(
            #"open app {"name":"Squurl","kind":"app","scopes":["read","add","organize","canvas","settings","destroy"]}"#
        )
        let socket = support + "/run/core.sock"
        for _ in 0..<200 where !FileManager.default.fileExists(atPath: socket) {
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(FileManager.default.fileExists(atPath: socket))

        // The tool found the session's socket: refused as unpaired (4), not "not open" (3).
        let unpaired = try await Self.exitCode(squurl, ["search", "x"], base, environment)
        #expect(unpaired == 4)

        // What turning on the development extension does in the app: its client and token, and
        // the list of origins the host serves.
        send(
            #"req app {"v":1,"id":"c","command":"clients.create","params":{"kind":"extension","label":"extension","name":"Browser extension","scopes":["read","add"],"setup":"extension"}}"#
        )
        let token = support + "/credentials/extension.token"
        for _ in 0..<200 where !FileManager.default.fileExists(atPath: token) {
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(FileManager.default.fileExists(atPath: token))
        try Data(#"{"v":1,"origins":["\#(Self.origin)"]}"#.utf8).write(
            to: URL(fileURLWithPath: support + "/credentials/extension-origins.json"))

        func add(_ id: String, width: Int = 4) -> Data {
            let svg = Data(
                #"<svg xmlns="http://www.w3.org/2000/svg" width="\#(width)" height="3"><rect width="4" height="3"/></svg>"#
                    .utf8)
            let body: [String: Any] = [
                "v": 1, "id": id, "command": "items.add",
                "params": [
                    "inputs": [
                        [
                            "kind": "data", "mime": "image/svg+xml",
                            "base64": svg.base64EncodedString(),
                        ]
                    ]
                ],
            ]
            return try! JSONSerialization.data(withJSONObject: body)
        }
        let relayed = try await Self.relay(nativeHost, add("r1"), environment)
        let outcome = ((relayed["result"] as? [String: Any])?["outcomes"] as? [[String: Any]])?
            .first
        #expect(outcome?["status"] as? String == "added", "\(relayed)")

        // The service is there and gets no time at all: the host keeps the capture, and the service adds
        // it by itself once it goes on, once, with no new start.
        func total(_ id: String) async throws -> Int? {
            send(#"req app {"v":1,"id":"\#(id)","command":"items.query","params":{}}"#)
            for _ in 0..<200 {
                let lines = received.withLock { String(decoding: $0, as: UTF8.self) }
                    .split(separator: "\n")
                for line in lines where line.hasPrefix("res app ") {
                    let answer = jsonObject(String(line.dropFirst(8)))
                    guard answer?["id"] as? String == id else { continue }
                    return (answer?["result"] as? [String: Any])?["total"] as? Int
                }
                try await Task.sleep(for: .milliseconds(50))
            }
            return nil
        }
        do {
            kill(service.processIdentifier, SIGSTOP)
            defer { kill(service.processIdentifier, SIGCONT) }
            let kept = try await Self.relay(nativeHost, add("s1", width: 5), environment)
            #expect(kept["host"] as? String == "queued", "\(kept)")
            let new = try FileManager.default.contentsOfDirectory(atPath: support + "/Inbox/new")
            #expect(new.count == 1)
        }
        var count = 0
        for n in 0..<600 where count < 2 {
            count = try await total("t\(n)") ?? 0
            if count < 2 { try await Task.sleep(for: .milliseconds(50)) }
        }
        #expect(count == 2)
        for folder in ["new", "processing", "failed"] {
            let left = try FileManager.default.contentsOfDirectory(
                atPath: support + "/Inbox/" + folder)
            #expect(left.filter { !$0.hasPrefix(".") }.isEmpty, "\(folder)")
        }

        // Nothing listening: the host spools into the session's Inbox.
        try? input.fileHandleForWriting.close()
        service.terminate()
        // Not `waitUntilExit`: after an `await`, so on another thread than `run()`, it can miss the
        // exit and wait for ever.
        for _ in 0..<500 where service.isRunning { try await Task.sleep(for: .milliseconds(20)) }
        #expect(!service.isRunning)
        try? FileManager.default.removeItem(atPath: socket)
        let queued = try await Self.relay(nativeHost, add("q1"), environment)
        #expect(queued["host"] as? String == "queued", "\(queued)")
        let waiting = try FileManager.default.contentsOfDirectory(atPath: support + "/Inbox/new")
        #expect(waiting.count == 1)
        let closed = try await Self.exitCode(squurl, ["search", "x"], base, environment)
        #expect(closed == 3)
    }

    /// Runs the built tool to its end in `folder` with stdin closed; its exit code.
    static func exitCode(
        _ executable: String, _ arguments: [String], _ folder: String,
        _ environment: [String: String]
    ) async throws -> Int32 {
        let process = try LineProcess(
            executable, arguments, environment: environment, folder: folder)
        defer { process.stop() }
        return await process.finish()
    }

    /// Runs the host as Chrome does (origin as its argument), sends one frame and returns the
    /// first frame it answers with.
    static func relay(_ host: String, _ message: Data, _ environment: [String: String])
        async throws -> [String: Any]
    {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: host)
        process.arguments = [origin]
        process.environment = environment
        let input = Pipe()
        let output = Pipe()
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        let received = Mutex(Data())
        output.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            // Nothing to read is the end; a handler left in place there is called without pause.
            if chunk.isEmpty { handle.readabilityHandler = nil }
            received.withLock { $0.append(chunk) }
        }
        try process.run()
        defer {
            output.fileHandleForReading.readabilityHandler = nil
            try? input.fileHandleForWriting.close()
            if process.isRunning { process.terminate() }
        }
        var length = UInt32(message.count).littleEndian
        input.fileHandleForWriting.write(Data(bytes: &length, count: 4) + message)
        // A host waits ten seconds for a service that says nothing, before it answers.
        for _ in 0..<1200 {
            let frame: Data? = received.withLock { data in
                guard data.count >= 4 else { return nil }
                let size = Int(data.prefix(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
                guard data.count >= 4 + size else { return nil }
                return Data(data.dropFirst(4).prefix(size))
            }
            if let frame {
                return (try JSONSerialization.jsonObject(with: frame)) as? [String: Any] ?? [:]
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        Issue.record("the host did not answer")
        return [:]
    }
}
