import Darwin
import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// `depth` arrays (or objects) around a 0.
private func nested(_ depth: Int, objects: Bool) -> String {
    String(repeating: objects ? #"{"a":"# : "[", count: depth) + "0"
        + String(repeating: objects ? "}" : "]", count: depth)
}

/// A server at `path` that answers the first line it reads with `reply`, then holds the
/// connection until the client goes: something squatting the socket path while the app is down.
private func impostor(at path: String, reply: Data) throws {
    let listener = try Posix.streamSocket()
    let bound = try Posix.withAddress(path) { Darwin.bind(listener, $0, $1) }
    guard bound == 0, Darwin.listen(listener, 1) == 0 else { throw SystemCallError("listen") }
    Thread {
        let fd = Darwin.accept(listener, nil, nil)
        var byte: UInt8 = 0
        while Darwin.read(fd, &byte, 1) == 1, byte != 0x0A {}
        reply.withUnsafeBytes { _ = try? Posix.writeAll(fd, $0) }
        while Darwin.read(fd, &byte, 1) == 1 {}
        Darwin.close(fd)
        Darwin.close(listener)
    }.start()
}

/// Every line is counted before it is parsed: JSONSerialization recurses once per level on a
/// 512 KiB stack, so 3 KB of nested objects used to end the process.
@Suite struct JSONLimitTests {
    static let depths = [100, 500, 5_000, 100_000]

    @Test(arguments: depths, [false, true])
    func aHelloNestedTooDeepGetsByeFrameTooLarge(depth: Int, objects: Bool) async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        let hello = String(decoding: rig.hello().encoded(), as: UTF8.self)
        let deep = String(hello.dropLast()) + #","x":\#(nested(depth, objects: objects))}"#
        let writer = Task { try? await socket.writeLine(Data(deep.utf8)) }
        let answer = json(try #require(try await socket.readLine()))
        #expect(answer["control"] as? String == "bye")
        #expect(answer["reason"] as? String == "frame_too_large")
        // Over the hello's 64 KiB the framer refuses it first, with the same reason.
        if deep.utf8.count < 64 * 1024 {
            #expect((answer["message"] as? String)?.contains("more than 64 deep") == true)
        }
        await writer.value
    }

    @Test(arguments: depths, [false, true])
    func aRequestNestedTooDeepIsInvalidWithItsID(depth: Int, objects: Bool) async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        let line =
            #"{"v":1,"id":"probe-1","command":"test.echo","params":{"x":\#(nested(depth, objects: objects))}}"#
        try await socket.writeLine(Data(line.utf8))
        let answer = json(try #require(try await socket.readLine()))
        let error = answer["error"] as? [String: Any]
        #expect(answer["id"] as? String == "probe-1")
        #expect(error?["code"] as? String == "INVALID")
        #expect((error?["details"] as? [String: Any])?["reason"] as? String == "too_deep")
        #expect((error?["issues"] as? [[String: Any]])?.first?["path"] as? String == "$")
        // The connection stays open.
        try await socket.writeLine(request("after"))
        #expect(json(try #require(try await socket.readLine()))["id"] as? String == "after")
    }

    @Test func aRequestAtTheLimitReachesTheSession() async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let socket = try RawSocket(path: rig.server.path)
        _ = try await socket.handshake(rig.hello())
        let line =
            #"{"v":1,"id":"probe-1","command":"test.echo","params":{"x":\#(nested(62, objects: true))}}"#
        try await socket.writeLine(Data(line.utf8))
        #expect(json(try #require(try await socket.readLine()))["status"] as? String == "ok")
    }

    @Test(arguments: depths, [false, true])
    func aServiceRequestNestedTooDeepIsInvalidWithItsID(depth: Int, objects: Bool) async throws {
        let fixture = Fixture()
        let request =
            #"{"v":1,"id":"probe-1","command":"clients.list","params":{"x":\#(nested(depth, objects: objects))}}"#
        let reply = await fixture.service.handle(Data(request.utf8), caller: fixture.app)
        let answer = json(reply)
        let error = answer["error"] as? [String: Any]
        #expect(answer["id"] as? String == "probe-1")
        #expect(error?["code"] as? String == "INVALID")
        #expect((error?["details"] as? [String: Any])?["reason"] as? String == "too_deep")
    }

    @Test(arguments: depths, [false, true])
    func aRegistryFileNestedTooDeepIsCorrupt(depth: Int, objects: Bool) {
        let file = Data(#"{"version":1,"x":\#(nested(depth, objects: objects))}"#.utf8)
        #expect(throws: RegistryProblem.self) { try Registry.decode(file) }
    }

    @Test(arguments: depths, [false, true])
    func aClientRefusesAHandshakeLineNestedTooDeep(depth: Int, objects: Bool) async throws {
        let place = Place()
        defer { place.remove() }
        let path = place.base + "/s"
        let line = #"{"control":"welcome","x":\#(nested(depth, objects: objects))}"# + "\n"
        try impostor(at: path, reply: Data(line.utf8))
        let hello = SocketHello(kind: .cli, label: "tool", name: "Tool", token: "sqt_test")
        await #expect(throws: SocketClientError.self) {
            _ = try await SocketClient.connect(paths: [path], hello: hello, timeout: .seconds(60))
        }
    }

    @Test(arguments: depths)
    func aClientEndsAConnectionThatSendsALineNestedTooDeep(depth: Int) async throws {
        let rig = try Rig()
        defer { rig.finish() }
        let client = try await rig.connect()
        let deep = Data(
            #"{"v":1,"id":"d","command":"test.deep","params":{"depth":\#(depth)}}"#.utf8)
        do {
            _ = try await within("the deep answer") { try await client.request(deep) }
            Issue.record("a line nested \(depth) deep was accepted")
        } catch let error as SocketClientError {
            guard case .closed(_, let message) = error else {
                Issue.record("unexpected \(error)")
                return
            }
            #expect(message?.contains("more than 64 deep") == true)
        }
    }
}
