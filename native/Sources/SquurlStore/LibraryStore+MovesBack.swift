import Foundation
import GRDB
import SquurlModels

// Taking back what a move brought in (packages/api README, "Bringing in folders"). A small move is
// undone as any batch is, in one piece. A large one would hold every other write for seconds, so it
// is looked through first, while others may write, and then goes back an activity at a time, each in a
// transaction of its own that also says in the move's note how far it is. An end in the middle leaves
// a library that is whole, and a note by which the rest goes at the next start.

/// A batch that is to be taken back in parts, as the look through it found it.
public struct MoveLook: Sendable {
    /// The activities that brought files in, in the order they are undone.
    public var parts: [ActivityID]
    /// What else is in the batch: undone before them, in one piece.
    var others: [ActivityID]
    /// The items they brought.
    public var items: Int
}

/// What one activity of a move made, and what others hung on it since: a tag, a detail or a place on
/// a board given to an item, an item or a collection put into a collection. A collection file also changes
/// what is there: it takes an item out of the Trash, and gives a collection it made its cover (`changed`). Its columns are compared as those
/// of every undo are (`checkUnchanged`), which says nothing of rows beside it: the undo of an add takes
/// what its own client hung on it along, since a redo brings that back. A move cannot always be done
/// again.
struct MovedThings {
    private let batch: String
    private let client: String
    private let force: Bool
    /// The rows of `collection_items` it wrote, as the change feed names them.
    private let filings: Set<String>
    private let inserted: [LibraryStore.InsertedRow]

    /// `row` holds the activity's `client_id` and `batch_id`.
    init(_ row: Row, _ inserted: [LibraryStore.InsertedRow], force: Bool) {
        batch = row["batch_id"]
        client = row["client_id"]
        self.force = force
        self.inserted = inserted
        filings = Set(
            inserted.compactMap { row in
                Self.filing(row).map { "\($0.collection)/\($0.item)" }
            })
    }

    static func filing(_ row: LibraryStore.InsertedRow) -> (collection: String, item: String)? {
        guard row.table == "collection_items",
            case .text(let collection)? = row.key["collection_id"],
            case .text(let item)? = row.key["item_id"]
        else { return nil }
        return (collection, item)
    }

    /// The tables whose rows are part of an item.
    private static let hangingTables: Set = [
        "collection_items", "item_tags", "item_details", "item_descriptions",
    ]

    /// The item a row files or tags.
    private static func item(of row: LibraryStore.InsertedRow) -> String? {
        guard hangingTables.contains(row.table),
            case .text(let item)? = row.key["item_id"]
        else { return nil }
        return item
    }

    /// The item or the collection to name, or to leave, when a row was changed since.
    static func thing(of row: LibraryStore.InsertedRow) -> String? { item(of: row) ?? id(row) }

    /// All but the tags it made. Those stay when they are in use (`isTagInUse`), and so never keep a
    /// move from being undone.
    static func held(_ rows: [LibraryStore.InsertedRow]) -> [LibraryStore.InsertedRow] {
        rows.filter { $0.table != "tags" }
    }

    /// Whether `op` would take away a tag of the move's that is a word of the library's by now: something
    /// else has it, or somebody renamed or colored it. What the move tagged has lost it before.
    static func isTagInUse(
        _ db: Database, _ op: RowOp, _ inserted: [LibraryStore.InsertedRow]
    ) throws -> Bool {
        guard case .delete("tags", let key) = op, case .text(let id)? = key["id"] else {
            return false
        }
        let isGiven = try Bool.fetchOne(
            db.cachedStatement(sql: "SELECT EXISTS (SELECT 1 FROM item_tags WHERE tag_id = ?)"),
            arguments: [id])
        if isGiven == true { return true }
        guard let made = inserted.first(where: { $0.table == "tags" && $0.key == key }) else {
            return false
        }
        // One that is gone needs no taking away either.
        guard
            let now = try Row.fetchOne(
                db.cachedStatement(sql: "SELECT name, color FROM tags WHERE id = ?"),
                arguments: [id])
        else { return true }
        return ["name", "color"].contains {
            !WriteTx.same(SQLValue(now[$0] as DatabaseValue), made.row[$0] ?? .null)
        }
    }

    static func id(_ row: LibraryStore.InsertedRow) -> String? {
        if case .text(let id)? = row.key["id"] { id } else { nil }
    }

    /// Throws what keeps the activity from being undone.
    func check(_ db: Database) throws {
        let covers = try Self.covers(db)
        for row in inserted { try check(db, row, covers) }
    }

    /// Which items are the cover of a collection, and the `rev` of that.
    static func covers(_ db: Database) throws -> [String: (collection: String, rev: Int64)] {
        let rows = try Row.fetchAll(
            db.cachedStatement(
                sql:
                    "SELECT id, cover_item_id, rev FROM collections WHERE cover_item_id IS NOT NULL"
            ))
        return Dictionary(
            rows.map { ($0["cover_item_id"], ($0["id"], $0["rev"])) },
            uniquingKeysWith: { a, _ in a })
    }

    func check(
        _ db: Database, _ row: LibraryStore.InsertedRow,
        _ covers: [String: (collection: String, rev: Int64)]
    ) throws {
        if let (collection, item) = Self.filing(row) {
            guard try !Self.isThere(db, filing: item, in: collection),
                try !wentBefore(db, "collection_items", "\(collection)/\(item)")
            else { return }
            // Somebody took it out of the collection.
            if try Self.isThere(db, "items", item) {
                throw StoreError.undoChanged(table: "items", id: item, column: "collection")
            }
            throw StoreError.undoConflict("items row is gone")
        }
        if row.table == "item_tags", let item = Self.item(of: row),
            case .text(let tag)? = row.key["tag_id"]
        {
            // Somebody took the tag off, or deleted it.
            guard try !Self.isThere(db, tagging: item, with: tag),
                try !wentBefore(db, "item_tags", "\(item)/\(tag)")
            else { return }
            if try Self.isThere(db, "items", item) {
                throw StoreError.undoChanged(table: "items", id: item, column: "tags")
            }
            throw StoreError.undoConflict("items row is gone")
        }
        if row.table == "item_details", let item = Self.item(of: row), let id = Self.id(row) {
            // Somebody removed the detail. What it says now is compared with the other columns.
            guard try !Self.isThere(db, row.table, id),
                try !wentBefore(db, row.table, "\(item)/\(id)")
            else { return }
            if try Self.isThere(db, "items", item) {
                throw StoreError.undoChanged(table: "items", id: item, column: "details")
            }
            throw StoreError.undoConflict("items row is gone")
        }
        if row.table == "item_descriptions", let item = Self.item(of: row),
            case .text(let layer)? = row.key["layer"]
        {
            // Somebody took the words away. What they say now is compared with the other columns.
            guard try !Self.isThere(db, describing: item, in: layer),
                try !wentBefore(db, row.table, "\(item)/\(layer)")
            else { return }
            if try Self.isThere(db, "items", item) {
                throw StoreError.undoChanged(table: "items", id: item, column: "description")
            }
            throw StoreError.undoConflict("items row is gone")
        }
        guard row.table != "tags", let id = Self.id(row) else { return }
        guard try Self.isThere(db, row.table, id) else {
            if try wentBefore(db, row.table, id) { return }
            throw StoreError.undoConflict("\(row.table) row is gone")
        }
        switch row.table {
        case "items":
            for one in try Self.hung(db, on: id) {
                try check(db, one["place"], one["id"], rev: one["rev"], on: "items", id)
            }
            if try Self.isEdited(db, id, since: row.row["sha256"] ?? .null) {
                throw StoreError.undoChanged(table: "items", id: id, column: "original_path")
            }
            if let (collection, rev) = covers[id] {
                try check(db, "cover", collection, rev: rev, on: "collections", collection)
            }
        case "collections":
            // What the batch itself put there is most of it, and is passed over at once.
            let hung = try Row.fetchAll(
                db.cachedStatement(
                    sql: """
                        SELECT place, id, rev FROM (
                            SELECT 'collection_items' AS place,
                                collection_id || '/' || item_id AS id, rev
                                FROM collection_items WHERE collection_id = ?1
                            UNION ALL SELECT 'collections', id, rev FROM collections WHERE parent_id = ?1
                            UNION ALL SELECT 'external_refs', system || '/' || external_id, rev
                                FROM external_refs WHERE entity = 'collections' AND entity_id = ?1) hung
                        WHERE (SELECT a.batch_id FROM changes c JOIN activity a ON a.id = c.activity_id
                               WHERE c.seq = hung.rev) IS NOT ?2
                        """), arguments: [id, batch])
            for one in hung {
                try check(db, one["place"], one["id"], rev: one["rev"], on: "collections", id)
            }
        default: break
        }
    }

    /// What hangs on an item: its places in collections and on boards, its tags, its details
    /// and what is said of its picture.
    private static func hung(_ db: Database, on item: String) throws -> [Row] {
        try Row.fetchAll(
            db.cachedStatement(
                sql: """
                    SELECT 'collection_items' AS place, collection_id || '/' || item_id AS id, rev
                        FROM collection_items WHERE item_id = ?1
                    UNION ALL SELECT 'item_tags', item_id || '/' || tag_id, rev
                        FROM item_tags WHERE item_id = ?1
                    UNION ALL SELECT 'item_details', item_id || '/' || id, rev
                        FROM item_details WHERE item_id = ?1
                    UNION ALL SELECT 'item_descriptions', item_id || '/' || layer, rev
                        FROM item_descriptions WHERE item_id = ?1
                    UNION ALL SELECT 'board_nodes', id, rev FROM board_nodes WHERE item_id = ?1
                    UNION ALL SELECT 'external_refs', system || '/' || external_id, rev
                        FROM external_refs WHERE entity = 'items' AND entity_id = ?1
                    """), arguments: [item])
    }

    /// Whether a row that is gone went with another part of the batch, which was undone by itself: that
    /// part had made the collection the row was in, say. What the move brought and an undo took away is
    /// nobody's work, and no reason to keep the rest of the move.
    private func wentBefore(_ db: Database, _ table: String, _ id: String) throws -> Bool {
        let last = try Row.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT c.op, a.kind, a.undoes FROM changes c
                    LEFT JOIN activity a ON a.id = c.activity_id
                    WHERE c.entity = ? AND c.entity_id = ? ORDER BY c.seq DESC LIMIT 1
                    """), arguments: [table, id])
        guard let last, last["op"] == "delete", last["kind"] == "history.undo" else { return false }
        return try isOfBatch(last["undoes"], db)
    }

    /// Whether an undo that `undoes` this activity is one of the batch's: an undo of it, or the undo of
    /// what did it again.
    private func isOfBatch(_ undone: String?, _ db: Database) throws -> Bool {
        var undoes = undone
        while let id = undoes,
            let undone = try Row.fetchOne(
                db.cachedStatement(sql: "SELECT batch_id, undoes FROM activity WHERE id = ?"),
                arguments: [id])
        {
            if undone["batch_id"] == batch { return true }
            undoes = undone["undoes"]
        }
        return false
    }

    /// Whether what `op` would take away is gone already. `check` has said then that it may be.
    static func isGone(_ db: Database, _ op: RowOp) throws -> Bool {
        guard case .delete(let table, let key) = op else { return false }
        func text(_ column: String) -> String {
            if case .text(let text)? = key[column] { text } else { "" }
        }
        switch table {
        case "collection_items":
            return try !isThere(db, filing: text("item_id"), in: text("collection_id"))
        case "item_tags": return try !isThere(db, tagging: text("item_id"), with: text("tag_id"))
        case "item_descriptions":
            return try !isThere(db, describing: text("item_id"), in: text("layer"))
        case "items", "collections", "item_details": return try !isThere(db, table, text("id"))
        default: return false
        }
    }

    // MARK: What it changed

    /// A row a move changed and did not make: its key, and what it wrote there.
    struct Changed {
        var table: String
        var key: SQLRow
        var set: SQLRow

        var id: String { if case .text(let id)? = key["id"] { id } else { "" } }
        /// It took the item out of the Trash.
        var isBack: Bool { table == "items" && set["trashed_at"] == .null }
    }

    /// Those among what an activity did to items and collections, each as it left them.
    static func changed(_ forward: [RowOp]) -> [Changed] {
        forward.compactMap { op in
            guard case .update(let table, let key, let set, _) = op,
                ["items", "collections"].contains(table)
            else { return nil }
            return Changed(table: table, key: key, set: set.filter { $0.key != "updated_at" })
        }
    }

    /// The columns of `changed` that somebody changed again since; nil when the row is gone.
    static func changedSince(_ db: Database, _ changed: Changed) throws -> [String]? {
        guard ["items", "collections"].contains(changed.table),
            let row = try Row.fetchOne(
                db.cachedStatement(sql: "SELECT * FROM \(changed.table) WHERE id = ?"),
                arguments: [changed.id])
        else { return nil }
        return changed.set.filter { column, value in
            !WriteTx.same(SQLValue(row[column] as DatabaseValue), value)
        }.map(\.key).sorted()
    }

    /// The same, as the way back has them: each `expect` is what the activity left there.
    static func changed(undoneBy inverse: [RowOp]) -> [Changed] {
        inverse.compactMap { op in
            guard case .update(let table, let key, _, let expect) = op,
                ["items", "collections"].contains(table)
            else { return nil }
            return Changed(table: table, key: key, set: expect)
        }
    }

    /// Throws when an item that the move took out of the Trash has been put there again since, or is
    /// gone: the undo would do that person's work over again, or not find it. And when somebody worked
    /// on it since. `part`: the activity that took it out.
    func check(_ db: Database, _ changed: Changed, by part: String) throws {
        guard changed.isBack else { return }
        guard let since = try Self.changedSince(db, changed) else {
            throw StoreError.undoConflict("items row is gone")
        }
        if let column = since.first {
            throw StoreError.undoChanged(table: "items", id: changed.id, column: column)
        }
        try checkWork(db, on: changed.id, since: part)
    }

    /// Throws when somebody wrote in an item since `part` took it out of the Trash, or gave it a place, a
    /// tag or a detail. It is theirs again: thrown away once more it would be gone in thirty days, with
    /// their work. What hung on it before is no reason.
    func checkWork(_ db: Database, on item: String, since part: String) throws {
        let back = try Int64.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT MAX(seq) FROM changes
                    WHERE entity = 'items' AND entity_id = ? AND activity_id = ?
                    """), arguments: [item, part])
        guard let back else { return }
        let later = try Row.fetchAll(
            db.cachedStatement(
                sql: """
                    SELECT a.batch_id, a.kind, a.undoes FROM changes c
                    JOIN activity a ON a.id = c.activity_id
                    WHERE c.entity = 'items' AND c.entity_id = ? AND c.seq > ?
                    """), arguments: [item, back])
        for one in later where one["batch_id"] as String? != batch {
            // Undone and done again, it is as the move left it.
            if one["kind"] == "history.undo", try isOfBatch(one["undoes"], db) { continue }
            throw StoreError.undoChanged(table: "items", id: item, column: "updated_at")
        }
        for one in try Self.hung(db, on: item) where (one["rev"] as Int64) > back {
            try check(db, one["place"], one["id"], rev: one["rev"], on: "items", item)
        }
    }

    /// Throws when a row that hangs on one of the things is somebody's.
    private func check(
        _ db: Database, _ place: String, _ id: String, rev: Int64, on table: String, _ thing: String
    ) throws {
        // Without a `rev` it is the library's own bookkeeping.
        guard rev > 0, !(place == "collection_items" && filings.contains(id)) else { return }
        let writer = try Row.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT c.client_id, a.batch_id, a.kind, a.undoes FROM changes c
                    LEFT JOIN activity a ON a.id = c.activity_id WHERE c.seq = ?
                    """), arguments: [rev])
        if writer?["batch_id"] as String? == batch { return }
        // Its own, which an undo brought back since.
        if place == "collections" || Self.hangingTables.contains(place),
            try LibraryStore.wasWritten(db, by: batch, place, id)
        {
            return
        }
        // A cover it gave: only an undo writes a collection in the name of the batch and not in it.
        if place == "cover", let kind = writer?["kind"] as String?, kind == "history.undo",
            try isOfBatch(writer?["undoes"] as String?, db)
        {
            return
        }
        guard let other = writer?["client_id"] as String?, other != client else {
            throw StoreError.undoChanged(table: table, id: thing, column: place)
        }
        if !force {
            throw StoreError.undoDependsOnLater("\(place) \(id) was added later by another client")
        }
    }

    /// Whether an item's original holds something else than it was brought in with: it was edited
    /// outside Squurl, and the library has the only copy.
    private static func isEdited(
        _ db: Database, _ id: String, since digest: SQLValue
    ) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT EXISTS (SELECT 1 FROM original_reads
                                   WHERE item_id = ? AND turn > 0 AND sha256 IS NOT ?)
                    """), arguments: [id, digest.databaseValue]) ?? false
    }

    static func isThere(_ db: Database, _ table: String, _ id: String) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql:
                    "SELECT EXISTS (SELECT 1 FROM \(table.quotedDatabaseIdentifier) WHERE id = ?)"),
            arguments: [id]) ?? false
    }

    static func isThere(_ db: Database, filing item: String, in collection: String) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT EXISTS (
                        SELECT 1 FROM collection_items WHERE collection_id = ? AND item_id = ?)
                    """), arguments: [collection, item]) ?? false
    }

    static func isThere(_ db: Database, tagging item: String, with tag: String) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: "SELECT EXISTS (SELECT 1 FROM item_tags WHERE item_id = ? AND tag_id = ?)"),
            arguments: [item, tag]) ?? false
    }

    static func isThere(_ db: Database, describing item: String, in layer: String) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT EXISTS (SELECT 1 FROM item_descriptions WHERE item_id = ? AND layer = ?)
                    """), arguments: [item, layer]) ?? false
    }

    /// Takes the search index's line of an item that is about to go. Every tag that goes from an item
    /// has its line written anew, by a trigger: ten times for ten tags, a good part of the time of an
    /// undo. A line that is gone is not.
    static func dropSearchLine(_ db: Database, of item: String) throws {
        try db.cachedStatement(
            sql: "DELETE FROM item_search WHERE rowid = (SELECT rid FROM items WHERE id = ?)"
        ).execute(arguments: [item])
    }

    static func isEmpty(_ db: Database, collection id: String) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: """
                    SELECT NOT EXISTS (SELECT 1 FROM collection_items WHERE collection_id = ?1)
                        AND NOT EXISTS (SELECT 1 FROM collections WHERE parent_id = ?1)
                    """), arguments: [id]) ?? false
    }
}

extension LibraryStore {
    /// How many items a batch's moves touched, and how many of those they brought, leaving out what
    /// was undone; nil when no folder was brought in with it. It counts no further than past `most`
    /// touched.
    public func movedSize(of batch: BatchID, upTo most: Int) async throws -> (
        touched: Int, items: Int
    )? {
        try await pool.read { db in
            var size: (touched: Int, items: Int)?
            let parts = try String.fetchCursor(
                db,
                sql: """
                    SELECT id FROM activity WHERE batch_id = ? AND kind = ? AND undone_by IS NULL
                    """, arguments: [batch.rawValue, Self.moveKind])
            while size?.touched ?? 0 <= most, let part = try parts.next() {
                let row = try Row.fetchOne(
                    db.cachedStatement(
                        sql: """
                            SELECT COUNT(DISTINCT CASE entity WHEN 'items' THEN entity_id
                                    WHEN 'item_tags' THEN substr(entity_id, 1, instr(entity_id, '/') - 1)
                                    ELSE substr(entity_id, instr(entity_id, '/') + 1) END) AS touched,
                                COUNT(iif(entity = 'items', 1, NULL)) AS items
                            FROM changes WHERE activity_id = ?
                                AND entity IN ('items', 'collection_items', 'item_tags')
                            """), arguments: [part])
                let (touched, items): (Int, Int) =
                    row.map { ($0["touched"], $0["items"]) } ?? (0, 0)
                size = ((size?.touched ?? 0) + touched, (size?.items ?? 0) + items)
            }
            return size
        }
    }

    /// The batches of the moves an undo of `target` would do again.
    public func movesDoneAgain(by target: UndoTarget) async throws -> [BatchID] {
        let (column, id) =
            switch target {
            case .activity(let id): ("id", id.rawValue)
            case .batch(let id): ("batch_id", id.rawValue)
            }
        return try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT DISTINCT a.batch_id FROM activity u JOIN activity a ON a.id = u.undoes
                    WHERE u.\(column) = ? AND a.kind = ?
                    """, arguments: [id, Self.moveKind]
            ).map(BatchID.init(unchecked:))
        }
    }

    /// Looks through a whole batch of a move, changing nothing, and throws what an undo of it would:
    /// the first thing that was changed since. Others may write meanwhile: it reads an activity at a
    /// time, and holds nobody.
    public func lookThroughMove(
        _ batch: BatchID, force: Bool,
        allows: @escaping @Sendable (_ command: String) throws -> Void = { _ in }
    ) async throws -> MoveLook {
        var look = try await pool.read { db in
            var look = MoveLook(parts: [], others: [], items: 0)
            for row in try Self.batchToUndo(db, batch) {
                if let command = try Self.commandUndone(db, row) { try allows(command) }
                if let refusal = try Self.undoRefusal(db, row) { throw refusal }
                let id = ActivityID(unchecked: row["id"])
                if row["kind"] == Self.moveKind {
                    look.parts.append(id)
                } else {
                    look.others.append(id)
                }
            }
            return look
        }
        // What a later part gave a collection of an earlier one: its cover. The newest part comes first.
        var given: [String: SQLRow] = [:]
        for part in look.parts {
            let known = given
            let found = try await pool.read { db -> (items: Int, changed: [MovedThings.Changed]) in
                guard let row = try Self.toUndo(db, part),
                    let forward = try ActivityJournals.forward(db, of: part.rawValue)
                else { return (0, []) }
                let inserted = try Self.insertedRows(forward)
                let held = MovedThings.held(inserted).map { row in
                    guard row.table == "collections", let id = MovedThings.id(row),
                        let later = known[id]
                    else { return row }
                    var row = row
                    row.row.merge(later) { _, later in later }
                    return row
                }
                try Self.checkUnchanged(db, held, of: part)
                let things = MovedThings(row, inserted, force: force)
                try things.check(db)
                let changed = MovedThings.changed(forward)
                for one in changed { try things.check(db, one, by: part.rawValue) }
                return (
                    inserted.count { $0.table == "items" } + changed.count(where: \.isBack), changed
                )
            }
            look.items += found.items
            for one in found.changed where one.table == "collections" {
                given[one.id, default: [:]].merge(one.set) { later, _ in later }
            }
        }
        return look
    }

    /// What is left to take back of a move that was being taken back.
    public func partsLeft(of batch: BatchID) async throws -> [ActivityID] {
        try await pool.read { db in
            do {
                return try Self.batchToUndo(db, batch).filter { $0["kind"] == Self.moveKind }
                    .map { ActivityID(unchecked: $0["id"]) }
            } catch StoreError.notFound {
                return []
            }
        }
    }

    private static func toUndo(_ db: Database, _ activity: ActivityID) throws -> Row? {
        try Row.fetchOne(
            db.cachedStatement(
                sql: "SELECT \(undoColumns) FROM activity WHERE id = ? AND undone_by IS NULL"),
            arguments: [activity.rawValue])
    }

    /// From here on the move goes back, whatever happens: `note` says so, and by whom.
    public func beginTakingBack(
        _ note: MoveNote, _ look: MoveLook
    ) async throws -> (steps: [UndoStep], note: MoveNote) {
        let now = clock()
        let others = look.others
        guard let back = note.back else { return ([], note) }
        return try await pool.write { [self] db in
            var note = note
            // Refused now, or no part of it could be recorded, at any start.
            try Self.checkBatch(db, back.context)
            let rows = try others.compactMap { try Self.toUndo(db, $0) }
            let (steps, _) = try undo(db, rows, [:], back.context, force: back.force, at: now)
            note.back?.epoch = try Self.feedEpoch(db)
            try Self.keep(db, note)
            return (steps, note)
        }
    }

    /// Takes one activity of a move back. What somebody changed since the look stays, with the
    /// collection it is in, and is counted. After the last one the note goes.
    /// `leaving`: all of it stays.
    public func takeBack(
        _ part: ActivityID, of note: MoveNote, isLast: Bool, leaving: Bool = false
    ) async throws -> (step: UndoStep?, note: MoveNote) {
        let now = clock()
        // Read before the writer is taken: it is a good part of the work.
        let journal = try await pool.read { db in try ActivityJournals.read(db, of: part.rawValue) }
        return try await pool.write { [self] db in
            var note = note
            guard var back = note.back else { return (nil, note) }
            var step: UndoStep?
            if let row = try Self.toUndo(db, part) {
                if let journal, try Self.undoRefusal(db, row) == nil {
                    var tx = WriteTx(
                        db: db, activityID: .generate(at: now), client: back.client,
                        now: now.millis)
                    let went = try Self.takeBack(
                        &tx, row, journal, force: back.force, leaving: leaving)
                    back.done += went.items
                    back.stayed += went.stayed
                    step = try recordUndo(
                        db, &tx, of: row, back.context, cannotUndo: Self.bringInAgain)
                } else {
                    // Something of it was deleted forever since, and its journal with that.
                    back.stayed += try Self.itemsLeft(db, of: part)
                }
            }
            if isLast { back.done = back.total }
            note.back = back
            if isLast { try Self.forgetMove(db, note.id) } else { try Self.keep(db, note) }
            addStep(.inserted)
            return (step, note)
        }
    }

    /// Why the undo of a large move cannot be undone.
    static let bringInAgain = "bring_in_again"

    private static func takeBack(
        _ tx: inout WriteTx, _ row: Row, _ journal: ActivityJournals, force: Bool, leaving: Bool
    ) throws -> (items: Int, stayed: Int) {
        let db = tx.db
        let part = ActivityID(unchecked: row["id"])
        let things = MovedThings(row, journal.inserted, force: force)
        let covers = try MovedThings.covers(db)
        var (items, collections) = (Set<String>(), Set<String>())
        for one in MovedThings.held(journal.inserted) {
            do {
                if leaving { throw StoreError.undoConflict("left") }
                try checkUnchanged(db, [one], of: part)
                // What was put into a collection keeps it, and is seen when its turn comes.
                if one.table != "collections" { try things.check(db, one, covers) }
            } catch let error as StoreError where error.isUndoConflict {
                if one.table == "collections" {
                    MovedThings.id(one).map { _ = collections.insert($0) }
                } else {
                    MovedThings.thing(of: one).map { _ = items.insert($0) }
                }
            }
        }
        // What came back from the Trash and was worked on since stays, where the move put it.
        for one in MovedThings.changed(undoneBy: journal.inverse) where one.isBack && !leaving {
            guard try MovedThings.changedSince(db, one) == [] else { continue }
            do {
                try things.checkWork(db, on: one.id, since: part.rawValue)
            } catch let error as StoreError where error.isUndoConflict {
                items.insert(one.id)
            }
        }
        tx.checkExpectations = true
        if !force { tx.undoGuard = (row["client_id"], row["batch_id"]) }
        for one in journal.inserted where one.table == "items" {
            guard let id = MovedThings.id(one), !items.contains(id) else { continue }
            try MovedThings.dropSearchLine(db, of: id)
        }
        var back = 0
        for op in journal.inverse.reversed() {
            if case .update(let table, let key, _, let expect) = op,
                ["items", "collections"].contains(table)
            {
                // Into the Trash again, or without the cover, unless somebody changed that since.
                let changed = MovedThings.Changed(table: table, key: key, set: expect)
                guard !leaving, !(changed.isBack && items.contains(changed.id)),
                    try MovedThings.changedSince(db, changed) == []
                else { continue }
                try tx.apply(op)
                if changed.isBack { back += 1 }
                continue
            }
            guard case .delete(let table, let key) = op else { continue }
            func text(_ column: String) -> String {
                if case .text(let text)? = key[column] { text } else { "" }
            }
            switch table {
            case "collection_items":
                let item = text("item_id")
                guard !items.contains(item),
                    try MovedThings.isThere(db, filing: item, in: text("collection_id"))
                else { continue }
            case "item_tags":
                let item = text("item_id")
                guard !items.contains(item),
                    try MovedThings.isThere(db, tagging: item, with: text("tag_id"))
                else { continue }
            case "tags":
                if try MovedThings.isTagInUse(db, op, journal.inserted) { continue }
            case "item_details":
                guard !items.contains(text("item_id")),
                    try MovedThings.isThere(db, table, text("id"))
                else { continue }
            case "item_descriptions":
                let item = text("item_id")
                guard !items.contains(item),
                    try MovedThings.isThere(db, describing: item, in: text("layer"))
                else { continue }
            case "items":
                guard !items.contains(text("id")), try MovedThings.isThere(db, table, text("id"))
                else { continue }
            case "collections":
                let id = text("id")
                guard !collections.contains(id), try MovedThings.isThere(db, table, id),
                    try MovedThings.isEmpty(db, collection: id)
                else { continue }
            default: break
            }
            try tx.apply(op)
        }
        let stayed =
            try items.count { try MovedThings.isThere(db, "items", $0) }
            + collections.count { try MovedThings.isThere(db, "collections", $0) }
        return (journal.inserted.count { $0.table == "items" } + back, stayed)
    }

    /// The items an activity brought that are there, by the change feed.
    private static func itemsLeft(_ db: Database, of part: ActivityID) throws -> Int {
        try Int.fetchOne(
            db,
            sql: """
                SELECT COUNT(DISTINCT entity_id) FROM changes WHERE activity_id = ? AND entity = 'items'
                    AND EXISTS (SELECT 1 FROM items WHERE id = entity_id)
                """, arguments: [part.rawValue]) ?? 0
    }

    // MARK: Room after an undone move

    /// How long an undone move can be done again. Thirty days are right for a picture and wrong for
    /// a disk full of them.
    static let undoneMoveKept: Int64 = dayMillis

    /// Gives back the room of moves that were undone and will not be done again: a large one at once,
    /// a small one after a day, which cannot be done again from then on. Their activities stay in the
    /// log without the journals, which only a redo would need, as it would the files. A move that a
    /// copy of the database may still show keeps both as every other undone add does. Returns how many
    /// activities were done with.
    @discardableResult
    public func giveBackUndoneMoves() async throws -> Int {
        // What nothing needs any more is for a whole database to say. The core asks again after the look.
        guard isLookedThrough else { return 0 }
        let now = clock().millis
        let cutoff = now - Self.undoneMoveKept
        try await forgetOldMoves()
        // Undone, done again and undone once more, a part is marked with its first undo. What undid
        // it or did it again last is in the feed, where each of them wrote that mark.
        let undone = try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT a.id, a.at AS moved, MAX(c.seq) AS mark, MAX(u.at) AS undone
                    FROM activity a JOIN activity first ON first.id = a.undone_by
                    JOIN changes c ON c.entity = 'activity' AND c.entity_id = a.id
                    JOIN activity u ON u.id = c.activity_id
                    WHERE a.kind = ? AND a.forward != '[]'
                    GROUP BY a.id HAVING first.cannot_undo = ? OR MAX(u.at) < ?
                    """, arguments: [Self.moveKind, Self.bringInAgain, cutoff]
            ).map {
                (
                    part: $0["id"] as String, mark: $0["mark"] as Int64,
                    moved: $0["moved"] as Int64,
                    undone: $0["undone"] as Int64
                )
            }
        }
        guard !undone.isEmpty else { return 0 }
        // One made between the move and its last undo, for whatever reason.
        // One that is being made has no name yet, and is waited for; a later one shows them gone.
        let copies = try await Self.fileWork {
            try self.copies.inTurn { try self.snapshots().map(\.date.millis) }
        }
        let minute: Int64 = 60_000
        var brought: [String: [UndoneAdd]] = [:]
        for part in undone
        where !copies.contains(where: { $0 >= part.moved - minute && $0 <= part.undone + minute }) {
            brought[part.part] = try await pool.read { db in
                try Self.undoneAdds(db, in: "id = ?", [part.part])
            }
        }
        // Or made by a restore, of a library in which the move had been done again.
        let all = brought.values.flatMap(\.self)
        let free = try await Self.fileWork { Set(self.neededByNoCopy(all).map(\.id)) }
        var gone = 0
        for part in undone {
            guard let adds = brought[part.part], adds.allSatisfy({ free.contains($0.id) }) else {
                continue
            }
            gone += try await pool.write { db in
                // Done again since it was looked at: it stays.
                try db.cachedStatement(
                    sql: """
                        UPDATE activity SET forward = '[]', inverse = '[]'
                        WHERE id = ?1 AND undone_by IS NOT NULL AND ?2 =
                            (SELECT MAX(seq) FROM changes WHERE entity = 'activity' AND entity_id = ?1)
                        """
                ).execute(arguments: [part.part, part.mark])
                guard db.changesCount == 1 else { return 0 }
                // Every undo and redo of it: any of them could bring the items back.
                try db.cachedStatement(
                    sql: """
                        UPDATE activity SET forward = '[]', inverse = '[]',
                            cannot_undo = coalesce(cannot_undo, ?) WHERE id IN
                            (SELECT activity_id FROM changes
                             WHERE entity = 'activity' AND entity_id = ?)
                        """
                ).execute(arguments: [Self.bringInAgain, part.part])
                for add in adds where !(try MovedThings.isThere(db, "items", add.id)) {
                    try Self.queueFiles(
                        db, ofItem: add.id, originalPath: add.originalPath, since: now)
                }
                return 1
            }
        }
        if gone > 0 { _ = try await Self.fileWork { self.removalPass() } }
        return gone
    }

    /// The names of moves whose activities are no longer kept.
    private func forgetOldMoves() async throws {
        let old = try await pool.read { db in
            try Self.moveNotes(db).filter { note in
                guard note.state == .cameIn else { return false }
                return try Bool.fetchOne(
                    db, sql: "SELECT NOT EXISTS (SELECT 1 FROM activity WHERE batch_id = ?)",
                    arguments: [note.batch.rawValue]) ?? false
            }
        }
        for note in old { try await forgetMove(note.id) }
    }
}

extension StoreError {
    /// What an undo is refused with when something was changed or added since.
    var isUndoConflict: Bool {
        switch self {
        case .undoConflict, .undoChanged, .undoDependsOnLater: true
        default: false
        }
    }
}
