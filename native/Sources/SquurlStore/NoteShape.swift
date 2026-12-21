/// A note's layout size from its length (lane NS1): a short note has no size, so the grid lays it
/// out as short as a file's plain card; a longer one is 5 x 3; a long one 4 x 3, the most a note
/// is. Three steps rather than a measure, so the grid stays calm, and the interface never measures
/// text to lay out a page (a 50,000-item layout stays one read).
///
/// The length is the note's characters (Unicode scalars, as SQLite's `length` counts them), each
/// line break counted as `lineBreak` more and a title as `title` more, read no further than
/// `read`. The core answers it at read time (`LibraryStore.layoutSize`), so an edit changes the
/// size and nothing is stored or migrated. The mock core's `noteSize.ts` gives the same answer,
/// and conformance scenario 80 holds both to it.
///
/// The steps were chosen by looking at a sentence, a paragraph and a long note at every card size
/// with the card type of lane LF2 (13, 14 and 16 px): a plain card holds about four lines.
enum NoteShape {
    /// Up to this length a note has no size (0 x 0): the plain card.
    static let short = 160
    /// Up to this length a note is 800 x 480; longer, 800 x 600.
    static let middle = 260
    /// What a line break adds: the part of a line it leaves empty, on average.
    static let lineBreak = 30
    /// What a title adds: its own line.
    static let title = 40
    /// Characters read: any note longer than the middle step is the longest whatever else.
    static let read = middle + 1

    /// The length the steps are chosen by.
    static func length(note: String?, title: String?) -> Int {
        var chars = 0
        var breaks = 0
        for scalar in (note ?? "").unicodeScalars.prefix(read) {
            chars += 1
            if scalar == "\n" { breaks += 1 }
        }
        return chars + lineBreak * breaks + ((title ?? "").isEmpty ? 0 : Self.title)
    }

    /// A note's layout size for its text and title.
    static func size(note: String?, title: String?) -> (width: Int, height: Int) {
        let n = length(note: note, title: title)
        if n <= short { return (0, 0) }
        return (800, n <= middle ? 480 : 600)
    }

    /// `length` in SQL over an items row, its text cut to `read` characters as above.
    static let lengthSQL: String = {
        let text = "substr(coalesce(note, ''), 1, \(read))"
        return """
            (length(\(text)) + \(lineBreak) * (length(\(text)) - \
            length(replace(\(text), char(10), ''))) + \
            CASE WHEN coalesce(title, '') = '' THEN 0 ELSE \(Self.title) END)
            """
    }()

    /// `size` in SQL: the width, then the height.
    static let widthSQL = "CASE WHEN \(lengthSQL) <= \(short) THEN 0 ELSE 800 END"
    static let heightSQL = """
        CASE WHEN \(lengthSQL) <= \(short) THEN 0 WHEN \(lengthSQL) <= \(middle) THEN 480 \
        ELSE 600 END
        """
}
