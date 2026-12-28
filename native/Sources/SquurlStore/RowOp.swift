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
        // Each guess that is wrong builds an error, and a journal can hold tens of thousands of
        // values: every number reads as a double, and nearly everything else is text.
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let double = try? container.decode(Double.self) {
            if let int = Int64(exactly: double), abs(double) < 9_007_199_254_740_992 {
                self = .int(int)
            } else if let int = try? container.decode(Int64.self) {
                self = .int(int)
            } else {
                self = .real(double)
            }
        } else if let text = try? container.decode(String.self) {
            self = .text(text)
        } else {
            let wrapped = try container.decode([String: String].self)
            guard let data = wrapped["blob"].flatMap({ Data(base64Encoded: $0) }) else {
                throw DecodingError.dataCorruptedError(
                    in: container, debugDescription: "not a SQLite value")
            }
            self = .blob(data)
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
    /// Point a row at something again, whose removal had cleared the reference (`Schema.links`).
    /// Only ever in an inverse. Passed over when the row has gone since, or points at something
    /// else: what others did meanwhile is no reason to refuse bringing the thing itself back. It has
    /// no inverse of its own, since removing the thing again clears every reference there is.
    case link(table: String, key: SQLRow, column: String, to: SQLValue)
    /// Many `update`s in a row of the same columns of `board_nodes`, only as a journal stores them
    /// (`packed`, `unpacked`): each is a thing's id, the values to set and, in an inverse, the
    /// values to expect, all in the order of `columns`.
    case updates(columns: [String], things: [[SQLValue]])
}

extension [RowOp] {
    /// The operations as a journal stores them. A gesture on a large board moves thousands of
    /// things at once, every activity is kept for thirty days and each copy of the library holds
    /// them all, so runs of moves are stored in two fifths of the room they would take as they are.
    /// What `forward` expected is not stored: only an inverse is ever applied.
    func packed(expecting: Bool) -> [RowOp] {
        var out: [RowOp] = []
        var columns: [String] = []
        var things: [[SQLValue]] = []
        func flush() {
            if !things.isEmpty { out.append(.updates(columns: columns, things: things)) }
            things = []
        }
        for op in self {
            guard case .update("board_nodes", let key, let set, let expect) = op,
                let id = key["id"], key.count == 1, Set(expect.keys) == Set(set.keys)
            else {
                flush()
                out.append(op)
                continue
            }
            let names = set.keys.sorted()
            if names != columns { flush() }
            columns = names
            things.append(
                [id] + names.map { set[$0] ?? .null }
                    + (expecting ? names.map { expect[$0] ?? .null } : []))
        }
        flush()
        return out
    }

    /// The operations a journal stores, one by one again and in the same order.
    func unpacked() -> [RowOp] {
        flatMap { op -> [RowOp] in
            guard case .updates(let columns, let things) = op else { return [op] }
            return things.compactMap { thing in
                guard let id = thing.first, thing.count > columns.count else { return nil }
                let set = SQLRow(uniqueKeysWithValues: zip(columns, thing.dropFirst()))
                let expect = SQLRow(
                    uniqueKeysWithValues: zip(columns, thing.dropFirst(1 + columns.count)))
                return .update(table: "board_nodes", key: ["id": id], set: set, expect: expect)
            }
        }
    }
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
    /// The columns of the tables an undo wrote to so far.
    private var typed: [String: [TypedColumn]] = [:]
    /// During an undo that is not forced: the undone activity's client and batch. A delete
    /// refuses to cascade into rows another client wrote outside that batch.
    var undoGuard: (client: String, batch: String)?
    private(set) var forward: [RowOp] = []
    private(set) var inverse: [RowOp] = []
    private(set) var lastSeq: Int64 = 0
    /// What this did to each board, for the board's own bookkeeping (`settleBoards`), the
    /// activity's `touched` and the `board.changed` events.
    private(set) var boards = BoardTracks()
    /// What became of each of those boards, read once the write was recorded.
    var boardChanges: [BoardChange] = []
    /// The command answers with everything it changed on a board, however much that is.
    var answersWithBoards = false
    /// The activity's sentence (`ActivitySentence`), set by the body that makes the change.
    var summary: String?
    /// The last position in each collection something was filed into (`LibraryStore.collect`).
    var lastPositions: [CollectionID: Double] = [:]
    /// During an undo: tells a date an undo wrote in the Trash from one of something trashed anew.
    var trashDates = TrashDates()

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
                db.cachedStatement(
                    sql: """
                        SELECT c.client_id, a.batch_id FROM changes c
                        LEFT JOIN activity a ON a.id = c.activity_id
                        WHERE c.seq = ?
                        """), arguments: [rev])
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
        try db.cachedStatement(
            sql: """
                INSERT INTO changes (entity, entity_id, op, client_id, activity_id, at)
                VALUES (?, ?, ?, ?, ?, ?)
                """
        ).execute(arguments: [table, entityID, op, client.rawValue, activityID.rawValue, now])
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
        return try fetchRows(
            "SELECT * FROM \(table.quotedDatabaseIdentifier) WHERE \(clause)", arguments
        ).first
    }

    /// Whole rows, through a statement the connection keeps: one command can write thousands.
    private func fetchRows(_ sql: String, _ arguments: StatementArguments) throws -> [SQLRow] {
        try Row.fetchAll(db.cachedStatement(sql: sql), arguments: arguments).map { row in
            var result = SQLRow(minimumCapacity: row.count)
            for (column, value) in row { result[column] = SQLValue(value) }
            return result
        }
    }

    private func children(of value: SQLValue, in table: String, by column: String) throws
        -> [SQLRow]
    {
        // What a frame holds goes before the frame, so that nothing has to be let out of it first.
        let order = table == "board_nodes" ? " ORDER BY parent_id IS NULL, z, id" : ""
        return try fetchRows(
            "SELECT * FROM \(table.quotedDatabaseIdentifier) WHERE \(column) = ?\(order)",
            [value.databaseValue])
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
        let values =
            checkExpectations
            ? renewed(try withoutGoneFrame(table, values, in: values), in: [:]) : values
        if table == "board_nodes" {
            try noteThing(
                key, on: values["board_id"], existed: false, edited: true,
                grown: BoardGrowth(things: 1, words: BoardThing.words(in: values)))
        }
        if table == "collections", (values["hidden_at"] ?? .null) != .null {
            try OutOfSight.endCursorsOfAgents(db)
        }
        var row = values
        row["rev"] = .int(try recordChange(table: table, key: key, op: "upsert"))
        let columns = row.keys.sorted()
        let names = columns.map(\.quotedDatabaseIdentifier).joined(separator: ", ")
        let marks = Array(repeating: "?", count: columns.count).joined(separator: ", ")
        do {
            try db.cachedStatement(
                sql: "INSERT INTO \(table.quotedDatabaseIdentifier) (\(names)) VALUES (\(marks))"
            ).execute(arguments: StatementArguments(columns.map { row[$0]!.databaseValue }))
        } catch let error as DatabaseError where checkExpectations {
            throw Self.undoRefusal(table, error)
        }
        if table == "boards" {
            // Bringing a board back is a change a client made to it; making one is its first.
            boards.note(try entityID(table, key: key), previousRev: 0) {
                $0.edited = $0.edited || checkExpectations
                $0.rev = lastSeq
            }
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
        var values = values
        if checkExpectations {
            for (column, value) in expect where !Self.same(before[column] ?? .null, value) {
                if try Self.wasCleared(db, table, column, of: before, from: value) { continue }
                if try trashDates.onlyRenewed(db, table, column, of: before, from: value) {
                    continue
                }
                throw StoreError.undoConflict("\(table).\(column) changed since")
            }
            values = renewed(try withoutGoneFrame(table, values, in: before), in: before)
        }
        let changed = values.filter { !Self.same(before[$0.key] ?? .null, $0.value) }
        guard !changed.isEmpty else { return }
        if table == "collections", changed["hidden_at"] != nil {
            try OutOfSight.endCursorsOfAgents(db)
        }
        if table == "board_nodes" {
            var words = 0
            if let data = changed["data"] {
                words = BoardThing.words(in: ["kind": before["kind"] ?? .null, "data": data])
                words -= BoardThing.words(in: before)
            }
            try noteThing(
                key, on: before["board_id"], existed: true, edited: true,
                grown: BoardGrowth(words: words))
        }
        var row = changed
        row["rev"] = .int(try recordChange(table: table, key: key, op: "upsert"))
        // When a thing was last changed is stamped with `rev`, and kept out of the journal as it is.
        if table == "board_nodes" { row["updated_at"] = .int(now) }
        if table == "boards" {
            boards.note(try entityID(table, key: key), previousRev: Self.int(before["rev"])) {
                $0.edited = $0.edited || changed["name"] != nil
                $0.rev = lastSeq
            }
        }
        let columns = row.keys.sorted()
        let assignments = columns.map { "\($0.quotedDatabaseIdentifier) = ?" }
            .joined(separator: ", ")
        let (clause, keyArguments) = whereClause(key)
        var arguments = StatementArguments(columns.map { row[$0]!.databaseValue })
        arguments += keyArguments
        do {
            try db.cachedStatement(
                sql: "UPDATE \(table.quotedDatabaseIdentifier) SET \(assignments) WHERE \(clause)"
            ).execute(arguments: arguments)
        } catch let error as DatabaseError where checkExpectations {
            throw Self.undoRefusal(table, error)
        }
        if table == "items", let picture = changed["original_path"] {
            try pictureChanged(
                before["id"] ?? .null, from: before["original_path"] ?? .null, to: picture,
                set: values)
        }
        var previous = SQLRow()
        for column in changed.keys { previous[column] = before[column] ?? .null }
        // Bookkeeping columns change with every edit, so they never block an undo; nor do those
        // ingest writes, which are facts of the file a row names.
        var volatile: Set<String> = ["updated_at", "last_seen_at", "last_viewed_at"]
        if table == "items" { volatile.formUnion(LibraryStore.ingestOwnedItemColumns) }
        forward.append(
            .update(
                table: table, key: key, set: changed,
                expect: previous.filter { !volatile.contains($0.key) }))
        inverse.append(
            .update(
                table: table, key: key, set: previous,
                expect: changed.filter { !volatile.contains($0.key) }))
    }

    /// Why an undo cannot put a row of `table` back as it was, when the database says so.
    private static func undoRefusal(_ table: String, _ error: DatabaseError) -> any Error {
        switch error.extendedResultCode {
        // A newer row took a unique value.
        case .SQLITE_CONSTRAINT_UNIQUE:
            switch table {
            case "tags": StoreError.undoConflict("another tag has that name now")
            case "items": StoreError.undoConflict("the same thing was added again")
            default: StoreError.undoConflict("\(table) row clashes with a newer row")
            }
        // What the row belongs to has gone since (its item's add was undone, its board too).
        case .SQLITE_CONSTRAINT_FOREIGNKEY:
            StoreError.undoConflict("\(table) row names something that is gone")
        default: error
        }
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
        if case .text(let id)? = key["id"], try OutOfSight.noteDeletion(db, of: table, id),
            table == "collections"
        {
            // What it held comes into sight.
            try OutOfSight.endCursorsOfAgents(db)
        }
        for (childTable, column, parentColumn) in Schema.nullified(by: table) {
            guard let parentValue = before[parentColumn] else { continue }
            for child in try children(of: parentValue, in: childTable, by: column) {
                try checkDependent(childTable, child)
                try update(
                    childTable, key: try self.key(of: childTable, row: child),
                    set: [column: .null])
            }
        }
        for (childTable, column) in Schema.links(to: table) {
            guard let id = before["id"] else { continue }
            for child in try children(of: id, in: childTable, by: column) {
                // An item someone else put on a board leaves a hole there; what is let out of a
                // frame loses nothing.
                if table == "items" { try checkDependent(childTable, child) }
                try setLink(childTable, child, column, to: .null)
                inverse.append(
                    .link(
                        table: childTable, key: try self.key(of: childTable, row: child),
                        column: column, to: id))
            }
        }
        for (childTable, column, parentColumn) in Schema.dependents(of: table) {
            guard let parentValue = before[parentColumn] else { continue }
            for child in try children(of: parentValue, in: childTable, by: column) {
                try checkDependent(childTable, child)
                try delete(childTable, key: try self.key(of: childTable, row: child))
            }
        }
        // External references point at rows by entity and id, with no foreign key.
        if table != "external_refs" {
            let references = try fetchRows(
                "SELECT * FROM external_refs WHERE entity = ? AND entity_id = ?",
                [table, try entityID(table, key: key)])
            for reference in references {
                try checkDependent("external_refs", reference)
                try delete("external_refs", key: try self.key(of: "external_refs", row: reference))
            }
        }
        if table == "board_nodes" {
            try noteThing(
                key, on: before["board_id"], existed: true, edited: true,
                grown: BoardGrowth(things: -1, words: -BoardThing.words(in: before)))
        }
        _ = try recordChange(table: table, key: key, op: "delete")
        if table == "boards" {
            boards.note(try entityID(table, key: key), previousRev: Self.int(before["rev"])) {
                $0.isGone = true
                $0.rev = lastSeq
            }
        }
        let (clause, arguments) = whereClause(key)
        try db.cachedStatement(
            sql: "DELETE FROM \(table.quotedDatabaseIdentifier) WHERE \(clause)"
        ).execute(arguments: arguments)
        // A column that is NULL and has no default comes back so without being named, and a board
        // can lose thousands of things at once.
        var restorable = table == "board_nodes" ? before.filter { $0.value != .null } : before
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
        case .insert(let table, let row):
            try checkTaken(row, by: table)
            try insert(table, row)
        case .update(let table, let key, let values, let expect):
            try checkTaken(values, by: table)
            try update(table, key: key, set: values, expect: expect)
        case .delete(let table, let key): try delete(table, key: key)
        case .link(let table, let key, let column, let target):
            guard Schema.isLink(table, column), let row = try fetchRow(table, key: key),
                (row[column] ?? .null) == .null,
                try Self.exists(db, table, column, target, in: row)
            else { return }
            try setLink(table, row, column, to: target)
        case .updates: for one in [op].unpacked().reversed() { try apply(one) }
        }
    }

    /// Refuses what a column does not hold. A journal can name such a value: one that a fault left in
    /// the library, and that was mended since (LibraryStore+Values.swift).
    private mutating func checkTaken(_ values: SQLRow, by table: String) throws {
        if typed[table] == nil { typed[table] = try db.columns(in: table).map { TypedColumn($0) } }
        for column in typed[table] ?? [] {
            guard let value = values[column.name], !column.takes(value) else { continue }
            throw StoreError.undoConflict("a value in \(table) could not be read any more")
        }
    }

    // MARK: Links (`Schema.links`)

    /// Clears a reference or puts it back. The row's `rev` stays: this is nobody's edit of it.
    private mutating func setLink(
        _ table: String, _ row: SQLRow, _ column: String, to value: SQLValue
    ) throws {
        let key = try key(of: table, row: row)
        try noteThing(key, on: row["board_id"], existed: true, edited: false)
        _ = try recordChange(table: table, key: key, op: "upsert")
        let (clause, keyArguments) = whereClause(key)
        try db.cachedStatement(
            sql: """
                UPDATE \(table.quotedDatabaseIdentifier)
                SET \(column.quotedDatabaseIdentifier) = ? WHERE \(clause)
                """
        ).execute(arguments: [value.databaseValue] + keyArguments)
        forward.append(
            .update(
                table: table, key: key, set: [column: value],
                expect: [column: row[column] ?? .null]))
    }

    /// Whether what a link names is there: an item, or a frame on the row's own board.
    private static func exists(
        _ db: Database, _ table: String, _ column: String, _ target: SQLValue, in row: SQLRow
    ) throws -> Bool {
        if column == "item_id" {
            return try Bool.fetchOne(
                db.cachedStatement(sql: "SELECT EXISTS (SELECT 1 FROM items WHERE id = ?)"),
                arguments: [target.databaseValue]) ?? false
        }
        let frame = """
            SELECT EXISTS (
                SELECT 1 FROM board_nodes WHERE id = ? AND board_id = ? AND kind = 'frame')
            """
        return try Bool.fetchOne(
            db.cachedStatement(sql: frame),
            arguments: [target.databaseValue, (row["board_id"] ?? .null).databaseValue]) ?? false
    }

    /// Whether `row` no longer has `value` in `column` only because what it named went. No command
    /// empties a place, so an empty one always was; a thing can also be taken out of a frame, and
    /// then the frame is still there.
    static func wasCleared(
        _ db: Database, _ table: String, _ column: String, of row: SQLRow, from value: SQLValue
    ) throws -> Bool {
        guard table == "board_nodes", value != .null, (row[column] ?? .null) == .null else {
            return false
        }
        switch column {
        case "item_id": return true
        case "parent_id": return try !exists(db, table, column, value, in: row)
        default: return false
        }
    }

    /// `values` without a frame that has gone since: an undo that would put a thing back into it
    /// leaves the thing on the board itself, where the frame's removal would have left it.
    private func withoutGoneFrame(_ table: String, _ values: SQLRow, in row: SQLRow) throws
        -> SQLRow
    {
        guard table == "board_nodes", let frame = values["parent_id"], frame != .null,
            try !Self.exists(db, table, "parent_id", frame, in: row)
        else { return values }
        var values = values
        values["parent_id"] = .null
        return values
    }

    /// `values` as an undo writes them: what it puts back in the Trash starts its thirty days there
    /// again. With the date it had before, a restore undone late would be followed within a day by
    /// the item's deletion forever.
    private func renewed(_ values: SQLRow, in row: SQLRow) -> SQLRow {
        guard (values["trashed_at"] ?? .null) != .null, (row["trashed_at"] ?? .null) == .null
        else { return values }
        var values = values
        values["trashed_at"] = .int(now)
        return values
    }

    // MARK: Boards

    private mutating func noteThing(
        _ key: SQLRow, on board: SQLValue?, existed: Bool, edited: Bool,
        grown: BoardGrowth = BoardGrowth()
    ) throws {
        guard case .text(let board)? = board, case .text(let id)? = key["id"] else { return }
        if boards[board] == nil {
            let rev = try Int64.fetchOne(
                db.cachedStatement(sql: "SELECT rev FROM boards WHERE id = ?"), arguments: [board])
            boards.note(board, previousRev: rev ?? 0) { _ in }
        }
        boards.note(board, previousRev: 0) { track in
            track.edited = track.edited || edited
            track.grown += grown
            track.touch(id, existed: existed)
        }
    }

    /// Says a thing on a board is about to change, so that a command's answer lists things in the
    /// order the command named them, whatever order their rows are written in.
    mutating func expectThing(_ id: String, on board: String, existed: Bool) throws {
        try noteThing(["id": .text(id)], on: .text(board), existed: existed, edited: false)
    }

    /// Marks every board something changed on: its `rev` rises, and its `updated_at` moves when a
    /// client changed its name or anything on it (not when the core emptied a place, nor for the
    /// trash). Once per board, after everything else. It is in the change feed and never in the
    /// journal, so a board's bookkeeping cannot stand in the way of an undo, and the undo does its
    /// own.
    mutating func settleBoards() throws {
        for track in boards.all where !track.isGone && (track.edited || !track.things.isEmpty) {
            let seq = try recordChange(table: "boards", key: ["id": .text(track.id)], op: "upsert")
            try db.cachedStatement(
                sql: "UPDATE boards SET rev = ?, updated_at = coalesce(?, updated_at) WHERE id = ?"
            ).execute(arguments: [seq, track.edited ? now : nil, track.id])
            boards.note(track.id, previousRev: 0) { $0.rev = seq }
        }
    }

    private static func int(_ value: SQLValue?) -> Int64 {
        if case .int(let int)? = value { int } else { 0 }
    }

    static func same(_ lhs: SQLValue, _ rhs: SQLValue) -> Bool {
        switch (lhs, rhs) {
        case (.int(let int), .real(let real)), (.real(let real), .int(let int)):
            Double(int) == real
        default: lhs == rhs
        }
    }
}

/// How many things, and how many characters in its texts, a board has more than it had; below
/// zero, fewer.
struct BoardGrowth {
    var things = 0
    var words = 0

    static func += (lhs: inout BoardGrowth, rhs: BoardGrowth) {
        lhs.things += rhs.things
        lhs.words += rhs.words
    }
}

/// What one write did to each board it touched, in the order it touched them.
struct BoardTracks {
    struct Track {
        let id: String
        /// The board's `rev` before; 0 for a board this made.
        let previousRev: Int64
        /// The board's `rev` after, once settled; for a board that went, the feed's position then.
        var rev: Int64 = 0
        /// A client changed its name or something on it.
        var edited = false
        var isGone = false
        /// How much more is on the board than before.
        var grown = BoardGrowth()
        /// The things touched, each once, the first touched first.
        private(set) var things: [String] = []
        /// Those of them that were there before.
        private(set) var existed: Set<String> = []
        private var seen: Set<String> = []

        init(id: String, previousRev: Int64) {
            self.id = id
            self.previousRev = previousRev
        }

        mutating func touch(_ thing: String, existed before: Bool) {
            guard seen.insert(thing).inserted else { return }
            things.append(thing)
            if before { existed.insert(thing) }
        }
    }

    private(set) var all: [Track] = []
    private var index: [String: Int] = [:]

    var ids: [String] { all.map(\.id) }
    subscript(id: String) -> Track? { index[id].map { all[$0] } }

    /// Changes a board's track, made with `previousRev` when there is none yet.
    mutating func note(_ id: String, previousRev: Int64, _ change: (inout Track) -> Void) {
        let at: Int
        if let known = index[id] {
            at = known
        } else {
            at = all.count
            index[id] = at
            all.append(Track(id: id, previousRev: previousRev))
        }
        change(&all[at])
    }
}
