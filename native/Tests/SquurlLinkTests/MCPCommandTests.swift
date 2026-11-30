import Foundation
import Synchronization
import Testing

/// `squurl mcp` as an agent app runs it: a separate process, with its stdout read as protocol.
@Suite struct MCPCommandTests {
    /// The `squurl` built beside this test bundle.
    static var executable: String? {
        let bundles =
            [Bundle(for: Captured.self).bundlePath] + Bundle.allBundles.map(\.bundlePath)
            + CommandLine.arguments
        let folders = bundles.filter { $0.hasSuffix(".xctest") }.map {
            ($0 as NSString).deletingLastPathComponent
        }
        return folders.map { $0 + "/squurl" }.first {
            FileManager.default.isExecutableFile(atPath: $0)
        }
    }

    @Test(.enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
    func standardOutputIsOnlyProtocolFromTheFirstByte() async throws {
        let executable = try #require(Self.executable, "the squurl executable beside the tests")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = ["mcp", "--client", "test-agent"]
        // Debug builds honour SQUURL_SOCKET: a folder with no socket, never the real one.
        var environment = ProcessInfo.processInfo.environment
        environment["SQUURL_SOCKET"] = FakeApp.absent().override
        process.environment = environment
        let input = Pipe()
        let output = Pipe()
        let errors = Pipe()
        process.standardInput = input
        process.standardOutput = output
        process.standardError = errors
        let received = Mutex(Data())
        output.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            received.withLock { $0.append(chunk) }
        }
        errors.fileHandleForReading.readabilityHandler = { _ = $0.availableData }
        try process.run()
        let meta =
            #""_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}"#
        let lines = [
            #"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{\#(meta)}}"#,
            #"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"library_info","arguments":{},\#(meta)}}"#,
        ]
        input.fileHandleForWriting.write(Data((lines.joined(separator: "\n") + "\n").utf8))
        for _ in 0..<400 {
            if received.withLock({ $0.count(where: { $0 == 0x0A }) }) >= 2 { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        try input.fileHandleForWriting.close()
        for _ in 0..<400 where process.isRunning { try await Task.sleep(for: .milliseconds(50)) }
        if process.isRunning { process.terminate() }
        output.fileHandleForReading.readabilityHandler = nil
        errors.fileHandleForReading.readabilityHandler = nil
        let text = received.withLock { String(decoding: $0, as: UTF8.self) }
        #expect(text.first == "{")
        let answers = text.split(separator: "\n").map {
            (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any]
        }
        #expect(answers.count == 2)
        #expect(answers.allSatisfy { $0?["jsonrpc"] as? String == "2.0" })
        // Answers may come in either order.
        let call = answers.first { ($0?["id"] as? Int) == 2 }
        let result = call??["result"] as? [String: Any]
        let error = (result?["structuredContent"] as? [String: Any])?["error"] as? [String: Any]
        #expect(result?["isError"] as? Bool == true)
        #expect(error?["code"] as? String == "APP_NOT_RUNNING")
        #expect(process.terminationStatus == 0)
    }

    /// Help, a bad argument and a bad label: nothing on stdout, the reason on stderr.
    @Test(arguments: [["mcp", "--help"], ["mcp", "--nope"], ["mcp", "--client", "Bad Label"]])
    func standardOutputStaysEmptyWhenTheCommandDoesNotStart(_ arguments: [String]) throws {
        let executable = try #require(Self.executable, "the squurl executable beside the tests")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        var environment = ProcessInfo.processInfo.environment
        environment["SQUURL_SOCKET"] = FakeApp.absent().override
        process.environment = environment
        let output = Pipe()
        let errors = Pipe()
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = errors
        try process.run()
        let printed = output.fileHandleForReading.readDataToEndOfFile()
        let explained = errors.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        #expect(printed.isEmpty, "stdout: \(String(decoding: printed, as: UTF8.self))")
        #expect(!explained.isEmpty)
    }
}
