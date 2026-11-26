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

    @Test func strayWritesToStdoutGoToTheLogNotTheBrowser() {
        var browser: [Int32] = [0, 0]
        var logs: [Int32] = [0, 0]
        precondition(pipe(&browser) == 0 && pipe(&logs) == 0)
        let output = Main.takeProtocolOutput(browser[1], logs: logs[1])
        #expect(output != nil)
        _ = write(browser[1], "stray", 5)  // what a `print` would do to descriptor 1
        FrameWriter(fd: output!).write(Data("{}".utf8))
        close(output!)
        close(browser[1])
        close(logs[1])
        func drain(_ fd: Int32) -> Data {
            var out = Data()
            var buffer = [UInt8](repeating: 0, count: 64)
            while true {
                let n = read(fd, &buffer, 64)
                if n <= 0 { break }
                out.append(contentsOf: buffer[..<n])
            }
            close(fd)
            return out
        }
        #expect(drain(browser[0]) == Framing.frame(Data("{}".utf8)))
        #expect(drain(logs[0]) == Data("stray".utf8))
    }

    @Test func aZeroLengthIsAnEmptyMessageAnsweredWithIdNull() async {
        let fd = pipeReading([length(0)])
        defer { close(fd) }
        #expect(Framing.read(from: fd) == .message(Data()))
        let place = Place()
        defer { place.remove() }
        #expect(failure(await place.host().handle(Data())).code == "INVALID")
        #expect(failure(await place.host().handle(Data())).id is NSNull)
    }

    @Test func theLargestLengthsAreBrokenNotAllocated() {
        for n: UInt32 in [UInt32(Framing.maxInboundBytes) + 1, .max] {
            let fd = pipeReading([length(n)])
            defer { close(fd) }
            guard case .broken = Framing.read(from: fd) else {
                Issue.record("\(n) was read")
                continue
            }
        }
    }

    @Test func severalMessagesInOneWriteAreSplitByTheirLengths() {
        let one =
            Framing.frame(Data(#"{"a":1}"#.utf8)) + Framing.frame(Data())
            + Framing.frame(Data("[]".utf8))
        let fd = pipeReading([one])
        defer { close(fd) }
        #expect(Framing.read(from: fd) == .message(Data(#"{"a":1}"#.utf8)))
        #expect(Framing.read(from: fd) == .message(Data()))
        #expect(Framing.read(from: fd) == .message(Data("[]".utf8)))
        #expect(Framing.read(from: fd) == .end)
    }

    @Test func writingAfterTheBrowserLeftFailsWithoutSIGPIPE() {
        signal(SIGPIPE, SIG_IGN)
        var fds: [Int32] = [0, 0]
        precondition(pipe(&fds) == 0)
        close(fds[0])
        #expect(FrameWriter(fd: fds[1]).write(Data("{}".utf8)) == false)
        close(fds[1])
    }
}
