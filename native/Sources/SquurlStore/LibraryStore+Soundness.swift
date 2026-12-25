import Foundation
import GRDB
import SQLite3
import SquurlICU

// Whether a database is whole, and what of it can be made again or mended (LibraryStore+Values.swift).
// A search index is made from the library and holds nothing of its own, so nothing that is wrong with
// one keeps a person out: it is made again when the library opens. It can also come to disagree with
// nothing at fault, since `SquurlWords.c` tells words apart by the tables of macOS, and a newer macOS
// brings newer ones.

extension LibraryStore {
    /// What a check found that can be made again or mended.
    struct Soundness {
        /// The search indexes that disagree with the library.
        var searchIndexes: [String] = []
        /// Whether a part of one cannot be read, so that SQLite could not even remove it.
        var isUnreadable = false
        /// Whether SQLite saw a value that its column does not hold. It does not say so of every one
        /// (`tablesOfMixedValues` does), nor whether the table is ours.
        var hasOddValues = false
        /// Indexes and triggers of ours that are not there, or not as they were made.
        var missing: [Part] = []
    }

    /// The search indexes, and the rows of the library that each has an entry for.
    private static let searchIndexes = [
        (name: "item_search", rows: "SELECT rid FROM items"),
        (name: "page_search", rows: "SELECT rid FROM page_text"),
        (name: "detail_search", rows: "SELECT rid FROM item_details WHERE words IS NOT NULL"),
        (name: "description_search", rows: "SELECT rid FROM (\(standingDescriptions))"),
    ]

    static var searchIndexNames: [String] { searchIndexes.map(\.name) }

    /// They and the tables SQLite keeps each of them in.
    static let searchTables = Set(
        searchIndexes.flatMap { index in
            [index.name]
                + ["data", "idx", "content", "docsize", "config"].map { "\(index.name)_\($0)" }
        })

    /// Throws `integrityCheckFailed` when something is wrong that cannot be made again. In no
    /// transaction: where a page of a search index cannot be read, SQLite fails the end of one too.
    static func check(_ db: Database) throws -> Soundness {
        let disagrees = "malformed inverted index for FTS5 table main."
        // Said of an index that SQLite could not go through, for whatever reason. One that has
        // nothing to do with the index says nothing of it.
        let isUnchecked = "unable to validate the inverted index for FTS5 table"
        let passing = [SQLITE_INTERRUPT, SQLITE_NOMEM, SQLITE_BUSY, SQLITE_LOCKED]
        var (problems, sound) = ([String](), Soundness())
        do {
            // It stops at a hundred by itself, and as many odd values would hide what is damage.
            for found in try String.fetchAll(db, sql: "PRAGMA quick_check(10000)")
            where found != "ok" {
                if isAboutAValue(found) {
                    sound.hasOddValues = true
                    continue
                }
                if found.hasPrefix(isUnchecked),
                    let code = passing.first(where: {
                        found.hasSuffix(String(cString: sqlite3_errstr($0)))
                    })
                {
                    throw DatabaseError(resultCode: ResultCode(rawValue: code), message: found)
                }
                let index = found.hasPrefix(disagrees) ? found.dropFirst(disagrees.count) : ""
                if searchIndexes.contains(where: { $0.name == index }) {
                    sound.searchIndexes.append(String(index))
                } else {
                    problems.append(found)
                }
            }
        } catch let error as DatabaseError where isAboutTheFile(error) {
            problems.append(error.message ?? "database is damaged")
        }
        guard problems.isEmpty else {
            guard try isWholeButForSearch(db) else {
                throw StoreError.integrityCheckFailed(problems)
            }
            return Soundness(
                searchIndexes: searchIndexNames, isUnreadable: true,
                hasOddValues: sound.hasOddValues)
        }
        try checkParts(db, &sound)
        guard !sound.isUnreadable else { return sound }
        // An entry that was never made, or never taken out, is nothing SQLite could know of.
        for (index, rows) in searchIndexes where !sound.searchIndexes.contains(index) {
            guard try db.tableExists("\(index)_docsize") else { continue }
            let entries = "SELECT id FROM \(index)_docsize"
            let differ = "EXISTS (\(rows) EXCEPT \(entries)) OR EXISTS (\(entries) EXCEPT \(rows))"
            if try Bool.fetchOne(db, sql: "SELECT \(differ)") == true {
                sound.searchIndexes.append(index)
            }
        }
        return sound
    }

    /// Whether every table that is no part of a search index is whole, with its indexes.
    private static func isWholeButForSearch(_ db: Database) throws -> Bool {
        let tables = try String.fetchAll(
            db,
            sql: """
                SELECT name FROM sqlite_master
                WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL TABLE %'
                """
        ).filter { !searchTables.contains($0) }
        do {
            return try tables.allSatisfy { table in
                let name = table.quotedDatabaseIdentifier
                return try String.fetchAll(db, sql: "PRAGMA quick_check(\(name))")
                    .allSatisfy { $0 == "ok" || isAboutAValue($0) }
            }
        } catch let error as DatabaseError where isAboutTheFile(error) {
            return false
        }
    }

    /// A number written as text, a text written as a number, none where there always is one, and one that
    /// breaks its column's rule.
    private static func isAboutAValue(_ found: String) -> Bool {
        ["TEXT value", "NUMERIC value", "NULL value", "CHECK constraint failed"].contains {
            found.hasPrefix("\($0) in ")
        }
    }

    /// A page that cannot be read, or an index in a format SQLite does not know, with which it does not
    /// even begin.
    static func isAboutTheFile(_ error: DatabaseError) -> Bool {
        [.SQLITE_CORRUPT, .SQLITE_ERROR].contains(error.resultCode)
    }

    // MARK: Making again

    /// Makes search indexes again from what they are for.
    static func makeAgain(_ db: Database, searchIndexes: [String]) throws {
        for index in searchIndexes where try db.tableExists(index) {
            switch index {
            case "item_search":
                // It keeps a text of its own, which may be what is wrong. In a library from before this
                // migration, that and the next ones make it from the items in a moment.
                if try Schema.migrator().appliedIdentifiers(db).contains("v15_search_composed") {
                    try Schema.v15SearchComposed(db)
                }
            case "description_search":
                // It keeps no words and names no table that has them, so SQLite cannot rebuild it.
                try db.execute(
                    sql: """
                        INSERT INTO description_search (description_search) VALUES ('delete-all');
                        INSERT INTO description_search (rowid, words) \(standingDescriptions);
                        """)
            default:
                try db.execute(sql: "INSERT INTO \(index) (\(index)) VALUES ('rebuild')")
            }
        }
    }

    /// Mends in a copy what would keep a library from being read, and lets the copy take the place of
    /// the database as in a restore, so that a Squurl that ends in the middle has lost nothing: search
    /// indexes of which a part cannot be read are cut out and made again, and values of another type
    /// than their column says are read as what they should be (`mendValues`). What was there is kept as
    /// it was. With the lock held and the database closed.
    static func mendInACopy(_ package: LibraryPackage, _ sound: Soundness, now: Date) throws {
        let kept = try Snapshots.keepRaw(package, now: now)
        let staging = package.restoringURL
        DatabaseFiles.remove(staging)
        defer { DatabaseFiles.remove(staging) }
        try DatabaseFiles.copy(package.databaseURL, to: staging)
        let queue = try DatabaseQueue(path: staging.path, configuration: .searchWords)
        do {
            try queue.inDatabase { db in
                if sound.isUnreadable { try cutOutSearchIndexes(db) }
                let ids = try mendIDs(db)
                try db.inTransaction {
                    try makeAgain(db, sound.missing)
                    // The values change it.
                    if !sound.isUnreadable { try makeAgain(db, searchIndexes: sound.searchIndexes) }
                    var mended = try mendValues(db, now: now)
                    mended.read += ids
                    if !mended.isNothing {
                        mended.kept = kept.lastPathComponent
                        try note(mended, db)
                    }
                    return .commit
                }
                let mode = try String.fetchOne(db, sql: "PRAGMA journal_mode = DELETE")
                guard mode == "delete" else { throw StoreError.snapshotNotWhole }
            }
            try queue.close()
        } catch {
            try? queue.close()
            throw error
        }
        try putInPlace(staging, package)
        Snapshots.pruneSafety(package, .prerestore, now: now)
    }

    private static func cutOutSearchIndexes(_ db: Database) throws {
        let migrator = Schema.migrator()
        guard let last = try migrator.appliedMigrations(db).last else {
            throw StoreError.integrityCheckFailed(["nothing says what made it"])
        }
        let names = searchTables.sorted().map { "'\($0)'" }.joined(separator: ", ")
        guard squurl_allow_schema_edits(db.sqliteConnection, 1) == 0 else {
            throw StoreError.integrityCheckFailed(["a search index cannot be removed"])
        }
        try db.execute(
            sql: """
                PRAGMA writable_schema = ON;
                DELETE FROM sqlite_master WHERE type = 'table' AND name IN (\(names));
                PRAGMA writable_schema = RESET;
                """)
        _ = squurl_allow_schema_edits(db.sqliteConnection, 0)
        // Leaves behind the pages that belong to nothing now.
        try db.execute(sql: "VACUUM")
        let statements = try made(by: migrator, upTo: last) { made in
            try String.fetchAll(
                made, sql: "SELECT sql FROM sqlite_master WHERE sql LIKE 'CREATE VIRTUAL TABLE %'")
        }
        try db.inTransaction {
            for statement in statements { try db.execute(sql: statement) }
            try makeAgain(db, searchIndexes: searchIndexNames)
            return .commit
        }
    }

    // MARK: What it is made of

    /// An index or a trigger of ours, and the statement that makes it.
    struct Part: Hashable {
        var object: SchemaObject
        var sql: String
    }

    /// Looks at what of ours a database should have by the migrations it has seen. Our own migrations
    /// say it, run anew. One changed letter in what the database says of itself is enough for something
    /// to be gone, and SQLite calls that whole.
    ///
    /// Without a table, or a column by its name, or a key, what reads or writes it ends the app or fails:
    /// that is damage. Nothing else is, so that no library that would work is kept closed. An index or a
    /// trigger that is gone, or is not what it was, is told to be made again: nothing else would show
    /// that a search index is no longer fed. So is a search index of which a table is gone.
    private static func checkParts(_ db: Database, _ sound: inout Soundness) throws {
        try checkMigrationsCanBeRead(db)
        let migrator = Schema.migrator()
        let applied = try migrator.appliedMigrations(db)
        guard let last = applied.last, try !migrator.hasBeenSuperseded(db),
            applied == Array(migrator.migrations.prefix(applied.count))
        else { return }
        /// Its columns, and those of its key once more as such.
        func columns(_ table: String, _ db: Database) throws -> Set<String> {
            let columns = try db.columns(in: table)
            let keys = columns.filter { $0.primaryKeyIndex > 0 }
            return Set(
                columns.map { $0.name.lowercased() } + keys.map { "key \($0.name.lowercased())" })
        }
        let (tables, search, parts) = try made(by: migrator, upTo: last) { db in
            let tables = try String.fetchAll(
                db, sql: "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            let statements = try Row.fetchAll(
                db,
                sql: """
                    SELECT name, sql FROM sqlite_master
                    WHERE type IN ('index', 'trigger') AND sql IS NOT NULL
                    """
            ).map { ($0["name"] as String, $0["sql"] as String) }
            let byName = Dictionary(uniqueKeysWithValues: statements)
            return (
                try tables.filter { !searchTables.contains($0) }.map { ($0, try columns($0, db)) },
                tables.filter(searchTables.contains),
                try SchemaObject.all(in: db).compactMap { object in
                    byName[object.name].map { Part(object: object, sql: $0) }
                }
            )
        }
        let problems = try tables.filter { table, needed in
            try !db.tableExists(table) || !needed.isSubset(of: columns(table, db))
        }.map { "table \($0.0) is not as it was made" }
        guard problems.isEmpty else { throw StoreError.integrityCheckFailed(problems) }
        if try !search.allSatisfy({ try db.tableExists($0) }) { sound.isUnreadable = true }
        let there = Set(try SchemaObject.all(in: db))
        sound.missing = parts.filter { !there.contains($0.object) }
        if sound.isUnreadable || sound.missing.contains(where: { $0.object.type == "trigger" }) {
            // Nobody knows since when they were not fed.
            sound.searchIndexes = searchIndexNames
        }
    }

    /// Makes indexes and triggers of ours again, each in the place of what has its name.
    static func makeAgain(_ db: Database, _ missing: [Part]) throws {
        for part in missing {
            let (kind, name) = (part.object.type, part.object.name.quotedDatabaseIdentifier)
            do {
                try db.execute(sql: "DROP \(kind) IF EXISTS \(name)")
                try db.execute(sql: part.sql)
            } catch let error as DatabaseError where error.resultCode == .SQLITE_CONSTRAINT {
                throw StoreError.integrityCheckFailed(["two rows where there can be one"])
            }
        }
    }

    /// Reads what our migrations make, up to `last`, in a database of its own in memory.
    static func made<T>(
        by migrator: DatabaseMigrator, upTo last: String, read: (Database) throws -> T
    ) throws -> T {
        let made = try DatabaseQueue(configuration: .searchWords)
        defer { try? made.close() }
        try migrator.migrate(made, upTo: last)
        return try made.read(read)
    }
}
