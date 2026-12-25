/// Text nobody can see, by the one rule in the API README's Conventions ("Text nobody can see"),
/// which `@squurl/api/invisible` holds for the interface: the command line prints library text
/// through it, and MCP names items with it as the interface does.
public enum InvisibleText {
    public typealias ScalarRange = ClosedRange<UInt32>
    /// Removed wherever they stand. These ranges copy `conformance/invisible-pairs.json`.
    public static let invisibleRemoved: [ScalarRange] = [
        0x0000...0x001F, 0x007F...0x009F, 0x00AD...0x00AD, 0x034F...0x034F, 0x061C...0x061C,
        0x115F...0x1160, 0x17B4...0x17B5, 0x180E...0x180E, 0x200B...0x200B, 0x200E...0x200F,
        0x202A...0x202E, 0x2060...0x2064, 0x2065...0x2065, 0x2066...0x206F, 0x3164...0x3164,
        0xFE00...0xFE0D, 0xFEFF...0xFEFF, 0xFFA0...0xFFA0, 0xFFF0...0xFFF8, 0xFFF9...0xFFFB,
        0x1BCA0...0x1BCA3, 0x1D173...0x1D17A, 0xE0000...0xE0000, 0xE0001...0xE0001,
        0xE0002...0xE001F, 0xE0080...0xE00FF, 0xE01F0...0xE0FFF,
    ]
    /// U+200C and U+200D stay between two characters of one of these groups.
    public static let joinerScripts: [(String, [ScalarRange])] = [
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
    public static let selectorsAfter: [([ScalarRange], [ScalarRange])] = [
        ([0x180B...0x180D, 0x180F...0x180F], [0x1800...0x18AF]),
        (
            [0xE0100...0xE01EF],
            [0x3400...0x4DBF, 0x4E00...0x9FFF, 0xF900...0xFAFF, 0x20000...0x323AF]
        ),
    ]

    /// After one of these U+200D stays whatever follows: an Arabic letter that joins at the end of a
    /// word, and the sign that takes an Indian letter's vowel (half letters, Malayalam's final
    /// consonants).
    public static let joinerEnds: [ScalarRange] = [
        0x0620...0x064A, 0x066E...0x06D3, 0x094D...0x094D, 0x09CD...0x09CD, 0x0A4D...0x0A4D,
        0x0ACD...0x0ACD, 0x0B4D...0x0B4D, 0x0BCD...0x0BCD, 0x0C4D...0x0C4D, 0x0CCD...0x0CCD,
        0x0D4D...0x0D4D, 0x0DCA...0x0DCA,
    ]
    /// The flags that are written with tag characters: England, Scotland and Wales.
    public static let tagFlags = ["gbeng", "gbsct", "gbwls"]
    private static let flagRuns = tagFlags.map { name in
        name.unicodeScalars.map { 0xE0000 + $0.value } + [0xE007F]
    }

    /// `text` without the characters nobody can see, by the one rule (see the comment above).
    public static func removeInvisible(_ text: String) -> String {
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
        func isKeycapBase(_ value: UInt32?) -> Bool {
            value.map { (0x30...0x39).contains($0) || $0 == 0x23 || $0 == 0x2A } ?? false
        }
        // The Emoji property without the keycap bases 0 to 9, # and *.
        func isEmoji(_ value: UInt32?) -> Bool {
            guard let value, !isKeycapBase(value), let scalar = Unicode.Scalar(value) else {
                return false
            }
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
                // They spell letters that nobody sees, so only what makes one of the flags stays,
                // right after the black flag.
                var end = index
                while end < left.count, isTag(left[end]), left[end] != 0xE007F { end += 1 }
                if end < left.count, left[end] == 0xE007F { end += 1 }
                let run = Array(left[index..<end])
                if before == 0x1F3F4, flagRuns.contains(run) { kept += run }
                // Passed over at once: looked at again from each of its characters, a long run would
                // take minutes.
                index = end - 1
                continue
            }
            if let selector = selectorsAfter.first(where: { within(value, $0.0) }) {
                if within(before, selector.1), !within(before, selector.0) { kept.append(value) }
                continue
            }
            switch value {
            case 0xFE0E, 0xFE0F:
                // One, after what it changes.
                if isEmoji(before) || (isKeycapBase(before) && after == 0x20E3) {
                    kept.append(value)
                }
            case 0x200C, 0x200D:
                let base = before == 0xFE0F ? kept.dropLast().last : before
                if let group = script(before), script(after) == group {
                    kept.append(value)
                } else if value == 0x200D,
                    within(before, joinerEnds) || (isEmoji(base) && isEmoji(after))
                {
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
}
