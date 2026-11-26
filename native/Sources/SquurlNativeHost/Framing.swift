import Darwin
import Foundation
import Synchronization

/// Chrome's native-messaging framing: a 32-bit length in native byte order, then that many bytes
/// of UTF-8 JSON (docs/protocols/native-host.md, "Chrome's side").
enum Framing {
    /// Chrome sends at most 64 MiB; a longer length means the stream is broken.
    static let maxInboundBytes = 64 * 1024 * 1024
    /// Chrome accepts at most 1 MB from the host.
    static let maxOutboundBytes = 1_000_000

    enum Frame: Equatable {
        case message(Data)
        /// End of input between messages: Chrome closed the port.
        case end
        /// A length over the limit, or input that ended inside a frame.
        case broken(String)
    }

    /// Reads one frame from `fd`, reassembling short reads.
    static func read(from fd: Int32) -> Frame {
        guard let head = readExactly(fd, 4, endIsClean: true) else { return .end }
        guard head.count == 4 else { return .broken("the input ended inside a length") }
        let length = head.withUnsafeBytes { Int($0.loadUnaligned(as: UInt32.self)) }
        guard length <= maxInboundBytes else {
            return .broken("a message of \(length) bytes is over Chrome's \(maxInboundBytes)")
        }
        guard let body = readExactly(fd, length, endIsClean: false), body.count == length else {
            return .broken("the input ended inside a message")
        }
        return .message(body)
    }

    /// The bytes read; nil when the input ended before the first byte and `endIsClean`.
    private static func readExactly(_ fd: Int32, _ count: Int, endIsClean: Bool) -> Data? {
        var data = Data(count: count)
        var have = 0
        while have < count {
            let n = data.withUnsafeMutableBytes {
                Darwin.read(fd, $0.baseAddress! + have, count - have)
            }
            if n < 0, errno == EINTR { continue }
            if n <= 0 { break }
            have += n
        }
        if have == 0, count > 0, endIsClean { return nil }
        return data.prefix(have)
    }

    /// The frame for `body`.
    static func frame(_ body: Data) -> Data {
        var length = UInt32(body.count)
        var out = Data(bytes: &length, count: 4)
        out.append(body)
        return out
    }
}

/// Writes whole frames to one descriptor, one at a time, from any thread.
final class FrameWriter: Sendable {
    private let fd: Int32
    private let lock = Mutex(())

    init(fd: Int32) { self.fd = fd }

    /// Writes `body` as one frame. False when the reader has gone (the port closed).
    @discardableResult
    func write(_ body: Data) -> Bool {
        precondition(body.count <= Framing.maxOutboundBytes, "replies are capped before writing")
        let frame = Framing.frame(body)
        return lock.withLock { _ in
            frame.withUnsafeBytes { raw in
                var done = 0
                while done < raw.count {
                    let n = Darwin.write(fd, raw.baseAddress! + done, raw.count - done)
                    if n < 0, errno == EINTR { continue }
                    if n <= 0 { return false }
                    done += n
                }
                return true
            }
        }
    }
}
