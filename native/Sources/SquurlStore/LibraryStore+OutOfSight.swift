import Foundation
import GRDB
import SquurlModels

/// Whose sight a read goes by. For an agent, and for the command line, which agents work through, what
/// is out of sight is not there at all.
public enum Seer: Hashable, Sendable {
    case person, agent
}

extension MutationContext {
    var seer: Seer { clientKind == .agent || clientKind == .cli ? .agent : .person }
}

/// What hidden collections take out of sight, decided here for every read: the collections, those
/// inside them, and the items that no collection in sight holds. An item in no collection is in sight.
///
/// The line that holds everywhere: an agent is never told a name, an id, a picture, a word or a number
/// of what is out of sight. That something stands in its way it may notice, never what. And nobody's
/// act brings a hidden thing into sight unless a person asked for that.
///
/// What an agent can still learn, since hiding it would do more harm:
/// - A tag's name can be tried: names are unique, so renaming a tag to one that only hidden items carry
///   is refused. Such a tag put on an item in sight is in sight from then on, as the person wrote it.
/// - An item an agent takes out of its last collection in sight is gone for it when a hidden one holds it.
/// - `sync.upsert` answers for a record it brought before with the id it had.
///
/// Each is an SQL list of ids, for `IN` and `NOT IN`: SQLite makes it once for a statement, and it
/// costs what the hidden collections hold, whatever the size of the library. A library without a
/// hidden one is not asked (`isAny`).
enum OutOfSight {
    static let collections = """
        SELECT id FROM collections WHERE hidden_at IS NOT NULL
        UNION SELECT c.id FROM collections p CROSS JOIN collections c ON c.parent_id = p.id
              WHERE p.hidden_at IS NOT NULL
        """

    static let items = """
        SELECT m.item_id FROM collection_items m WHERE m.collection_id IN (\(collections))
            AND NOT EXISTS (SELECT 1 FROM collection_items o
                            WHERE o.item_id = m.item_id AND o.collection_id NOT IN (\(collections)))
        """

    /// The tags that only such items carry: their names tell what the items are.
    static let tags = """
        SELECT t.id FROM tags t WHERE EXISTS (SELECT 1 FROM item_tags o WHERE o.tag_id = t.id)
            AND NOT EXISTS (SELECT 1 FROM item_tags o
                            WHERE o.tag_id = t.id AND o.item_id NOT IN (\(items)))
        """

    /// The tags on no item at all, but for those an agent made: one may have been on an item that was
    /// out of sight, so an agent does not hear of it.
    static let emptyTags = """
        SELECT t.id FROM tags t WHERE NOT EXISTS (SELECT 1 FROM item_tags o WHERE o.tag_id = t.id)
            AND NOT EXISTS (SELECT 1 FROM changes c JOIN activity a ON a.id = c.activity_id
                            WHERE c.entity = 'tags' AND c.entity_id = t.id AND a.at = t.created_at
                                AND a.client_kind IN ('agent', 'cli'))
        """

    static func isAny(_ db: Database) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(
                sql: "SELECT EXISTS (SELECT 1 FROM collections WHERE hidden_at IS NOT NULL)"))
            ?? false
    }

    /// Whether an agent has to be kept from anything, now or in what is told of the past.
    static func isAnyEver(_ db: Database) throws -> Bool {
        if try isAny(db) { return true }
        return try Bool.fetchOne(
            db.cachedStatement(sql: "SELECT EXISTS (SELECT 1 FROM went_unseen)")) ?? false
    }

    static func hidesItem(_ db: Database, _ id: String) throws -> Bool {
        guard try isAny(db) else { return false }
        return try Bool.fetchOne(
            db.cachedStatement(
                sql: "SELECT EXISTS (SELECT 1 FROM (\(items) AND m.item_id = ?))"),
            arguments: [id]) ?? false
    }

    static func hidesCollection(_ db: Database, _ id: String) throws -> Bool {
        try Bool.fetchOne(
            db.cachedStatement(sql: "SELECT ? IN (\(collections))"), arguments: [id]) ?? false
    }

    // MARK: Ids

    /// Where a thing stands, by the first letters of its id.
    private static let tables = [
        "itm": "items", "col": "collections", "tag": "tags", "sch": "searches",
        "det": "item_details",
    ]

    /// Which of these ids stand for something out of sight, of whatever kind they are, also when it
    /// was deleted while it was. An activity is, when it did nothing but to what is out of sight or its
    /// sentence would name some of that, and a batch of only such ones.
    static func among(_ db: Database, _ ids: Set<String>) throws -> Set<String> {
        guard !ids.isEmpty, try isAnyEver(db) else { return [] }
        let kinds = Dictionary(grouping: ids) { String($0.prefix(3)) }
        var out = Set<String>()
        func add(_ kind: String, _ sql: String) throws {
            guard let ids = kinds[kind] else { return }
            out.formUnion(
                try String.fetchAll(
                    db.cachedStatement(sql: sql), arguments: [try LibraryStore.jsonList(ids)]))
        }
        let asked = "IN (SELECT value FROM json_each(?))"
        if try isAny(db) {
            try add("itm", "\(items) AND m.item_id \(asked)")
            try add("col", "SELECT id FROM (\(collections)) WHERE id \(asked)")
            try add("tag", "\(tags) AND t.id \(asked)")
            try add(
                "det", "SELECT id FROM item_details WHERE item_id IN (\(items)) AND id \(asked)")
            try add("sch", "SELECT id FROM (\(searches)) WHERE id \(asked)")
        }
        try add("tag", "\(emptyTags) AND t.id \(asked)")
        for (kind, table) in tables {
            try add(
                kind,
                """
                SELECT g.id FROM went_unseen g WHERE g.id \(asked)
                    AND NOT EXISTS (SELECT 1 FROM \(table) x WHERE x.id = g.id)
                """)
        }
        if let activities = kinds["act"] {
            for (id, told) in try told(db, activities) where told == .nothing { out.insert(id) }
        }
        for id in kinds["bat"] ?? [] {
            let all = try String.fetchAll(
                db, sql: "SELECT id FROM activity WHERE batch_id = ?", arguments: [id])
            let told = try told(db, all)
            if !all.isEmpty, all.allSatisfy({ told[$0] == .nothing }) { out.insert(id) }
        }
        return out
    }

    /// The kept searches that ask for something out of sight.
    static let searches = """
        SELECT s.id FROM searches s WHERE EXISTS (
            SELECT 1 FROM json_each(CASE WHEN json_valid(s.conditions) THEN s.conditions END) one
            WHERE CASE json_extract(one.value, '$.type')
                WHEN 'collection' THEN json_extract(one.value, '$.id') IN (\(collections))
                WHEN 'like' THEN json_extract(one.value, '$.id') IN (\(items))
                WHEN 'tag' THEN json_extract(one.value, '$.id') IN (\(tags)) END)
        """

    // MARK: What is deleted

    /// Notes what a row's deletion takes that is out of sight, before it goes: afterwards nothing would
    /// tell that it was, and an agent would hear of its end.
    static func noteDeletion(_ db: Database, of table: String, _ id: String) throws -> Bool {
        guard tables.values.contains(table), try isAny(db) else { return false }
        var going: Set<String> = [id]
        let inside: String? =
            switch table {
            case "collections": "SELECT id FROM collections WHERE parent_id = ?"
            case "items": "SELECT id FROM item_details WHERE item_id = ?"
            default: nil
            }
        if let inside {
            going.formUnion(try String.fetchAll(db.cachedStatement(sql: inside), arguments: [id]))
        }
        let out = try among(db, going)
        for id in out {
            try db.cachedStatement(sql: "INSERT OR IGNORE INTO went_unseen (id) VALUES (?)")
                .execute(arguments: [id])
        }
        return !out.isEmpty
    }

    // MARK: What is told of the past

    /// What an agent hears of an activity.
    enum Told: Equatable {
        /// All of it.
        case all
        /// That it changed so many items: others were out of sight.
        case items(Int)
        /// Nothing: it did something to a collection, a tag or a search out of sight, which its sentence
        /// may name, or to no item but such ones.
        case nothing
    }

    /// What an agent hears of these activities, by the rows the feed says they changed.
    static func told(_ db: Database, _ ids: [String]) throws -> [String: Told] {
        guard !ids.isEmpty, try isAnyEver(db) else { return [:] }
        struct Did {
            var items = Set<String>()
            var named = Set<String>()
            var isDeletion = false
            var isByAgent = false
        }
        var did: [String: Did] = [:]
        let these = try LibraryStore.jsonList(ids)
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT id, kind, undoes_command, client_kind, touched FROM activity
                WHERE id IN (SELECT value FROM json_each(?))
                """, arguments: [these])
        {
            var one = Did()
            let kinds: [String?] = [row["kind"], row["undoes_command"]]
            one.isDeletion = kinds.contains("collections.delete")
            one.isByAgent = ["agent", "cli"].contains(row["client_kind"] as String?)
            // Of one whose rows are gone from the feed by now, what it touched is still told.
            if let touched = LibraryStore.decodeTouched(row["touched"]) {
                one.named.formUnion(touched.collectionIds.map(\.rawValue))
                one.named.formUnion(touched.tagIds.map(\.rawValue))
                one.named.formUnion((touched.searchIds ?? []).map(\.rawValue))
            }
            did[row["id"]] = one
        }
        // The plus keeps SQLite from going by the kind, which reads nearly all of the feed.
        let changes = try Row.fetchCursor(
            db,
            sql: """
                SELECT activity_id, entity_id FROM changes
                WHERE activity_id IN (SELECT value FROM json_each(?)) AND +entity IN
                    ('items', 'item_details', 'item_descriptions', 'collections', 'collection_items',
                     'tags', 'item_tags', 'searches')
                """, arguments: [these])
        while let row = try changes.next() {
            let (id, key): (String, String) = (row["activity_id"], row["entity_id"])
            for part in key.split(separator: "/") where tables[String(part.prefix(3))] != nil {
                if part.hasPrefix("itm") {
                    did[id]?.items.insert(String(part))
                } else {
                    did[id]?.named.insert(String(part))
                }
            }
        }
        // Where new items go from then on is named only by the value of a setting.
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT a.id, coalesce(json_extract(op.value, '$.row.value'),
                                      json_extract(op.value, '$.set.value')) AS value
                FROM activity a, json_each(a.forward) one, json_each(one.value) op
                WHERE a.id IN (SELECT activity_id FROM changes WHERE entity = 'settings'
                                   AND activity_id IN (SELECT value FROM json_each(?)))
                    AND json_extract(op.value, '$.table') = 'settings'
                """, arguments: [these])
        {
            if let value = row["value"] as String? { did[row["id"]]?.named.insert(value) }
        }
        let every = did.values.reduce(into: Set<String>()) { all, one in
            all.formUnion(one.items)
            all.formUnion(one.named)
        }
        let out = try among(db, every.filter { tables[String($0.prefix(3))] != nil })
        guard !out.isEmpty else { return [:] }
        // What an agent does to the last item of a tag is still its own to know of and take back.
        let empty = try String.fetchSet(
            db, sql: "\(emptyTags) AND t.id IN (SELECT value FROM json_each(?))",
            arguments: [try LibraryStore.jsonList(Array(out.filter { $0.hasPrefix("tag") }))])
        return did.mapValues { one in
            let unseen = one.named.intersection(one.isByAgent ? out.subtracting(empty) : out)
            if one.isDeletion {
                // One that was hidden and lay in the deleted one was moved out of it, or back.
                let collections = one.named.filter { $0.hasPrefix("col") }
                if !collections.isEmpty, collections.isSubset(of: unseen) { return .nothing }
            } else if !unseen.isEmpty {
                return .nothing
            }
            let seen = one.items.subtracting(out).count
            if seen == one.items.count { return .all }
            return seen == 0 && !one.isDeletion ? .nothing : .items(seen)
        }
    }

    /// Throws when an agent would undo something of which a part is out of its sight: what it does not
    /// see it does not change.
    static func checkUndo(_ db: Database, _ ids: [String], for seer: Seer) throws {
        guard seer == .agent else { return }
        if try told(db, ids).values.contains(where: { $0 != .all }) {
            throw StoreError.somethingStands
        }
    }

    // MARK: The agents' feed

    private static let agentsEpoch = "feed.epoch.agents"

    /// Ends every cursor an agent holds: what it kept of the library is no longer what it may see, or
    /// lacks what changed while it was out of sight, so it reads it anew.
    static func endCursorsOfAgents(_ db: Database) throws {
        try db.execute(
            sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
            arguments: [agentsEpoch, UUID().uuidString])
    }

    static func epochOfAgents(_ db: Database) throws -> String? {
        try String.fetchOne(
            db.cachedStatement(sql: "SELECT value FROM settings WHERE key = ?"),
            arguments: [agentsEpoch])
    }

    static func forgetEpochOfAgents(_ db: Database) throws {
        try db.execute(sql: "DELETE FROM settings WHERE key = ?", arguments: [agentsEpoch])
    }

    // MARK: Places

    /// The place that each collection or search in sight has among those of its level, from 1: a gap in
    /// the stored positions would tell of a hidden one.
    static func places(_ db: Database, in table: String) throws -> [String: Double] {
        let (parent, out) =
            table == "collections" ? ("parent_id", collections) : ("NULL", searches)
        return try Row.fetchAll(
            db,
            sql: """
                SELECT id, ROW_NUMBER() OVER (PARTITION BY \(parent) ORDER BY position, id) AS place
                FROM \(table) WHERE id NOT IN (\(out))
                """
        ).reduce(into: [:]) { $0[$1["id"]] = $1["place"] }
    }

    /// The stored position of what an agent calls `place` in a level it knows by `places`.
    static func position(_ db: Database, of place: Double, in parent: String?)
        throws -> Double
    {
        let stored = try Double.fetchAll(
            db,
            sql: """
                SELECT position FROM collections
                WHERE parent_id IS ? AND id NOT IN (\(collections)) ORDER BY position, id
                """, arguments: [parent])
        guard let first = stored.first, let last = stored.last else { return place }
        if place <= 1 { return first + place - 1 }
        if place >= Double(stored.count) { return last + place - Double(stored.count) }
        let before = Int(place)
        let part = place - Double(before)
        return stored[before - 1] + part * (stored[before] - stored[before - 1])
    }
}

extension ItemFilter {
    /// Whether the read passes over what is out of sight. A person finds it where they name the
    /// collection, and in the Trash and among the hidden items; whatever a collection in sight holds
    /// is in sight, so naming any says it all.
    func passesOver(_ db: Database) throws -> Bool {
        let may = seer == .agent ? scope != .unsorted : scope == .library && collections.isEmpty
        return try may && OutOfSight.isAny(db)
    }
}

extension StoreError {
    /// Why an agent cannot undo something, without a word of what it is that stands in the way.
    public static let somethingStands = StoreError.undoDependsOnLater(
        "something in it was changed or added to since")
}

extension LibraryStore {
    /// Whether an agent has to be kept from anything here.
    public func keepsFromAgents() async throws -> Bool {
        try await pool.read { db in try OutOfSight.isAnyEver(db) }
    }

    /// What an agent's event is made with: whether anything is kept from it, and its feed's epoch.
    public func sightOfAgents() async throws -> (keepsBack: Bool, epoch: String) {
        try await pool.read { db in
            (try OutOfSight.isAnyEver(db), try Self.feedEpoch(db, for: .agent))
        }
    }

    /// Throws when an agent would undo something of which a part is out of its sight.
    public func checkUndo(_ target: UndoTarget, for seer: Seer) async throws {
        guard seer == .agent else { return }
        try await pool.read { db in
            let ids =
                switch target {
                case .activity(let id): [id.rawValue]
                case .batch(let id):
                    try String.fetchAll(
                        db, sql: "SELECT id FROM activity WHERE batch_id = ?",
                        arguments: [id.rawValue])
                }
            try OutOfSight.checkUndo(db, ids, for: seer)
        }
    }

    /// Which of these ids stand for something out of sight.
    public func outOfSight(among ids: Set<String>) async throws -> Set<String> {
        guard !ids.isEmpty else { return [] }
        return try await pool.read { db in try OutOfSight.among(db, ids) }
    }

    /// The item that holds this content, as `seer` knows it. One in sight comes before one out of
    /// sight, which for an agent is not there.
    static func holder(
        _ db: Database, sha256: String?, contentKey: String?, for seer: Seer
    ) throws -> (row: Row, isOutOfSight: Bool)? {
        let columns = "i.id, i.original_path, i.trashed_at, i.hidden_at"
        let (first, key): (String, String)
        switch (sha256, contentKey) {
        case (let sha256?, _): (first, key) = ("i.sha256 = ?", sha256)
        case (_, let contentKey?): (first, key) = ("i.content_key = ?", contentKey)
        default: return nil
        }
        let holds = try Row.fetchOne(
            db.cachedStatement(sql: "SELECT \(columns) FROM items i WHERE \(first)"),
            arguments: [key])
        if let holds, try !OutOfSight.hidesItem(db, holds["id"]) { return (holds, false) }
        // A copy whose file was replaced outside Squurl since is none any more.
        let copies = try Row.fetchAll(
            db.cachedStatement(
                sql: """
                    SELECT \(columns) FROM items i LEFT JOIN original_reads r ON r.item_id = i.id
                    WHERE i.content_key > ?1 || ' ' AND i.content_key < ?1 || '!'
                        AND (?2 IS NULL OR r.sha256 IS NULL OR r.sha256 = ?2)
                    ORDER BY i.rid
                    """),
            arguments: [sha256.map { copyKey($0) } ?? key, sha256])
        for copy in copies where try !OutOfSight.hidesItem(db, copy["id"]) { return (copy, false) }
        guard seer == .person else { return nil }
        return (holds ?? copies.first).map { ($0, true) }
    }

    /// Marks a file's copy, which goes without the SHA-256 that another item has.
    private static func copyKey(_ sha256: String) -> String { "copy:\(sha256)" }

    /// A new item's row where one out of sight has the same content already. What marks the content is
    /// unique, so a copy goes without its SHA-256, as one replaced outside Squurl does (`takeAnew`),
    /// and has its own id after the key of its content.
    static func asCopy(_ db: Database, _ row: SQLRow) throws -> SQLRow {
        var row = row
        guard case .text(let id)? = row["id"] else { return row }
        if case .text(let digest)? = row["sha256"], try isTaken(db, digest) {
            row["sha256"] = .null
            row["content_key"] = .text("\(copyKey(digest)) \(id)")
        } else if case .text(let key)? = row["content_key"],
            try Bool.fetchOne(
                db.cachedStatement(
                    sql: "SELECT EXISTS (SELECT 1 FROM items WHERE content_key = ?)"),
                arguments: [key]) == true
        {
            row["content_key"] = .text("\(key) \(id)")
        }
        return row
    }

    // MARK: Hiding a collection

    /// What hiding a collection took out of sight, and what stays there.
    public struct HiddenCollection: Sendable, Hashable {
        /// In it and in those inside it, each once, without what is hidden itself or in the Trash.
        public var items: Int
        /// How many of them a collection in sight holds too.
        public var staying: Int
        /// The collections in sight that hold the most of those, at most three.
        public var holding: [API.CollectionRef]
    }

    /// Hides a collection, or brings it back into sight, where it was. Nil when it was so already.
    public func setCollection(
        _ id: CollectionID, hidden: Bool, context: MutationContext? = nil
    ) async throws -> (now: HiddenCollection, activity: ActivityID?) {
        try await recordedWrite(hidden ? "collections.hide" : "collections.unhide", context) { tx in
            let key: SQLRow = ["id": .text(id.rawValue)]
            guard let row = try tx.fetchRow("collections", key: key) else {
                throw StoreError.notFound(id.rawValue)
            }
            let name = Self.nameColumn(row)
            tx.summary =
                hidden ? ActivitySentence.hid(name) : ActivitySentence.unhid(name)
            if ((row["hidden_at"] ?? .null) != .null) != hidden {
                try tx.update(
                    "collections", key: key,
                    set: [
                        "hidden_at": hidden ? .int(tx.now) : .null, "updated_at": .int(tx.now),
                    ])
            }
            return try Self.held(tx.db, by: id)
        }
    }

    private static func held(_ db: Database, by id: CollectionID) throws -> HiddenCollection {
        let held = """
            SELECT DISTINCT i.id FROM collection_items m JOIN items i ON i.id = m.item_id
            WHERE m.collection_id IN (SELECT id FROM collections WHERE id = ?1 OR parent_id = ?1)
                AND i.trashed_at IS NULL AND i.hidden_at IS NULL
            """
        let staying = "\(held) AND i.id NOT IN (\(OutOfSight.items))"
        let row = try Row.fetchOne(
            db,
            sql: """
                SELECT (SELECT COUNT(*) FROM (\(held))) AS items,
                    (SELECT COUNT(*) FROM (\(staying))) AS staying
                """, arguments: [id.rawValue])
        let holding = try Row.fetchAll(
            db,
            sql: """
                SELECT c.id, c.name FROM collection_items m JOIN collections c ON c.id = m.collection_id
                WHERE m.item_id IN (\(staying)) AND c.id NOT IN (\(OutOfSight.collections))
                GROUP BY c.id ORDER BY COUNT(*) DESC, c.id LIMIT 3
                """, arguments: [id.rawValue])
        return HiddenCollection(
            items: row?["items"] ?? 0, staying: row?["staying"] ?? 0,
            holding: holding.map {
                API.CollectionRef(id: CollectionID(unchecked: $0["id"]), name: $0["name"])
            })
    }
}
