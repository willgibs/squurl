import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// What hidden collections take out of sight, against working it out by hand from whole tables, while a
/// library changes in every way that can alter it.
@Suite struct OutOfSightTests {
    /// Reads whole tables and works it out in memory.
    private struct Told: Sendable {
        var collections = Set<String>()
        var items = Set<String>()
        var tags = Set<String>()
        var library = Set<String>()
        var hidden = Set<String>()
        var trashed = Set<String>()
        /// The items each tag in sight has that are in sight and not in the Trash.
        var tagged: [String: Int] = [:]

        init(_ db: Database) throws {
            let rows = try Row.fetchAll(db, sql: "SELECT id, parent_id, hidden_at FROM collections")
            let own = Set(
                rows.filter { $0["hidden_at"] as Int64? != nil }.map { $0["id"] as String })
            for row in rows {
                let parent: String? = row["parent_id"]
                if own.contains(row["id"]) || parent.map(own.contains) == true {
                    collections.insert(row["id"])
                }
            }
            var places: [String: Set<String>] = [:]
            for row in try Row.fetchAll(db, sql: "SELECT * FROM collection_items") {
                places[row["item_id"], default: []].insert(row["collection_id"])
            }
            for (item, places) in places where places.isSubset(of: collections) {
                items.insert(item)
            }
            for row in try Row.fetchAll(db, sql: "SELECT id, trashed_at, hidden_at FROM items") {
                let id: String = row["id"]
                if row["trashed_at"] as Int64? != nil {
                    trashed.insert(id)
                } else if row["hidden_at"] as Int64? != nil {
                    hidden.insert(id)
                } else if !items.contains(id) {
                    library.insert(id)
                }
            }
            var carried: [String: Set<String>] = [:]
            for row in try Row.fetchAll(db, sql: "SELECT * FROM item_tags") {
                carried[row["tag_id"], default: []].insert(row["item_id"])
            }
            for id in try String.fetchAll(db, sql: "SELECT id FROM tags") {
                let all = carried[id] ?? []
                if !all.isEmpty, all.isSubset(of: items) {
                    tags.insert(id)
                } else {
                    tagged[id] = all.subtracting(items).subtracting(trashed).count
                }
            }
        }
    }

    private func check(_ store: LibraryStore, _ step: String) async throws {
        let told = try await store.pool.read { db in try Told(db) }
        func rows(_ filter: ItemFilter) async throws -> Set<String> {
            let page = try await store.queryLayout(filter)
            #expect(page.total == page.rows.count, "\(step)")
            return Set(page.rows.map(\.id.rawValue))
        }
        func seen(_ scope: ItemFilter.Scope, _ seer: Seer) -> ItemFilter {
            var filter = ItemFilter(scope: scope)
            filter.seer = seer
            return filter
        }
        #expect(try await rows(seen(.library, .person)) == told.library, "\(step)")
        #expect(try await rows(seen(.hidden, .person)) == told.hidden, "\(step)")
        #expect(try await rows(seen(.trash, .person)) == told.trashed, "\(step)")
        #expect(try await rows(seen(.library, .agent)) == told.library, "\(step)")
        #expect(
            try await rows(seen(.hidden, .agent)) == told.hidden.subtracting(told.items), "\(step)")
        #expect(
            try await rows(seen(.trash, .agent)) == told.trashed.subtracting(told.items), "\(step)")
        #expect(
            try await rows(seen(.all, .agent))
                == told.library.union(told.hidden.subtracting(told.items)), "\(step)")

        let counts = try await store.counts()
        #expect(
            counts.library == told.library.count && counts.hidden == told.hidden.count
                && counts.trashed == told.trashed.count && counts.tags == told.tagged.count,
            "\(step)")
        let agents = try await store.counts(for: .agent)
        #expect(
            agents.library == counts.library && agents.collections == counts.collections
                && agents.tags == counts.tags
                && agents.hidden == told.hidden.subtracting(told.items).count
                && agents.trashed == told.trashed.subtracting(told.items).count, "\(step)")
        let tags = try await store.tagInfos()
        #expect(
            Dictionary(uniqueKeysWithValues: tags.map { ($0.id.rawValue, $0.itemCount) })
                == told.tagged, "\(step)")

        let all = told.library.union(told.hidden).union(told.trashed).union(told.items)
        let known = all.union(told.collections).union(told.tags).union(told.tagged.keys)
        #expect(
            try await store.outOfSight(among: known)
                == told.items.union(told.collections).union(told.tags), "\(step)")

        // A person finds in a hidden collection what it holds, and the count beside its name is right.
        for info in try await store.collectionInfos() {
            let held = try await rows(ItemFilter(collections: [info.id]))
            #expect(held.count == info.itemCount - info.hiddenItems, "\(step), \(info.name)")
        }
    }

    @Test(arguments: [1, 2, 3])
    func whatIsInSightIsWhatOneWorksOutByHand(_ seed: UInt64) async throws {
        var random = Steps(state: seed &* 0x9E37_79B9_7F4A_7C15)
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        var items: [ItemID] = []
        var collections: [CollectionID] = []
        for n in 0..<24 {
            let added = try await store.addItems([NewItem(.note("note \(n)"))])
            if case .added(let id)? = added.outcomes.first { items.append(id) }
        }
        for n in 0..<6 {
            let parent = n > 3 ? collections.first : nil
            collections.append(
                try await store.createCollection(named: "c\(n)", parent: parent, color: nil).0)
        }
        for n in 0..<90 {
            clock.advance(1)
            let one = items[Int(random.next() % UInt64(items.count))]
            let place = collections[Int(random.next() % UInt64(collections.count))]
            let isOn = random.next() % 2 == 0
            let step: String
            switch random.next() % 9 {
            case 0, 1, 2:
                step = "filed"
                let some = items.shuffled(using: &random).prefix(5)
                _ = try await store.addToCollection(Array(some), place)
            case 3:
                step = "taken out"
                _ = try await store.removeFromCollection([one], place)
            case 4, 5:
                step = isOn ? "hidden" : "brought back"
                _ = try await store.setCollection(place, hidden: isOn)
            case 6:
                step = "an item hidden"
                _ = try await store.setItemState(.hidden, isOn, ids: [one])
            case 7:
                step = "an item in the Trash"
                _ = try await store.setItemState(.trashed, isOn, ids: [one])
            default:
                step = "tagged"
                _ = try await store.tagItems(named: "t\(n % 5)", [one])
            }
            try await check(store, "\(n): \(step)")
        }
        // Deleted, it takes its items out of hiding; the undo hides them again.
        let hidden = try await store.collectionInfos().first { $0.hiddenAt != nil }
        let last = try #require(hidden?.id ?? collections.last)
        _ = try await store.setCollection(last, hidden: true)
        let (_, activity) = try await store.deleteCollection(last)
        try await check(store, "deleted")
        try await store.undo(try #require(activity))
        try await check(store, "deleted and back")
        try await store.close()
    }

    /// A small generator, so that a failure comes again with its number.
    private struct Steps: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    /// It comes back to the place it had, whatever was put in order meanwhile.
    @Test func itKeepsItsPlace() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var ids: [CollectionID] = []
        for name in ["a", "b", "c", "d"] {
            ids.append(try await store.createCollection(named: name, parent: nil, color: nil).0)
        }
        _ = try await store.setCollection(ids[1], hidden: true)
        await #expect(throws: StoreError.siblingsChanged) {
            try await store.reorderCollections(under: nil, ids)
        }
        _ = try await store.reorderCollections(under: nil, [ids[3], ids[0], ids[2]])
        _ = try await store.setCollection(ids[1], hidden: false)
        let order = try await store.collectionInfos().map(\.name)
        #expect(order == ["d", "b", "a", "c"])
        // Said twice it is hidden once.
        let first = try await store.setCollection(ids[1], hidden: true)
        let second = try await store.setCollection(ids[1], hidden: true)
        #expect(first.activity != nil && second.activity == nil)
        try await store.close()
    }

    /// In a library that hides nothing no statement asks what is out of sight.
    @Test func nothingIsAskedWhereNothingIsHidden() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let made = try await store.createCollection(named: "a", parent: nil, color: nil).0
        _ = try await store.addItems([NewItem(.note("one"))], collection: made)
        let filters = [
            ItemFilter(), ItemFilter(scope: .unsorted), ItemFilter(scope: .all),
            ItemFilter(collections: [made]), ItemFilter(text: "one"),
        ]
        for filter in filters {
            let sql = try await store.pool.read { db in try LibraryStore.matching(db, filter) }
            #expect(!sql.clause.contains("hidden_at IS NOT NULL"), "\(filter)")
        }
        #expect(try await !store.keepsFromAgents())
        try await store.close()
    }
}
