import Foundation
import SquurlIPC
import Synchronization
import Testing

/// The BUILT `squurl mcp`, as an agent app runs it, against the real service and core: a debug
/// host (`squurl rpc --stdio --library <dir> --service <support>`) in a temporary folder stands
/// in for the app, and its stdio `app` session answers pairing as the app's interface would.
/// The agent reaches it only through `SQUURL_SOCKET=<support>/run/core.sock`.
@Suite(.serialized, .enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
struct MCPBinaryTests {
    /// The tools mcp.md's table lists, in its order, without the rows it says are not listed yet.
    static func documentedTools() throws -> [String] {
        let doc = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../docs/protocols/mcp.md").standardizedFileURL
        let text = try String(contentsOf: doc, encoding: .utf8)
        let section =
            try #require(text.components(separatedBy: "\n## Tools\n").dropFirst().first)
            .components(separatedBy: "\n## ").first ?? ""
        return section.split(separator: "\n").compactMap { row in
            guard row.hasPrefix("| `"), !row.lowercased().contains("not listed until") else {
                return nil
            }
            return row.dropFirst(3).prefix { $0 != "`" }.description
        }
    }

    /// A 2 by 3 PNG.
    static let png =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGOwiq+xiq9hQKEAQrQGf77G3PgAAAAASUVORK5CYII="

    @Test func beforePairingNothingGetsThrough() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        let agent = try rig.agent("test-agent")
        defer { agent.stop() }

        let start = try await agent.initialize()
        #expect(start["protocolVersion"] as? String == "2025-11-25")
        #expect((start["serverInfo"] as? [String: Any])?["name"] as? String == "squurl")
        let listed = try await agent.request("tools/list", [:])
        let names = (listed["tools"] as? [[String: Any]])?.compactMap { $0["name"] as? String }
        let documented = try Self.documentedTools()
        #expect(documented.count == 25, "mcp.md: \(documented)")
        #expect(names == documented)

        // Agent access is off on a fresh folder: the hello answers unpaired with canRequest
        // false (socket.md), so the call is refused and no prompt reaches the app.
        let refused = try await agent.call("library_info")
        #expect(refused.isError)
        #expect(
            refused.sentence
                == "Squurl has not allowed this agent. The user can change this in Squurl Settings › Agents."
        )
        #expect(refused.error?["code"] as? String == "ACCESS_DENIED")
        #expect((refused.error?["details"] as? [String: Any])?["reason"] as? String == "not_paired")
        let clients = try await rig.app("clients.list")
        #expect((clients["pending"] as? [Any])?.isEmpty == true)
        #expect((clients["clients"] as? [Any])?.isEmpty == true)
        #expect(!rig.host.lines.contains { $0.contains("client.pairingRequested") })
        let credentials = rig.base + "/support/credentials"
        #expect(((try? FileManager.default.contentsOfDirectory(atPath: credentials)) ?? []) == [])

        #expect(await agent.finish() == 0)
        agent.expectPureProtocol()
    }

    @Test func pairAddSearchAndUndoThroughTools() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let agent = try rig.agent("test-agent")
        defer { agent.stop() }
        _ = try await agent.initialize()

        // The first call asks to pair and waits; the app allows it; the same call then runs.
        let (info, client) = try await rig.pair(label: "test-agent", kind: "agent", scopes: nil) {
            try await agent.call("library_info")
        }
        #expect(!info.isError, "\(info.structured)")
        let you = info.structured["you"] as? [String: Any]
        #expect(you?["scopes"] as? [String] == AgentBoardsBinaryTests.organize)
        #expect(client["scopes"] as? [String] == AgentBoardsBinaryTests.organize)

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
        // A collection saved as a file, sent as a picture: a plain refusal that says what to do.
        let collection = try await agent.call(
            "add_items",
            [
                "inputs": [
                    [
                        "kind": "image", "mime": "image/png",
                        "base64": "UEsDBAoAAAAAAAAAIVoAAAAAAAAAAAAAAAALAAAAc3F1dXJsLmpzb257fQ==",
                    ]
                ]
            ])
        let refusal =
            (collection.structured["outcomes"] as? [[String: Any]])?.first?["error"]
            as? [String: Any]
        #expect(refusal?["code"] as? String == "INVALID", "\(collection.structured)")
        #expect(
            refusal?["message"] as? String
                == "a collection saved as a file, made by a newer Squurl; update Squurl to open it")
        let got = try await agent.call("get_items", ["ids": [itemID]])
        let item = (got.structured["items"] as? [[String: Any]])?.first
        #expect(item?["kind"] as? String == "image", "\(got.structured)")
        #expect(item?["title"] as? String == "Kunsthalle poster")
        #expect(item?["width"] as? Int == 2)
        #expect(item?["height"] as? Int == 3)

        let listed = try await agent.call("search_items")
        #expect(Self.ids(listed) == [itemID])
        let found = try await agent.call("search_items", ["text": "kunsthalle"])
        #expect(Self.ids(found) == [itemID])
        let missed = try await agent.call("search_items", ["text": "bauhaus"])
        #expect(Self.ids(missed) == [])

        // The reads are listed too, newest first, each with `read`; the add is the oldest. Each
        // command's reads join one row: three searches and three gets (contract 0.15.0).
        let before = try await agent.call("list_activity", ["mine": true])
        let activities = before.structured["activities"] as? [[String: Any]] ?? []
        #expect(
            activities.map { $0["command"] as? String } == [
                "items.query", "items.get", "items.add",
            ])
        #expect(
            activities.dropLast().map { ($0["read"] as? [String: Any])?["calls"] as? Int } == [
                3, 3,
            ])
        #expect(activities.dropLast().allSatisfy { $0["read"] is [String: Any] })
        #expect(activities.last?["read"] == nil)
        let activityID = try #require(activities.last?["id"] as? String)

        let undone = try await agent.call("undo", ["target": "last_batch"])
        #expect(!undone.isError, "\(undone.structured)")
        #expect(undone.structured["undone"] as? [String] == [activityID])

        let after = try await agent.call("search_items")
        #expect(Self.ids(after) == [])
        // The search after the undo is the newest; the undo is below it.
        let history = try await agent.call("list_activity", ["mine": true])
        let newest = history.structured["activities"] as? [[String: Any]] ?? []
        #expect(newest.first?["command"] as? String == "items.query")
        #expect(newest.first?["read"] is [String: Any])
        let latest = newest.dropFirst().first
        #expect(latest?["command"] as? String == "history.undo")
        #expect(latest?["undoes"] as? String == activityID)

        #expect(await agent.finish() == 0)
        agent.expectPureProtocol()
    }

    /// A change, then a read, then `undo` of `last_batch`: the change is undone. The second process
    /// connected before the change, so it knows no batch and asks for the client's last change
    /// (`history.list` with `changes: true`); the read listed after the change never stands in.
    @Test func undoOfTheLastBatchAfterAReadUndoesTheChange() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let writer = try rig.agent("test-agent")
        defer { writer.stop() }
        _ = try await writer.initialize()
        _ = try await rig.pair(label: "test-agent", kind: "agent", scopes: nil) {
            try await writer.call("library_info")
        }
        let undoer = try rig.agent("test-agent")
        defer { undoer.stop() }
        _ = try await undoer.initialize()
        #expect(!(try await undoer.call("library_info")).isError)

        let added = try await writer.call(
            "add_items",
            ["inputs": [["kind": "image", "mime": "image/png", "base64": Self.png]]])
        let outcome = (added.structured["outcomes"] as? [[String: Any]])?.first
        let itemID = try #require(outcome?["id"] as? String, "\(added.structured)")
        #expect(Self.ids(try await undoer.call("search_items")) == [itemID])
        let mine = try await undoer.call("list_activity", ["mine": true, "limit": 1])
        let newest = (mine.structured["activities"] as? [[String: Any]])?.first
        #expect(newest?["read"] is [String: Any], "\(mine.structured)")

        let undone = try await undoer.call("undo", ["target": "last_batch"])
        #expect(!undone.isError, "\(undone.structured)")
        #expect((undone.structured["undone"] as? [String])?.count == 1)
        #expect(Self.ids(try await undoer.call("search_items")) == [])
        #expect(await writer.finish() == 0)
        #expect(await undoer.finish() == 0)
    }

    @Test func aGrantLimitsWhatGetsThrough() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()

        // A read-only grant: reading works, adding is refused before it reaches the core.
        let reader = try rig.agent("reader")
        defer { reader.stop() }
        _ = try await reader.initialize()
        let (read, readerClient) = try await rig.pair(
            label: "reader", kind: "agent", scopes: ["read"]
        ) {
            try await reader.call("search_items")
        }
        #expect(!read.isError, "\(read.structured)")
        let add = try await reader.call(
            "add_items", ["inputs": [["kind": "note", "text": "a note"]]])
        #expect(add.isError)
        #expect(
            add.sentence
                == "Squurl has not given this agent permission for that. The user can change this in Squurl Settings › Agents."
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

        // Revoked: refused as revoked (socket.md, "Revoked token"), with no new prompt, not
        // retryable. A prompt that does appear is declined, so a regression fails here at once
        // instead of waiting out the 60 s pairing wait.
        _ = try await rig.app("clients.revoke", ["id": readerID])
        let (revoked, prompted) = try await rig.declining(label: "reader") {
            try await reader.call("search_items")
        }
        Self.expectRevoked(revoked)
        #expect(!prompted)

        // Another program with the same label is the same app asking again: refused too.
        let again = try rig.agent("reader")
        defer { again.stop() }
        _ = try await again.initialize()
        let (second, promptedAgain) = try await rig.declining(label: "reader") {
            try await again.call("library_info")
        }
        Self.expectRevoked(second)
        #expect(!promptedAgain)
        // Only the first pairing ever reached the app.
        #expect(rig.host.lines.count { ServiceRig.pairingRequest($0, label: "reader") != nil } == 1)

        // Once the person removes the record, the label may ask again.
        _ = try await rig.app("clients.remove", ["id": readerID])
        let (asked, prompt) = try await rig.declining(label: "reader") {
            try await again.call("library_info")
        }
        #expect(prompt)
        #expect(asked.isError)
        #expect(await again.finish() == 0)
        again.expectPureProtocol()

        #expect(await reader.finish() == 0)
        reader.expectPureProtocol()
    }

    /// Two helper processes of one agent app draw from one bucket, the service's: each helper's own
    /// would let twice as much through. A helper refuses with "Too many tool calls", the service
    /// with "Too many requests". Another agent app is not held back.
    @Test func twoHelpersOfOneAgentShareTheServicesBucket() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let first = try rig.agent("twins")
        defer { first.stop() }
        _ = try await first.initialize()
        _ = try await rig.pair(label: "twins", kind: "agent", scopes: ["read"]) {
            try await first.call("library_info")
        }
        let second = try rig.agent("twins")
        defer { second.stop() }
        _ = try await second.initialize()
        let other = try rig.agent("other")
        defer { other.stop() }
        _ = try await other.initialize()
        _ = try await rig.pair(label: "other", kind: "agent", scopes: ["read"]) {
            try await other.call("library_info")
        }

        // Both call as fast as they can until the service refuses each.
        let start = ContinuousClock.now
        let answered = try await withThrowingTaskGroup(of: Int.self) { group in
            for agent in [first, second] {
                group.addTask {
                    var answered = 0
                    while true {
                        try #require(
                            ContinuousClock.now - start < .seconds(60), "the service never refused")
                        let result = try await agent.call("library_info")
                        if !result.isError {
                            answered += 1
                            continue
                        }
                        #expect(result.error?["code"] as? String == "RATE_LIMITED")
                        let message = result.error?["message"] as? String ?? ""
                        if message.hasPrefix("Too many requests") { return answered }
                        try #require(message.hasPrefix("Too many tool calls"), "\(message)")
                        try await Task.sleep(for: .milliseconds(5))
                    }
                }
            }
            return try await group.reduce(into: [Int]()) { $0.append($1) }
        }
        let refilled = (ContinuousClock.now - start) / .seconds(1) * RateLimit.perSecond
        #expect(answered.allSatisfy { $0 > 0 }, "\(answered)")
        // Never more than one bucket for the two of them, and all of it.
        let total = Double(answered.reduce(0, +))
        #expect(
            total <= Double(RateLimit.burst) + refilled + 1, "\(answered), \(refilled) refilled")
        #expect(total >= Double(RateLimit.burst) - 10, "\(answered)")
        #expect(try await !other.call("library_info").isError)
    }

    /// A refused call takes no token from the service's bucket, so it must not be able to fill the
    /// activity record or the log.
    @Test func refusedCallsAreNeitherRecordedNorLogged() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let agent = try rig.agent("paused")
        defer { agent.stop() }
        _ = try await agent.initialize()
        let (_, client) = try await rig.pair(label: "paused", kind: "agent", scopes: ["read"]) {
            try await agent.call("search_items")
        }
        let id = try #require(client["id"] as? String)
        _ = try await rig.app("clients.setPaused", ["id": id, "paused": true])
        let before = try await rig.app("history.list") as NSDictionary
        let logged = rig.host.stderr
        for _ in 0..<200 { #expect(try await agent.call("search_items").isError) }
        #expect(try await rig.app("history.list") as NSDictionary == before)
        #expect(rig.host.stderr == logged)
    }

    static func expectRevoked(_ result: ToolResult) {
        #expect(result.isError)
        #expect(
            result.sentence
                == "Squurl has not allowed this agent. The user can change this in Squurl Settings › Agents."
        )
        #expect(result.error?["code"] as? String == "ACCESS_DENIED")
        #expect((result.error?["details"] as? [String: Any])?["reason"] as? String == "revoked")
        #expect(result.error?["retryable"] as? Bool != true)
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

extension ServiceRig {
    /// `squurl mcp --client <label>`, confined to the rig.
    func agent(_ label: String) throws -> MCPAgent {
        MCPAgent(try launch(["mcp", "--client", label]))
    }
}
