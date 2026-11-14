import Darwin
import Foundation

/// Splits a byte stream into newline-terminated lines without ever holding more than one line
/// up to `maxLine` bytes plus one read's worth of input. A longer line is discarded as it
/// streams; a line still unfinished at `hardCap` bytes stops the stream.
///
/// Frames come out one at a time, so the limits may change between two of them (the handshake
/// uses a small limit for `hello`).
struct LineFramer: Sendable {
    enum Frame: Equatable, Sendable {
        /// A whole line, without its newline.
        case line(Data)
        /// A line longer than `maxLine`, discarded; its length without the newline.
        case tooLarge(Int)
        /// A line reached `hardCap` bytes without a newline. Nothing more is read.
        case overflow
    }

    var maxLine: Int
    var hardCap: Int
    /// Read but not yet framed.
    private var input = Data()
    /// The current unfinished line (empty while discarding).
    private var current = Data()
    /// Bytes of the current line so far when it is being discarded; nil otherwise.
    private var discarded: Int?
    private var overflowed = false

    init(maxLine: Int, hardCap: Int) {
        self.maxLine = maxLine
        self.hardCap = max(hardCap, maxLine)
    }

    /// True while the framer holds part of a line (or unframed input).
    var hasPartialLine: Bool { !input.isEmpty || !current.isEmpty || discarded != nil }

    mutating func append(_ bytes: UnsafeRawBufferPointer) {
        input.append(contentsOf: bytes)
    }

    mutating func append(_ data: Data) { input.append(data) }

    /// The next frame from what has been appended, or nil when more input is needed.
    mutating func next() -> Frame? {
        if overflowed { return .overflow }
        guard !input.isEmpty else { return nil }
        let newline: Int? = input.withUnsafeBytes { raw in
            guard let found = memchr(raw.baseAddress!, 0x0A, raw.count) else { return nil }
            return raw.baseAddress!.distance(to: UnsafeRawPointer(found))
        }
        let start = input.startIndex
        let segmentEnd = start + (newline ?? input.count)
        let segmentLength = segmentEnd - start
        if var count = discarded {
            count += segmentLength
            discarded = count
        } else if current.count + segmentLength > maxLine {
            discarded = current.count + segmentLength
            current = Data()
        } else {
            current.append(input[start..<segmentEnd])
        }
        guard newline != nil else {
            input = Data()
            if let count = discarded, count >= hardCap {
                overflowed = true
                return .overflow
            }
            return nil
        }
        input = segmentEnd + 1 < input.endIndex ? Data(input[(segmentEnd + 1)...]) : Data()
        if let count = discarded {
            discarded = nil
            return .tooLarge(count)
        }
        defer { current = Data() }
        return .line(current)
    }
}
