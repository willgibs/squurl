import Foundation
import GRDB
import SquurlModels

/// A SQLite value that can be stored as JSON inside the activity log.
enum SQLValue: Codable, Hashable, Sendable {
    case null
    case int(Int64)
    case real(Double)
    case text(String)
    case blob(Data)

    init(_ value: DatabaseValue) {
        switch value.storage {
        case .null: self = .null
        case .int64(let int): self = .int(int)
        case .double(let double): self = .real(double)
        case .string(let string): self = .text(string)
        case .blob(let data): self = .blob(data)
        }
    }

    var databaseValue: DatabaseValue {
        switch self {
        case .null: .null
        case .int(let int): int.databaseValue
        case .real(let double): double.databaseValue
        case .text(let string): string.databaseValue
        case .blob(let data): data.databaseValue
        }
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let int = try? container.decode(Int64.self) {
            self = .int(int)
        } else if let double = try? container.decode(Double.self) {
            self = .real(double)
        } else if let wrapped = try? container.decode([String: String].self),
            let base64 = wrapped["blob"], let data = Data(base64Encoded: base64)
        {
            self = .blob(data)
        } else {
            self = .text(try container.decode(String.self))
        }
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .int(let int): try container.encode(int)
        // Doubles that happen to be whole would decode as ints; SQLite compares 2 == 2.0, so fine.
        case .real(let double): try container.encode(double)
        case .text(let string): try container.encode(string)
        case .blob(let data): try container.encode(["blob": data.base64EncodedString()])
        }
    }
}

typealias SQLRow = [String: SQLValue]

/// A row-level change. Every mutation is recorded as a list of these, and its inverse is the
/// list that puts the rows back. Undo replays an inverse through the same path as any write,
/// so undo itself writes change-feed rows and an activity (which makes it redoable).
enum RowOp: Codable, Hashable, Sendable {
    /// Insert a full row. Expects no row with the same key.
    case insert(table: String, row: SQLRow)
    /// Set columns on a row. `expect` holds the values the row must still have for an undo to
    /// apply cleanly (the values written by the operation being undone).
    case update(table: String, key: SQLRow, set: SQLRow, expect: SQLRow)
    /// Delete a row. Expects it to exist.
    case delete(table: String, key: SQLRow)
}

/// The facade's single write path. Every helper writes the change-feed row, stamps `rev` and
/// records the inverse, so callers cannot forget any of the three.
struct WriteTx {
    let db: Database
    let activityID: ActivityID
    let client: ClientID
    let now: Int64
    /// When true (during undo), expectations are checked before each operation.
    var checkExpectations = false
    /// During an undo that is not forced: the undone activity's client and batch. A delete
    /// refuses to cascade into rows another client wrote outside that batch.
    var undoGuard: (client: String, batch: String)?
    private(set) var forward: [RowOp] = []
    private(set) var inverse: [RowOp] = []
    private(set) var lastSeq: Int64 = 0
    /// The activity's sentence (`ActivitySentence`), set by the body that makes the change.
    var summary: String?

    init(db: Database, activityID: ActivityID, client: ClientID, now: Int64) {
        self.db = db
        self.activityID = activityID
        self.client = client
        self.now = now
    }

    var isEmpty: Bool { forward.isEmpty }

    // MARK: Change feed

    private func entityID(_ table: String, key: SQLRow) throws -> String {
        try Schema.keyColumns(table).map { column -> String in
            switch key[column] ?? .null {
            case .text(let text): text
            case .int(let int): String(int)
            case .real(let real): String(real)
            case .null, .blob: ""
            }
        }.joined(separator: "/")
    }

    /// Refuses (during a guarded undo) to cascade into a row whose last write came from another
    /// client outside the undone batch.
    private func checkDependent(_ table: String, _ row: SQLRow) throws {
        guard let undoGuard, case .int(let rev) = row["rev"] ?? .null, rev > 0 else { return }
        guard
            let writer = try Row.fetchOne(
                db,
                sql: """
                    SELECT c.client_id, a.batch_id FROM changes c
                    LEFT JOIN activity a ON a.id = c.activity_id
                    WHERE c.seq = ?
                    """, arguments: [rev])
        else { return }
        let client: String = writer["client_id"]
        let batch: String? = writer["batch_id"]
        if client != undoGuard.client, batch != undoGuard.batch {
            let id = try entityID(table, key: try key(of: table, row: row))
            throw StoreError.undoDependsOnLater("\(table) \(id) was added later by another client")
        }
    }

    private mutating func recordChange(table: String, key: SQLRow, op: String) throws -> Int64 {
        let entityID = try entityID(table, key: key)
        try db.execute(
            sql: """
                INSERT INTO changes (entity, entity_id, op, client_id, activity_id, at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
            arguments: [table, entityID, op, client.rawValue, activityID.rawValue, now])
        lastSeq = db.lastInsertedRowID
        return lastSeq
    }

    // MARK: Row helpers

    private func whereClause(_ key: SQLRow) -> (String, StatementArguments) {
        let columns = key.keys.sorted()
        let sql = columns.map { "\($0.quotedDatabaseIdentifier) = ?" }.joined(separator: " AND ")
        return (sql, StatementArguments(columns.map { key[$0]!.databaseValue }))
    }

    func fetchRow(_ table: String, key: SQLRow) throws -> SQLRow? {
        let (clause, arguments) = whereClause(key)
        guard
            let row = try Row.fetchOne(
                db, sql: "SELECT * FROM \(table.quotedDatabaseIdentifier) WHERE \(clause)",
                arguments: arguments)
        else { return nil }
        var result = SQLRow()
        for (column, value) in row { result[column] = SQLValue(value) }
        return result
    }

    private func key(of table: String, row: SQLRow) throws -> SQLRow {
        var key = SQLRow()
        for column in try Schema.keyColumns(table) { key[column] = row[column] ?? .null }
        return key
    }

    /// Inserts a row, stamping `rev`.
    mutating func insert(_ table: String, _ values: SQLRow) throws {
        let key = try key(of: table, row: values)
        if checkExpectations, try fetchRow(table, key: key) != nil {
            throw StoreError.undoConflict("\(table) row already exists")
        }
        var row = values
        row["rev"] = .int(try recordChange(table: table, key: key, op: "upsert"))
        let columns = row.keys.sorted()
        let names = columns.map(\.quotedDatabaseIdentifier).joined(separator: ", ")
        let marks = Array(repeating: "?", count: columns.count).joined(separator: ", ")
        do {
            try db.execute(
                sql: "INSERT INTO \(table.quotedDatabaseIdentifier) (\(names)) VALUES (\(marks))",
                arguments: StatementArguments(columns.map { row[$0]!.databaseValue }))
        } catch let error as DatabaseError
            where checkExpectations && error.extendedResultCode == .SQLITE_CONSTRAINT_UNIQUE
        {
            // A newer row took a unique value (such as the same file added again).
            throw StoreError.undoConflict("\(table) row clashes with a newer row")
        }
        forward.append(.insert(table: table, row: values))
        inverse.append(.delete(table: table, key: key))
    }

    /// Sets columns on an existing row, stamping `rev`. Does nothing when nothing changes.
    mutating func update(_ table: String, key: SQLRow, set values: SQLRow, expect: SQLRow = [:])
        throws
    {
        guard let before = try fetchRow(table, key: key) else {
            throw checkExpectations
                ? StoreError.undoConflict("\(table) row is gone") : StoreError.notFound(table)
        }
        if checkExpectations {
            for (column, value) in expect where !Self.same(before[column] ?? .null, value) {
                throw StoreError.undoConflict("\(table).\(column) changed since")
            }
        }
        let changed = values.filter { !Self.same(before[$0.key] ?? .null, $0.value) }
        guard !changed.isEmpty else { return }
        var row = changed
        row["rev"] = .int(try recordChange(table: table, key: key, op: "upsert"))
        let columns = row.keys.sorted()
        let assignments = columns.map { "\($0.quotedDatabaseIdentifier) = ?" }
            .joined(separator: ", ")
        let (clause, keyArguments) = whereClause(key)
        var arguments = StatementArguments(columns.map { row[$0]!.databaseValue })
        arguments += keyArguments
        try db.execute(
            sql: "UPDATE \(table.quotedDatabaseIdentifier) SET \(assignments) WHERE \(clause)",
            arguments: arguments)
        var previous = SQLRow()
        for column in changed.keys { previous[column] = before[column] ?? .null }
        // Bookkeeping columns change with every edit, so they never block an undo.
        let volatile: Set<String> = ["updated_at", "last_seen_at", "last_viewed_at"]
        forward.append(
            .update(
                table: table, key: key, set: changed,
                expect: previous.filter { !volatile.contains($0.key) }))
        inverse.append(
            .update(
                table: table, key: key, set: previous,
                expect: changed.filter { !volatile.contains($0.key) }))
    }

    /// Deletes a row and, first, the rows that depend on it, so every removed row has an inverse.
    mutating func delete(_ table: String, key: SQLRow) throws {
        guard let before = try fetchRow(table, key: key) else {
            // Ingest may have replaced its own rows (a regenerate rewrites the palette), so
            // one of those being gone is not a conflict.
            if checkExpectations, !LibraryStore.ingestOwnedTables.contains(table) {
                throw StoreError.undoConflict("\(table) row is gone")
            }
            return
        }
        for (childTable, column, parentColumn) in Schema.nullified(by: table) {
            guard let parentValue = before[parentColumn] else { continue }
            let children = try Row.fetchAll(
                db,
                sql: "SELECT * FROM \(childTable.quotedDatabaseIdentifier) WHERE \(column) = ?",
                arguments: [parentValue.databaseValue])
            for child in children {
                var childRow = SQLRow()
                for (name, value) in child { childRow[name] = SQLValue(value) }
                try checkDependent(childTable, childRow)
                try update(
                    childTable, key: try self.key(of: childTable, row: childRow),
                    set: [column: .null])
            }
        }
        for (childTable, column, parentColumn) in Schema.dependents(of: table) {
            guard let parentValue = before[parentColumn] else { continue }
            let children = try Row.fetchAll(
                db,
                sql: "SELECT * FROM \(childTable.quotedDatabaseIdentifier) WHERE \(column) = ?",
                arguments: [parentValue.databaseValue])
            for child in children {
                var childRow = SQLRow()
                for (name, value) in child { childRow[name] = SQLValue(value) }
                try checkDependent(childTable, childRow)
                try delete(childTable, key: try self.key(of: childTable, row: childRow))
            }
        }
        // External references point at rows by entity and id, with no foreign key.
        if table != "external_refs" {
            let references = try Row.fetchAll(
                db, sql: "SELECT * FROM external_refs WHERE entity = ? AND entity_id = ?",
                arguments: [table, try entityID(table, key: key)])
            for reference in references {
                var referenceRow = SQLRow()
                for (name, value) in reference { referenceRow[name] = SQLValue(value) }
                try checkDependent("external_refs", referenceRow)
                try delete(
                    "external_refs", key: try self.key(of: "external_refs", row: referenceRow))
            }
        }
        _ = try recordChange(table: table, key: key, op: "delete")
        let (clause, arguments) = whereClause(key)
        try db.execute(
            sql: "DELETE FROM \(table.quotedDatabaseIdentifier) WHERE \(clause)",
            arguments: arguments)
        var restorable = before
        restorable["rev"] = nil
        // `rid` is a rowid alias that SQLite may hand to a later insert; a restored row takes a
        // fresh one (the full-text triggers follow it).
        restorable["rid"] = nil
        forward.append(.delete(table: table, key: key))
        inverse.append(.insert(table: table, row: restorable))
    }

    /// Applies one recorded operation (used by undo).
    mutating func apply(_ op: RowOp) throws {
        switch op {
        case .insert(let table, let row): try insert(table, row)
        case .update(let table, let key, let values, let expect):
            try update(table, key: key, set: values, expect: expect)
        case .delete(let table, let key): try delete(table, key: key)
        }
    }

    private static func same(_ lhs: SQLValue, _ rhs: SQLValue) -> Bool {
        switch (lhs, rhs) {
        case (.int(let int), .real(let real)), (.real(let real), .int(let int)):
            Double(int) == real
        default: lhs == rhs
        }
    }
}
