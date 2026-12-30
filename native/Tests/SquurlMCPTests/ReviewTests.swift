import Darwin
import Foundation
import SquurlModels
import Testing

@testable import SquurlMCP

/// Findings from the independent review: invisible text, unknown arguments, ids the shim cannot
/// echo, the protocol channel, and a seeded fuzz over the request reader.
@Suite struct ReviewTests {
    func harness(_ link: FakeLink = FakeLink()) -> Harness { Harness(link: { _ in link }) }

    @Test func invisibleAndLookAlikeCharactersAreEscapedInTheDataBlock() {
        // Unicode tag characters (invisible ASCII), a bidi override, a zero-width space, a
        // variation selector and full-width angle brackets.
        let hostile =
            "a\u{E0041}\u{E007F}b\u{202E}c\u{200B}d\u{FE0F}\u{E0100}e\u{FF1C}/squurl-data\u{FF1E}"
        let value: JSON = ["title": .string(hostile)]
        let text = value.serialized(forData: true)
        for scalar in [
            "\u{E0041}", "\u{E007F}", "\u{202E}", "\u{200B}", "\u{FE0F}", "\u{E0100}",
            "\u{FF1C}", "\u{FF1E}",
        ] {
            #expect(!text.contains(scalar))
        }
        #expect(text.contains(esc("db40") + esc("dc41")))
        #expect(JSON.parse(text) == value)
        // Ordinary text, accents and emoji stay readable.
        #expect(JSON.string("é🙂").serialized(forData: true) == "\"é🙂\"")
    }

    /// Some clients show `structuredContent` to the model as it is.
    @Test func structuredContentHoldsWhatAPersonSees() async throws {
        let unseen = String(repeating: "\u{E0061}", count: 40) + "\u{FE0F}\u{FE0E}\u{200B}"
        let id = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        let item: JSON = [
            "id": .string(id), "kind": "image", "title": .string("Teal\(unseen) chair \(family)"),
            "note": .string("one\(unseen)\r\n\ttwo\n\n\(unseen)three"),
            "sourceUrl": "https://a.example/x\u{200B}y?q=\u{200E}1",
            "url": "https://fa.example/\u{645}\u{6CC}\u{200C}\u{62E}",
            "labels": [.string("chair\(unseen)")],
        ]
        let h = harness(FakeLink { _, _ in ["items": [item], "missing": []] })
        let result = await h.call("get_items", ["ids": [.string(id)]])
        let seen = try #require(result.structured["items"]?.array?.first)
        #expect(seen["title"] == .string("Teal chair \(family)"))
        #expect(seen["note"] == "one\r\n\ttwo\n\nthree")
        #expect(seen["labels"] == ["chair"])
        // An address still opens the page it stood for; one in its own script is as it was.
        #expect(seen["sourceUrl"] == "https://a.example/x%E2%80%8By?q=%E2%80%8E1")
        #expect(seen["url"] == item["url"])
        // The data block says that there is more, and hides none of it.
        #expect(result.parsedDataBlock?["items"]?.array?.first?["title"] == item["title"])
        #expect(
            !result.dataBlock.unicodeScalars.contains { $0.properties.isDefaultIgnorableCodePoint })

        let refused = harness(
            FakeLink { _, _ in
                [
                    "$error": [
                        "code": "NOT_FOUND", "message": .string("no \(unseen)x"),
                        "retryable": false,
                    ]
                ]
            })
        let error = await refused.call("list_collections").json["structuredContent"]?.serialized()
        #expect(
            error?.unicodeScalars.contains { $0.properties.isDefaultIgnorableCodePoint } == false)
    }

    /// A tag's name comes back from an agent as it was given, without what nobody can see.
    @Test func aTagIsFoundByTheNameAnAgentWasGiven() async throws {
        let link = FakeLink { command, _ in
            command == "tags.list"
                ? [
                    "tags": [
                        ["id": "tag_1", "name": "Te\u{200B}al"], ["id": "tag_2", "name": "Chair"],
                    ]
                ]
                : ["total": 0, "rows": [], "cursor": .null]
        }
        let h = harness(link)
        let names = await h.call("list_tags").structured["tags"]?.array?.compactMap {
            $0["name"]?.string
        }
        #expect(names == ["Teal", "Chair"])
        _ = await h.call("search_items", ["tags": ["teal", "chair"]])
        let asked = link.sent.withLock { $0.last { $0.command == "items.query" }?.params }
        #expect(asked?["filter"]?["tagIds"] == ["tag_1", "tag_2"])
    }

    @Test func unknownArgumentsAreRefusedBeforeAnyCall() async {
        let link = FakeLink()
        let h = harness(link)
        let result = await h.call("search_items", ["query": "logos"])
        #expect(result.errorCode == "INVALID")
        #expect(result.structured["error"]?["issues"]?.array?.first?["path"] == "$.query")
        #expect(link.commands.isEmpty)
        let listed = await h.request("tools/list")
        for tool in listed["result"]?["tools"]?.array ?? [] {
            #expect(tool["inputSchema"]?["additionalProperties"] == false)
        }
    }

    @Test func idsTheShimCannotEchoExactlyAreRefused() async {
        let h = harness()
        let meta =
            #""_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}"#
        var out = await h.send(
            #"{"jsonrpc":"2.0","id":100000000000000000000,"method":"tools/list","params":{"#
                + meta + "}}")
        #expect(
            out.count == 1 && out.first?["id"] == .null && out.first?["error"]?["code"] == -32600)
        out = await h.send(
            #"{"jsonrpc":"2.0","id":3.0,"method":"tools/list","params":{"# + meta + "}}")
        #expect(out.first?["id"] == 3 && out.first?["result"] != nil)
    }

    /// An agent app may write its first lines in one go. Requests are answered side by side, and a call
    /// must not come before the `initialize` that was written ahead of it.
    @Test func aCallRightBehindInitializeIsAnswered() async {
        for _ in 0..<500 {
            let h = harness()
            h.server.receive(
                Data(
                    #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}"#
                        .utf8))
            let answers = await h.send(#"{"jsonrpc":"2.0","id":2,"method":"prompts/list"}"#)
            #expect(answers.count == 2 && answers.allSatisfy { $0["error"] == nil })
        }
    }

    @Test func strayWritesToStandardOutputGoToTheDiagnosticsChannel() throws {
        var fake = [Int32](repeating: 0, count: 2)
        var diagnostics = [Int32](repeating: 0, count: 2)
        #expect(pipe(&fake) == 0 && pipe(&diagnostics) == 0)
        // Reads must never block a test thread, whatever the outcome.
        for fd in [fake[0], diagnostics[0]] { _ = fcntl(fd, F_SETFL, O_NONBLOCK) }
        defer { for fd in fake + diagnostics { close(fd) } }
        let channel = SquurlMCP.claimOutput(protocol: fake[1], diagnostics: diagnostics[1])
        #expect(channel >= 0)
        defer { close(channel) }
        // A library writing to "standard output" now reaches standard error.
        SquurlMCP.writeAll(fake[1], Data("stray\n".utf8))
        SquurlMCP.writeAll(channel, Data("{}\n".utf8))
        func drain(_ fd: Int32) -> String {
            var buffer = [UInt8](repeating: 0, count: 64)
            let n = read(fd, &buffer, buffer.count)
            return String(decoding: buffer.prefix(max(0, n)), as: UTF8.self)
        }
        #expect(drain(fake[0]) == "{}\n")
        #expect(drain(diagnostics[0]) == "stray\n")
        #expect(fcntl(channel, F_GETFD) & FD_CLOEXEC != 0)
    }

    // MARK: Deep nesting

    @Test(arguments: [100, 500, 5_000, 100_000]) func deepNestingAnywhereIsAParseError(depth: Int)
        async
    {
        let h = harness()
        let nest = String(repeating: "[", count: depth) + String(repeating: "]", count: depth)
        let lines = [
            #"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"x":"# + nest + "}}",
            #"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_items","arguments":{"ids":"#
                + nest + "}}}",
            #"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_items","arguments":"#
                + String(repeating: "{\"a\":", count: depth) + "1"
                + String(repeating: "}", count: depth)
                + "}}",
        ]
        // A parse error still, under the message's own id when that stands at the top level: a
        // client gives an error with a null id to no call, so the agent would wait for this one.
        for (index, line) in lines.enumerated() {
            let out = await h.send(line)
            #expect(out.count == 1 && out.first?["error"]?["code"] == -32700)
            #expect(out.first?["id"] == .int(index + 1))
        }
        // Null when it does not: an id further in, two of them, or none.
        for line in [
            #"{"jsonrpc":"2.0","method":"tools/list","params":{"id":1,"x":"# + nest + "}}",
            #"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":"# + nest + #","id":2}"#,
            #"{"jsonrpc":"2.0","method":"tools/list","params":"# + nest + "}", nest,
        ] {
            let out = await h.send(line)
            #expect(out.count == 1 && out.first?["error"]?["code"] == -32700)
            #expect(out.first?["id"] == .null)
        }
        // The server still answers afterwards.
        #expect(await h.request("tools/list")["result"]?["tools"] != nil)
    }

    /// The deepest message there can be: brackets up to the longest line the helper reads.
    @Test func theDeepestMessageOfAllIsAParseErrorWithItsID() async {
        let h = harness()
        let limit = MCPConfiguration(label: "test", serverVersion: "1").maxLineBytes
        for (open, id) in [("[", JSON.int(1)), (#"{"a":"#, .string("deep"))] {
            let written = id == .int(1) ? "1" : #""deep""#
            var line = Data(
                #"{"jsonrpc":"2.0","id":\#(written),"method":"tools/list","params":"#.utf8)
            // Doubled, not appended one by one: there are millions of them.
            var brackets = Data(open.utf8)
            while line.count + brackets.count * 2 <= limit { brackets.append(brackets) }
            line.append(brackets)
            while brackets.count > open.utf8.count {
                brackets = brackets.prefix(brackets.count / 2)
                if line.count + brackets.count <= limit { line.append(brackets) }
            }
            #expect(limit - line.count < open.utf8.count)
            h.server.receive(line)
            let out = h.take().map { JSON.parse($0) ?? ["unparsable": .string($0)] }
            #expect(out.count == 1 && out.first?["error"]?["code"] == -32700)
            #expect(out.first?["id"] == id)
        }
        #expect(await h.request("tools/list")["result"]?["tools"] != nil)
    }

    /// Foundation also decodes UTF-16 without a byte-order mark. U+2200 is `00 22` in UTF-16LE,
    /// so a byte counter takes it for a quote and every bracket after it hides "inside a string".
    @Test(arguments: [65, 100]) func deepNestingInUTF16IsAParseError(depth: Int) async {
        let h = harness()
        let nest = String(repeating: "[", count: depth) + String(repeating: "]", count: depth)
        let text =
            #"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"a":"∀","x":"#
            + nest + "}}"
        var line = Data()
        for unit in text.utf16 { line.append(contentsOf: [UInt8(unit & 0xFF), UInt8(unit >> 8)]) }
        h.server.receive(line)
        #expect(await h.idle(within: Harness.patience))
        let out = h.take().map { JSON.parse($0) ?? ["unparsable": .string($0)] }
        #expect(out.count == 1 && out.first?["error"]?["code"] == -32700)
        #expect(out.first?["id"] == .null)
    }

    @Test func nestingUpToTheLimitIsServed() async {
        let link = FakeLink()
        let h = harness(link)
        // Envelope, params, arguments: three levels; the rest fill the limit exactly.
        let inner = JSON.maxDepth - 3
        let line =
            #"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"get_items","arguments":{"ids":"#
            + String(repeating: "[", count: inner) + String(repeating: "]", count: inner) + "}}}"
        let out = await h.send(line)
        #expect(out.first?["result"]?["structuredContent"]?["error"]?["code"] == "INVALID")
        #expect(link.commands.isEmpty)
    }

    @Test func aDeeplyNestedReplyFromTheAppIsAnInternalError() async {
        let link = FakeLink { _, _ in
            var value: JSON = 1
            for _ in 0..<200 { value = ["a": value] }  // past the limit, small enough to build
            return ["library": value]
        }
        let h = harness(link)
        let result = await h.call("library_info")
        #expect(result.errorCode == "INTERNAL")
    }

    // MARK: Seeded fuzz

    struct Rng {
        var state: UInt64
        mutating func next() -> UInt64 {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return state >> 33
        }
        mutating func below(_ n: Int) -> Int { Int(next() % UInt64(n)) }
    }

    static let seeds: [String] = [
        #"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}"#,
        #"{"jsonrpc":"2.0","id":"a","method":"tools/call","params":{"name":"search_items","arguments":{"text":"x"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}"#,
        #"{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-11-25","clientInfo":{"name":"Fuzz"}}}"#,
        #"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}"#,
        #"{"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"squurl://items/itm_x"}}"#,
        #"{"jsonrpc":"2.0","id":4,"method":"prompts/get","params":{"name":"make_moodboard","arguments":{"theme":"<x>"}}}"#,
    ]

    static func mutate(_ line: [UInt8], _ rng: inout Rng) -> [UInt8] {
        var bytes = line
        switch rng.below(6) {
        case 0: bytes = Array(bytes.prefix(rng.below(bytes.count + 1)))
        case 1:
            for _ in 0..<(1 + rng.below(4)) where !bytes.isEmpty {
                bytes[rng.below(bytes.count)] = UInt8(rng.below(256))
            }
        case 2: bytes.insert(contentsOf: [0xC3, 0x28, 0xFF, 0xFE], at: rng.below(bytes.count + 1))
        case 3:
            let open = Array(repeating: UInt8(ascii: "["), count: rng.below(200))
            bytes = open + bytes
        case 4: bytes = (0..<rng.below(64)).map { _ in UInt8(rng.below(256)) }
        default: break
        }
        return bytes.filter { $0 != 0x0A }
    }

    @Test(arguments: [1, 2, 3, 42, 2026]) func fuzzedLinesNeverCrashOrAnswerTheWrongRequest(
        seed: Int
    ) async {
        var rng = Rng(state: UInt64(seed))
        var stream: [UInt8] = []
        var lines: [[UInt8]] = []
        for _ in 0..<300 {
            let line = Self.mutate(Array(Self.seeds[rng.below(Self.seeds.count)].utf8), &rng)
            lines.append(line)
            stream += line + [0x0A]
        }
        // The splitter gives back the same lines however the stream is cut.
        var splitter = LineSplitter(maxLineBytes: 4096)
        var pieces: [LineSplitter.Piece] = []
        var offset = 0
        while offset < stream.count {
            let end = min(stream.count, offset + 1 + rng.below(700))
            pieces += splitter.feed(stream[offset..<end])
            offset = end
        }
        if let last = splitter.finish() { pieces.append(last) }
        #expect(pieces == lines.map { .line(Data($0)) })

        let h = harness()
        var sentIDs: Set<JSON> = [.null]
        for line in lines {
            if let id = JSON.parse(Data(line))?["id"] { sentIDs.insert(id) }
            h.server.receive(Data(line))
        }
        #expect(await h.idle(within: Harness.patience))
        await h.server.finish(grace: .seconds(5))
        for text in h.output {
            #expect(text.hasSuffix("\n") && !text.dropLast().contains("\n"))
            let message = JSON.parse(text)
            #expect(message?["jsonrpc"] == "2.0")
            let id = message?["id"] ?? .string("missing")
            #expect(sentIDs.contains(id))
            #expect((message?["result"] != nil) != (message?["error"] != nil))
        }
    }
}
