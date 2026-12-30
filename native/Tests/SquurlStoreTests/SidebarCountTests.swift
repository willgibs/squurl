import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// The counts beside the window's lists, which are read from indexes alone, against counting every
/// row one by one.
@Suite struct SidebarCountTests {
    /// How many changes each library goes through; `SQUURL_COUNT_CHANGES=3000` makes it long.
    private static let changes =
        ProcessInfo.processInfo.environment["SQUURL_COUNT_CHANGES"].flatMap { Int($0) } ?? 200

    /// Reads whole tables and counts in memory.
    private static func compare(_ store: LibraryStore, _ name: String) async throws {
        struct Read: Sendable {
            var trashed = Set<String>()
            var (library, hidden, pending) = (0, 0, 0)
            var collections: [String: Int] = [:]
            var tags: [String: Int] = [:]
        }
        let read = try await store.pool.read { db in
            var read = Read()
            let analysed = try Set(
                String.fetchAll(db, sql: "SELECT +item_id FROM item_analysis"))
            for row in try Row.fetchAll(db, sql: "SELECT * FROM items") {
                let id: String = row["id"]
                if row["trashed_at"] as Int64? != nil {
                    read.trashed.insert(id)
                } else if row["hidden_at"] as Int64? != nil {
                    read.hidden += 1
                } else {
                    read.library += 1
                }
                if LibraryStore.isAnalysable(row), !analysed.contains(id) { read.pending += 1 }
            }
            for id in try String.fetchAll(db, sql: "SELECT id FROM collections") {
                read.collections[id] = 0
            }
            for id in try String.fetchAll(db, sql: "SELECT id FROM tags") { read.tags[id] = 0 }
            for row in try Row.fetchAll(db, sql: "SELECT * FROM collection_items")
            where !read.trashed.contains(row["item_id"]) {
                read.collections[row["collection_id"], default: 0] += 1
            }
            for row in try Row.fetchAll(db, sql: "SELECT * FROM item_tags")
            where !read.trashed.contains(row["item_id"]) {
                read.tags[row["tag_id"], default: 0] += 1
            }
            return read
        }
        let counts = try await store.counts()
        #expect(
            counts
                == LibraryCounts(
                    library: read.library, hidden: read.hidden, trashed: read.trashed.count,
                    collections: read.collections.count, tags: read.tags.count), "\(name)")
        let pending = try await store.analysisPendingCount()
        #expect(pending == read.pending, "\(name)")
        let collections = try await store.collectionInfos()
        #expect(
            Dictionary(uniqueKeysWithValues: collections.map { ($0.id.rawValue, $0.itemCount) })
                == read.collections, "\(name)")
        let tags = try await store.tagInfos()
        #expect(
            Dictionary(uniqueKeysWithValues: tags.map { ($0.id.rawValue, $0.itemCount) })
                == read.tags, "\(name)")
        // Asked for one by one they are counted another way.
        let some = try await store.collectionInfos(collections.prefix(3).map(\.id))
        #expect(Set(some) == Set(collections.prefix(3)), "\(name)")
        let few = try await store.tagInfos(tags.prefix(3).map(\.id))
        #expect(Set(few) == Set(tags.prefix(3)), "\(name)")
    }

    /// A new library, one from before pictures were read, and one of the newest schema.
    @Test(arguments: ["", "main-2026-12", "details-2026-12"])
    func theyAreWhatCountingEveryRowSays(_ fixture: String) async throws {
        let dir = try TempDir()
        let store: LibraryStore
        let clock: TestClock
        if fixture.isEmpty {
            clock = TestClock()
            store = try makeStore(dir, clock: clock)
        } else {
            let folder = FixtureLibraryTests.fixtures.appending(path: fixture)
            let expected = try APICoders.decoder().decode(
                FixtureLibraryTests.Expected.self,
                from: Data(contentsOf: folder.appending(path: "expected.json")))
            let made = try #require(expected.activity.last.flatMap(ActivityID.init)?.date)
            clock = TestClock(made.addingTimeInterval(86_400))
            try FileManager.default.copyItem(
                at: folder.appending(path: "Fixture.squurllibrary"), to: dir.libraryURL)
            store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        }
        try await Self.compare(store, "\(fixture) as it was")

        var chance = Chance(state: 2026)
        var done: [ActivityID] = []
        var refused = 0
        for number in 1...Self.changes {
            clock.advance(1)
            let ids = try await store.pool.read { db in
                try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY id").map(
                    ItemID.init(unchecked:))
            }
            let some = chance.some(of: ids, atMost: min(6, ids.count))
            let collections = try await store.collectionInfos().map(\.id)
            let tags = try await store.tagInfos().map(\.id)
            do {
                var activity: ActivityID?
                switch chance.number(0...18) {
                case 0...3:
                    let new = (0..<chance.number(1...4)).map { index -> NewItem in
                        switch chance.number(0...2) {
                        case 0: NewItem(.note("note \(number) \(index)"))
                        case 1: NewItem(.url("https://example.com/\(number)/\(index)"))
                        default:
                            NewItem(
                                .data(
                                    Data("\(number) \(index)".utf8), mime: "image/png",
                                    fileName: nil)
                            )
                        }
                    }
                    activity = try await store.addItems(
                        new, collection: collections.randomElement(using: &chance),
                        tags: chance.once(in: 2) ? ["tag \(chance.number(1...5))"] : []
                    ).activity
                case 4, 5:
                    activity = try await store.setItemState(.trashed, true, ids: some).activity
                case 6: activity = try await store.setItemState(.trashed, false, ids: some).activity
                case 7: activity = try await store.setItemState(.hidden, true, ids: some).activity
                case 8: activity = try await store.setItemState(.hidden, false, ids: some).activity
                case 9:
                    activity = try await store.createCollection(
                        named: "Collection \(number)",
                        parent: chance.once(in: 3)
                            ? collections.randomElement(using: &chance) : nil,
                        color: nil
                    ).1
                case 10:
                    if chance.once(in: 3), let id = collections.randomElement(using: &chance) {
                        activity = try await store.deleteCollection(id).1
                    }
                case 11, 12:
                    if let id = collections.randomElement(using: &chance) {
                        activity = try await store.addToCollection(some, id).activity
                    }
                case 13:
                    if let id = collections.randomElement(using: &chance) {
                        activity = try await store.removeFromCollection(some, id).activity
                    }
                case 14:
                    activity = try await store.tagItems(named: "tag \(chance.number(1...5))", some)
                        .activity
                case 15:
                    if let id = tags.randomElement(using: &chance) {
                        activity =
                            chance.once(in: 3)
                            ? try await store.deleteTag(id).activity
                            : try await store.untagItems(id, some).activity
                    }
                case 16:
                    if let id = some.first {
                        _ = try await store.setIngestState(
                            id, chance.one(of: [.noPreview, .ready, .failed]))
                        try await store.pool.write { db in
                            try db.execute(
                                sql: """
                                    INSERT OR REPLACE INTO item_analysis (item_id, state, analyzed_at)
                                    VALUES (?, 'done', 0)
                                    """, arguments: [id.rawValue])
                        }
                    }
                case 17:
                    // An undo can itself be undone, which does the thing again.
                    if let last = done.randomElement(using: &chance) {
                        activity = try await store.undo(last, force: chance.once(in: 2))
                    }
                default:
                    if chance.once(in: 4) {
                        _ = try await store.emptyTrash()
                    } else {
                        _ = try await store.deleteForever(some)
                    }
                }
                if let activity { done.append(activity) }
            } catch is StoreError {
                // Undone already, changed since, or one level too deep.
                refused += 1
            }
            if number % 10 == 0 { try await Self.compare(store, "\(fixture), change \(number)") }
        }
        #expect(refused < Self.changes / 4, "\(refused) refused")
        try await store.close()
        // Opened again, by the way every library is opened.
        let again = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        try await Self.compare(again, "\(fixture), opened again")
        try await again.close()
    }
}
