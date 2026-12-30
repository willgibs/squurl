import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// What becomes of a kept search when things are taken back out of their order, when what it asks
/// for goes and comes, and when a newer Squurl wrote it. Whatever happens, it never finds more than
/// somebody asked for.
@Suite struct SearchHistoryTests {
    private typealias Condition = API.SearchCondition

    private struct Rig {
        let dir: TempDir
        let store: LibraryStore
        var lamp: ItemID
        var chair: ItemID
        var light: TagID
    }

    /// Two notes, of which one has a tag.
    private func rig() async throws -> Rig {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let lamp = try await note(store, "Lamp by the window")
        let chair = try await note(store, "A chair")
        let light = try await store.addTag(named: "light", to: [lamp])
        return Rig(dir: dir, store: store, lamp: lamp, chair: chair, light: light)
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

    /// What the library shows for a search's filter, as `items.query` asks for it.
    private func found(_ store: LibraryStore, _ search: SearchRecord) async throws -> Int {
        let filter = search.filter
        #expect(filter.scope == nil && filter.batchId == nil)
        let page = try await store.queryLayout(
            ItemFilter(
                collections: Set(filter.collectionIds ?? []), tags: Set(filter.tagIds ?? []),
                kinds: filter.kinds.map { Set($0.compactMap { ItemKind(rawValue: $0.rawValue) }) },
                text: filter.text, untagged: filter.untagged ?? false,
                addedAfter: filter.addedAfter, addedBefore: filter.addedBefore,
                color: nil))
        return page.total
    }
    private func only(_ store: LibraryStore) async throws -> SearchRecord {
        let all = try await store.keptSearches()
        #expect(all.count == 1)
        return try #require(all.first)
    }
    private func column(_ store: LibraryStore) async throws -> String? {
        try await store.pool.read {
            try String.fetchOne($0, sql: "SELECT conditions FROM searches")
        }
    }
    private func write(_ store: LibraryStore, _ sql: String, _ value: String) async throws {
        try await store.pool.write { try $0.execute(sql: sql, arguments: [value]) }
    }

    /// Takes back `activity`, which there must be, and answers the activity that did.
    @discardableResult
    private func undo(_ store: LibraryStore, _ activity: ActivityID?) async throws -> ActivityID {
        let activity = try #require(activity)
        let undone = try await store.undo(activity)
        return try #require(undone)
    }

    // MARK: Taken back out of order

    /// A search has its words or its conditions from two changes. Taking the first back must not
    /// leave one that asks for nothing: that would be the whole library.
    @Test func anUndoNeverLeavesASearchThatAsksForNothing() async throws {
        let rig = try await rig()
        let store = rig.store
        let kept = try await store.keepSearch(named: "Lamps", words: "lamp", conditions: [])
        let tagged = try await store.updateSearch(
            kept.search.id, SearchPatch(conditions: [.tag(.init(id: rig.light))]))
        let wordless = try await store.updateSearch(
            kept.search.id, SearchPatch(words: .set(nil)))
        let activity = try #require(tagged.activity)
        let refused = await refusal { try await store.undo(activity) }
        if case .undoConflict? = refused {} else { Issue.record("undone: \(refused as Any)") }
        let still = try await only(store)
        #expect(still == wordless.search)
        #expect(try await found(store, still) == 1)
        // In their order both go back.
        try await undo(store, wordless.activity)
        try await store.undo(activity)
        #expect(try await only(store).filter == API.ItemFilter(text: "lamp"))
    }

    /// An order that the undo leaves without its color is not answered: `items.query` would refuse it.
    @Test func anOrderIsAnsweredOnlyWhereItCanBeHad() async throws {
        let rig = try await rig()
        let store = rig.store
        let kept = try await store.keepSearch(
            named: "Teal", words: nil, conditions: [.untagged(.init())])
        let colored = try await store.updateSearch(
            kept.search.id,
            SearchPatch(conditions: [.untagged(.init()), .color(.init(color: 0x128C84))]))
        _ = try await store.updateSearch(
            kept.search.id, SearchPatch(sort: .set(.nearestColor)))
        #expect(try await only(store).sort == .nearestColor)
        let undone = try await undo(store, colored.activity)
        let left = try await only(store)
        #expect(left.conditions == [.untagged(.init())])
        #expect(left.sort == nil)
        // With the color the order is there again.
        try await undo(store, undone)
        #expect(try await only(store).sort == .nearestColor)
    }

    // MARK: What it asks for goes and comes

    /// Kept, edited, undone and redone while the tag and the collection it asks for are gone.
    @Test func undoAndRedoGoOnWithoutTheTagAndUndoingItsDeletionHeals() async throws {
        let rig = try await rig()
        let store = rig.store
        let rooms = try await store.createCollection(named: "Rooms")
        try await store.addItems([rig.lamp], to: rooms)
        let kept = try await store.keepSearch(
            named: "Lit", words: nil, conditions: [.tag(.init(id: rig.light))])
        let edited = try await store.updateSearch(
            kept.search.id,
            SearchPatch(conditions: [.tag(.init(id: rig.light)), .collection(.init(id: rooms))]))
        #expect(try await found(store, edited.search) == 1)
        let noTag = try #require(try await store.deleteTag(rig.light).activity)
        let noRooms = try #require(try await store.deleteCollection(rooms).1)
        #expect(try await found(store, only(store)) == 0)

        let unedited = try await undo(store, edited.activity)
        #expect(
            try await only(store).conditions == [
                .tag(.init(id: rig.light, name: "light", gone: true))
            ])
        #expect(try await found(store, only(store)) == 0)
        let unkept = try await undo(store, kept.activity)
        #expect(try await store.keptSearches().isEmpty)
        try await store.undo(unkept)
        #expect(try await found(store, only(store)) == 0)
        try await store.undo(unedited)
        let both = try await only(store)
        #expect(
            both.conditions == [
                .tag(.init(id: rig.light, name: "light", gone: true)),
                .collection(.init(id: rooms, name: "Rooms", gone: true)),
            ])
        #expect(try await found(store, both) == 0)

        try await store.undo(noTag)
        #expect(try await found(store, only(store)) == 0)
        try await store.undo(noRooms)
        let whole = try await only(store)
        #expect(whole.conditions == edited.search.conditions)
        #expect(try await found(store, whole) == 1)
    }

    /// Two tags made one, as a client does it: what the one was on gets the other, and the one goes.
    @Test func aTagMadeOneWithAnotherIsGoneAndNotDropped() async throws {
        let rig = try await rig()
        let store = rig.store
        let kept = try await store.keepSearch(
            named: "Lit", words: nil, conditions: [.tag(.init(id: rig.light))])
        _ = try await store.addTag(named: "lights", to: [rig.lamp])
        let merged = try #require(try await store.deleteTag(rig.light).activity)
        #expect(try await found(store, only(store)) == 0)
        let lights = try await store.tagInfos()
        try await store.renameTag(try #require(lights.first).id, to: "Light")
        // The name is another tag's now, so the deletion cannot be undone; the search stays whole.
        let refused = await refusal { try await store.undo(merged) }
        if case .undoConflict? = refused {} else { Issue.record("undone: \(refused as Any)") }
        #expect(try await only(store).rev == kept.search.rev)
        #expect(try await found(store, only(store)) == 0)
    }

    /// Its filter alone, given to `items.query` by a client that reads no further, finds nothing.
    @Test func aSearchForTheLikeOfWhatIsGoneFindsNothing() async throws {
        let rig = try await rig()
        let store = rig.store
        let picture = try await store.addItem(fromFile: try rig.dir.png("a.png", seed: 3)).itemID
        _ = try await store.keepSearch(
            named: "Like it", words: nil, conditions: [.like(.init(id: picture))])
        try await store.trash([picture])
        #expect(try await only(store).filter == API.ItemFilter())
        _ = try await store.deleteForever([picture])
        let gone = try await only(store)
        #expect(gone.likeID == picture)
        #expect(try await found(store, gone) == 0)
    }

    /// The title of a picture deleted for good is nowhere in the database, whatever was done with
    /// the searches that asked for the like of it.
    @Test func aTitleThatWentIsInNoColumn() async throws {
        let rig = try await rig()
        let store = rig.store
        let picture = try await store.addItem(fromFile: try rig.dir.png("a.png", seed: 3)).itemID
        try await store.updateItem(picture, ItemDetailsPatch(title: .set("Zanzibar settle")))
        let like = Condition.like(.init(id: picture, name: "Zanzibar settle"))
        var ids: [SearchID] = []
        for n in 0..<4 {
            ids.append(
                try await store.keepSearch(named: "Search \(n)", words: nil, conditions: [like])
                    .search.id)
        }
        _ = try await store.updateSearch(
            ids[0], SearchPatch(name: "Renamed", conditions: [like, .untagged(.init())]))
        _ = try await store.updateSearch(ids[1], SearchPatch(conditions: [.untagged(.init())]))
        let deleted = try await store.deleteSearch(ids[2])
        try await undo(store, deleted)
        _ = try await store.deleteSearch(ids[3])
        _ = try await store.reorderSearches([ids[2], ids[1], ids[0]])
        #expect(try await !columns(of: store, holding: "Zanzibar").isEmpty)
        try await store.trash([picture])
        _ = try await store.deleteForever([picture])
        #expect(try await columns(of: store, holding: "Zanzibar") == [])
        #expect(try await store.keptSearches().map(\.id) == [ids[2], ids[1], ids[0]])
    }

    /// Every column of every table that holds `text`, as "table.column".
    private func columns(of store: LibraryStore, holding text: String) async throws -> [String] {
        try await store.pool.read { db in
            var holding: [String] = []
            let tables = try String.fetchAll(
                db,
                sql: """
                    SELECT name FROM sqlite_master
                    WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'
                        AND name NOT LIKE 'item_search%' AND name NOT LIKE 'sqlite_%'
                    """)
            #expect(tables.contains("searches") && tables.contains("activity"))
            for table in tables {
                for column in try db.columns(in: table).map(\.name) {
                    let name = column.quotedDatabaseIdentifier
                    let count = try Int.fetchOne(
                        db,
                        sql: """
                            SELECT COUNT(*) FROM \(table.quotedDatabaseIdentifier)
                            WHERE instr(CAST(\(name) AS TEXT), ?)
                            """, arguments: [text])
                    if count != 0 { holding.append("\(table).\(column)") }
                }
            }
            return holding
        }
    }

    // MARK: From a newer Squurl

    /// A condition this version reads only in part is one it does not know: what it leaves out
    /// could be the word "not".
    @Test func whatIsKnownOnlyInPartIsNotKnown() async throws {
        let rig = try await rig()
        let store = rig.store
        let kept = try await store.keepSearch(
            named: "From later", words: nil, conditions: [.untagged(.init())])
        #expect(try await found(store, kept.search) == 1)
        let tag = rig.light.rawValue
        for later in [
            #"[{"id":"\#(tag)","name":"light","not":true,"type":"tag"}]"#,
            #"[{"but":["\#(tag)"],"type":"untagged"}]"#,
            // Two of what a search has one of here, and none of what it must have.
            #"[{"kinds":["image"],"type":"kinds"},{"kinds":["note"],"type":"kinds"}]"#,
            #"[{"range":"this_year","type":"added"},{"from":"2019-03-09","type":"dates"}]"#,
            #"[{"kinds":[],"type":"kinds"}]"#,
            #"[{"type":"dates"}]"#,
            #"[{"from":"2019-02-30","type":"dates"}]"#,
            #"[{"since":"spring","type":"dates"}]"#,
            #"[{"range":"this_week","type":"added"}]"#,
            #"["untagged"]"#, #"{"any":[]}"#, "", "[",
        ] {
            try await write(store, "UPDATE searches SET conditions = ?", later)
            let read = try await only(store)
            #expect(read.isNewer, "\(later)")
            #expect(try await found(store, read) == 0, "\(later)")
        }
    }

    /// Whatever is done to a search from a newer Squurl but to set its conditions anew, they stay
    /// as they were written, to the byte.
    @Test func whatIsNotKnownStaysToTheByteThroughEverything() async throws {
        let rig = try await rig()
        let store = rig.store
        let kept = try await store.keepSearch(named: "From later", words: "lamp", conditions: [])
        let other = try await store.keepSearch(named: "Other", words: "chair", conditions: [])
        let id = kept.search.id
        // Written as no encoder here would: other spaces, another order, numbers and letters.
        let later =
            "[ {\"type\":\"weather\", \"is\":\"R\\u0061in \u{e9} e\u{301}\",\"to\":1.50,\"n\":12345678901234567890},\n{\"type\":\"untagged\"} ]"
        try await write(store, "UPDATE searches SET conditions = ? WHERE words = 'lamp'", later)
        func stands(_ when: String) async throws {
            let text = try await store.pool.read {
                try String.fetchOne(
                    $0, sql: "SELECT conditions FROM searches WHERE id = ?",
                    arguments: [id.rawValue])
            }
            #expect(text.map { Array($0.utf8) } == Array(later.utf8), "\(when)")
            let read = try #require(try await store.keptSearches().first { $0.id == id })
            #expect(read.isNewer, "\(when)")
            #expect(try await found(store, read) == 0, "\(when)")
        }
        try await stands("written")
        let renamed = try await store.updateSearch(id, SearchPatch(name: "Rain"))
        try await stands("renamed")
        let moved = try #require(try await store.reorderSearches([other.search.id, id]))
        try await stands("moved")
        let worded = try await store.updateSearch(
            id, SearchPatch(words: .set("wet"), sort: .set(.oldest)))
        try await stands("its words changed")
        let wordless = try await store.updateSearch(id, SearchPatch(words: .set(nil)))
        try await stands("without words")
        let deleted = try #require(try await store.deleteSearch(id))
        let back = try await undo(store, deleted)
        try await stands("deleted and back")
        try await undo(store, undo(store, back))
        try await stands("deleted again and back again")
        for change in [wordless.activity, worded.activity, moved, renamed.activity] {
            let undone = try await undo(store, change)
            try await stands("undone")
            let redone = try await undo(store, undone)
            try await stands("redone")
            try await undo(store, redone)
            try await stands("undone again")
        }
        let last = try #require(try await store.keptSearches().first)
        #expect(last.id == id && last.name == "From later" && last.words == "lamp")
    }

    /// An order this version does not know is kept too, until somebody sets another or none.
    @Test func anOrderThatIsNotKnownStaysUntilItIsSet() async throws {
        let rig = try await rig()
        let store = rig.store
        let kept = try await store.keepSearch(named: "Lamps", words: "lamp", conditions: [])
        func order() async throws -> String? {
            try await store.pool.read { try String.fetchOne($0, sql: "SELECT sort FROM searches") }
        }
        try await write(store, "UPDATE searches SET sort = ?", "by_mood")
        #expect(try await only(store).sort == nil)
        _ = try await store.updateSearch(kept.search.id, SearchPatch(name: "Lit"))
        #expect(try await order() == "by_mood")
        let cleared = try await store.updateSearch(kept.search.id, SearchPatch(sort: .set(nil)))
        #expect(cleared.activity != nil)
        #expect(try await order() == nil)
        try await undo(store, cleared.activity)
        #expect(try await order() == "by_mood")
    }

    // MARK: Two clients, and the order

    @Test func twoClientsChangeOneSearch() async throws {
        let rig = try await rig()
        let store = rig.store
        let line = ClientID.generate()
        try await store.registerClient(id: line, name: "Line", kind: .cli, scopes: ["organize"])
        let kept = try await store.keepSearch(named: "Lamps", words: "lamp", conditions: [])
        let id = kept.search.id
        // Both read the same state; the second to write is told.
        let name = try await store.updateSearch(
            id, SearchPatch(name: "Lit"), expectedRev: kept.search.rev)
        let late = await refusal {
            _ = try await store.updateSearch(
                id, SearchPatch(words: .set("chair")), expectedRev: kept.search.rev,
                context: MutationContext(client: line))
        }
        #expect(late == .staleRevision(name.search.rev))
        // Without a revision each sets only what it names, and each undo takes back only that.
        let words = try await store.updateSearch(
            id, SearchPatch(words: .set("chair")), context: MutationContext(client: line))
        #expect(words.search.name == "Lit" && words.search.words == "chair")
        try await undo(store, name.activity)
        let now = try await only(store)
        #expect(now.name == "Lamps" && now.words == "chair")
        // Its keeping cannot be taken back over what the other client changed.
        let refused = await refusal { try await undo(store, kept.activity) }
        if case .undoConflict? = refused {} else { Issue.record("undone: \(refused as Any)") }
    }

    @Test func aSearchComesBackToItsPlace() async throws {
        let rig = try await rig()
        let store = rig.store
        var ids: [SearchID] = []
        for word in ["one", "two", "three"] {
            ids.append(
                try await store.keepSearch(named: word, words: word, conditions: []).search.id)
        }
        // One is added while somebody puts the others in order: that order no longer names all.
        let four = try await store.keepSearch(named: "four", words: "four", conditions: []).search
        let refused = await refusal { _ = try await store.reorderSearches(ids.reversed()) }
        #expect(refused == .siblingsChanged)

        let deleted = try #require(try await store.deleteSearch(ids[1]))
        try await store.undo(deleted)
        #expect(try await store.keptSearches().map(\.id) == ids + [four.id])
        // The last one, with another kept since in its place: it stands before that one.
        let last = try #require(try await store.deleteSearch(four.id))
        let five = try await store.keepSearch(named: "five", words: "five", conditions: []).search
        try await store.undo(last)
        #expect(try await store.keptSearches().map(\.id) == ids + [four.id, five.id])
        // The others were put in another order meanwhile: it comes back among them.
        let first = try #require(try await store.deleteSearch(ids[0]))
        _ = try await store.reorderSearches([five.id, four.id, ids[2], ids[1]])
        try await store.undo(first)
        let order = try await store.keptSearches().map(\.id)
        #expect(Set(order) == Set(ids + [four.id, five.id]) && order.prefix(2).contains(ids[0]))
        // And all of them can be put in order again.
        _ = try await store.reorderSearches(ids + [four.id, five.id])
        #expect(try await store.keptSearches().map(\.id) == ids + [four.id, five.id])
    }

    // MARK: The migration

    /// A disk that fills up as the table is made: the library stays as it was, says so, and opens
    /// once there is room.
    @Test func aDiskThatIsFullDuringTheMigrationLosesNothing() async throws {
        let fixture = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().appending(path: "Fixtures/libraries/details-2026-12")
        let dir = try TempDir()
        let url = dir.libraryURL
        try FileManager.default.copyItem(
            at: fixture.appending(path: "Fixture.squurllibrary"), to: url)
        struct Expected: Decodable {
            var items: [String]
            var activity: [String]
        }
        let expected = try JSONDecoder().decode(
            Expected.self, from: Data(contentsOf: fixture.appending(path: "expected.json")))
        let made = try #require(expected.activity.last.flatMap(ActivityID.init)?.date)
        var options = LibraryStore.OpenOptions(
            dailySnapshot: false, clock: { made.addingTimeInterval(86_400) })
        let whole = options
        // The database may not grow by one page, which is what a full disk says to SQLite.
        options.prepare = { db in try db.execute(sql: "PRAGMA max_page_count = 1") }
        func ledger() throws -> [String] {
            let queue = try DatabaseQueue(path: url.appending(path: "squurl.db").path)
            defer { try? queue.close() }
            return try queue.read { db in
                try String.fetchAll(
                    db, sql: "SELECT identifier FROM grdb_migrations ORDER BY rowid")
                    + (try db.tableExists("searches") ? ["the table"] : [])
            }
        }
        let before = try ledger()
        #expect(before.last == "v21_details")
        for _ in 0..<2 {
            do {
                _ = try LibraryStore.open(at: url, options: options)
                Issue.record("opened")
            } catch let error as DatabaseError {
                #expect(error.resultCode == .SQLITE_FULL)
            }
            #expect(try ledger() == before)
        }
        let store = try LibraryStore.open(at: url, options: whole)
        #expect(try await store.keptSearches().isEmpty)
        let items = try await store.pool.read {
            try String.fetchAll($0, sql: "SELECT id FROM items ORDER BY id")
        }
        #expect(items == expected.items)
        _ = try await store.keepSearch(named: "Lamps", words: "lamp", conditions: [])
        try await store.close()
    }
}
