import Darwin
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// A request whose text holds half of a surrogate pair: the line's own reader finds its id, and no
/// parser reads it whole.
private func broken(_ id: String, _ command: String = "test.echo") -> Data {
    Data(#"{"v":1,"id":"\#(id)","command":"\#(command)","params":{"x":"\ud83d"}}"#.utf8)
}

/// An app that welcomes one client and answers each later line with what `reply` makes of it.
private func app(at path: String, reply: @escaping @Sendable (String) -> [String]) throws {
    let listener = try Posix.streamSocket()
    let bound = try Posix.withAddress(path) { Darwin.bind(listener, $0, $1) }
    guard bound == 0, Darwin.listen(listener, 1) == 0 else { throw SystemCallError("listen") }
    let welcome = Control.welcome(
        session: "s-1",
        client: SocketClientIdentity(
            id: "cli_tool", label: "tool", name: "Tool", kind: .agent, scopes: [.read]),
        library: SocketLibrary(id: "lib_main", name: "Main", root: "/r"),
        maxFrameBytes: SocketProtocol.maxFrameBytes, maxInFlight: SocketProtocol.maxInFlight)
    Thread {
        let fd = Darwin.accept(listener, nil, nil)
        var line = Data()
        var byte: UInt8 = 0
        var greeted = false
        while Darwin.read(fd, &byte, 1) == 1 {
            guard byte == 0x0A else {
                line.append(byte)
                continue
            }
            let text = String(decoding: line, as: UTF8.self)
            line = Data()
            let answers = greeted ? reply(text) : [String(decoding: welcome, as: UTF8.self)]
            greeted = true
            for answer in answers {
                Data((answer + "\n").utf8).withUnsafeBytes { _ = try? Posix.writeAll(fd, $0) }
            }
        }
        Darwin.close(fd)
        Darwin.close(listener)
    }.start()
}

private let refusal =
    #"{"status":"error","id":null,"error":{"code":"INVALID","message":"unreadable"}}"#

@Suite(.timeLimit(.minutes(5))) struct UnreadableRequestTests {
    @Test(arguments: [
        #"{"v":1,"id":"r-1","command":"test.echo","params":{"x":NaN}}"#,
        #"{"v":1,"id":"r-1","command":"test.echo","params":{"x":"cut"#,
    ])
    func aLineThatCannotBeReadIsAnsweredUnderItsID(line: String) async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        try await socket.writeLine(Data(line.utf8))
        let answer = json(try #require(try await socket.readLine()))
        #expect(answer["id"] as? String == "r-1")
        #expect((answer["error"] as? [String: Any])?["code"] as? String == "INVALID")
        // The connection stays open.
        try await socket.writeLine(request("after"))
        #expect(json(try #require(try await socket.readLine()))["id"] as? String == "after")
    }

    /// Whatever cannot be read never answers for a request that is still running, even when it
    /// names that request: not a line cut short, not one nested too deep, not one whose own reader
    /// finds the id, and not a `cancel`, which carries such an id by design.
    @Test func aRefusalNeverNamesARequestThatIsStillRunning() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        try await socket.writeLine(request("r-1", "test.cancel"))
        let session = try #require(rig.sessions.sessions.first)
        try await session.entered.wait()
        let deep = String(repeating: "[", count: 70) + String(repeating: "]", count: 70)
        for line in [
            #"{"v":1,"id":"r-1","command":"test.echo","params":{"x":"cut"#,
            #"{"v":1,"id":"r-1","command":"test.echo","params":\#(deep)}"#,
            String(decoding: broken("r-1"), as: UTF8.self),
            #"{"control":"cancel","id":"r-1","x":"cut"#,
            #"{"control":"cancel","id":"r-1","x":NaN}"#,
        ] {
            try await socket.writeLine(Data(line.utf8))
            let answer = json(try #require(try await socket.readLine()))
            #expect(answer["id"] is NSNull, "\(line)")
            #expect((answer["error"] as? [String: Any])?["code"] as? String == "INVALID")
        }
        // Not canceled either, and its own answer is the first under its id.
        #expect(session.cancelled.count == 0)
        rig.sessions.gate.open()
        let answer = json(try #require(try await socket.readLine()))
        #expect(answer["id"] as? String == "r-1" && answer["status"] as? String == "ok")
        // Once it is answered the id is free again.
        try await socket.writeLine(Data(#"{"id":"r-1","command":"test.echo","x":"cut"#.utf8))
        #expect(json(try #require(try await socket.readLine()))["id"] as? String == "r-1")
    }

    @Test func aServiceRequestThatCannotBeReadIsInvalidWithItsID() async {
        let fixture = Fixture()
        let answer = json(
            await fixture.service.handle(broken("r-1", "clients.list"), caller: fixture.app))
        #expect(answer["id"] as? String == "r-1")
        #expect((answer["error"] as? [String: Any])?["code"] as? String == "INVALID")
    }

    // MARK: The client's half

    private func connected(to path: String) async throws -> SocketClient {
        let hello = SocketHello(kind: .agent, label: "tool", name: "Tool", token: "sqt_test")
        return try await within("connect") {
            try await SocketClient.connect(paths: [path], hello: hello)
        }
    }

    @Test func anErrorUnderNoIDAnswersTheOnlyRequestWaiting() async throws {
        let place = Place()
        defer { place.remove() }
        try app(at: place.base + "/s") { _ in [refusal] }
        let client = try await connected(to: place.base + "/s")
        let reply = try await answer(client, broken("r-1"))
        #expect(reply["id"] as? String == "r-1")
        #expect((reply["error"] as? [String: Any])?["message"] as? String == "unreadable")
        client.close()
    }

    /// With two waiting the client cannot tell whose it is, so each waits for its own answer.
    @Test func anErrorUnderNoIDAnswersNoOneWhenTwoWait() async throws {
        let place = Place()
        defer { place.remove() }
        try app(at: place.base + "/s") { line in
            // Nothing until both are here; then the refusal, and both answers after it.
            guard line.contains("r-2") else { return [] }
            return [refusal]
                + ["r-1", "r-2"].map { #"{"status":"ok","id":"\#($0)","result":{}}"# }
        }
        let client = try await connected(to: place.base + "/s")
        async let first = answer(client, request("r-1"))
        try await waitForPending(client, 1)
        let second = try await answer(client, request("r-2"))
        #expect(second["status"] as? String == "ok")
        #expect(try await first["status"] as? String == "ok")
        client.close()
    }

    /// A request given up on may be the one refused: the next, alone in waiting, is not blamed.
    @Test func anErrorUnderNoIDIsNotPutOnARequestSentAfterACanceledOne() async throws {
        let place = Place()
        defer { place.remove() }
        try app(at: place.base + "/s") { line in
            guard line.contains("r-2") else { return [] }
            return [refusal, #"{"status":"ok","id":"r-2","result":{}}"#]
        }
        let client = try await connected(to: place.base + "/s")
        let given = Task { try await client.request(request("r-1")) }
        try await waitForPending(client, 1)
        client.cancel(id: "r-1")
        await #expect(throws: SocketClientError.self) { try await given.value }
        #expect(try await answer(client, request("r-2"))["status"] as? String == "ok")
        client.close()
    }

    /// An ok answer, or an event, without an id is no refusal.
    @Test func onlyAnErrorIsTakenForTheOneWaiting() async throws {
        let place = Place()
        defer { place.remove() }
        try app(at: place.base + "/s") { _ in
            [
                #"{"status":"ok","id":null,"result":{}}"#, #"{"status":"error","error":{}}"#,
                #"{"status":"ok","id":"r-1","result":{"own":true}}"#,
            ]
        }
        let client = try await connected(to: place.base + "/s")
        let reply = try await answer(client, request("r-1"))
        #expect((reply["result"] as? [String: Any])?["own"] as? Bool == true)
        client.close()
    }

    private func waitForPending(_ client: SocketClient, _ count: Int) async throws {
        try await within("\(count) waiting") {
            while client.waitingCount < count { try await Task.sleep(for: .milliseconds(2)) }
        }
    }
}
