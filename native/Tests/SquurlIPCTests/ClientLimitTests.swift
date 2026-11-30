import Darwin
import Foundation
import Testing

@testable import SquurlIPC

/// A server at `path` that welcomes the client, reads its first request, then streams `flood`
/// bytes of one unfinished line (followed by a newline when `ends`) and holds the connection.
private func flooder(at path: String, flood: Int, ends: Bool) throws {
    let listener = try Posix.streamSocket()
    let bound = try Posix.withAddress(path) { Darwin.bind(listener, $0, $1) }
    guard bound == 0, Darwin.listen(listener, 1) == 0 else { throw SystemCallError("listen") }
    let welcome = #"""
        {"control":"welcome","protocol":1,"apiVersion":"0.5.0","session":"s-1","client":{"id":"c","label":"tool","name":"Tool","kind":"cli","scopes":["read"]},"state":"active","batchId":null,"library":{"id":"l","name":"L"},"limits":{"maxFrameBytes":33554432,"maxInFlight":64}}
        """# + "\n"
    Thread {
        let fd = Darwin.accept(listener, nil, nil)
        var on: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
        var byte: UInt8 = 0
        while Darwin.read(fd, &byte, 1) == 1, byte != 0x0A {}
        Data(welcome.utf8).withUnsafeBytes { _ = try? Posix.writeAll(fd, $0) }
        while Darwin.read(fd, &byte, 1) == 1, byte != 0x0A {}
        let chunk =
            Data(#"{"status":"ok","id":"r","result":""#.utf8)
            + Data(repeating: 0x61, count: 1 << 20)
        var sent = 0
        flooding: while sent < flood {
            let ok = chunk.withUnsafeBytes { (try? Posix.writeAll(fd, $0)) != nil }
            guard ok else { break flooding }
            sent += chunk.count
        }
        if ends { Data("\n".utf8).withUnsafeBytes { _ = try? Posix.writeAll(fd, $0) } }
        while Darwin.read(fd, &byte, 1) == 1 {}
        Darwin.close(fd)
        Darwin.close(listener)
    }.start()
}

/// After the welcome the client holds the app to the largest line the protocol names (64 MiB,
/// where the app itself ends a connection): a longer answer ends the connection, unread.
@Suite struct ClientLimitTests {
    @Test(arguments: [false, true])
    func aClientEndsAConnectionWhoseAnswerIsLongerThanTheCap(ends: Bool) async throws {
        let place = Place()
        defer { place.remove() }
        let path = place.base + "/s"
        try flooder(at: path, flood: SocketClient.answerMaxBytes + (2 << 20), ends: ends)
        let hello = SocketHello(kind: .cli, label: "tool", name: "Tool", token: "sqt_test")
        let client = try await within("the welcome") {
            try await SocketClient.connect(paths: [path], hello: hello, timeout: .seconds(60))
        }
        defer { client.close() }
        let request = Data(#"{"v":1,"id":"r","command":"library.info","params":{}}"#.utf8)
        do {
            _ = try await within("the oversized answer") { try await client.request(request) }
            Issue.record("an answer longer than the cap was accepted")
        } catch let error as SocketClientError {
            guard case .closed(_, let message) = error else {
                Issue.record("unexpected \(error)")
                return
            }
            #expect(message?.contains("longer than") == true)
        }
        #expect(client.isClosed)
    }
}
