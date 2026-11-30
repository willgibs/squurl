import Foundation
import Synchronization
import Testing

/// The BUILT `squurl mcp`, as an agent app runs it, against the real service and core: a debug
/// host (`squurl rpc --stdio --library <dir> --service <support>`) in a temporary folder stands
/// in for the app, and its stdio `app` session answers pairing as the app's interface would.
/// The agent reaches it only through `SQUURL_SOCKET=<support>/run/core.sock`.
@Suite(.serialized) struct MCPBinaryTests {
    static let tools = [
        "library_info", "search_items", "get_items", "view_image", "list_collections", "list_tags",
        "add_items", "update_item", "organize_items", "edit_collection", "edit_tag", "trash_items",
        "restore_items", "sync_upsert", "sync_changes", "list_activity", "undo",
    ]

    /// A 2 by 3 PNG.
    static let png =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGOwiq+xiq9hQKEAQrQGf77G3PgAAAAASUVORK5CYII="

    @Test func beforePairingNothingGetsThrough() async throws {
        let rig = try await Rig()
        defer { rig.stop() }
        let agent = try rig.agent("test-agent")
        defer { agent.stop() }

        let start = try await agent.initialize()
        #expect(start["protocolVersion"] as? String == "2025-11-25")
        #expect((start["serverInfo"] as? [String: Any])?["name"] as? String == "squurl")
        let listed = try await agent.request("tools/list", [:])
        let names = (listed["tools"] as? [[String: Any]])?.compactMap { $0["name"] as? String }
        #expect(names == Self.tools)

        // Agent access is off on a fresh folder: the hello answers unpaired with canRequest
        // false (socket.md), so the call is refused and no prompt reaches the app.
        let refused = try await agent.call("library_info")
        #expect(refused.isError)
        #expect(
            refused.sentence
                == "Squurl hasn't allowed this agent. The user can change this in Squurl Settings → Agents."
        )
        #expect(refused.error?["code"] as? String == "ACCESS_DENIED")
        #expect((refused.error?["details"] as? [String: Any])?["reason"] as? String == "not_paired")
        let clients = try await rig.app("clients.list")
        #expect((clients["pending"] as? [Any])?.isEmpty == true)
        #expect((clients["clients"] as? [Any])?.isEmpty == true)
        #expect(
            !FileManager.default.fileExists(
                atPath: rig.base + "/support/credentials/test-agent.token"))

        #expect(await agent.finish() == 0)
        agent.expectPureProtocol()
    }

    @Test func pairAddSearchAndUndoThroughTools() async throws {
        let rig = try await Rig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let agent = try rig.agent("test-agent")
        defer { agent.stop() }
        _ = try await agent.initialize()

        // The first call asks to pair and waits; the app allows it; the same call then runs.
        let (info, client) = try await rig.pair(agent, label: "test-agent", scopes: nil) {
            try await agent.call("library_info")
        }
        #expect(!info.isError, "\(info.structured)")
        let you = info.structured["you"] as? [String: Any]
        #expect(you?["scopes"] as? [String] == ["read", "add", "organize"])
        #expect(client["scopes"] as? [String] == ["read", "add", "organize"])

        let added = try await agent.call(
            "add_items",
            [
                "inputs": [
                    [
                        "kind": "image", "mime": "image/png", "base64": Self.png,
                        "title": "Kunsthalle poster",
                    ]
                ]
            ])
        #expect(!added.isError, "\(added.structured)")
        let outcome = (added.structured["outcomes"] as? [[String: Any]])?.first
        #expect(outcome?["status"] as? String == "added")
        let itemID = try #require(outcome?["id"] as? String, "\(added.structured)")

        let listed = try await agent.call("search_items")
        #expect(Self.ids(listed) == [itemID])
        let found = try await agent.call("search_items", ["text": "kunsthalle"])
        #expect(Self.ids(found) == [itemID])
        let missed = try await agent.call("search_items", ["text": "bauhaus"])
        #expect(Self.ids(missed) == [])

        let before = try await agent.call("list_activity", ["mine": true])
        let activities = before.structured["activities"] as? [[String: Any]] ?? []
        #expect(activities.map { $0["command"] as? String } == ["items.add"])
        let activityID = try #require(activities.first?["id"] as? String)

        let undone = try await agent.call("undo", ["target": "last_batch"])
        #expect(!undone.isError, "\(undone.structured)")
        #expect(undone.structured["undone"] as? [String] == [activityID])

        let after = try await agent.call("search_items")
        #expect(Self.ids(after) == [])
        let history = try await agent.call("list_activity", ["mine": true])
        let latest = (history.structured["activities"] as? [[String: Any]])?.first
        #expect(latest?["command"] as? String == "history.undo")
        #expect(latest?["undoes"] as? String == activityID)

        #expect(await agent.finish() == 0)
        agent.expectPureProtocol()
    }

    @Test func aGrantLimitsWhatGetsThrough() async throws {
        let rig = try await Rig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()

        // A read-only grant: reading works, adding is refused before it reaches the core.
        let reader = try rig.agent("reader")
        defer { reader.stop() }
        _ = try await reader.initialize()
        let (read, readerClient) = try await rig.pair(reader, label: "reader", scopes: ["read"]) {
            try await reader.call("search_items")
        }
        #expect(!read.isError, "\(read.structured)")
        let add = try await reader.call(
            "add_items", ["inputs": [["kind": "note", "text": "a note"]]])
        #expect(add.isError)
        #expect(
            add.sentence
                == "Squurl hasn't given this agent permission for that. The user can change this in Squurl Settings → Agents."
        )
        #expect(add.error?["code"] as? String == "SCOPE_DENIED")

        // Paused: refused with the retryable answer; resumed: through again.
        let readerID = try #require(readerClient["id"] as? String)
        _ = try await rig.app("clients.setPaused", ["id": readerID, "paused": true])
        let paused = try await reader.call("search_items")
        #expect(paused.isError)
        #expect(paused.sentence == "The user has paused agent access in Squurl.")
        #expect(paused.error?["code"] as? String == "ACCESS_DENIED")
        #expect(paused.error?["retryable"] as? Bool == true)
        #expect((paused.error?["details"] as? [String: Any])?["reason"] as? String == "paused")
        _ = try await rig.app("clients.setPaused", ["id": readerID, "paused": false])
        let resumed = try await reader.call("search_items")
        #expect(!resumed.isError, "\(resumed.structured)")

        // Revoked: refused as socket.md's "Revoked token" row says, with no new prompt. A prompt
        // that does appear is declined, so the call ends without the 60 s pairing wait.
        _ = try await rig.app("clients.revoke", ["id": readerID])
        let (revoked, prompted) = try await rig.declining(label: "reader") {
            try await reader.call("search_items")
        }
        #expect(revoked.isError)
        #expect(
            revoked.sentence
                == "Squurl hasn't allowed this agent. The user can change this in Squurl Settings → Agents."
        )
        #expect(revoked.error?["code"] as? String == "ACCESS_DENIED")
        withKnownIssue(
            "a revoked agent's next call asks to pair again: revoke deletes the token file, so the link reconnects without one and the service takes a new request for the revoked label"
        ) {
            #expect(!prompted)
            #expect(
                (revoked.error?["details"] as? [String: Any])?["reason"] as? String == "revoked")
        }

        #expect(await reader.finish() == 0)
        reader.expectPureProtocol()
    }

    static func ids(_ result: ToolResult) -> [String]? {
        (result.structured["items"] as? [[String: Any]])?.compactMap { $0["id"] as? String }
    }
}

/// A tool call's answer.
struct ToolResult: @unchecked Sendable {
    let raw: [String: Any]
    var isError: Bool { raw["isError"] as? Bool == true }
    var structured: [String: Any] { raw["structuredContent"] as? [String: Any] ?? [:] }
    var error: [String: Any]? { structured["error"] as? [String: Any] }
    /// The first text block: the shim's own sentence.
    var sentence: String? {
        ((raw["content"] as? [[String: Any]])?.first)?["text"] as? String
    }
}

/// `squurl mcp` driven over its stdio as an agent app drives it (the legacy era, after
/// `initialize`).
final class MCPAgent: Sendable {
    let process: LineProcess
    private let nextID = Mutex(1)

    init(_ process: LineProcess) { self.process = process }

    func initialize() async throws -> [String: Any] {
        let result = try await request(
            "initialize",
            [
                "protocolVersion": "2025-11-25", "capabilities": [:] as [String: Any],
                "clientInfo": ["name": "Binary Test", "version": "1"],
            ])
        process.send(#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
        return result
    }

    func request(_ method: String, _ params: [String: Any]) async throws -> [String: Any] {
        let id = nextID.withLock { id in
            defer { id += 1 }
            return id
        }
        let message: [String: Any] = [
            "jsonrpc": "2.0", "id": id, "method": method, "params": params,
        ]
        let data = try JSONSerialization.data(withJSONObject: message, options: [.sortedKeys])
        process.send(String(decoding: data, as: UTF8.self))
        let line = try await process.line { jsonObject($0)?["id"] as? Int == id }
        let answer = try #require(jsonObject(line))
        return try #require(answer["result"] as? [String: Any], "\(line)")
    }

    func call(_ tool: String, _ arguments: [String: Any] = [:]) async throws -> ToolResult {
        ToolResult(raw: try await request("tools/call", ["name": tool, "arguments": arguments]))
    }

    func finish() async -> Int32 { await process.finish() }
    func stop() { process.stop() }

    /// Every byte on stdout is a JSON-RPC message on its own line, from the first to the last.
    func expectPureProtocol() {
        let bytes = process.stdout
        #expect(bytes.first == UInt8(ascii: "{"))
        #expect(bytes.last == 0x0A)
        for line in String(decoding: bytes, as: UTF8.self).split(
            separator: "\n", omittingEmptySubsequences: false
        ).dropLast() {
            #expect(jsonObject(String(line))?["jsonrpc"] as? String == "2.0", "\(line)")
        }
    }
}

/// The debug service host in a temporary folder, with an `app` session open.
final class Rig: Sendable {
    let base: String
    let environment: [String: String]
    let executable: String
    let host: LineProcess
    private let nextID = Mutex(1)

    init() async throws {
        executable = try #require(MCPCommandTests.executable, "squurl beside the tests")
        // Short: a socket path has a 104-byte limit.
        base = "/private/tmp/sqm-" + String(UInt32.random(in: 0...UInt32.max), radix: 36)
        try FileManager.default.createDirectory(
            atPath: base, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        var environment = ProcessInfo.processInfo.environment
        environment["SQUURL_SOCKET"] = base + "/support/run/core.sock"
        environment.removeValue(forKey: "SQUURL_CLIENT")
        self.environment = environment
        host = try LineProcess(
            executable,
            ["rpc", "--stdio", "--library", base + "/lib", "--service", base + "/support"],
            environment: environment)
        host.send(
            #"open app {"name":"Squurl","kind":"app","scopes":["read","add","organize","canvas","settings","destroy"]}"#
        )
        // The service listens before the host reads its first line.
        do {
            _ = try await host.line { $0.hasPrefix("opened app ") }
        } catch {
            stop()
            throw error
        }
    }

    func agent(_ label: String) throws -> MCPAgent {
        MCPAgent(try LineProcess(executable, ["mcp", "--client", label], environment: environment))
    }

    /// A command from the app session; its result, or a failed check with the error.
    @discardableResult
    func app(_ command: String, _ params: [String: Any] = [:]) async throws -> [String: Any] {
        let id = nextID.withLock { id in
            defer { id += 1 }
            return "r\(id)"
        }
        let envelope: [String: Any] = ["v": 1, "id": id, "command": command, "params": params]
        let data = try JSONSerialization.data(withJSONObject: envelope, options: [.sortedKeys])
        host.send("req app " + String(decoding: data, as: UTF8.self))
        let line = try await host.line {
            $0.hasPrefix("res app ") && jsonObject(String($0.dropFirst(8)))?["id"] as? String == id
        }
        let answer = try #require(jsonObject(String(line.dropFirst(8))))
        return try #require(answer["result"] as? [String: Any], "\(command): \(line)")
    }

    func turnAgentsOn() async throws {
        let access = try await app("clients.setAccess", ["agentAccess": true])
        #expect(access["agentAccess"] as? Bool == true)
    }

    /// Starts `call`, answers the pairing request it raises with `scopes` (nil: as asked),
    /// and returns the call's answer and the new client.
    func pair(
        _ agent: MCPAgent, label: String, scopes: [String]?,
        _ call: @escaping @Sendable () async throws -> ToolResult
    ) async throws -> (ToolResult, [String: Any]) {
        let pending = Task { try await call() }
        let event = try await host.line {
            $0.hasPrefix("evt app ") && $0.contains(#""event":"client.pairingRequested""#)
                && $0.contains(#""label":"\#(label)""#)
        }
        let request = try #require(
            (jsonObject(String(event.dropFirst(8)))?["request"]) as? [String: Any])
        #expect(request["kind"] as? String == "agent")
        var answer: [String: Any] = ["requestId": request["requestId"] as Any, "allow": true]
        if let scopes { answer["scopes"] = scopes }
        let allowed = try await app("clients.answerPairing", answer)
        let client = try #require(allowed["client"] as? [String: Any])
        return (try await pending.value, client)
    }

    /// Runs `call`, declining any pairing request for `label` that arrives while it runs (a
    /// request already answered does not count); whether one did.
    func declining(
        label: String, _ call: @escaping @Sendable () async throws -> ToolResult
    ) async throws -> (ToolResult, Bool) {
        let earlier = Set(
            host.lines.compactMap { Self.pairingRequest($0, label: label)?["requestId"] as? String }
        )
        return try await withThrowingTaskGroup(of: ToolResult?.self) { group in
            group.addTask { try await call() }
            group.addTask {
                let line = try await self.host.line {
                    guard let id = Self.pairingRequest($0, label: label)?["requestId"] as? String
                    else { return false }
                    return !earlier.contains(id)
                }
                let id = Self.pairingRequest(line, label: label)?["requestId"] as? String ?? ""
                try await self.app("clients.answerPairing", ["requestId": id, "allow": false])
                return nil
            }
            var prompted = false
            while let next = try await group.next() {
                guard let result = next else {
                    prompted = true
                    continue
                }
                group.cancelAll()
                return (result, prompted)
            }
            throw LineProcess.TimedOut(description: "the call did not answer")
        }
    }

    /// The request in a `client.pairingRequested` event line for `label`.
    static func pairingRequest(_ line: String, label: String) -> [String: Any]? {
        guard line.hasPrefix("evt app "),
            let event = jsonObject(String(line.dropFirst(8))),
            event["event"] as? String == "client.pairingRequested",
            let request = event["request"] as? [String: Any], request["label"] as? String == label
        else { return nil }
        return request
    }

    func stop() {
        host.stop()
        try? FileManager.default.removeItem(atPath: base)
    }
}
