import Foundation
import Synchronization

/// Splits a byte stream into lines on LF alone (a JSON string may hold a raw NEL, LS or PS, which
/// a Unicode line reader would take for the end of a line), dropping one CR before the LF.
///
/// Linear in the bytes fed: each chunk is searched with memchr and copied once. A line is never
/// held past `maxLineBytes`: what follows is skipped as it streams, and the line comes out as
/// `.tooLong` with its first `maxLineBytes` bytes (enough for a host to read the verb, the session
/// tag and an id near the front) and its full length, so a host can refuse it and stay in step.
public struct LineReader: Sendable {
    public enum Piece: Sendable, Hashable {
        case line([UInt8])
        /// A line longer than `maxLineBytes`: its first `maxLineBytes` bytes and its length.
        case tooLong(head: [UInt8], bytes: Int)
    }

    public let maxLineBytes: Int
    private var current: [UInt8] = []
    /// Bytes of the current line seen so far, kept or not.
    private var length = 0
    /// The last of them, for the CR before the LF, which may fall past what was kept.
    private var last: UInt8 = 0

    public init(maxLineBytes: Int) { self.maxLineBytes = maxLineBytes }

    public mutating func feed(_ chunk: UnsafeRawBufferPointer) -> [Piece] {
        guard let base = chunk.baseAddress else { return [] }
        var pieces: [Piece] = []
        var from = 0
        let n = chunk.count
        while from < n {
            let found = memchr(base + from, 0x0A, n - from)
            let end = found.map { base.distance(to: UnsafeRawPointer($0)) } ?? n
            keep(UnsafeRawBufferPointer(rebasing: chunk[from..<end]))
            guard found != nil else { break }
            pieces.append(take())
            from = end + 1
        }
        return pieces
    }

    public mutating func feed(_ bytes: some ContiguousBytes) -> [Piece] {
        bytes.withUnsafeBytes { feed($0) }
    }

    /// What is left at end of input (a last line without a newline), if anything.
    public mutating func finish() -> Piece? {
        length == 0 ? nil : take()
    }

    private mutating func keep(_ bytes: UnsafeRawBufferPointer) {
        let room = max(0, maxLineBytes - current.count)
        if room > 0, let base = bytes.baseAddress {
            // A typed buffer, so the copy is one memcpy even in a debug build.
            let typed = base.assumingMemoryBound(to: UInt8.self)
            current.append(
                contentsOf: UnsafeBufferPointer(start: typed, count: min(room, bytes.count)))
        }
        length += bytes.count
        if let final = bytes.last { last = final }
    }

    private mutating func take() -> Piece {
        defer {
            current = []
            length = 0
            last = 0
        }
        // The CR is framing, so a line at the limit with CR LF is whole, and a refusal reports
        // the same size a line read whole would have.
        let cr = length > 0 && last == 0x0D
        let size = cr ? length - 1 : length
        if size > maxLineBytes { return .tooLong(head: current, bytes: size) }
        // Kept only when it was within the limit; otherwise `current` is the line already.
        if cr, current.count == length { current.removeLast() }
        return .line(current)
    }
}

extension LineReader {
    /// The pieces of `fd`, read in chunks of `chunkBytes` on a thread of their own (the read
    /// blocks). Each comes with a callback to call once it is handled; the thread waits for it, so
    /// one piece is held at a time. When the stream ends early (its consumer is cancelled or stops
    /// iterating) the thread hands nothing more and ends after the read it is in returns. `fd` is
    /// never closed here. `failed` hears a read error (an errno); `ended`, the thread's end.
    public static func pieces(
        of fd: Int32, maxLineBytes: Int, chunkBytes: Int = 1 << 20,
        failed: @escaping @Sendable (Int32) -> Void = { _ in },
        ended: @escaping @Sendable () -> Void = {}
    ) -> AsyncStream<(Piece, @Sendable () -> Void)> {
        AsyncStream { continuation in
            let handled = DispatchSemaphore(value: 0)
            let stopped = Stopped()
            // Also wakes a thread waiting on a piece the consumer dropped. It runs before the
            // stream refuses pieces, so a yield in that moment is still taken: the thread checks
            // the mark after every wait instead of trusting the next yield's answer.
            continuation.onTermination = { _ in
                stopped.mark.store(true, ordering: .sequentiallyConsistent)
                handled.signal()
            }
            Thread.detachNewThread {
                defer { ended() }
                let done: @Sendable () -> Void = { handled.signal() }
                var reader = LineReader(maxLineBytes: maxLineBytes)
                var buffer = [UInt8](repeating: 0, count: max(1, chunkBytes))
                func hand(_ pieces: [Piece]) -> Bool {
                    for piece in pieces {
                        guard case .enqueued = continuation.yield((piece, done)) else {
                            return false
                        }
                        handled.wait()
                        if stopped.mark.load(ordering: .sequentiallyConsistent) { return false }
                    }
                    return true
                }
                while true {
                    let n = buffer.withUnsafeMutableBytes {
                        Darwin.read(fd, $0.baseAddress, $0.count)
                    }
                    if n < 0, errno == EINTR { continue }
                    if n < 0 { failed(errno) }
                    guard n > 0 else { break }
                    let pieces = buffer.withUnsafeBytes {
                        reader.feed(UnsafeRawBufferPointer(rebasing: $0[0..<n]))
                    }
                    guard hand(pieces) else { return }
                }
                _ = hand(reader.finish().map { [$0] } ?? [])
                continuation.finish()
            }
        }
    }
}

/// Set once the stream of `LineReader.pieces` has ended.
private final class Stopped: Sendable {
    let mark = Atomic<Bool>(false)
}
