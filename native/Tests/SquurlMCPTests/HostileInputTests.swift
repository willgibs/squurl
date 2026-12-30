import Foundation
import SquurlIPC
import SquurlModels
import Synchronization
import Testing

@testable import SquurlMCP

/// Malformed, oversized and badly timed messages from the agent.
@Suite struct HostileInputTests {
    func harness(_ link: FakeLink = FakeLink()) -> Harness { Harness(link: { _ in link }) }

    /// What a client sends when a text was cut inside an emoji (`JSON.stringify` writes the half as
    /// an escape), and its like: the call that sent it hears why, and what to do.
    @Test(arguments: [
        (#""half \ud83d""#, "half of a character"), (#""\ude00\ud83d""#, "half of a character"),
        (#""\\\ud83d""#, "half of a character"), ("\"a\tb\"", "control character"),
        ("\"a\0b\"", "zero byte"), (#""\\ud83d \q""#, "not one JSON value"),
        (#""\ud83d\ude00" 1"#, "not one JSON value"),
    ])
    func anUnreadableTextIsAParseErrorTheAgentCanActOn(text: String, words: String) async {
        let h = harness()
        for id in ["7", #""seven""#] {
            let out = await h.send(
                #"{"jsonrpc":"2.0","id":\#(id),"method":"tools/call","params":{"name":"add_items","arguments":{"inputs":[{"kind":"note","text":\#(text)}]}}}"#
            )
            let message = out.first?["error"]?["message"]?.string ?? ""
            #expect(out.count == 1 && out.first?["error"]?["code"] == -32700)
            #expect(message.contains(words), "\(message)")
            if words != "not one JSON value" { #expect(message.contains("again")) }
            // `1` after a value is a structure no id is taken from.
            let certain = !text.hasSuffix(" 1")
            #expect(out.first?["id"] == (certain ? (id == "7" ? 7 : "seven") : .null))
        }
        // The next message is served.
        #expect(await h.request("tools/list")["result"]?["tools"] != nil)
    }

    @Test func bytesThatAreNotUTF8AreAParseErrorWithTheirID() {
        let h = harness()
        for bad: [UInt8] in [[0xFF], [0xED, 0xA0, 0xBD], [0xF0, 0x9F, 0x98]] {
            h.server.receive(
                Data(#"{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{"x":""#.utf8)
                    + Data(bad) + Data(#""}}"#.utf8))
            let out = h.take().compactMap { JSON.parse($0) }
            #expect(out.count == 1 && out.first?["id"] == 7)
            #expect(out.first?["error"]?["message"]?.string?.contains("not valid UTF-8") == true)
        }
    }

    @Test func malformedMessages() async {
        let h = harness()
        #expect(
            await h.send("{not json") == [
                [
                    "jsonrpc": "2.0", "id": nil,
                    "error": ["code": -32700, "message": "Parse error: not one JSON value"],
                ]
            ])
        #expect(await h.send("[1,2]").first?["error"]?["code"] == -32600)
        #expect(
            await h.send(#"[{"jsonrpc":"2.0","id":1,"method":"tools/list"}]"#).first?["error"]?[
                "code"] == -32600)
        #expect(await h.send("42").first?["error"]?["code"] == -32600)
        #expect(await h.send(#"{"id":1,"method":"tools/list"}"#).first?["error"]?["code"] == -32600)
        var out = await h.send(#"{"jsonrpc":"2.0","id":7,"method":7}"#)
        #expect(out.first?["error"]?["code"] == -32600 && out.first?["id"] == 7)
        out = await h.send(#"{"jsonrpc":"2.0","id":null,"method":"tools/list"}"#)
        #expect(out.first?["error"]?["code"] == -32600 && out.first?["id"] == .null)
        out = await h.send(#"{"jsonrpc":"2.0","id":{"a":1},"method":"tools/list"}"#)
        #expect(out.first?["id"] == .null)
        out = await h.send(#"{"jsonrpc":"2.0","id":true,"method":"tools/list"}"#)
        #expect(out.first?["error"]?["code"] == -32600)
        out = await h.send(#"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":[1]}"#)
        #expect(out.first?["error"]?["code"] == -32602)
        // A response from the client, and blank lines, need nothing.
        #expect(await h.send(#"{"jsonrpc":"2.0","id":1,"result":{}}"#).isEmpty)
        #expect(await h.send("   ").isEmpty)
        #expect(await h.send("").isEmpty)
    }

    @Test func deepNestingIsRefusedWithoutCrashing() async {
        let h = harness()
        let deep = String(repeating: "[", count: 100_000) + String(repeating: "]", count: 100_000)
        let out = await h.send(deep)
        #expect(out.count == 1)
        #expect(out.first?["error"] != nil)
        let deepParams =
            #"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_items","arguments":"#
            + String(repeating: "{\"a\":", count: 400) + "1" + String(repeating: "}", count: 400)
            + "}}"
        #expect(await h.send(deepParams).count == 1)
    }

    @Test func unknownMethodsToolsAndPrompts() async {
        let h = harness()
        #expect(await h.request("tools/destroy")["error"]?["code"] == -32601)
        #expect(await h.request("sampling/createMessage")["error"]?["code"] == -32601)
        #expect(
            await h.request("tools/call", ["name": "delete_everything"])["error"]?["code"] == -32602
        )
        #expect(await h.request("tools/call", [:])["error"]?["code"] == -32602)
        #expect(
            await h.request("tools/call", ["name": "list_tags", "arguments": "{}"])["error"]?[
                "code"]
                == -32602)
        #expect(await h.request("prompts/get", ["name": "nope"])["error"]?["code"] == -32602)
        #expect(
            await h.request("prompts/get", ["name": "make_moodboard"])["error"]?["code"] == -32602)
        #expect(
            await h.request("prompts/get", ["name": "triage_inbox", "arguments": ["limit": 5]])[
                "error"]?[
                    "code"] == -32602)
        #expect(
            await h.request(
                "prompts/get", ["name": "sync_bookmarks", "arguments": ["system": "Raindrop!"]])[
                    "error"]?["code"] == -32602)
    }

    @Test func argumentsAreCheckedBeforeAnyCall() async {
        let link = FakeLink()
        let h = harness(link)
        var result = await h.call("get_items", ["ids": []])
        #expect(result.isError && result.errorCode == "INVALID")
        #expect(result.summary == "Squurl refused the arguments; see the issues.")
        result = await h.call("get_items", ["ids": .array((0..<101).map { .string("itm_\($0)") })])
        #expect(result.errorCode == "INVALID")
        result = await h.call("add_items", ["inputs": [["kind": "file", "path": "/etc/hosts"]]])
        #expect(result.errorCode == "INVALID")
        result = await h.call("view_image", ["ids": ["itm_a", "itm_b"], "size": "original"])
        #expect(result.errorCode == "INVALID")
        result = await h.call("library_info", ["extra": true])
        #expect(result.errorCode == "INVALID")
        result = await h.call("undo", ["target": "everything"])
        #expect(result.errorCode == "INVALID")
        result = await h.call("organize_items", ["itemIds": ["itm_a"]])
        #expect(result.errorCode == "INVALID")
        result = await h.call("update_item", ["id": "itm_a"])
        #expect(result.errorCode == "INVALID")
        #expect(link.commands.isEmpty)
    }

    @Test func oversizedLinesAreSkippedAndAnswered() async {
        var splitter = LineSplitter(maxLineBytes: 16)
        var pieces = splitter.feed(Data("short\n".utf8))
        pieces += splitter.feed(Data(repeating: 0x61, count: 40))
        pieces += splitter.feed(Data("still long\nok\nlast".utf8))
        if let last = splitter.finish() { pieces.append(last) }
        #expect(
            pieces == [
                .line(Data("short".utf8)), .tooLong, .line(Data("ok".utf8)),
                .line(Data("last".utf8)),
            ])

        let h = harness()
        h.server.receiveOversized()
        let out = h.take().map { JSON.parse($0)! }
        #expect(out.first?["error"]?["code"] == -32600 && out.first?["id"] == .null)
    }

    @Test func serveReadsLinesFromADescriptorUntilEndOfFile() async throws {
        var fds: [Int32] = [0, 0]
        #expect(pipe(&fds) == 0)
        let h = harness()
        let request =
            #"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}"#
        let text = request + "\n" + String(repeating: "x", count: 300) + "\n{bad\n"
        _ = text.withCString { write(fds[1], $0, strlen($0)) }
        close(fds[1])
        await SquurlMCP.serve(fd: fds[0], server: h.server, maxLineBytes: 256)
        close(fds[0])
        await h.server.waitUntilIdle()
        let codes = h.output.compactMap { JSON.parse($0)?["error"]?["code"]?.int }
        #expect(codes.sorted() == [-32700, -32600])
        #expect(h.output.contains { $0.contains("\"tools\"") })
        #expect(h.output.allSatisfy { $0.hasSuffix("\n") && $0.dropLast().contains("\n") == false })
    }

    @Test func duplicateIDsInFlightAreRefused() async {
        let gate = AsyncStream<Void>.makeStream()
        let link = FakeLink { _, _ in
            for await _ in gate.stream { break }
            return ["tags": []]
        }
        let h = harness(link)
        let line =
            #"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"list_tags"}}"#
        h.server.receive(Data(line.utf8))
        h.server.receive(Data(line.utf8))
        let early = h.take()
        #expect(early.count == 1 && early[0].contains("already in flight"))
        gate.continuation.yield()
        await h.server.waitUntilIdle()
        #expect(h.take().count == 1)
    }

    /// A broken message that names a request still in flight must not pass for its answer, however
    /// that request wrote the number.
    @Test(arguments: ["7", "7.0", "7e0"])
    func anUnreadableMessageNeverAnswersARequestInFlight(running: String) async {
        let gate = AsyncStream<Void>.makeStream()
        let link = FakeLink { _, _ in
            for await _ in gate.stream { break }
            return ["tags": []]
        }
        let h = harness(link)
        h.server.receive(
            Data(
                #"{"jsonrpc":"2.0","id":\#(running),"method":"tools/call","params":{"name":"list_tags","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}"#
                    .utf8))
        #expect(h.server.inFlightCount == 1)
        for line in [
            #"{"jsonrpc":"2.0","id":7,"x":"\ud83d"}"#, #"{"jsonrpc":"2.0","id":7,"x":"cut"#,
        ] {
            h.server.receive(Data(line.utf8))
        }
        let refusals = h.take().compactMap { JSON.parse($0) }
        #expect(refusals.count == 2)
        #expect(refusals.allSatisfy { $0["id"] == .null && $0["error"]?["code"] == -32700 })
        gate.continuation.yield()
        gate.continuation.finish()
        #expect(await h.idle(within: Harness.patience))
        let own = h.take().compactMap { JSON.parse($0) }
        #expect(own.count == 1 && own.first?["id"] == 7 && own.first?["result"] != nil)
        // Answered, its id is free: the next broken message with it is refused under it.
        #expect(await h.send(#"{"jsonrpc":"2.0","id":7,"x":"cut"#).first?["id"] == 7)
    }

    @Test func cancelledRequestsSendNothingMore() async {
        let started = AsyncStream<Void>.makeStream()
        let link = FakeLink { _, _ in
            started.continuation.yield()
            try? await Task.sleep(for: .seconds(3600))
            return ["tags": []]
        }
        let h = harness(link)
        h.server.receive(
            Data(
                #"{"jsonrpc":"2.0","id":"c1","method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"list_tags"}}"#
                    .utf8))
        for await _ in started.stream { break }
        h.server.receive(
            Data(
                #"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"c1"}}"#
                    .utf8))
        await h.server.waitUntilIdle()
        #expect(h.output.isEmpty)
        // The socket is asked to stop the core request too.
        while link.cancelled.withLock({ $0.isEmpty }) { await Task.yield() }
        #expect(link.cancelled.withLock { $0 } == ["mcp-1"])
    }

    @Test func toolCallMidShutdownIsCancelledAfterTheGrace() async {
        let started = AsyncStream<Void>.makeStream()
        let link = FakeLink { _, _ in
            started.continuation.yield()
            try? await Task.sleep(for: .seconds(3600))
            return ["tags": []]
        }
        let h = harness(link)
        h.server.receive(
            Data(
                #"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"list_tags"}}"#
                    .utf8))
        for await _ in started.stream { break }
        await h.server.finish(grace: .seconds(1))  // the harness's sleep returns at once
        #expect(h.output.isEmpty)
        #expect(link.closed.withLock { $0 })
        // Nothing is accepted after shutdown began.
        h.server.receive(Data(#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#.utf8))
        await h.server.waitUntilIdle()
        #expect(h.output.isEmpty)
    }

    @Test func shutdownLetsQuickCallsFinish() async {
        let link = FakeLink { _, _ in ["tags": []] }
        let h = Harness(
            link: { _ in link },
            configure: { $0.sleep = { _ in try? await Task.sleep(for: .seconds(3600)) } })
        h.server.receive(
            Data(
                #"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"list_tags"}}"#
                    .utf8))
        await h.server.finish()
        #expect(h.output.count == 1)
    }

    @Test func labels() {
        #expect(MCPServer.slug("Claude Code") == "claude-code")
        #expect(MCPServer.slug("  VS Code (Copilot) ") == "vs-code-copilot")
        #expect(MCPServer.slug("123 Tool") == "tool")
        #expect(MCPServer.slug("日本語") == nil)
        #expect(MCPServer.slug(String(repeating: "a", count: 80))?.count == 32)
        #expect(SocketProtocol.isValidLabel("cursor"))
        #expect(!SocketProtocol.isValidLabel("Cursor"))
        #expect(!SocketProtocol.isValidLabel("../etc"))
        #expect(!SocketProtocol.isValidLabel(""))
    }

    @Test func badLabelExitsWithUsage() async {
        let status = await SquurlMCP.run(
            configuration: MCPConfiguration(label: "../../evil"), link: { _ in FakeLink() })
        #expect(status == 64)
    }
}
