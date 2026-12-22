import Foundation
import SquurlModels

/// Why a line from the agent could not be read, in words it can act on: which kind of text is in
/// the way, and to send the message again without it. The words are fixed; nothing of the line is
/// quoted, since it may be text from a page.
enum UnreadableLine {
    static func message(_ line: Data) -> String {
        if line.contains(0) {
            return
                "Parse error: the message holds a zero byte. Send it again as UTF-8, without null characters."
        }
        if JSONGuard.check(line, maxBytes: .max) != nil {
            return
                "Parse error: the message nests arrays and objects more than \(JSON.maxDepth) deep. Send it again with less nesting."
        }
        if String(validating: line, as: UTF8.self) == nil {
            return
                "Parse error: a text in the message is not valid UTF-8. Take the broken characters out and send it again."
        }
        switch fault(line) {
        case .halfCharacter:
            return
                "Parse error: a text in the message holds half of a character, such as an emoji cut in two (one half of a surrogate pair). Take it out and send the message again."
        case .controlCharacter:
            return
                "Parse error: a text in the message holds a control character that is not escaped, such as a tab. Take it out or escape it, and send the message again."
        case nil: return "Parse error: not one JSON value"
        }
    }

    private enum Fault { case halfCharacter, controlCharacter }

    /// The first thing inside a string that no parser takes: one pass, no recursion.
    private static func fault(_ line: Data) -> Fault? {
        line.withUnsafeBytes { bytes in
            let n = bytes.count
            /// The code unit of a `\u` escape that starts at `i`, or nil.
            func unit(at i: Int) -> UInt16? {
                guard i + 5 < n, bytes[i] == 0x5C, bytes[i + 1] == 0x75 else { return nil }
                return UInt16(String(decoding: bytes[(i + 2)...(i + 5)], as: UTF8.self), radix: 16)
            }
            var inString = false
            var i = 0
            while i < n {
                switch bytes[i] {
                case 0x22:
                    inString.toggle()
                    i += 1
                case 0x5C where inString:
                    guard let first = unit(at: i) else {
                        i += 2
                        continue
                    }
                    i += 6
                    guard (0xD800...0xDFFF).contains(first) else { continue }
                    guard first < 0xDC00, let second = unit(at: i),
                        (0xDC00...0xDFFF).contains(second)
                    else { return .halfCharacter }
                    i += 6
                case ..<0x20 where inString: return .controlCharacter
                default: i += 1
                }
            }
            return nil
        }
    }
}
