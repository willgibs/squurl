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
                    // The CR is framing, as for a line read whole: the size is the line's own.
                    .tooLong(head: Array(long.utf8.prefix(16)), bytes: long.utf8.count),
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

    /// CR LF after a line exactly at the limit, the CR alone past it, wherever the chunks fall.
    @Test(arguments: [1, 3, 16, 17, 18, 1_000])
    func aLineAtTheLimitEndedByCRLFIsWhole(size: Int) {
        let exact = String(repeating: "y", count: 16)
        #expect(
            pieces(exact + "\r\n" + exact + "z\r\n" + exact + "\r", max: 16, chunk: size) == [
                line(exact), .tooLong(head: Array(exact.utf8), bytes: 17), line(exact),
            ])
    }

    /// The next line after one over the limit starts clean, even with a newline on a chunk edge.
    @Test func newlinesOnChunkEdgesAndManyLinesInOneChunk() {
        var reader = LineReader(maxLineBytes: 4)
        #expect(reader.feed(Array("abcdef".utf8)) == [])
        #expect(reader.feed(Array("\n".utf8)) == [.tooLong(head: Array("abcd".utf8), bytes: 6)])
        #expect(reader.feed(Array("a\n\nbb\r\nccc".utf8)) == [line("a"), line(""), line("bb")])
        #expect(reader.finish() == line("ccc"))
        #expect(reader.finish() == nil)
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

/// Whether `stream` ends. The 60-second limit only guards against a hang (a stranded thread
/// never ends); how soon the stream ends is not what is proved.
private func ends(_ stream: AsyncStream<Void>) async -> Bool {
    await withTaskGroup(of: Bool.self) { group in
        group.addTask {
            for await _ in stream {}
            return true
        }
        group.addTask {
            try? await Task.sleep(for: .seconds(60))
            return false
        }
        let first = await group.next() ?? false
        group.cancelAll()
        return first
    }
}

/// The threaded reader over a descriptor: one piece held at a time, and a thread that ends.
@Suite struct LineReaderThreadTests {
    private func pipePair() throws -> (read: Int32, write: Int32) {
        var fds: [Int32] = [0, 0]
        try #require(pipe(&fds) == 0)
        return (fds[0], fds[1])
    }

    private func send(_ fd: Int32, _ text: String) {
        let bytes = Array(text.utf8)
        _ = bytes.withUnsafeBytes { Darwin.write(fd, $0.baseAddress, $0.count) }
    }

    @Test func readsEveryPieceInSmallChunksAndEndsAtEndOfInput() async throws {
        let (r, w) = try pipePair()
        defer { close(r) }
        let (ended, signal) = AsyncStream<Void>.makeStream()
        let stream = LineReader.pieces(
            of: r, maxLineBytes: 8, chunkBytes: 3, ended: { signal.finish() })
        send(w, "one\r\n0123456789ab\nlast")
        close(w)
        var out: [LineReader.Piece] = []
        for await (piece, done) in stream {
            out.append(piece)
            done()
        }
        #expect(
            out == [
                .line(Array("one".utf8)), .tooLong(head: Array("01234567".utf8), bytes: 12),
                .line(Array("last".utf8)),
            ])
        #expect(await ends(ended))
    }

    /// A consumer that stops without calling `done` must not leave the thread waiting forever:
    /// it ends at its next hand-over, here the second piece.
    @Test func aConsumerThatStopsEarlyDoesNotStrandTheThread() async throws {
        #expect(try await stopEarly() == .line(Array("a".utf8)))
    }

    /// The stream's end wakes the thread a moment before the stream refuses pieces, so a piece
    /// handed over in that moment is taken; the thread must still end, every time.
    @Test func everyEarlyStopEndsTheThread() async throws {
        for _ in 0..<5000 {
            _ = try await stopEarly()
        }
    }

    /// Reads "a", "b" and "c" in one chunk, stops after the first piece without calling `done`,
    /// and requires the thread to end.
    private func stopEarly() async throws -> LineReader.Piece? {
        let (r, w) = try pipePair()
        defer {
            close(r)
            close(w)
        }
        let (ended, signal) = AsyncStream<Void>.makeStream()
        send(w, "a\nb\nc\n")
        let first = await Task { () -> LineReader.Piece? in
            let stream = LineReader.pieces(
                of: r, maxLineBytes: 8, chunkBytes: 64, ended: { signal.finish() })
            for await (piece, _) in stream { return piece }
            return nil
        }.value
        try #require(await ends(ended), "the thread never ended")
        return first
    }
}
