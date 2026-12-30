import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// What a picture shows, in a sentence (packages/api/README.md, "Descriptions").
@Suite struct DescriptionTests {
    private func picture(_ store: LibraryStore, _ dir: TempDir, seed: UInt8 = 1) async throws
        -> ItemID
    {
        try await store.addItem(fromFile: try dir.png("\(seed).png", seed: seed)).itemID
    }

    private func agent(_ store: LibraryStore, _ name: String = "Agent") async throws
        -> MutationContext
    {
        let id = ClientID.generate()
        try await store.registerClient(
            id: id, name: name, kind: .agent, scopes: ["read", "organize"])
        return MutationContext(client: id)
    }

    @discardableResult
    private func say(
        _ store: LibraryStore, _ words: [(item: ItemID, words: String?)],
        by context: MutationContext? = nil, replace: Bool = false
    ) async throws -> (outcomes: [API.DescriptionOutcome], activity: ActivityID?) {
        try await store.writeDescriptions(
            words, language: nil, replace: replace, asPerson: context == nil, context: context)
    }

    private func said(_ store: LibraryStore, _ id: ItemID) async throws -> DescriptionRecord? {
        try #require(try await store.items([id]).first).description
    }

    private func found(_ store: LibraryStore, _ words: String) async throws -> [ItemID] {
        try await store.queryLayout(ItemFilter(text: words), sort: .bestMatch, limit: 1000)
            .rows.map(\.id)
    }

    private func wanted(_ store: LibraryStore) async throws -> [ItemID] {
        try await store.queryLayout(ItemFilter(scope: .all, description: .wanted)).rows.map(\.id)
    }

    /// The index holds a line for every item with a description that stands, under the item's own
    /// number and with those words, and no other.
    private func expectIndexWhole(_ store: LibraryStore) async throws {
        let (lines, standing) = try await store.pool.read { db in
            (
                try Int64.fetchAll(db, sql: "SELECT rowid FROM description_search ORDER BY rowid"),
                try Row.fetchAll(
                    db,
                    sql: """
                        SELECT i.rid, coalesce(
                            (SELECT iif(words IS NULL, '', words) FROM item_descriptions
                             WHERE item_id = i.id AND layer = 'own'),
                            (SELECT words FROM item_descriptions
                             WHERE item_id = i.id AND layer = 'written'), '') AS words
                        FROM items i ORDER BY i.rid
                        """
                ).map { (rid: $0["rid"] as Int64, words: $0["words"] as String) }
                    .filter { !$0.words.isEmpty }
            )
        }
        #expect(lines == standing.map(\.rid))
        for one in standing {
            guard let asked = LibraryStore.asked(one.words) else { continue }
            let hits = try await store.pool.read { db in
                try Int64.fetchAll(
                    db, sql: LibraryStore.toldOf,
                    arguments: [LibraryStore.every(asked.map(\.told))])
            }
            #expect(hits.contains(one.rid), "\(one.words)")
        }
    }

    // MARK: Words

    private struct Pairs: Decodable {
        var words: [[String]]
        var addresses: [Address]

        struct Address: Decodable {
            var text: String
            var holds: Bool

            init(from decoder: any Decoder) throws {
                var pair = try decoder.unkeyedContainer()
                text = try pair.decode(String.self)
                holds = try pair.decode(Bool.self)
            }
        }
    }

    @Test func theTableBothCoresRead() throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../packages/api/conformance/description-pairs.json")
        let pairs = try JSONDecoder().decode(Pairs.self, from: Data(contentsOf: file.standardized))
        for pair in pairs.words {
            #expect(DescriptionWords.kept(of: pair[0]) == pair[1], "\(pair[0])")
        }
        for one in pairs.addresses {
            #expect(DescriptionWords.holdsAddress(one.text) == one.holds, "\(one.text)")
        }
    }

    @Test func aShortWordIsNotTheBeginningOfOne() {
        #expect(PhraseQuery("car").told == "(\"car\" OR \"cars\")")
        #expect(PhraseQuery("car").text == "\"car\"*")
        #expect(PhraseQuery("carve").told == "\"carve\"*")
        #expect(PhraseQuery("berry").told == "(\"berry\"* OR \"berries\")")
        #expect(PhraseQuery("red car", whole: true).told == "\"red car\"")
    }

    // MARK: Undo

    @Test func theIndexFollowsEveryChangeAndItsUndo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let helper = try await agent(store)
        let (one, two) = (
            try await picture(store, dir), try await picture(store, dir, seed: 2)
        )
        let run = try await say(
            store, [(one, "A lighthouse"), (two, "A windmill")], by: helper)
        #expect(run.outcomes.map(\.status) == [.written, .written])
        try await expectIndexWhole(store)

        let mine = try await say(store, [(one, "A water tower"), (two, nil)])
        #expect(mine.outcomes.map(\.status) == [.written, .removed])
        #expect(try await said(store, one)?.words == "A water tower")
        #expect(try await said(store, two) == nil)
        #expect(try await found(store, "lighthouse") == [])
        #expect(try await found(store, "windmill") == [])
        #expect(try await found(store, "tower") == [one])
        try await expectIndexWhole(store)

        let back = try await store.undo(try #require(run.activity))
        #expect(try await said(store, one)?.words == "A water tower")
        try await expectIndexWhole(store)
        try await store.undo(try #require(back))
        try await store.undo(try #require(mine.activity))
        #expect(try await found(store, "windmill") == [two])
        #expect(try await said(store, one)?.origin == "agent")
        try await expectIndexWhole(store)

        let part = try await store.removeDescriptions(most: 1)
        #expect(part.removed == 1 && part.left == 1)
        try await store.undo(try #require(part.activity))
        let cleared = try await store.removeDescriptions()
        #expect(cleared.removed == 2 && cleared.left == 0)
        try await expectIndexWhole(store)
        #expect(try await found(store, "windmill") == [])
        try await store.undo(try #require(cleared.activity))
        #expect(try await found(store, "windmill") == [two])
        try await expectIndexWhole(store)

        let log = try await store.activity().compactMap(\.summary)
        #expect(log.contains("Described 2 pictures") && log.contains("Removed 2 descriptions"))
        #expect(log.contains("Described 1 picture, and removed the description of 1"))
        #expect(!log.contains { $0.contains("windmill") || $0.contains("tower") })
    }

    @Test func anItemComesBackWithItsDescription() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let added = try await store.addItems([NewItem(.file(try dir.png("a.png")))])
        guard case .added(let id)? = added.outcomes.first else {
            throw StoreError.invalid("not added")
        }
        // Another item in between, so that this one comes back under another number.
        try await say(store, [(id, "A lighthouse")])
        _ = try await picture(store, dir, seed: 9)
        let gone = try await store.undo(try #require(added.activity))
        #expect(try await found(store, "lighthouse") == [])
        try await expectIndexWhole(store)
        try await store.undo(try #require(gone))
        #expect(try await said(store, id)?.words == "A lighthouse")
        #expect(try await found(store, "lighthouse") == [id])
        try await expectIndexWhole(store)

        try await store.trash([id])
        _ = try await store.deleteForever([id])
        try await expectIndexWhole(store)
        let (rows, journals) = try await store.pool.read { db in
            (
                try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM item_descriptions"),
                try String.fetchAll(db, sql: "SELECT forward || inverse FROM activity")
            )
        }
        #expect(rows == 0)
        #expect(!journals.contains { $0.contains("lighthouse") })
    }

    // MARK: Which are left

    @Test func anotherPictureWantsAnotherDescription() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let helper = try await agent(store)
        let id = try await picture(store, dir)
        #expect(try await wanted(store) == [id])
        try await say(store, [(id, "A lighthouse")], by: helper)
        #expect(try await wanted(store) == [])
        #expect(try await said(store, id)?.isOfEarlierPicture == false)

        // A look that finds the file as it was says nothing new of the picture.
        _ = try await store.lookAtOriginals(after: nil)
        #expect(try await wanted(store) == [])
        #expect(try await said(store, id)?.isOfEarlierPicture == false)

        try await store.pool.write { db in
            try db.execute(sql: "UPDATE original_reads SET sha256 = 'another'")
            #expect(db.changesCount == 1)
        }
        #expect(try await wanted(store) == [id])
        #expect(try await said(store, id)?.isOfEarlierPicture == true)
        #expect(try await found(store, "lighthouse") == [id])

        for isHidden in [true, false] {
            try await store.setHidden([id], isHidden)
            if !isHidden { try await store.trash([id]) }
            #expect(try await wanted(store) == [])
            #expect(
                try await say(store, [(id, "A windmill")], by: helper).outcomes
                    == [API.DescriptionOutcome(id: id, status: .refused, reason: .outOfReach)])
        }
    }

    // MARK: Finding

    private static let vocabulary = [
        "poster", "posters", "flower", "flowers", "red", "scarf", "man", "men", "car", "carved",
        "glass", "lens", "news", "old", "leaves", "leaf",
    ]

    /// The same numbers every time.
    private struct Numbers {
        var state: UInt64
        mutating func below(_ limit: Int) -> Int {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Int((state >> 33) % UInt64(limit))
        }
        mutating func words(_ most: Int) -> String {
            (0..<below(most + 1)).map { _ in
                DescriptionTests.vocabulary[below(DescriptionTests.vocabulary.count)]
            }.joined(separator: " ")
        }
    }

    /// A library that is described in part never finds less than one that is not, nor in another
    /// order: a description adds items, all of them after those a search found before.
    @Test func aDescriptionOnlyAddsToWhatASearchFinds() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        try await store.seedSyntheticItems(
            count: 160, start: Date(timeIntervalSince1970: 1_700_000_000), taggedEvery: 1000,
            tag: TagID.generate())
        var numbers = Numbers(state: 5)
        let ids = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY id")
        }.map { ItemID(unchecked: $0) }
        let texts = ids.map { ($0, numbers.words(2), numbers.words(3), numbers.words(3)) }
        try await store.pool.write { db in
            for (id, title, note, source) in texts {
                try db.execute(
                    sql: """
                        UPDATE items SET title = ?, note = ?, author = ?,
                            original_path = 'originals/none.png', ingest_state = 'ready'
                        WHERE id = ?
                        """,
                    arguments: [title, note, source, id.rawValue])
            }
        }
        let searches = Set(
            (0..<120).map { _ in
                let word = Self.vocabulary[numbers.below(Self.vocabulary.count)]
                return numbers.words(2) + " " + word
            }
        ).sorted()
        var before: [String: [ItemID]] = [:]
        for search in searches + Self.vocabulary {
            before[search] = try await found(store, search)
        }

        let told = ids.filter { _ in numbers.below(2) == 0 }.map {
            (item: $0, words: Optional(numbers.words(8) + " lighthouse"))
        }
        let written = try await say(store, told, by: try await agent(store))
        #expect(written.outcomes.allSatisfy { $0.status == .written })

        var more = 0
        for search in searches {
            let old = try #require(before[search])
            let now = try await found(store, search)
            let known = Set(old)
            #expect(now.filter(known.contains) == old, "\(search)")
            // What holds none of the words but in its description comes after all the others.
            let near = Set(search.split(separator: " ").flatMap { before[String($0)] ?? [] })
            #expect(
                now == now.filter(near.contains) + now.filter { !near.contains($0) }, "\(search)")
            more += now.count - old.count
        }
        #expect(more > 100)
        try await expectIndexWhole(store)
    }
}
