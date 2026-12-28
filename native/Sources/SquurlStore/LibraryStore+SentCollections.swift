import Foundation
import GRDB
import SquurlModels

// A collection saved as one file (packages/api README, "A collection as one file"). On its way out: what
// it holds, as the library has it. Which of it goes along, and in what words, the core decides. On its
// way in: what the library has of it already.

/// A collection with those inside it, for a file.
public struct SentCollection: Sendable {
    public struct Collection: Sendable, Hashable {
        public var name: String
        public var color: String?
        public var cover: ItemID?
    }

    public struct Item: Sendable, Hashable {
        public var id: ItemID
        public var kind: ItemKind
        public var title: String?
        /// Of a note, its words.
        public var note: String?
        public var url: String?
        public var sourceURL: String?
        public var sourceTitle: String?
        public var author: String?
        public var fileName: String?
        public var mime: String?
        public var byteSize: Int64?
        /// Its original, or a link's picture, where it lies inside the library; nil when the row names
        /// none.
        public var file: URL?
        /// `0xRRGGBB`: what stands in its picture's place in the grid; nil while there is none.
        public var ground: UInt32?
        public var isHidden: Bool
        /// 0 for the collection itself, n for the nth inside it.
        public var places: [Int]
        /// Those a person or an agent gave it.
        public var tags: [String]
        public var details: [DetailRecord]
        public var description: SentDescription?
    }

    public var collection: Collection
    public var inside: [Collection]
    /// All that are not in the Trash, each once, the newest first, as the grid shows them.
    public var items: [Item]
    /// How many more a hidden collection inside it holds, which stays out with them. Only a person
    /// is told.
    public var unseen = 0
}

extension LibraryStore {
    /// Nil when there is no such collection. A hidden one inside it stays out; what is hidden is sent by
    /// itself.
    public func sentCollection(_ id: CollectionID, for seer: Seer = .person) async throws
        -> SentCollection?
    {
        let package = self.package
        return try await pool.read { db in
            let all = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, name, color, cover_item_id, hidden_at FROM collections
                    WHERE id = ?1 OR parent_id = ?1
                    ORDER BY id <> ?1, position, id
                    """, arguments: [id.rawValue])
            let isHidden = try OutOfSight.hidesCollection(db, id.rawValue)
            let rows = all.filter { isHidden || $0["hidden_at"] as Int64? == nil }
            guard let first = rows.first, first["id"] as String == id.rawValue else { return nil }
            let collections = rows.map {
                SentCollection.Collection(
                    name: $0["name"], color: $0["color"],
                    cover: ($0["cover_item_id"] as String?).map(ItemID.init(unchecked:)))
            }
            var places: [String: [Int]] = [:]
            for (at, row) in rows.enumerated() {
                for item in try String.fetchAll(
                    db, sql: "SELECT item_id FROM collection_items WHERE collection_id = ?",
                    arguments: [row["id"] as String])
                {
                    places[item, default: []].append(at)
                }
            }
            let ids = try Self.jsonList(Array(places.keys))
            var tags: [String: [String]] = [:]
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT it.item_id, t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id
                    WHERE it.item_id IN (SELECT value FROM json_each(?)) AND it.origin <> ?
                    ORDER BY it.added_at, t.name_key
                    """, arguments: [ids, TagOrigin.auto.rawValue])
            {
                tags[row["item_id"], default: []].append(row["name"])
            }
            let details = Dictionary(
                grouping: try Self.details(db, of: Array(places.keys)), by: \.itemID.rawValue)
            let told = try Self.descriptions(db, of: Array(places.keys))
            let items = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, kind, title, note, url, source_url, source_title, author, original_name,
                        mime, byte_size, original_path, placeholder, hidden_at
                    FROM items WHERE id IN (SELECT value FROM json_each(?)) AND trashed_at IS NULL
                    ORDER BY added_at DESC, id DESC
                    """, arguments: [ids]
            ).map { row -> SentCollection.Item in
                let id: String = row["id"]
                return SentCollection.Item(
                    id: ItemID(unchecked: id), kind: ItemKind(rawValue: row["kind"]) ?? .file,
                    title: row["title"], note: row["note"], url: row["url"],
                    sourceURL: row["source_url"], sourceTitle: row["source_title"],
                    author: row["author"], fileName: row["original_name"], mime: row["mime"],
                    byteSize: row["byte_size"],
                    file: Self.insidePackage(row["original_path"], package),
                    ground: (row["placeholder"] as Int64?).map { UInt32(truncatingIfNeeded: $0) },
                    isHidden: row["hidden_at"] as Int64? != nil, places: places[id] ?? [0],
                    tags: tags[id] ?? [], details: details[id] ?? [],
                    description: told[id].flatMap(SentDescription.init))
            }
            var sent = SentCollection(
                collection: collections[0], inside: Array(collections.dropFirst()), items: items)
            if seer == .person, rows.count < all.count {
                sent.unseen =
                    try Int.fetchOne(
                        db,
                        sql: """
                            SELECT COUNT(DISTINCT i.id) FROM collections c
                                JOIN collection_items m ON m.collection_id = c.id
                                JOIN items i ON i.id = m.item_id
                            WHERE c.parent_id = ?1 AND c.hidden_at IS NOT NULL AND i.trashed_at IS NULL
                                AND i.id NOT IN (SELECT value FROM json_each(?2))
                            """, arguments: [id.rawValue, ids]) ?? 0
            }
            return sent
        }
    }
}

// MARK: - What is there already

/// What the items of a collection file are known by here, as every add knows them.
public struct SentKeys: Sendable {
    /// SHA-256 of the originals.
    public var digests: [String] = []
    public var addresses: [String] = []
    /// What the notes say.
    public var words: [String] = []

    public init() {}
}

extension LibraryStore {
    /// Which of them the library has, and its collections at the top with `name`, the one that holds
    /// most of them first.
    public func held(_ keys: SentKeys, named name: String) async throws -> (
        held: API.MoveHeld, sameName: [API.MoveSameName]
    ) {
        let content =
            keys.addresses.map { "url:" + $0 }
            + keys.words.map { "note:" + Self.sha256(Data($0.utf8)) }
        let lists = [
            try Self.jsonList(keys.digests), try Self.jsonList(content),
            try Self.jsonList(keys.words),
        ]
        return try await pool.read { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, hidden_at IS NOT NULL AS hidden, trashed_at IS NOT NULL AS trashed
                        FROM items WHERE sha256 IN (SELECT value FROM json_each(?))
                    UNION SELECT id, hidden_at IS NOT NULL, trashed_at IS NOT NULL
                        FROM items WHERE content_key IN (SELECT value FROM json_each(?))
                    UNION SELECT id, hidden_at IS NOT NULL, trashed_at IS NOT NULL
                        FROM items WHERE kind = 'note' AND note IN (SELECT value FROM json_each(?))
                    """, arguments: StatementArguments(lists))
            // What is out of sight counts for nobody: a person may be showing the screen.
            let out = try OutOfSight.among(db, Set(rows.map { $0["id"] as String }))
            let there = rows.filter { !out.contains($0["id"]) }
            let known = Set(there.map { $0["id"] as String })
            var same: [API.MoveSameName] = []
            for id in try Self.collections(db, named: name) {
                let items = try String.fetchAll(
                    db,
                    sql: """
                        SELECT DISTINCT ci.item_id FROM collections c
                        JOIN collection_items ci ON ci.collection_id = c.id
                        JOIN items i ON i.id = ci.item_id
                        WHERE (c.id = ?1 OR c.parent_id = ?1) AND i.trashed_at IS NULL
                        """, arguments: [id])
                same.append(
                    API.MoveSameName(
                        id: CollectionID(unchecked: id), items: items.count,
                        shared: items.count(where: known.contains)))
            }
            // Those that share as much stay in the order of the sidebar.
            let order = same.enumerated().sorted {
                ($1.element.shared, $0.offset) < ($0.element.shared, $1.offset)
            }
            return (
                API.MoveHeld(
                    items: there.count, hidden: there.count { $0["hidden"] },
                    trashed: there.count { $0["trashed"] }),
                order.map(\.element)
            )
        }
    }

    /// The note that says just this now. One is known by the words it was added with, and those may have
    /// been changed since; in a collection file are those it has.
    static func note(_ db: Database, saying words: String, for seer: Seer) throws -> ItemAddOutcome?
    {
        try Row.fetchAll(
            db.cachedStatement(
                sql: """
                    SELECT id, hidden_at IS NOT NULL AS hidden, trashed_at IS NOT NULL AS trashed
                    FROM items WHERE kind = 'note' AND note = ? ORDER BY rid
                    """), arguments: [words]
        ).first { try seer == .person || !OutOfSight.hidesItem(db, $0["id"]) }.map {
            .duplicate(ItemID(unchecked: $0["id"]), trashed: $0["trashed"], hidden: $0["hidden"])
        }
    }

    /// The collections at the top that are called so, as the sidebar shows them: no hidden one.
    private static func collections(_ db: Database, named name: String) throws -> [String] {
        let name = foldedCollection(name)
        return try Row.fetchAll(
            db,
            sql: """
                SELECT id, name FROM collections WHERE parent_id IS NULL AND hidden_at IS NULL
                ORDER BY position, id
                """
        ).filter { foldedCollection($0["name"]) == name }.map { $0["id"] }
    }

    /// `name`, or with the first number that makes it one no collection at the top has. A hidden one does
    /// not count: a number would tell of it.
    public func freeCollectionName(_ name: String) async throws -> String {
        let taken = try await pool.read { db in
            Set(
                try String.fetchAll(
                    db,
                    sql: """
                        SELECT name FROM collections WHERE parent_id IS NULL AND hidden_at IS NULL
                        """
                )
                .map(Self.foldedCollection))
        }
        guard taken.contains(Self.foldedCollection(name)) else { return name }
        for number in 2... {
            let ending = " \(number)"
            var start = name
            while start.utf16.count + ending.utf16.count > 200 { start.removeLast() }
            if !taken.contains(Self.foldedCollection(start + ending)) { return start + ending }
        }
        return name
    }

    /// As the Finder tells names apart on a disk that does not mind capitals.
    public static func foldedCollection(_ name: String) -> String {
        name.precomposedStringWithCanonicalMapping.lowercased()
    }
}
