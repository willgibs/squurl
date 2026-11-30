import Darwin
import Foundation
import SquurlModels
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

    /// The cap is above the largest answer an honest app sends. Media never travels on the socket
    /// (`items.media` answers a path), `sync.changes` rows carry ids only, so the largest is
    /// `items.get` of 500 items with every text field at its contract maximum in 3-byte characters
    /// (the most UTF-8 any honest text takes per UTF-16 unit), the longest addresses, 50 tags of
    /// the longest names and 100 collections: 47,869,121 bytes when measured (2026-11-30), about
    /// 71% of the cap. It must stay under three quarters of it.
    @Test func theLargestHonestAnswerFitsUnderTheCap() throws {
        func text(_ units: Int) -> String { String(repeating: "\u{8A2D}", count: units) }
        let address = "https://e.com/" + String(repeating: "a", count: 4096 - 14)
        let now = Date()
        let item = API.Item(
            id: ItemID(unchecked: "itm_01JD3R0000000000000000000"), kind: .image,
            title: text(500), note: text(20_000), url: address, sourceUrl: address,
            sourceTitle: text(500), author: text(200), fileName: text(255),
            mime: "image/jpeg", byteSize: 1 << 26, width: 10_000, height: 10_000, duration: 1,
            color: 0xFFFFFF, capturedAt: now, addedAt: now, updatedAt: now, viewCount: 1 << 30,
            hiddenAt: now, trashedAt: now, rev: 1 << 30,
            tags: (0..<50).map {
                API.ItemTag(
                    id: TagID(unchecked: "tag_01JD3R00000000000000000\($0)"), name: text(100),
                    origin: .auto, confidence: 0.123456789)
            },
            collectionIds: (0..<100).map {
                CollectionID(unchecked: "col_01JD3R00000000000000000\($0)")
            })
        let result = API.ItemsGetResult(items: Array(repeating: item, count: 500), missing: [])
        let body = try APICoders.encoder().encode(result)
        let envelope = #"{"status":"ok","id":"\#(String(repeating: "r", count: 64))","result":}"#
        let line = body.count + envelope.utf8.count
        #expect(line < SocketClient.answerMaxBytes * 3 / 4, "\(line) bytes")
    }
}
