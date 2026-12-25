import Foundation
import GRDB
import SquurlModels

/// What `items.matches` says of one item.
public struct TextMatch: Sendable, Hashable {
    /// The item's texts in which at least one word matched, in the contract's order.
    public var fields: [API.MatchField] = []
    /// Where a word first matched in the picture's text; only when `fields` holds `imageText`.
    public var imageTextSnippet: String?
    /// The page of a PDF to open; only when `fields` holds `pageText`.
    public var page: PageMatch?
    /// Which of its details; only when `fields` holds `detail`.
    public var detail: DetailMatch?
    /// Where in its description; only when `fields` holds `description`.
    public var description: API.DescriptionMatch?
}

extension LibraryStore {
    /// In which of each item's texts at least one word of `text` matched; ids that do not exist
    /// are left out. No word is matched here: the texts go, one row for each item and field,
    /// into a full-text table of the connection's own (in its temporary schema) built with the
    /// index's tokenizer, which is asked with the search's own phrases (any of them, where a
    /// search asks for all). The table's marking of the matched words places the snippet. The
    /// table is emptied before the call returns, also when it fails part-way (a read commits
    /// what its block wrote even when the block throws).
    public func textMatches(_ text: String, ids: [ItemID]) async throws -> [ItemID: TextMatch] {
        let raw = Array(Set(ids.map(\.rawValue)))
        guard !raw.isEmpty else { return [:] }
        let asked = Self.asked(text)
        let phrases = asked?.map(\.text)
        let query = phrases.map(Self.any)
        let fields = API.MatchField.allCases
        // The texts read here, in the order of `fields` (a field with no column never matches).
        // Rows are keyed by `perItem`.
        let columns = [
            "title", "note", "author", "original_name", "source", "url", "tags", "image_text",
            "label",
        ]
        let perItem = columns.count
        return try await pool.read { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT i.id, i.title, i.note, i.author, i.original_name,
                           concat_ws(' ', i.source_title, i.source_url) AS source, i.url,
                           (SELECT group_concat(g.name, ' ') FROM item_tags t
                            JOIN tags g ON g.id = t.tag_id WHERE t.item_id = i.id) AS tags,
                           (SELECT text FROM item_text x WHERE x.item_id = i.id AND x.source = 'ocr')
                               AS image_text,
                           (SELECT text FROM item_text x
                            WHERE x.item_id = i.id AND x.source = '\(Self.labelsSource)') AS label
                    FROM items i
                    WHERE i.id IN (\(Array(repeating: "?", count: raw.count).joined(separator: ", ")))
                    """, arguments: StatementArguments(raw))
            var found: [ItemID: TextMatch] = [:]
            for row in rows { found[ItemID(unchecked: row["id"])] = TextMatch() }
            guard let query, let phrases, let asked else { return found }
            try db.execute(
                sql: """
                    CREATE VIRTUAL TABLE IF NOT EXISTS temp.item_match
                    USING fts5(text, tokenize = '\(Schema.searchTokenizer)')
                    """)
            defer { try? db.execute(sql: "DELETE FROM temp.item_match") }
            let insert = try db.makeStatement(
                sql: "INSERT INTO temp.item_match (rowid, text) VALUES (?, ?)")
            for (position, row) in rows.enumerated() {
                for (field, column) in columns.enumerated() {
                    guard let value: String = row[column], !value.isEmpty else { continue }
                    try insert.execute(
                        arguments: [position * perItem + field, Self.unmarked(value)])
                }
            }
            let picture = columns.firstIndex(of: "image_text") ?? -1
            let hits = try Row.fetchAll(
                db,
                sql: """
                    SELECT rowid, CASE WHEN rowid % \(perItem) = \(picture)
                        THEN highlight(item_match, 0, char(1), char(2)) END AS marked
                    FROM temp.item_match WHERE item_match MATCH ? ORDER BY rowid
                    """, arguments: [query])
            let row = { (key: Int) in rows[key / perItem] }
            for hit in hits {
                let key: Int = hit["rowid"]
                let id = ItemID(unchecked: row(key)["id"])
                found[id]?.fields.append(fields[key % perItem])
                if let marked: String = hit["marked"], let text: String = row(key)["image_text"] {
                    found[id]?.imageTextSnippet = Self.snippet(marked: marked, text: text)
                }
            }
            // The words on a PDF's pages are asked of their own index, then those of the details and
            // of the description, last as in the contract.
            for (id, page) in try Self.matchedPages(db, phrases, ids: raw) {
                found[ItemID(unchecked: id)]?.fields.append(.pageText)
                found[ItemID(unchecked: id)]?.page = page
            }
            for (id, detail) in try Self.matchedDetails(db, phrases, ids: raw) {
                found[ItemID(unchecked: id)]?.fields.append(.detail)
                found[ItemID(unchecked: id)]?.detail = detail
            }
            for (id, description) in try Self.matchedDescriptions(db, asked, ids: raw) {
                found[ItemID(unchecked: id)]?.fields.append(.description)
                found[ItemID(unchecked: id)]?.description = description
            }
            return found
        }
    }

    /// A text without the two marks the table sets around a found word, and without U+0000, at which
    /// SQLite's `highlight` cuts what it copies. They are separators to the tokenizer, as a space
    /// is, so no word changes, and every character keeps its place.
    static func unmarked(_ text: String) -> String {
        String(
            String.UnicodeScalarView(text.unicodeScalars.map { $0.value <= 2 ? " " : $0 }))
    }

    /// The snippet of `text` around the first word the table marked (U+0001 before it, U+0002
    /// after) in its copy of `text`, where those two were spaces: the same places, so the cut
    /// is made on the text itself, as the mock cuts it.
    static func snippet(marked: String, text: String) -> String? {
        var count = 0
        var start: Int?
        var end: Int?
        for scalar in marked.unicodeScalars {
            switch scalar {
            case "\u{1}": if start == nil { start = count }
            case "\u{2}": if end == nil, start != nil { end = count }
            default: count += 1
            }
        }
        let scalars = Array(text.unicodeScalars)
        guard let start, let end, end > start, end <= scalars.count else { return nil }
        return snippet(scalars, word: start..<end)
    }

    /// The matched word with up to 40 characters (code points) on each side, at most 120 in all,
    /// each side cut at a word end (a run of characters that are not white space) but never into
    /// the word, line breaks turned into spaces, white space at the ends dropped (API README,
    /// "Why an item matched"; the mock's `snippet` is the same rule).
    static func snippet(_ scalars: [Unicode.Scalar], word: Range<Int>) -> String {
        guard word.count < 120 else {
            return String(
                String.UnicodeScalarView(scalars[word.lowerBound..<word.lowerBound + 120]))
        }
        let room = min(40, (120 - word.count) / 2)
        let space = { (index: Int) in scalars[index].properties.isWhitespace }
        var from = max(0, word.lowerBound - room)
        var to = min(scalars.count, word.upperBound + room)
        if from > 0, !space(from - 1) {
            while from < word.lowerBound, !space(from) { from += 1 }
        }
        if to < scalars.count, !space(to) {
            while to > word.upperBound, !space(to - 1) { to -= 1 }
        }
        let breaks: Set<UInt32> = [0x0A, 0x0B, 0x0C, 0x0D, 0x85, 0x2028, 0x2029]
        var out: [Unicode.Scalar] = []
        var index = from
        while index < to {
            let scalar = scalars[index]
            index += scalar == "\r" && index + 1 < to && scalars[index + 1] == "\n" ? 2 : 1
            out.append(breaks.contains(scalar.value) ? " " : scalar)
        }
        let kept = out.drop { $0.properties.isWhitespace }
        let trimmed = kept.prefix(
            kept.count - kept.reversed().prefix { $0.properties.isWhitespace }.count)
        return String(String.UnicodeScalarView(trimmed))
    }
}
