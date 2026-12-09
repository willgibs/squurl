import Foundation
import GRDB
import Testing

@testable import SquurlStore

/// v14_search_scripts, v15_search_composed and the `squurl` tokenizer (contracts 0.21.0 and
/// 0.23.0): words are found in every script and when written in parts, the index of an older
/// library is rebuilt whole or not at all, and every connection that checks a library can read
/// the index.
@Suite struct SearchScriptsTests {
    private let notes = [
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A": "新東京タワー",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B": "ภาษาไทย",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4C": "أَحْمَد Ёжик",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D": "Café Crème",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E": "東京、大阪",
        // がいど and 한, as macOS spells a file name: marks and jamo apart.
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F":
            "\u{304B}\u{3099}\u{3044}\u{3068}\u{3099} \u{1112}\u{1161}\u{11AB}",
    ]

    /// The migrations that rebuild the index, in order.
    private static let rebuilds = ["v14_search_scripts", "v15_search_composed"]

    /// A library as an earlier build left it: the index built by `unicode61`, `migration` and
    /// every later rebuild not applied, and notes in several scripts.
    private func olderLibrary(_ dir: TempDir, before migration: String = "v14_search_scripts")
        throws
    {
        try makeStore(dir).close()
        let path = dir.libraryURL.appending(path: "squurl.db").path
        let queue = try DatabaseQueue(path: path, configuration: .searchWords)
        try queue.write { db in
            for trigger in [
                "item_tags_insert", "item_tags_delete", "item_tags_update", "tags_rename_search",
            ] {
                try db.execute(sql: "DROP TRIGGER \(trigger)")
            }
            try Schema.buildItemSearch(db, tokenizer: "unicode61 remove_diacritics 2")
            for identifier in Self.rebuilds.drop(while: { $0 != migration }) {
                try db.execute(
                    sql: "DELETE FROM grdb_migrations WHERE identifier = ?",
                    arguments: [identifier])
            }
            for (id, note) in notes {
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, note, added_at, updated_at, rev)
                        VALUES (?, 'note', ?, 0, 0, 1)
                        """, arguments: [id, note])
            }
        }
        try queue.close()
    }

    private func found(_ store: LibraryStore, _ text: String) async throws -> [String] {
        try await store.queryLayout(ItemFilter(text: text)).rows.map(\.id.rawValue).sorted()
    }

    @Test func migrationIndexesEveryScript() async throws {
        let dir = try TempDir()
        try olderLibrary(dir)
        let store = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(try store.snapshots().map(\.reason) == [.premigration])
        let tokenizer = try await store.pool.read { db in
            try String.fetchOne(db, sql: "SELECT sql FROM sqlite_master WHERE name = 'item_search'")
        }
        #expect(tokenizer?.contains("tokenize = 'squurl'") == true)
        #expect(try await found(store, "タワー") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try await found(store, "ไทย") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B"])
        #expect(try await found(store, "احمد ежик") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4C"])
        #expect(try await found(store, "creme") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D"])
        #expect(try await found(store, "京タ") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try await found(store, "東タ").isEmpty)
        // A separator in the item does not part two such characters.
        #expect(try await found(store, "京大") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"])
        #expect(try await found(store, "大東").isEmpty)
        // The triggers the migration left keep the index in step.
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET note = 'ไทย' WHERE id = 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D'")
        }
        #expect(try await found(store, "ไทย").count == 2)
        // The library checks whole on the pool and on a copy opened on its own.
        let check = try await store.pool.read { db in
            try String.fetchAll(db, sql: "PRAGMA quick_check")
        }
        #expect(check == ["ok"])
        let copy = try store.snapshot()
        #expect(LibraryStore.snapshotPassesCheck(copy))
        try store.close()
    }

    /// v15_search_composed: an index built before text was composed is built again, so words
    /// written in parts are found by their composed form, and every other word still is.
    @Test func composedMigrationFindsWordsInParts() async throws {
        let dir = try TempDir()
        try olderLibrary(dir, before: "v15_search_composed")
        let store = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(try store.snapshots().map(\.reason) == [.premigration])
        let tokenizer = try await store.pool.read { db in
            try String.fetchOne(db, sql: "SELECT sql FROM sqlite_master WHERE name = 'item_search'")
        }
        #expect(tokenizer?.contains("tokenize = 'squurl'") == true)
        #expect(try await found(store, "がいど") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F"])
        #expect(try await found(store, "が 한") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F"])
        #expect(try await found(store, "か").isEmpty)
        #expect(try await found(store, "タワー") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try await found(store, "creme") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D"])
        try store.close()
    }

    /// A rebuild that fails part-way (here: a connection without the tokenizer, so creating the
    /// new table fails after the old one was dropped) leaves the database as it was.
    @Test(arguments: rebuilds) func aFailedRebuildChangesNothing(_ migration: String) throws {
        let dir = try TempDir()
        try olderLibrary(dir, before: migration)
        let path = dir.libraryURL.appending(path: "squurl.db").path
        let queue = try DatabaseQueue(path: path)
        #expect(throws: DatabaseError.self) { try Schema.migrator().migrate(queue) }
        try queue.read { db in
            #expect(try !Schema.migrator().appliedIdentifiers(db).contains(migration))
            let sql = try String.fetchOne(
                db, sql: "SELECT sql FROM sqlite_master WHERE name = 'item_search'")
            #expect(sql?.contains("unicode61") == true)
            #expect(try Int.fetchOne(db, sql: "SELECT count(*) FROM item_search") == notes.count)
            let triggers = try Int.fetchOne(
                db,
                sql:
                    "SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%item_search%'"
            )
            #expect(triggers == 10)
            #expect(try String.fetchAll(db, sql: "PRAGMA quick_check") == ["ok"])
        }
        try queue.close()
    }

    /// Without the tokenizer a connection cannot search a library built with it (why every
    /// opening registers it; plain SQLite 3.51 also fails `PRAGMA quick_check` without it, with
    /// "SQL logic error"); with it, the library checks whole.
    @Test func aConnectionNeedsTheTokenizer() throws {
        let dir = try TempDir()
        try makeStore(dir).close()
        let path = dir.libraryURL.appending(path: "squurl.db").path
        let bare = try DatabaseQueue(path: path)
        #expect(throws: DatabaseError.self) {
            try bare.read { db in
                try Int.fetchOne(
                    db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'a'")
            }
        }
        try bare.close()
        let registered = try DatabaseQueue(path: path, configuration: .searchWords)
        #expect(
            try registered.read { db in try String.fetchAll(db, sql: "PRAGMA quick_check") } == [
                "ok"
            ])
        try registered.close()
    }

    /// The rule's edges, through the C function itself.
    @Test func edgesOfTheTokenizer() {
        let words = { (text: String) in SearchWords.words(text).map(\.text) }
        #expect(words("") == [])
        #expect(words("\u{301}abc") == ["abc"])  // A mark at the start of a text.
        #expect(words("\u{301} \u{E48} \u{640}") == [])  // Lone marks and a lone tatweel.
        #expect(words("𠀋𠀌 a😀b") == ["𠀋", "𠀌", "a", "b"])  // Surrogate pairs.
        #expect(words("ΚΑΦΕΣ ǣ ǿ İ") == ["καφεσ", "æ", "ø", "i"])
        #expect(words("كتـاب नमस्ते") == ["كتاب", "नमस्ते"])
        #expect(words("ｶﾞ１") == ["ガ", "1"])
        let long = String(repeating: "あ", count: 500)
        let read = SearchWords.words(long)
        #expect(read.count == 500 && read.dropFirst().allSatisfy(\.joined) && !read[0].joined)
        #expect(words(String(repeating: "é", count: 500)) == [String(repeating: "e", count: 500)])
        #expect(SearchWords.phrases("東京、大阪 東京") == ["東 京", "大 阪"])
    }

    /// Composition's edges (Swift's `==` treats canonically equal strings as equal, so the
    /// code points are compared).
    @Test func edgesOfComposition() {
        let read = { (text: String) in
            SearchWords.words(text).map { $0.text.unicodeScalars.map(\.value) }
        }
        #expect(read("\u{304B}\u{3099}") == [[0x304C]])  // か followed by U+3099 reads が.
        #expect(read("e\u{301}") == [[0x65]])  // A Latin letter still reads without its mark.
        #expect(read("\u{FF76}\u{3099}") == [[0x30AC]])  // Half-width ｶ with U+3099 reads ガ.
        #expect(read("\u{3099}") == [])  // A lone U+3099 is not read.
        // At most 30 marks are composed with one character, Unicode's stream-safe bound: U+3099
        // is ordered before the grave accents and composed as the thirtieth mark, not the 31st.
        let graves = { (count: Int) in
            "\u{304B}" + String(repeating: "\u{300}", count: count) + "\u{3099}"
        }
        #expect(read(graves(29)).first?.first == 0x304C)
        #expect(read(graves(30)).first?.first == 0x304B)
        // A supplementary character keeps its own number (CoreFoundation's form C would read
        // U+10041 followed by U+0301 as U+00C1).
        #expect(read("\u{10041}\u{301}") == [[0x10041, 0x301]])
    }
}
