import Foundation

/// Library text is untrusted: an agent or a web page chose it. Everything printed from it goes
/// through here first, so a title cannot move the cursor, change colours, set the window title
/// or rewrite an earlier line.
enum Terminal {
    /// `text` for one line of human output: escape sequences (CSI, OSC, DCS and the rest) are
    /// removed whole, every other control character (C0, DEL, C1) and every line or paragraph
    /// separator becomes a space, and the characters nobody can see are removed by the one rule
    /// (`removeInvisible`), bidirectional overrides among them.
    static func clean(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        var scalars = Array(text.unicodeScalars)[...]
        while let scalar = scalars.popFirst() {
            switch scalar.value {
            case 0x1B:
                skipEscape(after: scalar, in: &scalars)
            case 0x9B, 0x9D, 0x90, 0x98, 0x9E, 0x9F:
                // C1 introducers (CSI, OSC, DCS, SOS, PM, APC): drop the whole sequence.
                skipEscape(after: scalar, in: &scalars)
            case 0x00...0x1F, 0x7F...0x9F, 0x2028, 0x2029, 0x85:
                out.append(" ")
            default:
                out.append(scalar)
            }
        }
        return removeInvisible(String(out))
    }

    // Text nobody can see: the rule is in the API README's Conventions ("Text nobody can see").
    typealias ScalarRange = ClosedRange<UInt32>
    /// Removed wherever they stand. These ranges copy `conformance/invisible-pairs.json`.
    static let invisibleRemoved: [ScalarRange] = [
        0x0000...0x001F, 0x007F...0x009F, 0x00AD...0x00AD, 0x034F...0x034F, 0x061C...0x061C,
        0x115F...0x1160, 0x17B4...0x17B5, 0x180E...0x180E, 0x200B...0x200B, 0x200E...0x200F,
        0x202A...0x202E, 0x2060...0x2064, 0x2065...0x2065, 0x2066...0x206F, 0x3164...0x3164,
        0xFE00...0xFE0D, 0xFEFF...0xFEFF, 0xFFA0...0xFFA0, 0xFFF0...0xFFF8, 0xFFF9...0xFFFB,
        0x1BCA0...0x1BCA3, 0x1D173...0x1D17A, 0xE0000...0xE0000, 0xE0001...0xE0001,
        0xE0002...0xE001F, 0xE0080...0xE00FF, 0xE01F0...0xE0FFF,
    ]
    /// U+200C and U+200D stay between two characters of one of these groups.
    static let joinerScripts: [(String, [ScalarRange])] = [
        (
            "Arabic",
            [0x0600...0x06FF, 0x0750...0x077F, 0x0870...0x08FF, 0xFB50...0xFDFF, 0xFE70...0xFEFE]
        ),
        ("Syriac", [0x0700...0x074F]), ("N'Ko", [0x07C0...0x07FF]),
        ("Devanagari", [0x0900...0x097F]), ("Bengali", [0x0980...0x09FF]),
        ("Gurmukhi", [0x0A00...0x0A7F]), ("Gujarati", [0x0A80...0x0AFF]),
        ("Oriya", [0x0B00...0x0B7F]), ("Tamil", [0x0B80...0x0BFF]), ("Telugu", [0x0C00...0x0C7F]),
        ("Kannada", [0x0C80...0x0CFF]), ("Malayalam", [0x0D00...0x0D7F]),
        ("Sinhala", [0x0D80...0x0DFF]), ("Myanmar", [0x1000...0x109F]),
        ("Khmer", [0x1780...0x17FF]), ("Mongolian", [0x1820...0x18AF]),
    ]
    /// A variation selector of the first ranges stays, one only, right after a character of the
    /// second.
    static let selectorsAfter: [([ScalarRange], [ScalarRange])] = [
        ([0x180B...0x180D, 0x180F...0x180F], [0x1800...0x18AF]),
        (
            [0xE0100...0xE01EF],
            [0x3400...0x4DBF, 0x4E00...0x9FFF, 0xF900...0xFAFF, 0x20000...0x323AF]
        ),
    ]

    /// `text` without the characters nobody can see, by the one rule (see the comment above).
    static func removeInvisible(_ text: String) -> String {
        func within(_ value: UInt32?, _ ranges: [ScalarRange]) -> Bool {
            guard let value else { return false }
            return ranges.contains { $0.contains(value) }
        }
        func isTag(_ value: UInt32?) -> Bool {
            value.map { (0xE0020...0xE007F).contains($0) } ?? false
        }
        func script(_ value: UInt32?) -> Int? {
            joinerScripts.firstIndex { within(value, $0.1) }
        }
        // The Emoji property without the keycap bases 0 to 9, # and *.
        func isEmoji(_ value: UInt32?) -> Bool {
            guard let value, !(0x30...0x39).contains(value), value != 0x23, value != 0x2A,
                let scalar = Unicode.Scalar(value)
            else { return false }
            return scalar.properties.isEmoji
        }
        // What comes before and after is judged among the characters left once these are gone.
        let left = text.unicodeScalars.map(\.value).filter { !within($0, invisibleRemoved) }
        var kept: [UInt32] = []
        var index = 0
        while index < left.count {
            defer { index += 1 }
            let value = left[index]
            let before = kept.last
            let after = index + 1 < left.count ? left[index + 1] : nil
            if isTag(value) {
                // A run that follows a black flag and ends with the cancel tag stays; any other goes.
                var end = index
                while end < left.count, isTag(left[end]), left[end] != 0xE007F { end += 1 }
                if before == 0x1F3F4, end < left.count, left[end] == 0xE007F {
                    kept += left[index...end]
                    index = end
                } else if before == 0x1F3F4 {
                    index = end - 1
                }
                continue
            }
            if let selector = selectorsAfter.first(where: { within(value, $0.0) }) {
                if within(before, selector.1), !within(before, selector.0) { kept.append(value) }
                continue
            }
            switch value {
            case 0xFE0E, 0xFE0F:
                if before != nil { kept.append(value) }
            case 0x200C, 0x200D:
                let base = before == 0xFE0F ? kept.dropLast().last : before
                if let group = script(before), script(after) == group {
                    kept.append(value)
                } else if value == 0x200D, isEmoji(base), isEmoji(after) {
                    kept.append(value)
                }
            default:
                kept.append(value)
            }
        }
        var out = String.UnicodeScalarView()
        out.append(contentsOf: kept.compactMap(Unicode.Scalar.init))
        return String(out)
    }

    /// Consumes the rest of an escape sequence that began with `start` (ESC or a C1 introducer).
    private static func skipEscape(
        after start: Unicode.Scalar, in scalars: inout ArraySlice<Unicode.Scalar>
    ) {
        var kind = start.value
        if kind == 0x1B {
            guard let next = scalars.popFirst() else { return }
            switch next {
            case "[": kind = 0x9B
            case "]": kind = 0x9D
            case "P": kind = 0x90
            case "X", "^", "_": kind = 0x98
            default:
                // Two-character sequences, and ESC plus intermediates then a final byte.
                var current = next
                while (0x20...0x2F).contains(current.value), let more = scalars.popFirst() {
                    current = more
                }
                return
            }
        }
        if kind == 0x9B {
            // Parameters and intermediates, then one final byte in 0x40...0x7E.
            while let next = scalars.popFirst() {
                if (0x40...0x7E).contains(next.value) || next.value < 0x20 { return }
            }
            return
        }
        // String sequences end at BEL, ST (ESC \ or 0x9C), or the end of the text.
        while let next = scalars.popFirst() {
            switch next.value {
            case 0x07, 0x9C: return
            case 0x1B:
                if scalars.first == "\\" { scalars.removeFirst() }
                return
            default: continue
            }
        }
    }

    /// JSON text for a terminal: JSON already escapes C0 controls inside strings; this escapes
    /// DEL, C1 controls, separators and bidirectional overrides too, which JSON allows raw.
    static func escapeJSON(_ json: String) -> String {
        var out = ""
        out.reserveCapacity(json.utf8.count)
        for scalar in json.unicodeScalars {
            switch scalar.value {
            case 0x7F...0x9F, 0x2028, 0x2029, 0x200E, 0x200F, 0x202A...0x202E, 0x2066...0x2069,
                0x061C:
                out += String(format: "\\u%04X", scalar.value)
            default:
                out.unicodeScalars.append(scalar)
            }
        }
        return out
    }
}
