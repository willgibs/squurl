import Foundation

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
    }

    private mutating func take() -> Piece {
        defer {
            current = []
            length = 0
        }
        if length > maxLineBytes {
            // The CR rule applies to the line as sent; its length is what a refusal reports.
            return .tooLong(head: current, bytes: length)
        }
        if current.last == 0x0D { current.removeLast() }
        return .line(current)
    }
}
