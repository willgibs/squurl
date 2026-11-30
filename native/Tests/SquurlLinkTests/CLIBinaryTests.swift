import Foundation
import Synchronization
import Testing

/// The BUILT `squurl`, as a person runs it from a shell, against a debug service host
/// (`squurl rpc --stdio --library <dir> --service <support>`) in a temporary folder. Only
/// `SQUURL_SOCKET=<support>/run/core.sock` points it there: the token the app writes to
/// `<support>/credentials` must be the one the tool reads.
@Suite struct CLIBinaryTests {
    @Test func pairAddAndSearchWithTheBuiltTool() async throws {
        let executable = try #require(MCPCommandTests.executable, "squurl beside the tests")
        let base = "/private/tmp/sqb-" + String(UInt32.random(in: 0...UInt32.max), radix: 36)
        try FileManager.default.createDirectory(
            atPath: base, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(atPath: base) }
        let socket = base + "/support/run/core.sock"
        var environment = ProcessInfo.processInfo.environment
        environment["SQUURL_SOCKET"] = socket

        // The host stands in for the app; its `app` session answers the pairing prompt.
        let host = Process()
        host.executableURL = URL(fileURLWithPath: executable)
        host.arguments = [
            "rpc", "--stdio", "--library", base + "/lib", "--service", base + "/support",
        ]
        host.environment = environment
        let input = Pipe()
        let output = Pipe()
        host.standardInput = input
        host.standardOutput = output
        host.standardError = FileHandle.nullDevice
        let received = Mutex(Data())
        output.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            received.withLock { $0.append(chunk) }
        }
        try host.run()
        defer {
            try? input.fileHandleForWriting.close()
            output.fileHandleForReading.readabilityHandler = nil
            if host.isRunning { host.terminate() }
        }
        func send(_ line: String) { input.fileHandleForWriting.write(Data((line + "\n").utf8)) }
        send(
            #"open app {"name":"Squurl","kind":"app","scopes":["read","add","organize","canvas","settings","destroy"]}"#
        )
        for _ in 0..<200 where !FileManager.default.fileExists(atPath: socket) {
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(FileManager.default.fileExists(atPath: socket))

        let notPaired = try await Self.run(executable, ["search", "x"], base, environment)
        #expect(notPaired.code == 4)
        #expect(notPaired.out.isEmpty)

        let pairing = Task { try await Self.run(executable, ["pair"], base, environment) }
        var requestID: String?
        for attempt in 0..<200 where requestID == nil {
            send(#"req app {"v":1,"id":"l\#(attempt)","command":"clients.list","params":{}}"#)
            try await Task.sleep(for: .milliseconds(100))
            let text = received.withLock { String(decoding: $0, as: UTF8.self) }
            if let range = text.range(of: #""requestId":""#) {
                requestID = String(text[range.upperBound...].prefix { $0 != "\"" })
            }
        }
        let id = try #require(requestID)
        send(
            #"req app {"v":1,"id":"a","command":"clients.answerPairing","params":{"requestId":"\#(id)","allow":true}}"#
        )
        let paired = try await pairing.value
        #expect(paired.code == 0)
        #expect(paired.out.hasSuffix("Allowed: read, add, organize.\n"))
        #expect(FileManager.default.fileExists(atPath: base + "/support/credentials/cli.token"))

        // A relative path, resolved against the tool's working folder, not the host's.
        let png = Data(
            base64Encoded:
                "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGOwiq+xiq9hQKEAQrQGf77G3PgAAAAASUVORK5CYII="
        )!
        try FileManager.default.createDirectory(
            atPath: base + "/work", withIntermediateDirectories: true)
        try png.write(to: URL(fileURLWithPath: base + "/work/poster.png"))
        let added = try await Self.run(
            executable, ["add", "poster.png", "--title", "Kunsthalle poster"], base + "/work",
            environment)
        #expect(added.code == 0)
        #expect(added.out.hasPrefix("added itm_"))
        let itemID = added.out.dropFirst("added ".count).prefix { $0 != "\n" }

        let found = try await Self.run(executable, ["search", "kunsthalle"], base, environment)
        #expect(found.code == 0)
        #expect(found.out == "\(itemID)\timage\tKunsthalle poster\n")
        #expect(
            !found.out.contains(
                try String(contentsOfFile: base + "/support/credentials/cli.token", encoding: .utf8)
                    .trimmingCharacters(in: .whitespacesAndNewlines)))
    }

    /// Runs the tool to its end and returns its exit code and both streams.
    static func run(
        _ executable: String, _ arguments: [String], _ folder: String,
        _ environment: [String: String]
    ) async throws -> (code: Int32, out: String, err: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.currentDirectoryURL = URL(fileURLWithPath: folder)
        process.environment = environment
        process.standardInput = FileHandle.nullDevice
        let out = Pipe()
        let err = Pipe()
        process.standardOutput = out
        process.standardError = err
        let ended = AsyncStream<Void>.makeStream()
        process.terminationHandler = { _ in ended.continuation.finish() }
        try process.run()
        let collected = Task.detached {
            (
                out.fileHandleForReading.readDataToEndOfFile(),
                err.fileHandleForReading.readDataToEndOfFile()
            )
        }
        for await _ in ended.stream {}
        let (stdout, stderr) = await collected.value
        return (
            process.terminationStatus, String(decoding: stdout, as: UTF8.self),
            String(decoding: stderr, as: UTF8.self)
        )
    }
}
