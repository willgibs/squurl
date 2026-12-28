import Foundation
import GRDB
import SquurlModels

// Collections and tags with the outcomes the command bus reports.

extension LibraryStore {
    // MARK: Collections

    /// Collections with colour, cover, times and live item counts; parents before their
    /// children, each level by position. Pass ids to read only those. An agent gets as `position` the
    /// place among those it knows.
    public func collectionInfos(_ ids: [CollectionID]? = nil, for seer: Seer = .person)
        async throws -> [CollectionInfo]
    {
        try await pool.read { db in
            var infos = try Self.collectionInfos(db, ids)
            guard seer == .agent else { return infos }
            let places = try OutOfSight.places(db, in: "collections")
            for at in infos.indices {
                infos[at].position = places[infos[at].id.rawValue] ?? infos[at].position
            }
            return infos
        }
    }

    /// How many items that are not in the Trash a collection or a tag has, by the table that links
    /// them: an expression, and what its statement begins with. For `all` of them each is counted
    /// where it is listed, less those of the Trash, and no other item is looked up; the few of one
    /// are looked up instead of the whole Trash.
    private static func memberCount(
        in table: String, _ column: String, of id: String, all: Bool
    ) -> (with: String, sql: String) {
        guard all else {
            return (
                "",
                """
                (SELECT COUNT(*) FROM \(table) m JOIN items i ON i.id = m.item_id
                 WHERE m.\(column) = \(id) AND i.trashed_at IS NULL)
                """
            )
        }
        return (
            """
            WITH trashed AS MATERIALIZED (
                SELECT m.\(column) AS id, COUNT(*) AS count
                FROM items i CROSS JOIN \(table) m ON m.item_id = i.id
                WHERE i.trashed_at IS NOT NULL GROUP BY m.\(column))
            """,
            """
            (SELECT COUNT(*) FROM \(table) m WHERE m.\(column) = \(id))
            - coalesce((SELECT count FROM trashed WHERE trashed.id = \(id)), 0)
            """
        )
    }

    static func collectionInfos(_ db: Database, _ ids: [CollectionID]?) throws -> [CollectionInfo] {
        var filter = ""
        var arguments = StatementArguments()
        if let ids {
            guard !ids.isEmpty else { return [] }
            filter =
                "WHERE c.id IN (\(Array(repeating: "?", count: ids.count).joined(separator: ", ")))"
            arguments = StatementArguments(ids.map(\.rawValue))
        }
        let count = memberCount(
            in: "collection_items", "collection_id", of: "c.id", all: ids == nil)
        // Those that are hidden themselves, looked up from their own short list.
        let hidden = try Row.fetchAll(
            db,
            sql: """
                SELECT m.collection_id AS id, COUNT(*) AS count
                FROM items i CROSS JOIN collection_items m ON m.item_id = i.id
                WHERE i.hidden_at IS NOT NULL AND i.trashed_at IS NULL GROUP BY m.collection_id
                """
        ).reduce(into: [String: Int]()) { $0[$1["id"]] = $1["count"] }
        return try Row.fetchAll(
            db,
            sql: """
                \(count.with)
                SELECT c.*, \(count.sql) AS item_count
                FROM collections c \(filter)
                ORDER BY coalesce((SELECT position FROM collections p WHERE p.id = c.parent_id),
                                  c.position),
                         coalesce(c.parent_id, c.id), c.parent_id IS NOT NULL, c.position, c.id
                """, arguments: arguments
        ).map { row in
            CollectionInfo(
                id: CollectionID(unchecked: row["id"]), name: row["name"],
                parentID: (row["parent_id"] as String?).map(CollectionID.init(unchecked:)),
                position: row["position"], color: row["color"],
                coverItemID: (row["cover_item_id"] as String?).map(ItemID.init(unchecked:)),
                itemCount: row["item_count"], hiddenItems: hidden[row["id"]] ?? 0,
                hiddenAt: (row["hidden_at"] as Int64?).map(Date.init(millis:)),
                createdAt: Date(millis: row["created_at"]),
                updatedAt: Date(millis: row["updated_at"]), rev: row["rev"])
        }
    }

    /// Creates a collection, optionally inside another and with a colour. Throws
    /// `nestingTooDeep` when the parent is itself nested.
    public func createCollection(
        named name: String, parent: CollectionID?, color: String?,
        context: MutationContext? = nil
    ) async throws -> (CollectionID, ActivityID?) {
        guard let name = Self.clean(name) else {
            throw StoreError.invalid("collection name is empty")
        }
        let id = CollectionID.generate(at: clock())
        let summarize: @Sendable (()) -> String? = { _ in
            ActivitySentence.createdCollection(name)
        }
        let activity = try await recordedWrite(
            "collections.create", context, summary: summarize
        ) { tx in
            if let parent {
                guard
                    let parentRow = try tx.fetchRow(
                        "collections", key: ["id": .text(parent.rawValue)])
                else { throw StoreError.notFound(parent.rawValue) }
                if (parentRow["parent_id"] ?? .null) != .null { throw StoreError.nestingTooDeep }
            }
            let position =
                try Double.fetchOne(
                    tx.db, sql: "SELECT MAX(position) FROM collections WHERE parent_id IS ?",
                    arguments: [parent?.rawValue]) ?? 0
            try tx.insert(
                "collections",
                [
                    "id": .text(id.rawValue), "name": .text(name),
                    "parent_id": .of(parent?.rawValue), "position": .real(position + 1),
                    "color": .of(color), "created_at": .int(tx.now), "updated_at": .int(tx.now),
                ])
        }.1
        return (id, activity)
    }

    /// Renames, moves, recolours, re-covers or reorders a collection. Returns nil when nothing
    /// changed.
    public func updateCollection(
        _ id: CollectionID, _ patch: CollectionPatch, expectedRev: Int64? = nil,
        context: MutationContext? = nil
    ) async throws -> ActivityID? {
        var values = SQLRow()
        if let name = patch.name {
            guard let clean = Self.clean(name) else {
                throw StoreError.invalid("collection name is empty")
            }
            values["name"] = .text(clean)
        }
        if case .set(let parent) = patch.parent { values["parent_id"] = .of(parent?.rawValue) }
        if case .set(let color) = patch.color { values["color"] = .of(color) }
        if case .set(let cover) = patch.cover { values["cover_item_id"] = .of(cover?.rawValue) }
        if let position = patch.position { values["position"] = .real(position) }
        let set = values
        return try await recordedWrite("collections.update", context) { tx in
            let key: SQLRow = ["id": .text(id.rawValue)]
            guard let row = try tx.fetchRow("collections", key: key) else {
                throw StoreError.notFound(id.rawValue)
            }
            if let expectedRev, case .int(let rev) = row["rev"] ?? .null, rev != expectedRev {
                throw StoreError.staleRevision(rev)
            }
            if case .set(let parent?) = patch.parent {
                guard
                    let parentRow = try tx.fetchRow(
                        "collections", key: ["id": .text(parent.rawValue)])
                else { throw StoreError.notFound(parent.rawValue) }
                if parent == id || (parentRow["parent_id"] ?? .null) != .null {
                    throw StoreError.nestingTooDeep
                }
            }
            var set = set
            if context?.seer == .agent, let place = patch.position {
                let parent =
                    if case .set(let parent) = patch.parent {
                        parent?.rawValue
                    } else if case .text(let parent)? = row["parent_id"] {
                        parent
                    } else { String?.none }
                set["position"] = .real(
                    try OutOfSight.position(tx.db, of: place, in: parent))
            }
            if case .set(let cover?) = patch.cover,
                try tx.fetchRow("items", key: ["id": .text(cover.rawValue)]) == nil
            {
                throw StoreError.notFound(cover.rawValue)
            }
            let changed = set.filter { (row[$0.key] ?? .null) != $0.value }
            guard !changed.isEmpty else { return }
            var update = changed
            update["updated_at"] = .int(tx.now)
            try tx.update("collections", key: key, set: update)
            tx.summary = ActivitySentence.editedCollection(
                Self.nameColumn(try tx.fetchRow("collections", key: key)))
        }.1
    }

    /// Renumbers one level's positions 1, 2, 3... in the order of `ids`, which must name every
    /// collection in sight under `parent` (nil: the top level) once; a hidden one keeps its place
    /// among them. One activity; nil when nothing moved.
    public func reorderCollections(
        under parent: CollectionID?, _ ids: [CollectionID], context: MutationContext? = nil
    ) async throws -> ActivityID? {
        try await recordedWrite("collections.reorder", context) { tx in
            tx.summary = ActivitySentence.reorderedCollections
            if let parent,
                try tx.fetchRow("collections", key: ["id": .text(parent.rawValue)]) == nil
            {
                throw StoreError.notFound(parent.rawValue)
            }
            // In one that is hidden itself they are all seen, and all named.
            let isHidden = try parent.map { try OutOfSight.hidesCollection(tx.db, $0.rawValue) }
            let level = try Row.fetchAll(
                tx.db,
                sql: """
                    SELECT id, hidden_at IS NOT NULL AND ? AS stays FROM collections
                    WHERE parent_id IS ? ORDER BY position, id
                    """, arguments: [isHidden != true, parent?.rawValue])
            for (index, id) in try Self.order(level, by: ids).enumerated() {
                let key: SQLRow = ["id": .text(id.rawValue)]
                let position = SQLValue.real(Double(index + 1))
                guard let row = try tx.fetchRow("collections", key: key),
                    (row["position"] ?? .null) != position
                else { continue }
                try tx.update(
                    "collections", key: key,
                    set: ["position": position, "updated_at": .int(tx.now)])
            }
        }.1
    }

    /// A level's ids (`id`) as `ids` puts them, which names all but those that keep their place
    /// (`stays`), each once. Throws `siblingsChanged` when it does not.
    static func order<ID: PrefixedID>(_ level: [Row], by ids: [ID]) throws -> [ID] {
        let moving = level.filter { !($0["stays"] as Bool) }.map { $0["id"] as String }
        guard Set(ids).count == ids.count, Set(moving) == Set(ids.map(\.rawValue)) else {
            throw StoreError.siblingsChanged
        }
        var next = ids.makeIterator()
        return level.compactMap { $0["stays"] ? ID(unchecked: $0["id"]) : next.next() }
    }

    /// Deletes a collection and the collections inside it; items stay. A hidden one inside stays, last at
    /// the top level and still hidden: its items would come into sight, which nobody asked for. Returns
    /// the deleted ids.
    public func deleteCollection(_ id: CollectionID, context: MutationContext? = nil) async throws
        -> ([CollectionID], ActivityID?)
    {
        try await recordedWrite("collections.delete", context) { tx -> [CollectionID] in
            guard let row = try tx.fetchRow("collections", key: ["id": .text(id.rawValue)]) else {
                throw StoreError.notFound(id.rawValue)
            }
            tx.summary = ActivitySentence.deletedCollection(Self.nameColumn(row))
            let inside = try Row.fetchAll(
                tx.db,
                sql: "SELECT id, hidden_at FROM collections WHERE parent_id = ? ORDER BY position",
                arguments: [id.rawValue])
            let kept = inside.filter { $0["hidden_at"] as Int64? != nil }
            for child in kept {
                let last = try Double.fetchOne(
                    tx.db, sql: "SELECT MAX(position) FROM collections WHERE parent_id IS NULL")
                try tx.update(
                    "collections", key: ["id": .text(child["id"])],
                    set: [
                        "parent_id": .null, "position": .real((last ?? 0) + 1),
                        "updated_at": .int(tx.now),
                    ])
            }
            let children = inside.filter { !kept.contains($0) }.map { $0["id"] as String }
            try tx.delete("collections", key: ["id": .text(id.rawValue)])
            return [id] + children.map(CollectionID.init(unchecked:))
        }
    }

    /// Adds items to a collection, appended in the given order. Duplicated ids count once.
    public func addToCollection(
        _ ids: [ItemID], _ collection: CollectionID, context: MutationContext? = nil
    ) async throws -> CollectionAddition {
        var seen = Set<ItemID>()
        let unique = ids.filter { seen.insert($0).inserted }
        let (result, activity) = try await recordedWrite("collections.addItems", context) {
            tx -> CollectionAddition in
            guard
                let row = try tx.fetchRow(
                    "collections", key: ["id": .text(collection.rawValue)])
            else { throw StoreError.notFound(collection.rawValue) }
            var result = CollectionAddition(
                added: 0, alreadyPresent: 0, missing: [], activity: nil)
            for id in unique {
                guard try tx.fetchRow("items", key: ["id": .text(id.rawValue)]) != nil else {
                    result.missing.append(id)
                    continue
                }
                if try Self.collect(&tx, id, into: collection) {
                    result.added += 1
                } else {
                    result.alreadyPresent += 1
                }
            }
            tx.summary = ActivitySentence.added(result.added, to: Self.nameColumn(row))
            return result
        }
        var addition = result
        addition.activity = activity
        return addition
    }

    /// Appends an item to a collection; false when it is already there.
    static func collect(
        _ tx: inout WriteTx, _ item: ItemID, into collection: CollectionID
    ) throws -> Bool {
        let key: SQLRow = [
            "collection_id": .text(collection.rawValue), "item_id": .text(item.rawValue),
        ]
        guard try tx.fetchRow("collection_items", key: key) == nil else { return false }
        // Asked for once in a write: every place there is read for it, a collection can hold tens of
        // thousands, and one command files thousands.
        let last =
            try tx.lastPositions[collection]
            ?? Double.fetchOne(
                tx.db, sql: "SELECT MAX(position) FROM collection_items WHERE collection_id = ?",
                arguments: [collection.rawValue]) ?? 0
        var row = key
        row["position"] = .real(last + 1)
        row["added_at"] = .int(tx.now)
        try tx.insert("collection_items", row)
        tx.lastPositions[collection] = last + 1
        return true
    }

    /// Takes items out of a collection. Duplicated ids count once.
    public func removeFromCollection(
        _ ids: [ItemID], _ collection: CollectionID, context: MutationContext? = nil
    ) async throws -> Removal {
        var seen = Set<ItemID>()
        let unique = ids.filter { seen.insert($0).inserted }
        let (result, activity) = try await recordedWrite("collections.removeItems", context) {
            tx -> Removal in
            guard
                let row = try tx.fetchRow(
                    "collections", key: ["id": .text(collection.rawValue)])
            else { throw StoreError.notFound(collection.rawValue) }
            var result = Removal(removed: 0, absent: 0, activity: nil)
            for id in unique {
                let key: SQLRow = [
                    "collection_id": .text(collection.rawValue), "item_id": .text(id.rawValue),
                ]
                if try tx.fetchRow("collection_items", key: key) != nil {
                    try tx.delete("collection_items", key: key)
                    result.removed += 1
                } else {
                    result.absent += 1
                }
            }
            tx.summary = ActivitySentence.removed(result.removed, from: Self.nameColumn(row))
            return result
        }
        var removal = result
        removal.activity = activity
        return removal
    }

    // MARK: Tags

    /// Tags with colour, time and live item counts, by name ignoring case. Pass ids to read
    /// only those. An item out of sight counts for none, and a tag that only such items carry is not
    /// listed: it is there when asked for by its id. Nor is an empty one to an agent, unless an agent
    /// made it.
    public func tagInfos(_ ids: [TagID]? = nil, for seer: Seer = .person) async throws -> [TagInfo]
    {
        try await pool.read { db in
            var filter = ""
            var arguments = StatementArguments()
            if let ids {
                guard !ids.isEmpty else { return [] }
                filter =
                    "WHERE t.id IN (\(Array(repeating: "?", count: ids.count).joined(separator: ", ")))"
                arguments = StatementArguments(ids.map(\.rawValue))
            }
            let count = Self.memberCount(in: "item_tags", "tag_id", of: "t.id", all: ids == nil)
            var unseen: [String: Int] = [:]
            var leftOut = Set<String>()
            if try OutOfSight.isAny(db) {
                for row in try Row.fetchAll(
                    db,
                    sql: """
                        SELECT t.tag_id, SUM(i.trashed_at IS NULL) AS count
                        FROM item_tags t CROSS JOIN items i ON i.id = t.item_id
                        WHERE t.item_id IN (\(OutOfSight.items)) GROUP BY t.tag_id
                        """)
                { unseen[row["tag_id"]] = row["count"] }
                if ids == nil { leftOut = try String.fetchSet(db, sql: OutOfSight.tags) }
            }
            if ids == nil, seer == .agent {
                leftOut.formUnion(try String.fetchSet(db, sql: OutOfSight.emptyTags))
            }
            return try Row.fetchAll(
                db,
                sql: """
                    \(count.with)
                    SELECT t.*, \(count.sql) AS item_count
                    FROM tags t \(filter) ORDER BY t.name_key, t.id
                    """, arguments: arguments
            ).filter { !leftOut.contains($0["id"]) }.map { row in
                TagInfo(
                    id: TagID(unchecked: row["id"]), name: row["name"], color: row["color"],
                    itemCount: row["item_count"] - (unseen[row["id"]] ?? 0),
                    createdAt: Date(millis: row["created_at"]),
                    rev: row["rev"])
            }
        }
    }

    /// Tags items by tag name, creating the tag when no tag has the name (ignoring case). When
    /// none of the items exist it throws `itemsMissing` and creates nothing; otherwise missing
    /// items are listed. A user tag replaces an automatic or agent one on the same item.
    public func tagItems(
        named name: String, _ ids: [ItemID], origin: TagOrigin = .user,
        confidence: Double? = nil, context: MutationContext? = nil
    ) async throws -> Tagging {
        guard let name = Self.clean(name) else { throw StoreError.invalid("tag name is empty") }
        var seen = Set<ItemID>()
        let unique = ids.filter { seen.insert($0).inserted }
        let (result, activity) = try await recordedWrite("tags.add", context) { tx -> Tagging in
            var missing: [ItemID] = []
            var present: [ItemID] = []
            for id in unique {
                if try tx.fetchRow("items", key: ["id": .text(id.rawValue)]) != nil {
                    present.append(id)
                } else {
                    missing.append(id)
                }
            }
            if present.isEmpty { throw StoreError.itemsMissing(missing.map(\.rawValue)) }
            let (tag, created) = try Self.ensureTag(&tx, name)
            // One it does not know of is new to an agent, by the name it gave.
            let isUnseen =
                try !created && context?.seer == .agent
                && !OutOfSight.among(tx.db, [tag.rawValue]).isEmpty
            var result = Tagging(
                tag: tag, created: created || isUnseen, added: 0, alreadyTagged: 0,
                missing: missing,
                activity: nil)
            for id in present {
                if try Self.tag(&tx, id, tag, origin: origin, confidence: confidence) {
                    result.added += 1
                } else {
                    result.alreadyTagged += 1
                }
            }
            // The tag's name as stored, which may differ in case from the one asked for.
            let row = try tx.fetchRow("tags", key: ["id": .text(tag.rawValue)])
            tx.summary = ActivitySentence.tagged(
                result.added, with: isUnseen ? name : Self.nameColumn(row))
            if isUnseen { result.newAs = Tagging.NewTag(name: name, at: Date(millis: tx.now)) }
            return result
        }
        var tagging = result
        tagging.activity = activity
        return tagging
    }

    /// The tag with this name (ignoring case), created when missing.
    static func ensureTag(_ tx: inout WriteTx, _ name: String) throws -> (TagID, Bool) {
        let key = tagKey(name)
        if let existing = try String.fetchOne(
            tx.db, sql: "SELECT id FROM tags WHERE name_key = ?", arguments: [key])
        {
            return (TagID(unchecked: existing), false)
        }
        let id = TagID.generate(at: Date(millis: tx.now))
        try tx.insert(
            "tags",
            [
                "id": .text(id.rawValue), "name": .text(name), "name_key": .text(key),
                "created_at": .int(tx.now),
            ])
        return (id, true)
    }

    /// Tags one item; false when it already had the tag. A user tag replaces a suggestion.
    static func tag(
        _ tx: inout WriteTx, _ item: ItemID, _ tag: TagID, origin: TagOrigin, confidence: Double?
    ) throws -> Bool {
        let key: SQLRow = ["item_id": .text(item.rawValue), "tag_id": .text(tag.rawValue)]
        if let current = try tx.fetchRow("item_tags", key: key) {
            if origin == .user, current["origin"] != .text(TagOrigin.user.rawValue) {
                try tx.update(
                    "item_tags", key: key, set: ["origin": .text("user"), "confidence": .null])
            }
            return false
        }
        var row = key
        row["origin"] = .text(origin.rawValue)
        row["confidence"] = origin == .user ? .null : .of(confidence)
        row["added_at"] = .int(tx.now)
        try tx.insert("item_tags", row)
        return true
    }

    /// Removes a tag from items; the tag stays. Throws `notFound` for a missing tag.
    public func untagItems(_ tag: TagID, _ ids: [ItemID], context: MutationContext? = nil)
        async throws -> Removal
    {
        var seen = Set<ItemID>()
        let unique = ids.filter { seen.insert($0).inserted }
        let (result, activity) = try await recordedWrite("tags.remove", context) { tx -> Removal in
            guard let row = try tx.fetchRow("tags", key: ["id": .text(tag.rawValue)]) else {
                throw StoreError.notFound(tag.rawValue)
            }
            var result = Removal(removed: 0, absent: 0, activity: nil)
            for id in unique {
                let key: SQLRow = ["item_id": .text(id.rawValue), "tag_id": .text(tag.rawValue)]
                if try tx.fetchRow("item_tags", key: key) != nil {
                    try tx.delete("item_tags", key: key)
                    result.removed += 1
                } else {
                    result.absent += 1
                }
            }
            tx.summary = ActivitySentence.untagged(result.removed, Self.nameColumn(row))
            return result
        }
        var removal = result
        removal.activity = activity
        return removal
    }

    /// Renames a tag. Throws `nameTaken` with the other tag's id when another tag has the name
    /// (ignoring case).
    public func renameTag(_ id: TagID, to name: String, context: MutationContext? = nil)
        async throws -> ActivityID?
    {
        guard let name = Self.clean(name) else { throw StoreError.invalid("tag name is empty") }
        let key = Self.tagKey(name)
        return try await recordedWrite("tags.rename", context) { tx in
            guard let row = try tx.fetchRow("tags", key: ["id": .text(id.rawValue)]) else {
                throw StoreError.notFound(id.rawValue)
            }
            tx.summary = ActivitySentence.renamedTag(Self.nameColumn(row), to: name)
            if let other = try String.fetchOne(
                tx.db, sql: "SELECT id FROM tags WHERE name_key = ? AND id != ?",
                arguments: [key, id.rawValue])
            {
                throw StoreError.nameTaken(other)
            }
            try tx.update(
                "tags", key: ["id": .text(id.rawValue)],
                set: ["name": .text(name), "name_key": .text(key)])
        }.1
    }

    /// Sets or clears a tag's colour (`#rrggbb`). With `expectedRev`, throws `staleRevision`
    /// unless the tag is still at that revision. Nil when the colour was already this.
    public func setTagColor(
        _ id: TagID, _ color: String?, expectedRev: Int64? = nil,
        context: MutationContext? = nil
    ) async throws -> ActivityID? {
        try await recordedWrite("tags.update", context) { tx in
            guard let row = try tx.fetchRow("tags", key: ["id": .text(id.rawValue)]) else {
                throw StoreError.notFound(id.rawValue)
            }
            tx.summary = ActivitySentence.editedTag(Self.nameColumn(row))
            if let expectedRev, case .int(let rev) = row["rev"] ?? .null, rev != expectedRev {
                throw StoreError.staleRevision(rev)
            }
            try tx.update("tags", key: ["id": .text(id.rawValue)], set: ["color": .of(color)])
        }.1
    }

    /// Deletes a tag and removes it from every item. Returns how many items it was on. One that items out
    /// of sight carry too stays on those, when an agent deletes it.
    public func deleteTag(_ id: TagID, context: MutationContext? = nil) async throws
        -> (untagged: Int, activity: ActivityID?)
    {
        let (count, activity) = try await recordedWrite("tags.delete", context) { tx -> Int in
            guard let row = try tx.fetchRow("tags", key: ["id": .text(id.rawValue)]) else {
                throw StoreError.notFound(id.rawValue)
            }
            tx.summary = ActivitySentence.deletedTag(Self.nameColumn(row))
            if context?.seer == .agent, try OutOfSight.isAny(tx.db) {
                let on = try Row.fetchAll(
                    tx.db,
                    sql: """
                        SELECT item_id, item_id IN (\(OutOfSight.items)) AS unseen
                        FROM item_tags WHERE tag_id = ?
                        """, arguments: [id.rawValue])
                if on.contains(where: { $0["unseen"] }) {
                    let seen = on.filter { !($0["unseen"] as Bool) }
                    for one in seen {
                        try tx.delete(
                            "item_tags",
                            key: ["item_id": .text(one["item_id"]), "tag_id": .text(id.rawValue)])
                    }
                    return seen.count
                }
            }
            let count =
                try Int.fetchOne(
                    tx.db, sql: "SELECT COUNT(*) FROM item_tags WHERE tag_id = ?",
                    arguments: [id.rawValue]) ?? 0
            try tx.delete("tags", key: ["id": .text(id.rawValue)])
            return count
        }
        return (count, activity)
    }
}
