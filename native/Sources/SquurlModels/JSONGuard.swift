import Foundation

/// The check every decode of JSON from outside the process passes first: bytes another process,
/// a file another tool can write, or the page sent. It bounds the size and counts how deeply
/// arrays and objects nest, on the bytes, before any parser sees them.
///
/// Foundation's parsers recurse once per level. On a 512 KiB thread stack (every thread but the
/// main one) JSONSerialization runs out at about 460 nested objects, below its own limit of 512,
/// and a decode into `API.JSONValue` at a few hundred, so 3 KB of brackets could end the process.
/// Counting is linear, allocates nothing and stops at the first level past the limit; brackets
/// inside strings (escaped quotes and backslashes included) do not count.
public enum JSONGuard {
    /// Why bytes were refused before decoding.
    public enum Refusal: Error, Hashable, Sendable, CustomStringConvertible {
        /// More than `limit` bytes.
        case tooLarge(bytes: Int, limit: Int)
        /// Arrays and objects nested more than `limit` deep.
        case tooDeep(limit: Int)

        /// The `details.reason` an INVALID answer carries: `too_large` or `too_deep`.
        public var reason: String {
            switch self {
            case .tooLarge: "too_large"
            case .tooDeep: "too_deep"
            }
        }

        public var description: String {
            switch self {
            case .tooLarge(let bytes, let limit): "is \(bytes) bytes; the limit is \(limit)"
            case .tooDeep(let limit): "nests arrays and objects more than \(limit) deep"
            }
        }
    }

    /// Nil when the bytes may be decoded: at most `maxBytes` long and nested at most `maxDepth`
    /// deep. The defaults are the contract's request limits.
    public static func check(
        _ bytes: some ContiguousBytes, maxBytes: Int = API.Limits.maxRequestBytes,
        maxDepth: Int = API.Limits.maxJSONDepth
    ) -> Refusal? {
        bytes.withUnsafeBytes { raw in
            if raw.count > maxBytes { return .tooLarge(bytes: raw.count, limit: maxBytes) }
            return nests(raw, deeperThan: maxDepth) ? .tooDeep(limit: maxDepth) : nil
        }
    }

    /// The same for text, such as a payload from the page.
    public static func check(
        _ text: String, maxBytes: Int = API.Limits.maxRequestBytes,
        maxDepth: Int = API.Limits.maxJSONDepth
    ) -> Refusal? {
        var text = text
        return text.withUTF8 {
            check(UnsafeRawBufferPointer($0), maxBytes: maxBytes, maxDepth: maxDepth)
        }
    }

    /// Whether JSON text nests arrays and objects more than `limit` deep (`{}` is 1 deep). A
    /// closing bracket with nothing open is ignored, so malformed input never counts as shallower.
    ///
    /// Text holding a zero byte counts as too deep. Foundation's parsers also read UTF-16 and
    /// UTF-32, with or without a byte-order mark, and there a byte can look like a quote that is
    /// not one (U+2200 is 00 22 in UTF-16LE), so these bytes cannot be counted. Such text always
    /// holds a zero byte (every ASCII character does), and JSON in UTF-8 never does.
    public static func nests(_ bytes: some ContiguousBytes, deeperThan limit: Int) -> Bool {
        bytes.withUnsafeBytes { nests($0, deeperThan: limit) }
    }

    static func nests(_ raw: UnsafeRawBufferPointer, deeperThan limit: Int) -> Bool {
        guard let base = raw.baseAddress else { return false }
        let n = raw.count
        if memchr(base, 0, n) != nil { return true }
        var depth = 0
        var i = 0
        while i < n {
            switch base.load(fromByteOffset: i, as: UInt8.self) {
            case 0x22: i = closingQuote(base, n, contentStart: i + 1)
            case 0x5B, 0x7B:
                depth += 1
                if depth > limit { return true }
            case 0x5D, 0x7D:
                if depth > 0 { depth -= 1 }
            default: break
            }
            i += 1
        }
        return false
    }

    /// The offset of the quote that ends a string whose contents start at `contentStart`, or `n`
    /// when nothing ends it. memchr finds each quote; one after an odd run of backslashes is
    /// escaped. Each byte is looked at a bounded number of times, so this stays linear.
    private static func closingQuote(_ base: UnsafeRawPointer, _ n: Int, contentStart: Int) -> Int {
        var from = contentStart
        while from < n {
            guard let found = memchr(base + from, 0x22, n - from) else { return n }
            let quote = base.distance(to: UnsafeRawPointer(found))
            var backslashes = 0
            while quote - backslashes - 1 >= contentStart,
                base.load(fromByteOffset: quote - backslashes - 1, as: UInt8.self) == 0x5C
            {
                backslashes += 1
            }
            if backslashes % 2 == 0 { return quote }
            from = quote + 1
        }
        return n
    }

    /// The id of a message, as JSON-RPC allows it: a string, or an integer.
    public enum MessageID: Hashable, Sendable {
        case text(String)
        case integer(Int)
    }

    /// The top-level `id` of a request when it is a string: the Core API's ids. `topLevelMessageID`
    /// says when it counts.
    public static func topLevelID(_ bytes: some ContiguousBytes) -> String? {
        guard case .text(let id)? = topLevelMessageID(bytes) else { return nil }
        return id
    }

    /// The top-level `id` of a message, for the answer to one that no parser is asked to read (its
    /// size, its depth) or that none can (half of a surrogate pair, bytes that are not UTF-8, a
    /// number past every range, a message cut short). A caller waits for its id and takes no other
    /// answer, so the refusal must carry it whenever it is certain.
    ///
    /// The bytes come from someone whose request is broken, so nothing is guessed. The id counts
    /// only when it is a member of the outermost object, the only `id` there, and either a string of
    /// 1 to 64 characters or an integer written plainly that a `Double` holds exactly. Nil in every
    /// other case: a second `id` (of any type), a bracket, comma, colon or quote out of place
    /// anywhere, or anything after the object, since past such a point what looks like a member of
    /// the message may be text from inside it. A message that merely stops is read up to where it
    /// stops. What strings and numbers hold is not judged, only where they end.
    ///
    /// One pass and no recursion, over at most the bytes a request may have (what is past them is
    /// not read, as if the message stopped there); the open brackets are kept one byte each.
    public static func topLevelMessageID(_ bytes: some ContiguousBytes) -> MessageID? {
        bytes.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return nil }
            return topLevelMessageID(base, min(raw.count, API.Limits.maxRequestBytes))
        }
    }

    private static func topLevelMessageID(_ base: UnsafeRawPointer, _ n: Int) -> MessageID? {
        /// What may come next, besides the end of the bytes.
        enum Next { case key, colon, value, comma }
        func byte(_ i: Int) -> UInt8 { base.load(fromByteOffset: i, as: UInt8.self) }
        func isSpace(_ b: UInt8) -> Bool { b == 0x20 || b == 0x0A || b == 0x0D || b == 0x09 }
        func text(_ range: Range<Int>) -> UnsafeRawBufferPointer {
            UnsafeRawBufferPointer(start: base + range.lowerBound, count: range.count)
        }

        var next = Next.value
        /// The closing bracket each open one waits for, outermost first.
        var open: [UInt8] = []
        /// Whether the outermost member being read is named `id`, how many were, and the text of one.
        var isID = false
        var ids = 0
        var id: (content: Range<Int>, isText: Bool)?

        // Foundation's parsers pass over a UTF-8 byte-order mark.
        var i = n >= 3 && byte(0) == 0xEF && byte(1) == 0xBB && byte(2) == 0xBF ? 3 : 0
        scan: while i < n {
            let b = byte(i)
            switch b {
            case _ where isSpace(b): i += 1
            case 0x22:
                let end = closingQuote(base, n, contentStart: i + 1)
                guard end < n else { break scan }
                let content = (i + 1)..<end
                switch next {
                case .key:
                    if open.count == 1 {
                        isID = isNamedID(text(content))
                        if isID { ids += 1 }
                    }
                    next = .colon
                case .value where !open.isEmpty:
                    if open.count == 1, isID { id = (content, true) }
                    next = .comma
                default: return nil
                }
                i = end + 1
            case 0x7B, 0x5B:
                guard next == .value, b == 0x7B || !open.isEmpty else { return nil }
                open.append(b == 0x7B ? 0x7D : 0x5D)
                next = b == 0x7B ? .key : .value
                i += 1
            case 0x7D, 0x5D:
                // `.key` and `.value` also stand after a comma: Foundation takes a trailing one.
                guard open.last == b, next == .comma || next == (b == 0x7D ? .key : .value) else {
                    return nil
                }
                open.removeLast()
                next = .comma
                i += 1
                if open.isEmpty {
                    guard text(i..<n).allSatisfy(isSpace) else { return nil }
                    break scan
                }
            case 0x2C:
                guard next == .comma, let closer = open.last else { return nil }
                next = closer == 0x7D ? .key : .value
                i += 1
            case 0x3A:
                guard next == .colon else { return nil }
                next = .value
                i += 1
            default:
                // A number or a word, whatever it says.
                guard next == .value, !open.isEmpty, isWord(b) else { return nil }
                let start = i
                while i < n, isWord(byte(i)) { i += 1 }
                // A number the message stops in may have had more digits.
                guard i < n else { break scan }
                if open.count == 1, isID { id = (start..<i, false) }
                next = .comma
            }
        }
        guard ids == 1, let id else { return nil }
        guard id.isText else { return integer(text(id.content)).map(MessageID.integer) }
        guard let found = decoded(text(id.content)), (1...64).contains(found.unicodeScalars.count)
        else { return nil }
        return .text(found)
    }

    private static func isWord(_ b: UInt8) -> Bool {
        (0x30...0x39).contains(b) || (0x41...0x5A).contains(b) || (0x61...0x7A).contains(b)
            || b == 0x2B || b == 0x2D || b == 0x2E
    }

    /// An integer that is written back digit for digit; any other spelling of a number is none.
    private static func integer(_ word: UnsafeRawBufferPointer) -> Int? {
        guard word.count <= 17 else { return nil }
        let text = String(decoding: word, as: UTF8.self)
        guard let value = Int(text), String(value) == text, abs(value) < 9_000_000_000_000_000
        else { return nil }
        return value
    }

    /// Whether a member name is `id`, also when it is written with escapes (at most 12 bytes).
    private static func isNamedID(_ name: UnsafeRawBufferPointer) -> Bool {
        if name.elementsEqual("id".utf8) { return true }
        guard name.count <= 12, name.contains(0x5C), let name = decoded(name) else { return false }
        return name.utf8.elementsEqual("id".utf8)
    }

    /// The contents of a short string, read by the real parser (escapes included). Nil for one that
    /// it refuses, that is longer than 64 characters can be, or that holds a raw control character:
    /// a zero byte would have the parser take it for UTF-16.
    private static func decoded(_ content: UnsafeRawBufferPointer) -> String? {
        guard content.count <= 64 * 12, content.allSatisfy({ $0 >= 0x20 }) else { return nil }
        return try? JSONSerialization.jsonObject(
            with: Data([0x22] + content + [0x22]), options: [.fragmentsAllowed]) as? String
    }
}
