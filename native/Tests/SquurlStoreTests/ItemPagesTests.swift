import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Which items a filter gives, in which order, whichever way SQLite goes about it: from a small
/// collection, tag, Trash or set of hidden items, or through the library in order for a large one.
/// What is expected is worked out here from the same facts, without SQL.
@Suite struct ItemPagesTests {
    /// What is known of item `n`. Dates and view counts repeat, so ties are broken by id.
    struct Fact {
        let n: Int
        var id: ItemID { ItemID(unchecked: String(format: "itm_01K7%022d", n)) }
        var addedAt: Int { 1_000 + (n * 7919 % 900) }
        var views: Int { n % 13 }
        var isTrashed: Bool { n % 97 == 0 }
        var isHidden: Bool { n % 53 == 0 }
        /// Collections and tags: the first few (small), and nearly all (too large to start from).
        var isRare: Bool { n % 101 < 2 }
        var isCommon: Bool { n % 20 != 0 }
        var isNote: Bool { n % 3 == 0 }
    }

    static let facts = (1...2_600).map(Fact.init)
    static let rare = "01K70000000000000000000001"
    static let common = "01K70000000000000000000002"

    static func collection(_ id: String) -> CollectionID { CollectionID(unchecked: "col_" + id) }
    static func tag(_ id: String) -> TagID { TagID(unchecked: "tag_" + id) }

    private func library(_ dir: TempDir) async throws -> LibraryStore {
        let store = try makeStore(dir)
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO collections (id, name, created_at, updated_at, rev)
                    VALUES ('col_\(Self.rare)', 'a', 0, 0, 0), ('col_\(Self.common)', 'b', 0, 0, 0);
                    INSERT INTO tags (id, name, created_at, rev)
                    VALUES ('tag_\(Self.rare)', 'a', 0, 0), ('tag_\(Self.common)', 'b', 0, 0);
                    """)
            for fact in Self.facts {
                let id = fact.id.rawValue
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, title, width, height, added_at, updated_at,
                                           view_count, trashed_at, hidden_at, rev)
                        VALUES (?, ?, 'frame', 1, 1, ?, 0, ?, ?, ?, 0)
                        """,
                    arguments: [
                        id, fact.isNote ? "note" : "image", fact.addedAt, fact.views,
                        fact.isTrashed ? 5 : nil, fact.isHidden ? 5 : nil,
                    ])
                for (part, isIn) in [(Self.rare, fact.isRare), (Self.common, fact.isCommon)]
                where isIn {
                    try db.execute(
                        sql: """
                            INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                            VALUES (?, ?, 0, 0)
                            """, arguments: ["col_" + part, id])
                }
            }
            // Tagged one item further on, so that a tag and a collection are not the same set.
            for fact in Self.facts.dropLast() {
                for (part, isIn) in [(Self.rare, fact.isRare), (Self.common, fact.isCommon)]
                where isIn {
                    try db.execute(
                        sql: """
                            INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                            VALUES (?, ?, 'user', 0, 0)
                            """, arguments: [Fact(n: fact.n + 1).id.rawValue, "tag_" + part])
                }
            }
        }
        return store
    }

    private func expected(_ filter: ItemFilter, _ sort: ItemSort) -> [ItemID] {
        let matches = Self.facts.filter { fact in
            let inScope =
                switch filter.scope {
                case .library: !fact.isTrashed && !fact.isHidden
                case .unsorted: !fact.isTrashed && !fact.isHidden && !fact.isRare && !fact.isCommon
                case .hidden: !fact.isTrashed && fact.isHidden
                case .trash: fact.isTrashed
                case .all: !fact.isTrashed
                }
            let before = Fact(n: fact.n - 1)
            return inScope
                && (!filter.collections.contains(Self.collection(Self.rare)) || fact.isRare)
                && (!filter.collections.contains(Self.collection(Self.common)) || fact.isCommon)
                && (!filter.tags.contains(Self.tag(Self.rare)) || fact.n > 1 && before.isRare)
                && (!filter.tags.contains(Self.tag(Self.common)) || fact.n > 1 && before.isCommon)
                && (filter.kinds.map { $0.contains(fact.isNote ? .note : .image) } ?? true)
        }
        let ordered = matches.sorted { a, b in
            switch sort {
            // Without a color, without words and without a rule for places, as newest.
            case .newest, .nearestColor, .bestMatch, .byColor, .byLikeness:
                (a.addedAt, a.id.rawValue) > (b.addedAt, b.id.rawValue)
            case .oldest: (a.addedAt, a.id.rawValue) < (b.addedAt, b.id.rawValue)
            case .mostViewed: (a.views, a.id.rawValue) > (b.views, b.id.rawValue)
            }
        }
        return ordered.map(\.id)
    }

    @Test func everyWayOfReadingAPartGivesTheSameItemsInTheSameOrder() async throws {
        let dir = try TempDir()
        let store = try await library(dir)
        let parts = [[], [Self.rare], [Self.common], [Self.rare, Self.common]]
        var sizes = Set<Bool>()
        for scope in [ItemFilter.Scope.library, .unsorted, .hidden, .trash, .all] {
            for collections in parts {
                for tags in parts {
                    for sort in [ItemSort.newest, .oldest, .mostViewed, .bestMatch, .byColor] {
                        var filter = ItemFilter(
                            scope: scope, collections: Set(collections.map(Self.collection)),
                            tags: Set(tags.map(Self.tag)))
                        if sort == .oldest { filter.kinds = [.image] }
                        let wanted = expected(filter, sort)
                        var found: [ItemID] = []
                        var cursor: PageCursor?
                        repeat {
                            let page = try await store.queryLayout(
                                filter, sort: sort, after: cursor, limit: found.isEmpty ? 7 : 900)
                            #expect(page.total == wanted.count, "\(filter) \(sort)")
                            found += page.rows.map(\.id)
                            cursor = page.next
                        } while cursor != nil
                        #expect(found == wanted, "\(filter) \(sort)")
                        sizes.insert(wanted.isEmpty)
                    }
                }
            }
        }
        #expect(sizes == [true, false])
        // Both ways were gone: there is a part on each side of the line.
        let common = Self.facts.filter(\.isCommon).count
        #expect(common > LibraryStore.smallPart)
        try await store.close()
    }
}
