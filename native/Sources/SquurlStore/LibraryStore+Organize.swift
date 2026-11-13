import Foundation
import GRDB
import SquurlModels

extension LibraryStore {
    // MARK: Collections

    /// Creates a collection, optionally inside another. Collections nest one level only.
    public func createCollection(
        named name: String, parent: CollectionID? = nil, context: MutationContext? = nil
    ) async throws -> CollectionID {
        guard let name = Self.clean(name) else {
            throw StoreError.invalid("collection name is empty")
        }
        let id = CollectionID.generate(at: clock())
        try await write("collections.create", context) { tx in
            if let parent {
                guard
                    let parentRow = try tx.fetchRow(
                        "collections", key: ["id": .text(parent.rawValue)])
                else { throw StoreError.notFound(parent.rawValue) }
                if (parentRow["parent_id"] ?? .null) != .null { throw StoreError.nestingTooDeep }
            }
            let position =
                try Double.fetchOne(
                    tx.db,
                    sql: "SELECT MAX(position) FROM collections WHERE parent_id IS ?",
                    arguments: [parent?.rawValue]) ?? 0
            try tx.insert(
                "collections",
                [
                    "id": .text(id.rawValue), "name": .text(name),
                    "parent_id": .of(parent?.rawValue),
                    "position": .real(position + 1), "created_at": .int(tx.now),
                    "updated_at": .int(tx.now),
                ])
        }
        return id
    }

    /// Renames a collection.
    public func renameCollection(
        _ id: CollectionID, to name: String, context: MutationContext? = nil
    ) async throws {
        guard let name = Self.clean(name) else {
            throw StoreError.invalid("collection name is empty")
        }
        try await write("collections.rename", context) { tx in
            try tx.update(
                "collections", key: ["id": .text(id.rawValue)],
                set: ["name": .text(name), "updated_at": .int(tx.now)])
        }
    }

    /// Adds items to a collection, appending them in the given order. Items already in it stay put.
    public func addItems(
        _ ids: [ItemID], to collection: CollectionID, context: MutationContext? = nil
    ) async throws {
        try await write("collections.addItems", context) { tx in
            guard try tx.fetchRow("collections", key: ["id": .text(collection.rawValue)]) != nil
            else { throw StoreError.notFound(collection.rawValue) }
            var position =
                try Double.fetchOne(
                    tx.db,
                    sql: "SELECT MAX(position) FROM collection_items WHERE collection_id = ?",
                    arguments: [collection.rawValue]) ?? 0
            for id in ids {
                let key: SQLRow = [
                    "collection_id": .text(collection.rawValue), "item_id": .text(id.rawValue),
                ]
                guard try tx.fetchRow("collection_items", key: key) == nil else { continue }
                guard try tx.fetchRow("items", key: ["id": .text(id.rawValue)]) != nil else {
                    throw StoreError.notFound(id.rawValue)
                }
                position += 1
                var row = key
                row["position"] = .real(position)
                row["added_at"] = .int(tx.now)
                try tx.insert("collection_items", row)
            }
        }
    }

    /// Removes items from a collection. The items themselves are untouched.
    public func removeItems(
        _ ids: [ItemID], from collection: CollectionID, context: MutationContext? = nil
    ) async throws {
        try await write("collections.removeItems", context) { tx in
            for id in ids {
                try tx.delete(
                    "collection_items",
                    key: [
                        "collection_id": .text(collection.rawValue), "item_id": .text(id.rawValue),
                    ])
            }
        }
    }

    /// All collections, parents before their children, in position order.
    public func collections() async throws -> [CollectionRecord] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT c.*, (SELECT COUNT(*) FROM collection_items ci
                                 WHERE ci.collection_id = c.id) AS item_count
                    FROM collections c
                    ORDER BY coalesce((SELECT position FROM collections p WHERE p.id = c.parent_id),
                                      c.position),
                             c.parent_id IS NOT NULL, c.position
                    """
            ).map { row in
                CollectionRecord(
                    id: CollectionID(unchecked: row["id"]), name: row["name"],
                    parentID: (row["parent_id"] as String?).map(CollectionID.init(unchecked:)),
                    position: row["position"], itemCount: row["item_count"], rev: row["rev"])
            }
        }
    }

    // MARK: Tags

    /// Tags items, creating the tag if no tag has that name (names ignore case and Unicode
    /// normalisation). A user tag
    /// replaces an automatic or agent suggestion on the same item. Returns the tag's id.
    @discardableResult
    public func addTag(
        named name: String, to ids: [ItemID], origin: TagOrigin = .user,
        confidence: Double? = nil, context: MutationContext? = nil
    ) async throws -> TagID {
        guard let name = Self.clean(name) else { throw StoreError.invalid("tag name is empty") }
        if let confidence, !(0...1).contains(confidence) {
            throw StoreError.invalid("confidence must be between 0 and 1")
        }
        let newID = TagID.generate(at: clock())
        return try await write("tags.add", context) { tx in
            let tagID: TagID
            let key = Self.tagKey(name)
            if let existing = try String.fetchOne(
                tx.db, sql: "SELECT id FROM tags WHERE name_key = ?", arguments: [key])
            {
                tagID = TagID(unchecked: existing)
            } else {
                tagID = newID
                try tx.insert(
                    "tags",
                    [
                        "id": .text(newID.rawValue), "name": .text(name), "name_key": .text(key),
                        "created_at": .int(tx.now),
                    ])
            }
            for id in ids {
                guard try tx.fetchRow("items", key: ["id": .text(id.rawValue)]) != nil else {
                    throw StoreError.notFound(id.rawValue)
                }
                let key: SQLRow = ["item_id": .text(id.rawValue), "tag_id": .text(tagID.rawValue)]
                if let current = try tx.fetchRow("item_tags", key: key) {
                    if origin == .user, current["origin"] != .text(TagOrigin.user.rawValue) {
                        try tx.update(
                            "item_tags", key: key,
                            set: ["origin": .text("user"), "confidence": .null])
                    }
                    continue
                }
                var row = key
                row["origin"] = .text(origin.rawValue)
                row["confidence"] = .of(confidence)
                row["added_at"] = .int(tx.now)
                try tx.insert("item_tags", row)
            }
            return tagID
        }
    }

    /// The key tag names are unique on: case-folded, then NFC-normalised.
    static func tagKey(_ name: String) -> String {
        name.folding(options: [.caseInsensitive, .widthInsensitive], locale: nil)
            .precomposedStringWithCanonicalMapping
    }

    /// Removes a tag from items. The tag itself stays (with fewer items).
    public func removeTag(_ tag: TagID, from ids: [ItemID], context: MutationContext? = nil)
        async throws
    {
        try await write("tags.remove", context) { tx in
            for id in ids {
                try tx.delete(
                    "item_tags",
                    key: ["item_id": .text(id.rawValue), "tag_id": .text(tag.rawValue)])
            }
        }
    }

    /// All tags by name, with how many items carry each.
    public func tags() async throws -> [TagRecord] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT t.id, t.name, t.rev,
                           (SELECT COUNT(*) FROM item_tags it WHERE it.tag_id = t.id) AS item_count
                    FROM tags t ORDER BY t.name
                    """
            ).map { row in
                TagRecord(
                    id: TagID(unchecked: row["id"]), name: row["name"],
                    itemCount: row["item_count"], rev: row["rev"])
            }
        }
    }
}
