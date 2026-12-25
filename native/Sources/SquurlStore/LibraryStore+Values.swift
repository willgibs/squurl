import Foundation
import GRDB
import SquurlModels

// SQLite lets a column hold a value of another type than it says, and calls such a database whole.
// Squurl never writes one, and reading one ends the app, each time it is started. A fault of a disk can
// leave one. In a person's own library it is mended when the library opens after Squurl did not end as
// it should: in a copy, which then takes the database's place, and what was there is kept.

/// A column by what it says it holds.
struct TypedColumn {
    enum Kind: String {
        case integer = "INTEGER"
        case real = "REAL"
        case text = "TEXT"
        case blob = "BLOB"
    }
    let name: String
    /// Nil for one that says nothing, which can hold anything.
    let kind: Kind?
    /// Whether there is always a value.
    let isNeeded: Bool
    let isKey: Bool
    /// What it holds when nothing is said, in SQL.
    let fallback: String?

    init(_ column: ColumnInfo) {
        name = column.name
        kind = Kind(rawValue: column.type.uppercased())
        isNeeded = column.isNotNull
        isKey = column.primaryKeyIndex > 0
        fallback = column.defaultValueSQL
    }

    /// In SQL: that it holds something else. Nil when nothing could be.
    var isOdd: String? {
        let types: [String]? =
            switch kind {
            case .integer: ["integer"]
            case .real: ["real", "integer"]
            case .text: ["text"]
            case .blob: ["blob"]
            case nil: nil
            }
        guard let types else { return nil }
        let allowed = (isNeeded ? types : types + ["null"]).map { "'\($0)'" }
        return
            "typeof(\(name.quotedDatabaseIdentifier)) NOT IN (\(allowed.joined(separator: ", ")))"
    }

    func holds(_ value: DatabaseValue) -> Bool {
        switch (kind, value.storage) {
        case (_, .null): !isNeeded
        case (nil, _), (.integer, .int64), (.real, .double), (.real, .int64), (.text, .string),
            (.blob, .blob):
            true
        default: false
        }
    }

    /// `value` as what the column says, where it can be read as that: a number written as text, a text
    /// written as bytes. A fraction where there is a whole number is rounded.
    func reading(_ value: DatabaseValue) -> DatabaseValue? {
        func text() -> String? {
            switch value.storage {
            case .string(let text): text
            case .blob(let bytes): String(bytes: bytes, encoding: .utf8)
            case .int64(let number): String(number)
            case .double(let number): String(number)
            case .null: nil
            }
        }
        func number() -> Double? {
            if case .double(let number) = value.storage { return number }
            return text().flatMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        }
        switch kind {
        case .integer:
            let words = text()?.trimmingCharacters(in: .whitespaces)
            if let whole = words.flatMap({ Int64($0) }) { return whole.databaseValue }
            return number().flatMap { Int64(exactly: $0.rounded()) }?.databaseValue
        case .real:
            return number().flatMap { $0.isFinite ? $0.databaseValue : nil }
        case .text:
            // SQLite ends a text at such a character, and what follows it is lost to who reads it.
            return text().flatMap { $0.contains("\0") ? nil : $0.databaseValue }
        case .blob:
            guard case .string(let text) = value.storage else { return nil }
            return Data(text.utf8).databaseValue
        case nil: return nil
        }
    }

    /// Whether SQLite would hold `value` here as what the column says.
    func takes(_ value: SQLValue) -> Bool {
        switch (kind, value) {
        case (_, .null): !isNeeded
        case (nil, _), (.integer, .int), (.real, .int), (.real, .real), (.text, .text),
            (.text, .int), (.text, .real), (.blob, .blob):
            true
        case (.integer, .real(let number)): Int64(exactly: number) != nil
        default: false
        }
    }
}

extension LibraryStore {
    /// What became of values that could not be read. Kept in the library until the person was told.
    public struct Mended: Hashable, Codable, Sendable {
        /// Values that could be read after all, and are what their column says now.
        public var read = 0
        /// Values that could not, for which there is none now, or the one that stands for none.
        public var reset = 0
        /// Rows that could not do without such a value.
        public var removed = 0
        /// The name of the database as it was, among the copies.
        public var kept: String?

        public init() {}
        /// How much could not be kept.
        public var lost: Int { reset + removed }
        var isNothing: Bool { read == 0 && lost == 0 }

        static func + (a: Mended, b: Mended) -> Mended {
            var sum = a
            sum.read += b.read
            sum.reset += b.reset
            sum.removed += b.removed
            sum.kept = b.kept ?? a.kept
            return sum
        }
    }

    /// The tables of ours in which a column holds a value of another type than it says, or none where
    /// it says that there is always one. Squurl reads no table that it did not make.
    static func tablesOfMixedValues(_ db: Database) throws -> [String] {
        let mixed = try String.fetchAll(
            db,
            sql: """
                SELECT name FROM sqlite_master
                WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL TABLE %'
                """
        ).filter { table in
            // SQLite alone reads the parts of a search index, and it can be made again.
            guard !searchTables.contains(table) else { return false }
            let odd = try db.columns(in: table).compactMap { TypedColumn($0).isOdd }
            guard !odd.isEmpty else { return false }
            return try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (
                        SELECT 1 FROM \(table.quotedDatabaseIdentifier) NOT INDEXED
                        WHERE \(odd.joined(separator: " OR ")))
                    """) ?? false
        }
        guard !mixed.isEmpty else { return [] }
        let migrator = Schema.migrator()
        // As it stands now: a migration that is still to come reads what a later one takes away.
        let ours = try migrator.appliedMigrations(db).last.map { last in
            try made(by: migrator, upTo: last) { db in
                try String.fetchSet(db, sql: "SELECT name FROM sqlite_master WHERE type = 'table'")
            }
        }
        return mixed.filter { ours?.contains($0) == true }
    }

    /// To be asked before anything asks which migrations ran. Such a value there is damage: to guess
    /// could run one twice.
    static func checkMigrationsCanBeRead(_ db: Database) throws {
        guard try db.tableExists("grdb_migrations") else { return }
        let odd = "SELECT 1 FROM grdb_migrations NOT INDEXED WHERE typeof(identifier) <> 'text'"
        if try Bool.fetchOne(db, sql: "SELECT EXISTS (\(odd))") == true {
            throw StoreError.integrityCheckFailed(["values of another type in grdb_migrations"])
        }
    }

    /// Mends every such value in the tables of ours: read as what it should be, else what the column
    /// has without one, else the row goes. In a transaction.
    static func mendValues(_ db: Database, now: Date) throws -> Mended {
        var mended = Mended()
        try checkMigrationsCanBeRead(db)
        let tables = try tablesOfMixedValues(db)
        for table in tables {
            let columns = try db.columns(in: table).map(TypedColumn.init)
            let from = table.quotedDatabaseIdentifier
            let hasRowID =
                try Bool.fetchOne(
                    db, sql: "SELECT NOT wr FROM pragma_table_list(?) WHERE schema = 'main'",
                    arguments: [table]) ?? true
            let key =
                hasRowID
                ? ["rowid"] : columns.filter(\.isKey).map(\.name.quotedDatabaseIdentifier)
            let odd = columns.compactMap(\.isOdd).joined(separator: " OR ")
            let places = try Row.fetchAll(
                db,
                sql: "SELECT \(key.joined(separator: ", ")) FROM \(from) NOT INDEXED WHERE \(odd)")
            let there = key.map { "\($0) IS ?" }.joined(separator: " AND ")
            for place in places {
                let place = StatementArguments(
                    place.databaseValues.map { $0 as (any DatabaseValueConvertible)? })
                // One that is gone went with another row.
                guard
                    let row = try Row.fetchOne(
                        db, sql: "SELECT * FROM \(from) WHERE \(there)", arguments: place)
                else { continue }
                if let (values, its) = try mending(row, of: table, columns, db, now),
                    try set(values, in: from, at: there, place, db)
                {
                    mended = mended + its
                } else {
                    try db.execute(sql: "DELETE FROM \(from) WHERE \(there)", arguments: place)
                    mended.removed += 1
                }
            }
        }
        guard !mended.isNothing else { return mended }
        guard try tablesOfMixedValues(db).isEmpty else {
            throw StoreError.integrityCheckFailed(tables.map { "values of another type in \($0)" })
        }
        // The triggers that keep these saw the odd values.
        try makeAgain(db, searchIndexes: searchIndexNames)
        // Nothing in the change feed tells of this, so whoever follows it reads everything again.
        try renewFeedEpoch(db)
        return mended
    }

    /// What the odd values of a row become; nil when it cannot stand without one of them.
    private static func mending(
        _ row: Row, of table: String, _ columns: [TypedColumn], _ db: Database, _ now: Date
    ) throws -> (values: [(String, DatabaseValue)], its: Mended)? {
        var (values, its) = ([(String, DatabaseValue)](), Mended())
        for column in columns {
            let value: DatabaseValue = row[column.name]
            guard !column.holds(value) else { continue }
            if let read = column.reading(value) {
                values.append((column.name, read))
                its.read += 1
                continue
            }
            let other: DatabaseValue? =
                if let known = standIn(for: column.name, in: table, row, values, now) {
                    known
                } else if !column.isNeeded {
                    .null
                } else if let fallback = column.fallback {
                    try DatabaseValue.fetchOne(db, sql: "SELECT \(fallback)")
                } else { nil }
            guard let other, column.holds(other), !column.isKey else { return nil }
            values.append((column.name, other))
            its.reset += 1
        }
        return (values, its)
    }

    /// What stands for a value whose loss alone is no reason to lose the row.
    private static func standIn(
        for column: String, in table: String, _ row: Row, _ values: [(String, DatabaseValue)],
        _ now: Date
    ) -> DatabaseValue? {
        /// As it is, or as it was read just now.
        func text(_ name: String) -> String? {
            let value: DatabaseValue? = values.first { $0.0 == name }?.1 ?? row[name]
            guard case .string(let text)? = value?.storage else { return nil }
            return text
        }
        switch column {
        case "rev": return 0.databaseValue
        case "added_at", "created_at", "updated_at", "at", "synced_at", "analyzed_at",
            "dismissed_at", "since":
            // An id says when it was made.
            let ids = ["id", "item_id", "entity_id"].compactMap { name in
                text(name)?.split(separator: "_").last.flatMap { ULID.date(of: $0) }
            }
            return (ids.first ?? now).millis.databaseValue
        case "name" where ["collections", "boards", "searches"].contains(table):
            return "Untitled".databaseValue
        case "name_key": return text("name").map { tagKey($0).databaseValue }
        default: return nil
        }
    }

    /// False, and nothing is changed, when the row does not go with the others so.
    private static func set(
        _ values: [(String, DatabaseValue)], in table: String, at there: String,
        _ place: StatementArguments, _ db: Database
    ) throws -> Bool {
        let set = values.map { "\($0.0.quotedDatabaseIdentifier) = ?" }.joined(separator: ", ")
        do {
            try db.inSavepoint {
                try db.execute(
                    sql: "UPDATE \(table) SET \(set) WHERE \(there)",
                    arguments: StatementArguments(values.map(\.1)) + place)
                return .commit
            }
            return true
        } catch let error as DatabaseError where error.resultCode == .SQLITE_CONSTRAINT {
            return false
        }
    }

    // MARK: Telling the person

    private static let mendedKey = "values.mended"

    /// Notes what was mended, beside what the person was not told of yet.
    static func note(_ mended: Mended, _ db: Database) throws {
        let all = (try untold(db) ?? Mended()) + mended
        // Bookkeeping, not a synced change: written directly with rev 0.
        try db.execute(
            sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
            arguments: [mendedKey, String(decoding: try JSONEncoder().encode(all), as: UTF8.self)])
    }

    private static func untold(_ db: Database) throws -> Mended? {
        guard
            let text = try String.fetchOne(
                db, sql: "SELECT value FROM settings WHERE key = ?", arguments: [mendedKey])
        else { return nil }
        return try? JSONDecoder().decode(Mended.self, from: Data(text.utf8))
    }

    /// What was mended as the library opened, now or earlier, and the person was not told of yet.
    public func mended() async throws -> Mended? { try await pool.read(Self.untold) }

    /// Where the database as it was lies: among the copies, or their folder when it is gone.
    public func keptBeforeMending() async throws -> URL {
        // The library says how it is called, and may have been made by somebody else.
        guard let name = try await mended()?.kept,
            let kept = try Snapshots.list(in: package).first(where: {
                $0.url.lastPathComponent == name
            })
        else { return package.snapshotsURL }
        return kept.url
    }

    /// The person was told.
    public func forgetMended() async throws {
        try await pool.write { db in
            try db.execute(
                sql: "DELETE FROM settings WHERE key = ?", arguments: [Self.mendedKey])
        }
    }
}
