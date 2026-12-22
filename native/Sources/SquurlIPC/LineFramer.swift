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
            current.reserveRoom(forLine: maxLine, adding: segmentLength)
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

extension Data {
    /// A line past this length is a long one.
    private static let longLine = 1 << 20

    /// Called before `count` bytes are appended to a line that may grow to `maxLine` bytes. A line
    /// that becomes a long one gets the room for the longest at once; pages it never reaches cost
    /// nothing.
    ///
    /// Grown step by step, each long line would end in a new block, never in the last one's, and
    /// macOS keeps up to 64 such blocks after they are freed, with all their pages: 64 lines of
    /// 20 MB held 1.3 GB for the life of the process. Asked for in one size, the next line gets the
    /// last one's block.
    package mutating func reserveRoom(forLine maxLine: Int, adding count: Int) {
        guard self.count <= Self.longLine, self.count + count > Self.longLine else { return }
        reserveCapacity(maxLine)
    }
}
