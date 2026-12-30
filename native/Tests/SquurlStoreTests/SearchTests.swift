import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// Searches somebody kept (packages/api/README.md, "Kept searches"). What the commands answer is
/// played on both cores by conformance scenarios 153 to 155.
@Suite struct SearchTests {
    private typealias Condition = API.SearchCondition

    private func tag(_ store: LibraryStore, _ name: String, on ids: [ItemID]) async throws -> TagID
    {
        try await store.addTag(named: name, to: ids)
    }
    private func note(_ store: LibraryStore, _ text: String) async throws -> ItemID {
        guard case .added(let id)? = try await store.addItems([NewItem(.note(text))]).outcomes.first
        else { throw StoreError.invalid("not added") }
        return id
    }
    private func refusal(_ body: () async throws -> Void) async -> StoreError? {
        do {
            try await body()
            return nil
        } catch { return error as? StoreError }
    }
    private func paths(_ body: () async throws -> Void) async -> [String]? {
        guard case .searchRefused(let issues)? = await refusal(body) else { return nil }
        return issues.map(\.path)
    }

    @Test func aSearchIsKeptChangedAndUndone() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let lamp = try await note(store, "Lamp by the window")
        let light = try await tag(store, "light", on: [lamp])
        let kept = try await store.keepSearch(
            named: " Lamps ", words: " lamp ", conditions: [.tag(.init(id: light))])
        let id = kept.search.id
        #expect(kept.search.name == "Lamps" && kept.search.words == "lamp")
        #expect(kept.search.conditions == [.tag(.init(id: light, name: "light"))])
        #expect(kept.search.filter == API.ItemFilter(tagIds: [light], text: "lamp"))

        let changed = try await store.updateSearch(
            id, SearchPatch(name: "Lit", words: .set(nil), sort: .set(.oldest)),
            expectedRev: kept.search.rev)
        #expect(changed.search.words == nil && changed.search.sort == .oldest)
        #expect(changed.search.rev > kept.search.rev)
        #expect(
            await refusal {
                _ = try await store.updateSearch(
                    id, SearchPatch(name: "Late"), expectedRev: kept.search.rev)
            } == .staleRevision(changed.search.rev))

        try await store.undo(try #require(changed.activity))
        let back = try #require(try await store.keptSearches().first)
        #expect(back.name == "Lamps" && back.words == "lamp" && back.sort == nil)
        try await store.undo(try #require(kept.activity))
        #expect(try await store.keptSearches().isEmpty)
    }

    @Test func whatIsTheSameIsNoChange() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let lamp = try await note(store, "Lamp")
        let light = try await tag(store, "light", on: [lamp])
        let kept = try await store.keepSearch(
            named: "Lamps", words: nil, conditions: [.tag(.init(id: light)), .untagged(.init())])
        try await store.renameTag(light, to: "bright")
        // With the name the tag has now, and with none: it is the same tag.
        for name in ["bright", nil] {
            let same = try await store.updateSearch(
                kept.search.id,
                SearchPatch(
                    name: "Lamps", words: .set("  "),
                    conditions: [.tag(.init(id: light, name: name)), .untagged(.init())]))
            #expect(same.activity == nil && same.search.rev == kept.search.rev)
            #expect(same.search.conditions.first == .tag(.init(id: light, name: "bright")))
        }
    }

    @Test func aTagThatIsGoneIsSaidAndAnUndoBringsItBack() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let lamp = try await note(store, "Lamp")
        let light = try await tag(store, "light", on: [lamp])
        let kept = try await store.keepSearch(
            named: "Lamps", words: "lamp", conditions: [.tag(.init(id: light))])
        let deleted = try await store.deleteTag(light)
        let gone = try #require(try await store.keptSearches().first)
        #expect(gone.conditions == [.tag(.init(id: light, name: "light", gone: true))])
        // It finds nothing, and not all that has the word.
        #expect(gone.filter.tagIds == [light])
        #expect(gone.rev == kept.search.rev)
        try await store.undo(try #require(deleted.activity))
        let whole = try #require(try await store.keptSearches().first)
        #expect(whole.conditions == [.tag(.init(id: light, name: "light"))])
    }

    @Test func aPictureDeletedForeverLeavesNoTitleBehind() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let chair = try await store.addItem(fromFile: try dir.png("chair.png", seed: 3)).itemID
        try await store.updateItem(chair, ItemDetailsPatch(title: .set("Shell chair")))
        let kept = try await store.keepSearch(
            named: "Like it", words: nil, conditions: [.like(.init(id: chair))])
        #expect(kept.search.conditions == [.like(.init(id: chair, name: "Shell chair"))])
        #expect(kept.search.likeID == chair)
        try await store.trash([chair])
        #expect(try await store.keptSearches().first?.conditions == kept.search.conditions)
        _ = try await store.deleteForever([chair])
        #expect(
            try await store.keptSearches().first?.conditions == [
                .like(.init(id: chair, gone: true))
            ])
        let stored = try await store.pool.read { db in
            try String.fetchAll(
                db, sql: "SELECT conditions FROM searches UNION ALL SELECT forward FROM activity")
        }
        #expect(!stored.contains { $0.contains("Shell chair") })
    }

    @Test func aSearchAsksForSomethingAndForEachThingOnce() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        func keep(_ conditions: [Condition], words: String? = nil, sort: API.ItemSort? = nil) async
            -> [String]?
        {
            await paths {
                _ = try await store.keepSearch(
                    named: "x", words: words, conditions: conditions, sort: sort)
            }
        }
        #expect(await keep([]) == ["$.params.conditions"])
        #expect(await keep([], words: " \n") == ["$.params.conditions"])
        #expect(
            await keep([.untagged(.init()), .untagged(.init())]) == ["$.params.conditions[1]"])
        #expect(
            await keep([.added(.init(range: .today)), .dates(.init(from: "2019-03-09"))]) == [
                "$.params.conditions[1]"
            ])
        #expect(await keep([.dates(.init())]) == ["$.params.conditions[0]"])
        #expect(
            await keep([.dates(.init(from: "2019-02-29", to: "2019-04-31"))]) == [
                "$.params.conditions[0].from", "$.params.conditions[0].to",
            ])
        #expect(await keep([.untagged(.init())], sort: .nearestColor) == ["$.params.sort"])
        #expect(await keep([.untagged(.init())], sort: .bestMatch) == ["$.params.sort"])
        #expect(await keep([.untagged(.init())], words: "lamp", sort: .bestMatch) == nil)
        // Twenty tags are what one filter holds; the twenty-first is refused where it stands.
        let lamp = try await note(store, "Lamp")
        var tags: [Condition] = []
        for n in 0...20 { tags.append(.tag(.init(id: try await tag(store, "t\(n)", on: [lamp])))) }
        #expect(await keep(tags) == ["$.params.conditions[20]"])
        #expect(await keep(Array(tags.prefix(20)) + [tags[3]]) == nil)
    }

    @Test func theOrderIsAPersonsOwn() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var ids: [SearchID] = []
        for word in ["one", "two", "three"] {
            ids.append(
                try await store.keepSearch(named: word, words: word, conditions: []).search.id)
        }
        let order = [ids[2], ids[0], ids[1]]
        let moved = try #require(try await store.reorderSearches(order))
        #expect(try await store.keptSearches().map(\.id) == order)
        #expect(try await store.reorderSearches(order) == nil)
        for wrong in [Array(order.dropLast()), order + [order[0]], [order[0], order[0], order[1]]] {
            #expect(
                await refusal { _ = try await store.reorderSearches(wrong) } == .siblingsChanged)
        }
        try await store.undo(moved)
        #expect(try await store.keptSearches().map(\.id) == ids)
    }

    /// What a newer Squurl wrote is said, finds nothing, and is not written over by what changes
    /// something else.
    @Test func whatThisVersionDoesNotKnowStaysAsItIs() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let kept = try await store.keepSearch(
            named: "From later", words: "lamp", conditions: [.color(.init(color: 0x128C84))],
            sort: .nearestColor)
        let later =
            #"[{"color":1215620,"type":"color"},{"is":"rain","type":"weather"},{"kinds":["hologram"],"type":"kinds"}]"#
        try await store.pool.write { db in
            try db.execute(sql: "UPDATE searches SET conditions = ?", arguments: [later])
        }
        let read = try #require(try await store.keptSearches().first)
        #expect(read.isNewer && read.conditions == [.color(.init(color: 0x128C84))])
        #expect(read.filter.addedBefore == Date(timeIntervalSince1970: 0))

        let renamed = try await store.updateSearch(
            kept.search.id, SearchPatch(name: "Rain", words: .set(nil)))
        #expect(renamed.search.isNewer && renamed.search.sort == .nearestColor)
        func column() async throws -> String? {
            try await store.pool.read {
                try String.fetchOne($0, sql: "SELECT conditions FROM searches")
            }
        }
        #expect(try await column() == later)
        let anew = try await store.updateSearch(
            kept.search.id, SearchPatch(conditions: [.untagged(.init())]))
        #expect(!anew.search.isNewer && anew.search.sort == nil)
        #expect(anew.search.filter == API.ItemFilter(untagged: true))
        try await store.undo(try #require(anew.activity))
        #expect(try await column() == later)
    }

    @Test func aRangeMovesOnAndChosenDaysStay() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.keepSearch(
            named: "Today", words: nil, conditions: [.added(.init(range: .today))])
        _ = try await store.keepSearch(
            named: "Then", words: nil, conditions: [.dates(.init(from: "2019-03-09"))])
        let before = try await store.keptSearches().map(\.filter.addedAfter)
        clock.advance(3 * 86_400)
        let after = try await store.keptSearches().map(\.filter.addedAfter)
        #expect(try #require(after[0]) > #require(before[0]))
        #expect(after[1] == before[1])
    }
}

/// The days of a kept search, held to the list the mock core is held to as well.
@Suite struct SearchDaysTests {
    private struct Pairs: Decodable {
        var ranges: [Range]
        var days: [Days]
        struct Range: Decodable {
            var note: String
            var range: API.SearchRange
            var now: Date
            var timeZone: String
            var addedAfter: Date?
            var addedBefore: Date?
        }
        struct Days: Decodable {
            var note: String
            var from: String?
            var to: String?
            var timeZone: String
            var addedAfter: Date?
            var addedBefore: Date?
        }
    }

    private static func pairs() throws -> Pairs {
        let root = (0..<4).reduce(URL(filePath: #filePath)) { url, _ in
            url.deletingLastPathComponent()
        }
        let url = root.appending(path: "packages/api/conformance/day-pairs.json")
        return try APICoders.decoder().decode(Pairs.self, from: Data(contentsOf: url))
    }

    private func same(_ one: Date?, _ other: Date?) -> Bool {
        one.map(APITimestamp.format) == other.map(APITimestamp.format)
    }

    @Test func bothCoresReckonTheSameDays() throws {
        let pairs = try Self.pairs()
        #expect(pairs.ranges.count > 15 && pairs.days.count > 10)
        for pair in pairs.ranges {
            let zone = try #require(TimeZone(identifier: pair.timeZone))
            let bounds = SearchDays.bounds(pair.range, at: pair.now, in: zone)
            #expect(same(bounds.after, pair.addedAfter), "\(pair.range): \(pair.note)")
            #expect(same(bounds.before, pair.addedBefore), "\(pair.range): \(pair.note)")
        }
        for pair in pairs.days {
            let zone = try #require(TimeZone(identifier: pair.timeZone))
            let bounds = SearchDays.bounds(from: pair.from, to: pair.to, in: zone)
            #expect(same(bounds.after, pair.addedAfter), "\(pair.note)")
            #expect(same(bounds.before, pair.addedBefore), "\(pair.note)")
        }
    }

    @Test(arguments: ["2026-02-29", "2026-13-01", "2026-04-31", "0000-01-01", "2026-3-9", ""])
    func aDayThatIsNone(_ text: String) { #expect(!SearchDays.isDay(text)) }

    @Test(arguments: ["2026-03-09", "2028-02-29", "0001-01-01", "9999-12-31"])
    func aDayThatIs(_ text: String) { #expect(SearchDays.isDay(text)) }
}
