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

    /// The top-level `id` of a request, found without parsing it: one pass over the bytes,
    /// nesting kept as a counter, only the id string itself decoded. Nil when the bytes are not an
    /// object, have no string id before a problem, or the id is not 1 to 64 characters. For an
    /// answer to a request refused for its size or depth, which must still carry its id.
    public static func topLevelID(_ bytes: some ContiguousBytes) -> String? {
        bytes.withUnsafeBytes { raw -> String? in
            let bytes = raw.bindMemory(to: UInt8.self)
            var i = 0
            let n = bytes.count
            func skipSpace() {
                while i < n,
                    bytes[i] == 0x20 || bytes[i] == 0x0A || bytes[i] == 0x0D || bytes[i] == 0x09
                {
                    i += 1
                }
            }
            /// Moves past a string starting at `i` (a quote); returns its raw byte range.
            func skipString() -> Range<Int>? {
                guard i < n, bytes[i] == 0x22 else { return nil }
                let start = i + 1
                i += 1
                while i < n {
                    switch bytes[i] {
                    case 0x5C: i += 2
                    case 0x22:
                        i += 1
                        return start..<(i - 1)
                    default: i += 1
                    }
                }
                return nil
            }
            /// Moves past any value, tracking nesting and strings.
            func skipValue() -> Bool {
                guard i < n else { return false }
                switch bytes[i] {
                case 0x22: return skipString() != nil
                case 0x7B, 0x5B:
                    var depth = 0
                    while i < n {
                        switch bytes[i] {
                        case 0x22: if skipString() == nil { return false }
                        case 0x7B, 0x5B:
                            depth += 1
                            i += 1
                        case 0x7D, 0x5D:
                            depth -= 1
                            i += 1
                            if depth == 0 { return true }
                        default: i += 1
                        }
                    }
                    return false
                default:
                    // A number, true, false or null: up to the next separator or space.
                    scalar: while i < n {
                        switch bytes[i] {
                        case 0x2C, 0x7D, 0x5D, 0x20, 0x0A, 0x0D, 0x09: break scalar
                        default: i += 1
                        }
                    }
                    return true
                }
            }
            skipSpace()
            guard i < n, bytes[i] == 0x7B else { return nil }
            i += 1
            while true {
                skipSpace()
                guard let key = skipString() else { return nil }
                skipSpace()
                guard i < n, bytes[i] == 0x3A else { return nil }
                i += 1
                skipSpace()
                let isID = bytes[key].elementsEqual("id".utf8)
                if isID, i < n, bytes[i] == 0x22 {
                    guard let value = skipString(), value.count <= 64 * 12 else { return nil }
                    // Decode just this string (escapes included) with the real parser.
                    let fragment = Data(bytes[(value.lowerBound - 1)...value.upperBound])
                    guard
                        let id = try? JSONSerialization.jsonObject(
                            with: fragment, options: [.fragmentsAllowed]) as? String,
                        (1...64).contains(id.unicodeScalars.count)
                    else { return nil }
                    return id
                }
                guard skipValue() else { return nil }
                skipSpace()
                guard i < n, bytes[i] == 0x2C else { return nil }
                i += 1
            }
        }
    }
}
