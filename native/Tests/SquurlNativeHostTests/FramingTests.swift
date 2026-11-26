import Darwin
import Foundation
import Testing

@testable import SquurlNativeHost

/// A pipe whose write end is fed from another thread, in the given pieces.
func pipeReading(_ pieces: [Data], pause: useconds_t = 2000) -> Int32 {
    var fds: [Int32] = [0, 0]
    precondition(pipe(&fds) == 0)
    let (reader, writer) = (fds[0], fds[1])
    Thread.detachNewThread {
        for piece in pieces {
            piece.withUnsafeBytes { _ = write(writer, $0.baseAddress, $0.count) }
            usleep(pause)
        }
        close(writer)
    }
    return reader
}

/// Runs blocking work on its own thread, as `main` does, off the cooperative pool.
func onThread<T: Sendable>(_ body: @escaping @Sendable () -> T) async -> T {
    await withCheckedContinuation { continuation in
        Thread.detachNewThread { continuation.resume(returning: body()) }
    }
}

func length(_ n: UInt32) -> Data { withUnsafeBytes(of: n) { Data($0) } }

@Suite struct FramingTests {
    @Test func reassemblesShortReads() {
        let body = Data(#"{"host":"status"}"#.utf8)
        let frame = Framing.frame(body)
        // Every byte arrives on its own.
        let fd = pipeReading(
            frame.map { Data([$0]) } + [Framing.frame(Data("{}".utf8))], pause: 200)
        defer { close(fd) }
        #expect(Framing.read(from: fd) == .message(body))
        #expect(Framing.read(from: fd) == .message(Data("{}".utf8)))
        #expect(Framing.read(from: fd) == .end)
    }

    @Test func aLengthOverChromesLimitBreaksTheStream() {
        let fd = pipeReading([length(UInt32(Framing.maxInboundBytes + 1))])
        defer { close(fd) }
        guard case .broken = Framing.read(from: fd) else {
            Issue.record("expected a broken stream")
            return
        }
    }

    @Test func inputThatEndsInsideAFrameIsBroken() {
        for pieces in [[Data([0x05, 0x00])], [length(10), Data("abc".utf8)]] {
            let fd = pipeReading(pieces)
            defer { close(fd) }
            guard case .broken = Framing.read(from: fd) else {
                Issue.record("expected a broken stream for \(pieces)")
                continue
            }
        }
    }

    @Test func framesAreNativeEndianLengthThenBody() {
        #expect(Framing.frame(Data("ab".utf8)) == Data([2, 0, 0, 0, 0x61, 0x62]))
    }

    @Test func serveAnswersEveryMessageAndExitsAtEndOfInput() async throws {
        let place = Place()
        defer { place.remove() }
        var out: [Int32] = [0, 0]
        #expect(pipe(&out) == 0)
        let input = pipeReading([
            Framing.frame(Data(#"{"host":"status"}"#.utf8)), Framing.frame(Data("garbage".utf8)),
        ])
        let host = place.host()
        let output = out[1]
        let status = await onThread { Main.serve(host: host, input: input, output: output) }
        close(out[1])
        close(input)
        var replies: [[String: Any]] = []
        while case .message(let body) = Framing.read(from: out[0]) { replies.append(json(body)) }
        close(out[0])
        #expect(status == 0)
        #expect(replies.count == 2)
        #expect(replies.contains { $0["host"] as? String == "status" })
        #expect(replies.contains { $0["status"] as? String == "error" && $0["id"] is NSNull })
    }

    @Test func aBrokenStreamExitsWithOne() async {
        let place = Place()
        defer { place.remove() }
        let input = pipeReading([length(UInt32.max)])
        defer { close(input) }
        let host = place.host()
        let status = await onThread { Main.serve(host: host, input: input, output: 2) }
        #expect(status == 1)
    }
}
