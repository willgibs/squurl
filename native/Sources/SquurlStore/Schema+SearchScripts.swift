import Foundation
import GRDB
import SquurlICU

extension Schema {
    /// How `item_search` splits and folds words: the one definition it and `items.matches`'s
    /// scratch table are built from, the FTS5 tokenizer `SearchWords` registers. From the first
    /// release on, changing the rule takes a new name and a migration that rebuilds
    /// `item_search`; before it, v15 rebuilt the index under the same name (no library outside
    /// this build held an index made by the older rule).
    static let searchTokenizer = "squurl"

    /// Words are found in every script (API 0.21.0): `item_search` is built again with the
    /// `squurl` tokenizer in place of `unicode61`, every item indexed again in one set-based
    /// statement, inside this migration's transaction, so a library is never left half indexed.
    /// No ordinary column changes, so the format version stays.
    static func v14SearchScripts(_ db: Database) throws {
        // The triggers v8 added beside those it rebuilt; `buildItemSearch` makes them again.
        try db.execute(
            sql: """
                DROP TRIGGER item_tags_insert;
                DROP TRIGGER item_tags_delete;
                DROP TRIGGER item_tags_update;
                DROP TRIGGER tags_rename_search;
                """)
        try buildItemSearch(db, tokenizer: searchTokenizer)
    }

    /// Text is composed before its words are read (API 0.23.0): the `squurl` rule changed, so
    /// `item_search` is built again as v14 built it, in this migration's transaction.
    static func v15SearchComposed(_ db: Database) throws {
        try v14SearchScripts(db)
    }
}

/// The words of a text as text search reads them (packages/api/README.md, "Text search"),
/// from the one rule in `SquurlICU`, which the index's tokenizer runs too.
public enum SearchWords {
    /// One word: its folded characters, whether nothing separated it from the word before, and
    /// the bytes of the text (UTF-8) it came from.
    public struct Word: Sendable, Hashable {
        public var text: String
        public var joined: Bool
        public var bytes: Range<Int>
    }

    /// Registers the rule as the FTS5 tokenizer `squurl` on a connection. Every connection
    /// that reads or writes `item_search` (or checks it, as `PRAGMA quick_check` does) needs it.
    public static func register(_ db: Database) throws {
        let code = squurl_register_words(db.sqliteConnection)
        guard code == 0 else {  // SQLITE_OK
            // SQLite's own words, so a damaged file is still reported as one.
            let message = squurl_last_error(db.sqliteConnection).map { String(cString: $0) }
            throw DatabaseError(resultCode: ResultCode(rawValue: code), message: message)
        }
    }

    /// The words of `text`, in order.
    public static func words(_ text: String) -> [Word] {
        final class Box { var words: [Word] = [] }
        let box = Box()
        var utf8 = Array(text.utf8)
        utf8.append(0)
        _ = utf8.withUnsafeBufferPointer { buffer in
            buffer.withMemoryRebound(to: CChar.self) { chars in
                squurl_words(
                    chars.baseAddress, Int32(chars.count - 1),
                    Unmanaged.passUnretained(box).toOpaque()
                ) { context, word, length, start, end, joined in
                    guard let context, let word else { return 0 }
                    let bytes = UnsafeRawBufferPointer(start: word, count: Int(length))
                    Unmanaged<Box>.fromOpaque(context).takeUnretainedValue().words.append(
                        Word(
                            text: String(decoding: bytes, as: UTF8.self), joined: joined != 0,
                            bytes: Int(start)..<max(Int(start), Int(end))))
                    return 0
                }
            }
        }
        return box.words
    }

    /// The phrases of a query: each run of words that nothing separated, its words joined by
    /// spaces, in order, without repeats.
    public static func phrases(_ text: String) -> [String] { asked(text).map(\.phrase) }

    /// The same, each with how it was first typed.
    public static func asked(_ text: String) -> [(phrase: String, typed: String)] {
        var runs: [Word] = []
        for word in words(text) {
            if word.joined, let last = runs.indices.last {
                runs[last].text += " " + word.text
                runs[last].bytes =
                    runs[last].bytes
                    .lowerBound..<max(
                        runs[last].bytes.upperBound, word.bytes.upperBound)
            } else {
                runs.append(word)
            }
        }
        let bytes = Array(text.utf8)
        var seen = Set<String>()
        return runs.filter { seen.insert($0.text).inserted }.map {
            ($0.text, String(decoding: bytes[$0.bytes.clamped(to: bytes.indices)], as: UTF8.self))
        }
    }
}

extension Configuration {
    /// Registers, on every connection this configuration opens, what the library's SQL calls: the
    /// search index's tokenizer and a note's size (`NoteShape`).
    public mutating func registerSearchWords() {
        prepareDatabase { db in
            try SearchWords.register(db)
            db.add(function: NoteShape.function)
        }
    }

    /// A default configuration whose connections can read and write the search index.
    public static var searchWords: Configuration {
        var configuration = Configuration()
        configuration.registerSearchWords()
        return configuration
    }
}
