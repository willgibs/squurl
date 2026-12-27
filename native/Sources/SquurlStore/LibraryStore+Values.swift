import Foundation
import GRDB
import SquurlICU
import SquurlModels

// SQLite lets a column hold a value of another type than it says, and calls such a database whole.
// Squurl never writes one, and reading one ends the app, each time it is started. A fault of a disk can
// leave one, and one that breaks the rule its column has (CHECK): a letter of it is enough. In a
// person's own library both are mended when it opens after Squurl did not end as it should, or when
// SQLite's check finds one: in a copy, which then takes the database's place, and what was there is kept.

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
    /// What has to be so of its value, in SQL.
    var rule: String?

    init(_ column: ColumnInfo, rule: String? = nil) {
        self.rule = rule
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

    /// In SQL: that it holds something else, or breaks its rule. Nil when nothing could be so.
    var isBroken: String? {
        let broken = [isOdd, rule.map { "NOT (\($0))" }].compactMap { $0 }
        return broken.isEmpty ? nil : broken.joined(separator: " OR ")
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
        /// Rows of what Squurl reads in the originals, or keeps for itself, that it makes again.
        public var again = 0
        /// The name of the database as it was, among the copies.
        public var kept: String?

        public init() {}
        /// How much could not be kept.
        public var lost: Int { reset + removed }
        var isNothing: Bool { read == 0 && lost == 0 && again == 0 }

        static func + (a: Mended, b: Mended) -> Mended {
            var sum = a
            sum.read += b.read
            sum.reset += b.reset
            sum.removed += b.removed
            sum.again += b.again
            sum.kept = b.kept ?? a.kept
            return sum
        }
    }

    /// Tables whose rows Squurl makes again by itself, from the originals or as it goes on: one that is
    /// broken goes, and nobody has lost anything.
    static let madeAgain: Set<String> = [
        "item_colors", "item_text", "item_analysis", "embeddings", "item_pages", "page_text",
        "models", "original_reads", "jobs", "changes", "incoming", "pending_removals",
    ]

    /// The tables of ours in which a column holds a value of another type than it says, or none where
    /// it says that there is always one, or one that breaks its rule. Squurl reads no table that it did
    /// not make.
    static func tablesOfMixedValues(_ db: Database) throws -> [String] {
        try ourTables(db).compactMap { table, columns in
            let broken = columns.compactMap(\.isBroken)
            guard !broken.isEmpty else { return nil }
            let isMixed = try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (
                        SELECT 1 FROM \(table.quotedDatabaseIdentifier) NOT INDEXED
                        WHERE \(broken.joined(separator: " OR ")))
                    """)
            return isMixed == true ? table : nil
        }
    }

    /// The tables that our migrations make, as far as they ran here, without the parts of the search
    /// indexes: SQLite alone reads those, and they can be made again.
    static func ourTables(_ db: Database) throws -> [(
        table: String, columns: [TypedColumn]
    )] {
        let migrator = Schema.migrator()
        // As it stands now: a migration that is still to come reads what a later one takes away.
        guard let last = try migrator.appliedMigrations(db).last else { return [] }
        let ours = try made(by: migrator, upTo: last) { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT name, sql FROM sqlite_master
                    WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL TABLE %' ORDER BY name
                    """
            ).map { (name: $0["name"] as String, sql: $0["sql"] as String) }
        }
        return try ours.filter { !searchTables.contains($0.name) }.compactMap { name, sql in
            guard try db.tableExists(name) else { return nil }
            let rules = rules(in: sql)
            return (name, try db.columns(in: name).map { TypedColumn($0, rule: rules[$0.name]) })
        }
    }

    // MARK: Ids

    /// What the ids of a table's rows begin with.
    private static let idPrefixes = [
        "items": ItemID.prefix, "collections": CollectionID.prefix, "tags": TagID.prefix,
        "boards": BoardID.prefix, "board_nodes": NodeID.prefix, "item_details": DetailID.prefix,
        "searches": SearchID.prefix, "activity": ActivityID.prefix, "clients": ClientID.prefix,
    ]

    /// A row that has one id, and another in the index of its table. How an id looks is no reason to
    /// touch it: it has to be found twice, and differ.
    struct TwoIDs {
        let table: String
        let place: Int64
        let own: DatabaseValue
        let indexed: String
    }

    static func idsThatDiffer(_ db: Database) throws -> [TwoIDs] {
        try ourTables(db).flatMap { table, _ -> [TwoIDs] in
            guard idPrefixes[table] != nil,
                let index = try String.fetchOne(
                    db,
                    sql: """
                        SELECT name FROM pragma_index_list(?1) l WHERE "unique" AND
                            (SELECT group_concat(name) FROM pragma_index_info(l.name)) = 'id'
                        """, arguments: [table])
            else { return [] }
            let from = table.quotedDatabaseIdentifier
            // `there` is answered from the index alone, where it is asked for by its name.
            return try Row.fetchAll(
                db,
                sql: """
                    SELECT here.rowid AS place, here.id AS own, there.id AS indexed
                    FROM \(from) AS there INDEXED BY \(index.quotedDatabaseIdentifier)
                    CROSS JOIN \(from) AS here NOT INDEXED
                    WHERE here.rowid = there.rowid AND here.id IS NOT there.id
                        AND typeof(there.id) = 'text'
                    """
            ).map {
                TwoIDs(table: table, place: $0["place"], own: $0["own"], indexed: $0["indexed"])
            }
        }
    }

    /// Whether the id in the index is the right one: others name it, and nobody the row's own. The form
    /// decides only where that does not. Ids that were made in one moment follow each other, so a changed
    /// letter can make one the next: then two rows have it, and what the index has is right.
    private static func isRightInIndex(_ two: TwoIDs, _ references: [Reference], _ db: Database)
        throws
        -> Bool
    {
        func count(_ table: String, _ column: String, _ id: DatabaseValue) throws -> Int {
            try Int.fetchOne(
                db,
                sql: """
                    SELECT count(*) FROM \(table.quotedDatabaseIdentifier) NOT INDEXED
                    WHERE \(column.quotedDatabaseIdentifier) = ?
                    """, arguments: [id]) ?? 0
        }
        func isNamed(_ id: DatabaseValue) throws -> Bool {
            try references.contains {
                try $0.names == two.table && count($0.table, $0.column, id) > 0
            } || count("changes", "entity_id", id) > 0
        }
        func isWellFormed(_ id: DatabaseValue) -> Bool {
            guard case .string(let text) = id.storage, let prefix = idPrefixes[two.table] else {
                return false
            }
            return text.hasPrefix("\(prefix)_") && ULID.isValid(text.dropFirst(prefix.count + 1))
        }
        let indexed = two.indexed.databaseValue
        // Another row has it, so it is the index that is wrong.
        guard try count(two.table, "id", indexed) == 0 else { return false }
        if try count(two.table, "id", two.own) > 1 { return true }
        let (isOwnNamed, isIndexedNamed) = (try isNamed(two.own), try isNamed(indexed))
        guard isOwnNamed == isIndexedNamed else { return isIndexedNamed }
        return isWellFormed(indexed) && !isWellFormed(two.own)
    }

    /// Gives the rows of which the index has the right id that one again, and makes the indexes again.
    /// Returns how many. In a copy and in no transaction, since nothing may ask meanwhile who names whom.
    static func mendIDs(_ db: Database) throws -> Int {
        try checkMigrationsCanBeRead(db)
        let differing = try idsThatDiffer(db)
        guard !differing.isEmpty else { return 0 }
        let references = try references(db)
        // One fault leaves one. With many it is the index that is wrong.
        let right =
            differing.count > 100
            ? [] : try differing.filter { try isRightInIndex($0, references, db) }
        if !right.isEmpty {
            // SQLite looks in the index for what it takes out, and fails where that is not there.
            guard squurl_allow_schema_edits(db.sqliteConnection, 1) == 0 else {
                throw StoreError.integrityCheckFailed(["an id cannot be mended"])
            }
            try db.execute(sql: "PRAGMA foreign_keys = OFF; PRAGMA writable_schema = ON")
            for two in right {
                try db.execute(
                    sql: "UPDATE \(two.table.quotedDatabaseIdentifier) SET id = ? WHERE rowid = ?",
                    arguments: [two.indexed, two.place])
            }
            try db.execute(sql: "PRAGMA writable_schema = RESET; PRAGMA foreign_keys = ON")
            _ = squurl_allow_schema_edits(db.sqliteConnection, 0)
        }
        try makeIndexesAgain(db)
        // Nothing in the change feed tells of this, so whoever follows it reads everything again.
        if !right.isEmpty { try renewFeedEpoch(db) }
        return right.count
    }

    // MARK: Rules

    /// The rule of each column that has one, out of the statement that makes a table of ours. It stands
    /// behind the column's name and type, as `CHECK (…)`.
    static func rules(in sql: String) -> [String: String] {
        var rules: [String: String] = [:]
        /// `text` up to where the parenthesis that is open at its start is closed, or at each comma that
        /// stands in none.
        func parts(_ text: Substring, atCommas: Bool) -> [Substring] {
            var (parts, start, depth, isQuoted) = ([Substring](), text.startIndex, 0, false)
            for at in text.indices {
                switch text[at] {
                case "'": isQuoted.toggle()
                case "(" where !isQuoted: depth += 1
                case ")" where !isQuoted:
                    guard depth > 0 else { return parts + [text[start..<at]] }
                    depth -= 1
                case "," where atCommas && !isQuoted && depth == 0:
                    parts.append(text[start..<at])
                    start = text.index(after: at)
                default: break
                }
            }
            return parts + [text[start...]]
        }
        guard let body = sql.firstIndex(of: "(") else { return [:] }
        for column in parts(sql[sql.index(after: body)...], atCommas: true) {
            guard let name = column.split(whereSeparator: \.isWhitespace).first,
                let check = column.firstRange(of: "CHECK ("),
                let rule = parts(column[check.upperBound...], atCommas: false).first
            else { continue }
            rules[String(name).trimmingCharacters(in: ["\""])] = String(rule)
        }
        return rules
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

    /// Mends every such value in the tables of ours: read as what it should be, else what stands for it or
    /// what the column has without one, else the row goes. In a transaction.
    static func mendValues(_ db: Database, now: Date) throws -> Mended {
        try checkMigrationsCanBeRead(db)
        let broken = Set(try tablesOfMixedValues(db))
        guard try !broken.isEmpty || hasLostReferences(db) else { return Mended() }
        // Before anything is taken for lost: a row that is there is not found through a damaged index.
        try makeIndexesAgain(db)
        guard try !broken.isEmpty || hasLostReferences(db) else { return Mended() }
        var (mended, toMakeAgain) = (Mended(), Set<String>())
        // A value is first read as its type, and only then asked about its rule.
        try db.execute(sql: "PRAGMA ignore_check_constraints = ON")
        defer { try? db.execute(sql: "PRAGMA ignore_check_constraints = OFF") }
        for (table, columns) in try ourTables(db) where broken.contains(table) {
            let place = try Place(table, columns, db)
            if madeAgain.contains(table) {
                for row in try place.rows(where: columns.compactMap(\.isBroken), db) {
                    if case .string(let id)? = (row["item_id"] as DatabaseValue?)?.storage {
                        toMakeAgain.insert(id)
                    }
                    // Its vectors go with it.
                    if table == "models" {
                        toMakeAgain.formUnion(
                            try String.fetchAll(
                                db, sql: "SELECT CAST(item_id AS TEXT) FROM embeddings"))
                    }
                    try place.remove(row, db)
                    mended.again += 1
                }
                continue
            }
            for isAboutRules in [false, true] {
                let asked = columns.compactMap { column in
                    isAboutRules ? column.rule.map { "NOT (\($0))" } : column.isOdd
                }
                guard !asked.isEmpty else { continue }
                if isAboutRules {
                    try db.execute(sql: "PRAGMA ignore_check_constraints = OFF")
                }
                for row in try place.rows(where: asked, db) {
                    let mending =
                        isAboutRules
                        ? try ruled(row, of: place, db, now) : try typed(row, of: place, db, now)
                    if let (values, its) = mending, try place.set(values, row, db) {
                        mended = mended + its
                    } else {
                        try place.remove(row, db)
                        mended.removed += 1
                    }
                }
            }
            try db.execute(sql: "PRAGMA ignore_check_constraints = ON")
        }
        mended = mended + (try mendReferences(db))
        try makeAgain(db, whatWasReadOf: toMakeAgain)
        guard try tablesOfMixedValues(db).isEmpty else {
            throw StoreError.integrityCheckFailed(
                broken.sorted().map { "values that cannot be mended in \($0)" })
        }
        // The triggers that keep these saw the odd values.
        try makeAgain(db, searchIndexes: searchIndexNames)
        // Nothing in the change feed tells of this, so whoever follows it reads everything again.
        try renewFeedEpoch(db)
        return mended
    }

    /// How a row of a table is found again and changed.
    private struct Place {
        let table: String
        let columns: [TypedColumn]
        private let from: String
        private let key: [String]

        init(_ table: String, _ columns: [TypedColumn], _ db: Database) throws {
            (self.table, self.columns) = (table, columns)
            from = table.quotedDatabaseIdentifier
            let hasRowID = try Bool.fetchOne(
                db, sql: "SELECT NOT wr FROM pragma_table_list(?) WHERE schema = 'main'",
                arguments: [table])
            key =
                hasRowID != false
                ? ["rowid"] : columns.filter(\.isKey).map(\.name.quotedDatabaseIdentifier)
        }

        /// The rows of which one of these is so, each with where it lies in front.
        func rows(where conditions: [String], _ db: Database) throws -> [Row] {
            let places = key.enumerated().map { "\($1) AS \"place.\($0)\"" }
            return try Row.fetchAll(
                db,
                sql: """
                    SELECT \(places.joined(separator: ", ")), * FROM \(from) NOT INDEXED
                    WHERE \(conditions.joined(separator: " OR "))
                    """)
        }

        private func of(_ row: Row) -> StatementArguments {
            StatementArguments(
                key.indices.map { row["place.\($0)"] as DatabaseValue }
                    .map { $0 as (any DatabaseValueConvertible)? })
        }
        private var there: String { key.map { "\($0) IS ?" }.joined(separator: " AND ") }

        /// Removes it, and what belongs to it.
        func remove(_ row: Row, _ db: Database) throws {
            try db.execute(sql: "DELETE FROM \(from) WHERE \(there)", arguments: of(row))
        }

        /// False, and nothing is changed, when the row does not go with the others so.
        func set(_ values: [(String, DatabaseValue)], _ row: Row, _ db: Database) throws -> Bool {
            let set = values.map { "\($0.0.quotedDatabaseIdentifier) = ?" }
            do {
                try db.inSavepoint {
                    try db.execute(
                        sql: """
                            UPDATE \(from) SET \(set.joined(separator: ", ")) WHERE \(there)
                            """, arguments: StatementArguments(values.map(\.1)) + of(row))
                    return .commit
                }
                return true
            } catch let error as DatabaseError where error.resultCode == .SQLITE_CONSTRAINT {
                return false
            }
        }
    }

    /// What the values of another type in a row become; nil when it cannot stand without one of them.
    private static func typed(_ row: Row, of place: Place, _ db: Database, _ now: Date) throws
        -> (values: [(String, DatabaseValue)], its: Mended)?
    {
        var (values, its) = ([(String, DatabaseValue)](), Mended())
        for column in place.columns {
            let value: DatabaseValue = row[column.name]
            guard !column.holds(value) else { continue }
            if isPlace(column.name, in: place.table), column.reading(value) == nil {
                guard let whole = whole(row) else { return nil }
                values = values.filter { value in !whole.contains { $0.0 == value.0 } } + whole
                its.reset += 1
                continue
            }
            if let read = column.reading(value) {
                values.append((column.name, read))
                its.read += 1
                continue
            }
            guard let other = try other(for: column, in: place.table, row, values, db, now) else {
                return nil
            }
            values.append((column.name, other))
            if isOurs(column.name, in: place.table) { its.again += 1 } else { its.reset += 1 }
        }
        return (values, its)
    }

    /// The same for the values that break a rule, once each has its type.
    private static func ruled(_ row: Row, of place: Place, _ db: Database, _ now: Date) throws
        -> (values: [(String, DatabaseValue)], its: Mended)?
    {
        var (values, its) = ([(String, DatabaseValue)](), Mended())
        for column in place.columns {
            // The rule may name other columns of the row as well.
            guard let rule = column.rule, try isBroken(rule, by: row, place.columns, db) else {
                continue
            }
            if isPlace(column.name, in: place.table) {
                guard let whole = whole(row) else { return nil }
                values = values.filter { value in !whole.contains { $0.0 == value.0 } } + whole
            } else if let other = try other(for: column, in: place.table, row, values, db, now) {
                values.append((column.name, other))
            } else {
                return nil
            }
            if isOurs(column.name, in: place.table) { its.again += 1 } else { its.reset += 1 }
        }
        return (values, its)
    }

    private static func isBroken(
        _ rule: String, by row: Row, _ columns: [TypedColumn], _ db: Database
    ) throws -> Bool {
        let values = columns.map { row[$0.name] as DatabaseValue }
        let named = columns.map { "? AS \($0.name.quotedDatabaseIdentifier)" }
        return try Bool.fetchOne(
            db, sql: "SELECT NOT (\(rule)) FROM (SELECT \(named.joined(separator: ", ")))",
            arguments: StatementArguments(values)) == true
    }

    private static func isPlace(_ column: String, in table: String) -> Bool {
        table == "item_details" && ["x", "y", "w", "h"].contains(column)
    }

    /// The whole picture, in the place of a detail's own that is lost: what was written there is not.
    /// Nil when nothing was.
    private static func whole(_ detail: Row) -> [(String, DatabaseValue)]? {
        let words: DatabaseValue = detail["words"]
        guard case .string(let text) = words.storage, !text.isEmpty else { return nil }
        let whole = [("x", 0), ("y", 0), ("w", Schema.wholePicture), ("h", Schema.wholePicture)]
        return whole.map { ($0.0, $0.1.databaseValue) }
    }

    // MARK: Rows that name one that is not there

    /// Where a row of ours names another one.
    private struct Reference {
        let table: String
        let column: String
        /// The table of the other one, and the column of it that is named.
        let names: String
        let namesColumn: String
        /// The row stands without it.
        let isLoose: Bool
        /// In SQL: that nothing is there.
        let isLost: String
    }

    private static func references(_ db: Database) throws -> [Reference] {
        try ourTables(db).flatMap { table, _ in
            try Row.fetchAll(
                db, sql: "SELECT * FROM pragma_foreign_key_list(?)", arguments: [table]
            ).compactMap { row in
                guard let to = row["to"] as String? else { return nil }
                let (column, other): (String, String) = (row["from"], row["table"])
                return Reference(
                    table: table, column: column, names: other, namesColumn: to,
                    isLoose: (row["on_delete"] as String) == "SET NULL",
                    isLost: """
                        \(column.quotedDatabaseIdentifier) IS NOT NULL
                        AND \(column.quotedDatabaseIdentifier) NOT IN
                            (SELECT \(to.quotedDatabaseIdentifier) FROM \(other.quotedDatabaseIdentifier))
                        """)
            }
        }
    }

    /// Whether a row names one that is not there. Nothing reads it wrongly, but no migration ends while
    /// SQLite finds one. It looks for them through an index, so that alone can be what is wrong.
    static func hasLostReferences(_ db: Database) throws -> Bool {
        try Row.fetchOne(db, sql: "PRAGMA foreign_key_check") != nil
    }

    /// Gives such rows back where that is certain, and does with the rest what happens to them when the
    /// other one is deleted.
    private static func mendReferences(_ db: Database) throws -> Mended {
        let references = try references(db)
        var mended = Mended()
        mended.read += try giveBack(references, db)
        // One that goes can have been what another names.
        while true {
            var changed = 0
            for reference in references {
                let table = reference.table.quotedDatabaseIdentifier
                let change =
                    reference.isLoose
                    ? "UPDATE \(table) SET \(reference.column.quotedDatabaseIdentifier) = NULL"
                    : "DELETE FROM \(table)"
                try db.execute(sql: "\(change) WHERE \(reference.isLost)")
                changed += db.changesCount
                if madeAgain.contains(reference.table) {
                    mended.again += db.changesCount
                } else if reference.isLoose {
                    mended.reset += db.changesCount
                } else {
                    mended.removed += db.changesCount
                }
            }
            if changed == 0 { return mended }
        }
    }

    /// Gives rows back to the one they name, where a letter of its id is another one now. Returns how many.
    ///
    /// Where one is there already in its place, that one stays. It is the same tag, the same place in a
    /// collection, the same file of a post, or a description that was written again since the other could not
    /// be seen; a detail has a key of its own and never meets another.
    private static func giveBack(_ references: [Reference], _ db: Database) throws -> Int {
        let references = references.filter { !madeAgain.contains($0.table) }
        // One fault leaves one name that is lost. With many it is what they name that is gone, and to look for
        // each would only keep the person waiting.
        var lost = Set<String>()
        for reference in references {
            lost.formUnion(
                try String.fetchAll(
                    db,
                    sql: """
                        SELECT DISTINCT CAST(\(reference.column.quotedDatabaseIdentifier) AS TEXT)
                        FROM \(reference.table.quotedDatabaseIdentifier) NOT INDEXED
                        WHERE \(reference.isLost) LIMIT 101
                        """))
            guard lost.count <= 100 else { return 0 }
        }
        guard !lost.isEmpty else { return 0 }
        let tables = try ourTables(db)
        var (given, known) = (0, [String: [String]]())
        for reference in references {
            guard let columns = tables.first(where: { $0.table == reference.table })?.columns else {
                continue
            }
            let place = try Place(reference.table, columns, db)
            for row in try place.rows(where: [reference.isLost], db) {
                guard case .string(let id) = (row[reference.column] as DatabaseValue).storage else {
                    continue
                }
                let found = try known["\(reference.names) \(id)"] ?? near(id, reference, db)
                known["\(reference.names) \(id)"] = found
                guard found.count == 1,
                    try place.set([(reference.column, found[0].databaseValue)], row, db)
                else { continue }
                given += 1
            }
        }
        return given
    }

    /// The ids that are `id` but for one letter. The last four letters are left as they are: ids made in the
    /// same millisecond count up there, so what differs in one of them can as well be the neighbour of one
    /// that is gone, and nothing of a person's may come to another picture than it was made for.
    private static func near(_ id: String, _ reference: Reference, _ db: Database) throws
        -> [String]
    {
        let letters = Array(id)
        var near: [String] = []
        for at in letters.indices.dropLast(4) {
            for letter in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz"
            where letter != letters[at] {
                var other = letters
                other[at] = letter
                near.append(String(other))
            }
        }
        let named = reference.namesColumn.quotedDatabaseIdentifier
        return try String.fetchAll(
            db,
            sql: """
                SELECT \(named) FROM \(reference.names.quotedDatabaseIdentifier)
                WHERE \(named) IN (SELECT value FROM json_each(?))
                """, arguments: [try jsonList(near)])
    }

    // MARK: What takes its place

    /// What nobody but Squurl knows of.
    private static func isOurs(_ column: String, in table: String) -> Bool {
        column == "rev" || table == "clients" && column == "kind"
            // Which picture it was, without which the item wants a description again, and the layer,
            // which the origin says too.
            || table == "item_descriptions" && ["picture", "layer"].contains(column)
    }

    /// What comes in the place of a value that cannot be read: what stands for it, or none, or what the
    /// column has by itself. Nil when the row is nothing without it.
    private static func other(
        for column: TypedColumn, in table: String, _ row: Row, _ values: [(String, DatabaseValue)],
        _ db: Database, _ now: Date
    ) throws -> DatabaseValue? {
        if table == "item_descriptions", column.name == "layer" {
            // A part of the key, with which the words would go. Whose they are says where they lay.
            switch (row["origin"] as DatabaseValue).storage {
            case .string("user"): return "own".databaseValue
            case .string("agent"), .string("auto"), .string("sender"):
                return "written".databaseValue
            default: return nil
            }
        }
        guard !column.isKey else { return nil }
        // What the app did would be told as an agent's otherwise.
        if table == "clients", column.name == "kind",
            try Bool.fetchOne(
                db,
                sql: "SELECT value = ? FROM settings WHERE key = 'app.client_id'",
                arguments: [row["id"] as DatabaseValue]) == true
        {
            return "app".databaseValue
        }
        if table == "item_descriptions" {
            // It is nothing without them, and none would say that the person wants none there.
            if column.name == "words" { return nil }
            // The person's own are written by the app alone.
            if column.name == "made_by",
                case .string("own") = (row["layer"] as DatabaseValue).storage
            {
                return try DatabaseValue.fetchOne(
                    db, sql: "SELECT value FROM settings WHERE key = 'app.client_id'")
            }
        }
        let other: DatabaseValue? =
            if let known = standIn(for: column.name, in: table, row, values, now) {
                known
            } else if !column.isNeeded {
                .null
            } else if let fallback = column.fallback {
                try DatabaseValue.fetchOne(db, sql: "SELECT \(fallback)")
            } else { nil }
        return other.flatMap { column.holds($0) ? $0 : nil }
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
        // Whoever gave the tag, it is theirs now, and nobody takes it away as a suggestion.
        case "origin" where table == "item_tags": return "user".databaseValue
        // That there is a date is what the person decided, and with none it would be on the wall again.
        // Where there was none, a fault leaves bytes; where there was a date, a text.
        case "hidden_at":
            let lost: DatabaseValue = row[column]
            if case .blob = lost.storage { return DatabaseValue.null }
            return now.millis.databaseValue
        // Whose a description is, the layer it lies in says too.
        case "origin" where table == "item_descriptions":
            return (text("layer") == "own" ? "user" : "agent").databaseValue
        // The least that is trusted. Whoever it is says so again as they connect.
        case "kind" where table == "clients": return "agent".databaseValue
        default: return nil
        }
    }

    /// Has Squurl read again what it had read of some items.
    private static func makeAgain(_ db: Database, whatWasReadOf items: Set<String>) throws {
        let queues = [
            // The colors come with the small pictures, which are looked at again and mostly there.
            (
                "ingest_state",
                """
                UPDATE items SET ingest_state = 'pending'
                WHERE id = ? AND ingest_state = 'ready' AND original_path IS NOT NULL
                """
            ),
            ("item_analysis", "DELETE FROM item_analysis WHERE item_id = ?"),
            ("page_text", "DELETE FROM page_text WHERE item_id = ?"),
            ("item_pages", "DELETE FROM item_pages WHERE item_id = ?"),
        ]
        let hasState = try db.columns(in: "items").contains { $0.name == "ingest_state" }
        for (needed, sql) in queues {
            guard try needed == "ingest_state" ? hasState : db.tableExists(needed) else { continue }
            for item in items { try db.execute(sql: sql, arguments: [item]) }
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
