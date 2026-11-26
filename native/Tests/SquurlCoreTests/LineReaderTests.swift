import Foundation
import SquurlModels
import Testing

@testable import SquurlCore

/// Feeds `text` in chunks of `size` bytes and collects every piece, the last one included.
private func pieces(_ text: String, max: Int, chunk size: Int) -> [LineReader.Piece] {
    var reader = LineReader(maxLineBytes: max)
    let bytes = Array(text.utf8)
    var out: [LineReader.Piece] = []
    var from = 0
    while from < bytes.count {
        let to = min(bytes.count, from + size)
        out += reader.feed(Array(bytes[from..<to]))
        from = to
    }
    if let last = reader.finish() { out.append(last) }
    return out
}

private func line(_ text: String) -> LineReader.Piece { .line(Array(text.utf8)) }

/// The line reader behind `squurl rpc --stdio`: linear, LF alone, never more than the limit held.
@Suite struct LineReaderTests {
    @Test(arguments: [1, 2, 3, 7, 1_000])
    func splitsOnLineFeedAloneWhateverTheChunks(size: Int) {
        let nel = "a\u{85}b\u{2028}c\u{2029}d"
        #expect(
            pieces("one\r\n\(nel)\n\nlast", max: 100, chunk: size)
                == [line("one"), line(nel), line(""), line("last")])
    }

    @Test(arguments: [1, 4, 64, 1_000])
    func aLineOverTheLimitKeepsItsHeadAndLengthAndTheNextLineIsInStep(size: Int) {
        let long = "req app " + String(repeating: "x", count: 50)
        #expect(
            pieces("\(long)\r\nnext\n", max: 16, chunk: size)
                == [
                    .tooLong(head: Array(long.utf8.prefix(16)), bytes: long.utf8.count + 1),
                    line("next"),
                ])
    }

    @Test func aLineAtTheLimitIsWhole() {
        let exact = String(repeating: "y", count: 16)
        #expect(
            pieces(exact + "\n" + exact + "z", max: 16, chunk: 5) == [
                line(exact), .tooLong(head: Array(exact.utf8), bytes: 17),
            ])
    }

    @Test func emptyInputHasNoLines() {
        #expect(pieces("", max: 16, chunk: 4).isEmpty)
    }

    /// 40 MB in one line, fed as a pipe delivers it, holds only the limit and takes one pass.
    @Test func aHugeLineIsNotHeldWhole() {
        var reader = LineReader(maxLineBytes: 1 << 20)
        let chunk = [UInt8](repeating: 0x78, count: 1 << 16)
        var out: [LineReader.Piece] = []
        for _ in 0..<640 { out += reader.feed(chunk) }
        out += reader.feed([0x0A])
        #expect(out.count == 1)
        guard case .tooLong(let head, let bytes)? = out.first else {
            Issue.record("expected tooLong")
            return
        }
        #expect(head.count == 1 << 20 && bytes == 640 << 16)
    }

    /// What a host sends for a request it stopped reading at the limit is the core's own answer.
    @Test func theRefusalForATooLargeRequestHasTheContractsShape() throws {
        let data = Session.tooLarge(bytes: API.Limits.maxRequestBytes + 1, id: "s9")
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(object["id"] as? String == "s9" && object["status"] as? String == "error")
        let error = try #require(object["error"] as? [String: Any])
        #expect(error["code"] as? String == "INVALID" && error["details"] == nil)
        let issues = try #require(error["issues"] as? [[String: Any]])
        #expect(issues.count == 1 && issues.first?["path"] as? String == "$")
    }
}
