import GRDB

/// How much text a note holds: what the contract's `Item.textAmount` and
/// `ItemsQueryResult.textAmounts` say, since a note has no pixels and so no size. The interface
/// works out a card's height from it for the column and type it draws, so a note's card fits its
/// words at every card size and nothing ever measures text to lay out a page (a 50,000-item layout
/// stays one read).
///
/// The amount is the length of the words set in one line, in ems (an em is the type's size), plus
/// `lineBreak` for each line break: the two are told apart because a list of short lines grows
/// with its lines and a paragraph with its length. Characters count by class, in tenths of an em
/// (`tenths`), so a note in Japanese, capitals or emoji gets the room it takes. A run of white
/// space is one space, as a card draws it. A title is a line of its own. White space and blank
/// lines at either end count for nothing, nor does white space that ends or begins a line, and
/// nothing past `read` characters is read: no card is that tall.
///
/// The core answers it at read time, so an edit changes it and nothing is stored or migrated. The
/// layout read calls it through SQL (`function`), so there is one rule. The mock core's
/// `noteText.ts` gives the same answer, and conformance scenario 80 holds both to it.
enum NoteShape {
    /// What a line break adds: more than any `read` characters of words come to.
    static let lineBreak = 1000
    /// Characters (Unicode scalars) read.
    static let read = 600

    /// The amount of text of a note and its title; 0 for a note with neither.
    static func amount(note: String?, title: String?) -> Int {
        let words = lines(note ?? "")
        let heading = lines(title ?? "")
        // The title stands in for a note with no words, as its card shows it.
        guard words.tenths > 0 else { return ems(heading.tenths) }
        return ems(words.tenths) + lineBreak * (words.breaks + (heading.tenths > 0 ? 1 : 0))
    }

    private static func ems(_ tenths: Int) -> Int { (tenths + 9) / 10 }

    /// The length of `text` in tenths of an em, and the line breaks between its words.
    private static func lines(_ text: String) -> (tenths: Int, breaks: Int) {
        var tenths = 0
        var breaks = 0
        // The breaks and the white space since the last word: they count once another word follows,
        // a run of white space as one space and only between two words of a line.
        var open = 0
        var spaced = false
        var before: UInt32 = 0
        for scalar in text.unicodeScalars.prefix(read) {
            let c = scalar.value
            defer { before = c }
            if c == 0x0A || c == 0x0D || c == 0x2028 || c == 0x2029 {
                if !(c == 0x0A && before == 0x0D) { open += 1 }
                spaced = false
                continue
            }
            if Self.isSpace(c) {
                spaced = true
                continue
            }
            // Joined to the character before it (a family of emoji is one picture).
            let width = before == 0x200D ? 0 : Self.tenths(c)
            if width == 0 { continue }
            if tenths > 0 {
                breaks += open
                if open == 0, spaced { tenths += ascii[0] }
            }
            tenths += width
            (open, spaced) = (0, false)
        }
        return (tenths, breaks)
    }

    /// White space within a line, the tab and the wide spaces among it.
    private static func isSpace(_ c: UInt32) -> Bool {
        switch c {
        case 0x09, 0x0B, 0x0C, 0x20, 0x85, 0xA0, 0x1680, 0x2000...0x200A, 0x202F, 0x205F, 0x3000:
            return true
        default: return false
        }
    }

    /// The widths of printable ASCII from the space on, in tenths of an em of the system font.
    private static let ascii: [Int] = {
        var widths = [Int](repeating: 6, count: 0x7F - 0x20)
        func set(_ characters: String, _ width: Int) {
            for c in characters.unicodeScalars { widths[Int(c.value) - 0x20] = width }
        }
        set("abcdefghijklmnopqrstuvwxyz", 6)
        set("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 8)
        set(" !'()*,-./:;I[\\]`fijlrt{|}", 3)
        set("cksvxyz\"?", 5)
        set("MWmw%@", 9)
        return widths
    }()

    /// A character's width in tenths of an em, by class; 0 for one that draws nothing of its own.
    static func tenths(_ c: UInt32) -> Int {
        switch c {
        case 0x20..<0x7F: return ascii[Int(c) - 0x20]
        case 0..<0x20, 0x7F..<0xA0: return 0
        // Marks set over or under a letter, and what is invisible.
        case 0x300...0x36F, 0x591...0x5C7, 0x610...0x61A, 0x64B...0x65F, 0x200B...0x200F,
            0x202A...0x202E, 0x2060...0x206F, 0xFE00...0xFE0F, 0xFEFF, 0x1F3FB...0x1F3FF,
            0xE0000...0xE01EF:
            return 0
        // Hebrew and Arabic run narrow.
        case 0x590...0x8FF: return 5
        // Chinese, Japanese and Korean fill the em.
        case 0x1100...0x115F, 0x2E80...0xA4CF, 0xAC00...0xD7A3, 0xF900...0xFAFF, 0xFE30...0xFE6F,
            0xFF00...0xFF60, 0xFFE0...0xFFE6, 0x20000...0x3FFFD:
            return 10
        // Emoji and pictographs, wider than it.
        case 0x2600...0x27BF, 0x1F000...0x1FAFF: return 13
        default: return 6
        }
    }

    /// `amount` for SQL: `note_amount(note, title)`, on every connection (`registerSearchWords`).
    static let function = DatabaseFunction("note_amount", argumentCount: 2, pure: true) { values in
        amount(
            note: String.fromDatabaseValue(values[0]), title: String.fromDatabaseValue(values[1]))
    }
    /// The call, on an items row: the note cut to what is read, so a long one is never copied out.
    /// Cut as bytes, of which a character has four at most: `substr` on text stops at a null
    /// character, and the record's note does not. A character cut in two lies past the last one
    /// read.
    static let sql =
        "note_amount(CAST(substr(CAST(note AS BLOB), 1, \(4 * read)) AS TEXT), title)"
}
