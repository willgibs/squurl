import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Every library a release wrote is opened by every later build (docs/compatibility.md). The
/// fixtures live in `native/Tests/Fixtures/libraries/`, outside every target, each made by the
/// script beside it; a release that adds a migration adds its own, and none is ever removed.
@Suite struct FixtureLibraryTests {
    struct Expected: Decodable {
        var items: [String]
        var collections: [String]
        var tags: [String]
        var activity: [String]
        var nested: [String: String]
        var trashed: [String]
        var hidden: [String]
        var search: Search
        var migrations: [String]
        /// From the first build with boards on.
        var boards: [Board]?
        /// A gesture an earlier build made, and the board as it was before.
        var undo: Undo?
        /// A hidden collection, with one inside it, from the first build that hides one.
        var unseen: Unseen?
        struct Unseen: Decodable {
            /// What hid it.
            var activity: ActivityID
            var collection: CollectionID
            var inside: CollectionID
            /// One that lay in it too, deleted while it was out of sight.
            var gone: CollectionID
            var items: [ItemID]
            /// One that another collection holds too.
            var stays: ItemID
        }
        /// Links with a picture, from the first build whose links carry one.
        var pages: [Page]?
        /// The activity that took a link's picture away.
        var takenAway: TakenAway?
        /// Files an add had brought in when the build was killed, which no row names.
        var unfinished: [String]?
        /// Its PDFs, with the pages each has; no pages for one behind a password.
        var pdfs: [PDF]?
        /// Pictures whose originals were edited after they were saved, with their size since.
        var replaced: [Page]?
        /// Searches somebody kept, from the first build that keeps them.
        var searches: Searches?
        struct Searches: Decodable {
            /// As they were answered, but for the days of a range and chosen days, which are those of
            /// the Mac that asks.
            var kept: [API.KeptSearch]
            /// The one that asks for a deleted tag, and the activity that gets the tag back.
            var gone: Gone
            var deleted: Deleted
            struct Gone: Decodable {
                var id: SearchID
                var activity: ActivityID
            }
            struct Deleted: Decodable {
                var id: SearchID
                var activity: ActivityID
                var name: String
            }
        }
        /// What its pictures show, from the first build that keeps it.
        var descriptions: Descriptions?
        struct Descriptions: Decodable {
            var kept: [Kept]
            var search: Search
            /// A word of what an agent wrote and the person wrote over.
            var covered: String
            var removed: Removed
            struct Kept: Decodable {
                var item: ItemID
                var description: API.ItemDescription
            }
            struct Removed: Decodable {
                var activity: ActivityID
                var item: ItemID
                var words: String
                var word: String
            }
        }
        /// Parts of its pictures somebody pointed at, from the first build that keeps them.
        var details: Details?
        struct Details: Decodable {
            var kept: [Kept]
            var search: Search
            var removed: Removed
            struct Kept: Decodable {
                var item: ItemID
                var detail: API.ItemDetail
            }
            struct Removed: Decodable {
                var activity: ActivityID
                var item: ItemID
                var detail: DetailID
                var words: String
            }
        }
        struct Page: Decodable {
            var id: ItemID
            /// The width and height of its picture.
            var side: Int
        }
        struct PDF: Decodable {
            let id: ItemID
            let count: Int
            let word: String?
            let page: Int?
        }
        struct TakenAway: Decodable {
            var activity: ActivityID
            var id: ItemID
            var side: Int
        }
        struct Undo: Decodable {
            var activity: ActivityID
            var board: BoardID
            var nodes: [API.BoardNode]
        }
        struct Board: Decodable {
            var id: BoardID
            var name: String
            var trashed: Bool
            var nodes: [API.BoardNode]
        }
        struct Search: Decodable {
            var text: String
            var finds: [String]
        }
    }

    static let fixtures = URL(filePath: #filePath).deletingLastPathComponent()
        .appending(path: "../Fixtures/libraries", directoryHint: .isDirectory).standardized

    /// Which collection takes new saves is a row of a table that every library has, so it needs no
    /// migration: one an earlier build wrote has none set, and takes it like a new one.
    @Test(arguments: ["main-2026-12", "descriptions-2026-12"])
    func aLibraryAnEarlierBuildWroteTakesNewSavesInACollection(_ name: String) async throws {
        let dir = try TempDir()
        let url = dir.url.appending(path: "Fixture.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.copyItem(
            at: Self.fixtures.appending(path: "\(name)/Fixture.squurllibrary"), to: url)
        let options = LibraryStore.OpenOptions(dailySnapshot: false)
        var store = try LibraryStore.open(at: url, options: options)
        #expect(try await store.savesTo() == nil)
        let first = try #require(try await store.collectionInfos().first)
        let (to, activity) = try await store.saveHere(first.id)
        #expect(to?.id == first.id && activity != nil)
        try await store.close()
        store = try LibraryStore.open(at: url, options: options)
        #expect(try await store.savesTo() == API.CollectionRef(id: first.id, name: first.name))
        _ = try await store.saveHere(nil)
        #expect(try await store.savesTo() == nil)
        try await store.close()
    }

    @Test(arguments: [
        "main-2026-12", "boards-2026-12", "pages-2026-12", "ended-2026-12",
        "pdfs-unread-2026-12", "pdfs-2026-12", "reads-2026-12", "details-2026-12",
        "searches-2026-12", "descriptions-2026-12", "takes-2026-12", "hidden-2026-12",
    ])
    func aLibraryAnEarlierBuildWroteOpensWhole(_ name: String) async throws {
        let folder = Self.fixtures.appending(path: name, directoryHint: .isDirectory)
        let expected = try APICoders.decoder().decode(
            Expected.self, from: Data(contentsOf: folder.appending(path: "expected.json")))
        let dir = try TempDir()
        let url = dir.url.appending(path: "Fixture.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.copyItem(
            at: folder.appending(path: "Fixture.squurllibrary"), to: url)

        // Until a release adds a migration, this build has nothing left to migrate in a library
        // today's main wrote, so one throwaway later migration proves the path.
        let shipped = Schema.migrator().migrations
        #expect(Set(expected.migrations).isSubset(of: shipped))
        // Migrations only go forward: the fixture's ledger, in the order it was applied, is the
        // beginning of the shipped list in its order (none removed, none reordered, new ones
        // only after).
        let ledgerQueue = try DatabaseQueue(path: url.appending(path: "squurl.db").path)
        let ledger = try await ledgerQueue.read { db in
            try String.fetchAll(db, sql: "SELECT identifier FROM grdb_migrations ORDER BY rowid")
        }
        try ledgerQueue.close()
        #expect(ledger == expected.migrations)
        #expect(Array(shipped.prefix(ledger.count)) == ledger)
        // Opened a day after it was made, whatever the date is: thirty days later the item in the
        // Trash, and every activity, would rightly be gone.
        let made = try #require(expected.activity.last.flatMap(ActivityID.init)?.date)
        var options = LibraryStore.OpenOptions(
            dailySnapshot: false, clock: { made.addingTimeInterval(86_400) })
        if Set(shipped) == Set(expected.migrations) {
            options.extraMigrations = [
                (
                    "v999_fixture_probe",
                    { db in try db.create(table: "fixture_probe") { $0.column("x") } }
                )
            ]
        }
        let store = try LibraryStore.open(at: url, options: options)

        // It migrated, and a copy from before the migration was kept.
        let applied = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT identifier FROM grdb_migrations")
        }
        #expect(Set(applied) == Set(shipped + options.extraMigrations.map(\.0)))
        let snapshots = try store.snapshots()
        #expect(snapshots.map(\.reason) == [.premigration])
        // The copy is the library as it was before: its own migrations and the same items.
        if let copy = snapshots.first {
            var readOnly = Configuration()
            readOnly.readonly = true
            let before = try DatabaseQueue(
                path: copy.url.absoluteString + "?immutable=1", configuration: readOnly)
            defer { try? before.close() }
            try await before.read { db in
                let ledger = try String.fetchAll(
                    db, sql: "SELECT identifier FROM grdb_migrations ORDER BY rowid")
                #expect(ledger == expected.migrations)
                #expect(
                    try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY id")
                        == expected.items)
            }
        }

        // Every row reads with the same ids.
        let ids = { (table: String) in
            try await store.pool.read { db in
                try String.fetchAll(db, sql: "SELECT id FROM \(table) ORDER BY id")
            }
        }
        #expect(try await ids("items") == expected.items)
        #expect(try await ids("collections") == expected.collections)
        #expect(try await ids("tags") == expected.tags)
        #expect(try await ids("activity") == expected.activity)
        let parents = try await store.pool.read { db in
            let rows = try Row.fetchAll(
                db, sql: "SELECT id, parent_id FROM collections WHERE parent_id IS NOT NULL")
            return Dictionary(
                uniqueKeysWithValues: rows.map { ($0["id"] as String, $0["parent_id"] as String) })
        }
        #expect(parents == expected.nested)
        let scoped = { (scope: ItemFilter.Scope) in
            try await store.queryLayout(ItemFilter(scope: scope)).rows.map(\.id.rawValue).sorted()
        }
        #expect(try await scoped(.trash) == expected.trashed)
        #expect(try await scoped(.hidden) == expected.hidden)
        let unseen = expected.unseen
        #expect(
            try await scoped(.library).count
                == expected.items.count - 2 - (unseen?.items.count ?? 0))
        #expect(
            try await store.outOfSight(among: Set(expected.items + expected.collections))
                == Set(
                    (unseen?.items ?? []).map(\.rawValue)
                        + [unseen?.collection, unseen?.inside].compactMap { $0?.rawValue }))
        if let unseen {
            let held = try await store.queryLayout(ItemFilter(collections: [unseen.collection]))
            #expect(Set(held.rows.map(\.id)) == [unseen.items[0], unseen.stays])
            // The undo of what hid it brings all of it back; the rest is looked at with it in sight.
            try await store.undo(unseen.activity)
            #expect(try await store.outOfSight(among: Set(expected.items)) == [])
            let gone = unseen.gone.rawValue
            #expect(try await store.outOfSight(among: [gone]) == [gone])
        }

        // One search finds what it should.
        let found = try await store.queryLayout(ItemFilter(text: expected.search.text)).rows
        #expect(found.map(\.id.rawValue) == expected.search.finds)

        // A link keeps the 800 x 600 placeholder this build stored and is answered 0 x 0, in its
        // record and in the layout, so it is a short plain card (lane LS1); so is a note, whatever it
        // stored, and it says how much text it holds (`NoteShape`).
        let stored = try await store.pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT id, kind, width, height FROM items
                    WHERE kind IN ('url', 'note') AND original_path IS NULL
                    """
            ).map {
                (
                    id: $0["id"] as String, kind: $0["kind"] as String,
                    size: "\($0["width"] as Int)x\($0["height"] as Int)"
                )
            }
        }
        #expect(stored.count == 3)
        if name == "main-2026-12" { #expect(stored.allSatisfy { $0.size == "800x600" }) }
        let ofKind = { (kind: String) in
            stored.filter { $0.kind == kind }.map { ItemID(unchecked: $0.id) }
        }
        let links = ofKind("url")
        #expect(links.count == 2)
        let records = try await store.items(links + ofKind("note"))
        #expect(
            records.map { "\($0.kind.rawValue) \($0.width ?? -1)x\($0.height ?? -1)" }
                == ["url 0x0", "url 0x0", "note 0x0"])
        #expect(records.map(\.textAmount) == [nil, nil, 8])
        var rows: [LayoutRow] = []
        for scope in [ItemFilter.Scope.library, .trash] {
            rows += try await store.queryLayout(ItemFilter(scope: scope)).rows
        }
        let linkRows = rows.filter { links.contains($0.id) }
        #expect(linkRows.count == 2 && linkRows.allSatisfy { $0.width == 0 && $0.height == 0 })

        // Every board reads as it was, each thing on it whole and in its place.
        let boards =
            try await store.boards(previews: false).boards
            + store.boards(trashed: true, previews: false).boards
        #expect(boards.map(\.id) == (expected.boards ?? []).map(\.id))
        for board in expected.boards ?? [] {
            let found = try #require(try await store.board(board.id))
            #expect(found.board.name == board.name)
            #expect((found.board.trashedAt != nil) == board.trashed)
            #expect(found.nodes == board.nodes && found.nodes.count == found.board.nodeCount)
        }
        // A link with a picture is laid out by it, and its file is there.
        let pages = expected.pages ?? []
        #expect(
            rows.filter(\.isPage).map(\.id.rawValue).sorted() == pages.map(\.id.rawValue).sorted())
        let picture = { (id: ItemID, side: Int) in
            let item = try #require(try await store.items([id]).first)
            #expect(item.kind == .url && item.width == side && item.height == side)
            #expect(try await store.readOriginal(id) != nil)
            let path = try #require(item.originalPath)
            #expect(FileManager.default.fileExists(atPath: url.appending(path: path).path))
        }
        for page in pages { try await picture(page.id, page.side) }
        if let gone = expected.takenAway {
            try await store.undo(gone.activity)
            try await picture(gone.id, gone.side)
        }
        // The Mac was started since they were left, so nothing proves whose they are.
        #expect(await store.removeUnfinishedAdds() == 0)
        for path in expected.unfinished ?? [] {
            #expect(FileManager.default.fileExists(atPath: url.appending(path: path).path))
        }
        #expect(try await store.pool.read { try LibraryStore.incomingNotes($0) } == [])
        // A PDF says its pages and is found by its words, once a build has read them.
        for pdf in expected.pdfs ?? [] where name != "pdfs-unread-2026-12" {
            #expect(
                try await store.items([pdf.id]).first?.pageCount
                    == (pdf.count > 0 ? pdf.count : nil))
            guard let word = pdf.word else { continue }
            #expect(try await store.queryLayout(ItemFilter(text: word)).rows.map(\.id) == [pdf.id])
            #expect(
                try await store.textMatches(word, ids: [pdf.id])[pdf.id]?.page?.page == pdf.page)
        }
        // Every file here has the date of the copy, and holds what its row says: the look that follows a
        // start notes the dates and nothing else, whether something was noted of the files before or not.
        let words = {
            try await store.pool.read { db in
                try String.fetchAll(
                    db,
                    sql: "SELECT item_id || source || text FROM item_text ORDER BY item_id, source")
            }
        }
        let (before, state) = (try await words(), try await store.itemsAwaitingIngest())
        let looked = try await store.lookAtOriginals(after: nil)
        #expect(looked.resized.isEmpty && looked.last == nil)
        #expect((looked.unknown == 0) == expected.migrations.contains("v20_original_reads"))
        for id in looked.redated + looked.laterThanWords {
            #expect(try await store.checkOriginal(id, .afterStart(doubtsWords: false)) == .same)
        }
        let again = try await store.lookAtOriginals(after: nil)
        #expect(again.redated.isEmpty && again.laterThanWords.isEmpty && again.resized.isEmpty)
        #expect(try await words() == before)
        #expect(try await store.itemsAwaitingIngest() == state)
        for picture in expected.replaced ?? [] {
            let item = try #require(try await store.items([picture.id]).first)
            #expect(item.width == picture.side && item.analysis?.state == .done)
            #expect(try await store.ingestTarget(picture.id)?.turn == 1)
        }
        // Every detail reads as it was, is found by its words, and one that was removed comes back.
        let detailed = Dictionary(grouping: expected.details?.kept ?? [], by: \.item)
        for (id, kept) in detailed {
            let details = try #require(try await store.items([id]).first).details
            #expect(details.map(\.id) == kept.map(\.detail.id))
            #expect(details.map { API.DetailPlace($0.place) } == kept.map(\.detail.place))
            #expect(details.map(\.words) == kept.map(\.detail.words))
            #expect(details.map(\.madeBy) == kept.map(\.detail.madeBy))
            #expect(details.map(\.createdAt) == kept.map(\.detail.createdAt))
        }
        if let details = expected.details {
            #expect(details.kept.count == 4)
            let rows = try await store.queryLayout(ItemFilter(text: details.search.text)).rows
            #expect(rows.map(\.id.rawValue) == details.search.finds)
            try await store.undo(details.removed.activity)
            let back = try #require(try await store.items([details.removed.item]).first).details
            #expect(
                back.first { $0.id == details.removed.detail }?.words == details.removed.words)
        }
        // Every kept search asks for what it asked for, one that was deleted comes back, and one whose
        // tag was deleted is whole again with it.
        let kept = try await store.keptSearches()
        #expect(kept.map(\.id) == (expected.searches?.kept ?? []).map(\.id))
        for (search, was) in zip(kept, expected.searches?.kept ?? []) {
            #expect(search.name == was.name && search.words == was.words && search.sort == was.sort)
            #expect(search.conditions == was.conditions && search.likeID == was.likeId)
            #expect(
                search.position == was.position && Int(search.rev) == was.rev && !search.isNewer)
            #expect(search.createdAt == was.createdAt && search.updatedAt == was.updatedAt)
            #expect(search.filter.tagIds == was.filter.tagIds)
            #expect(search.filter.collectionIds == was.filter.collectionIds)
        }
        if let searches = expected.searches {
            #expect(Set(kept.flatMap(\.conditions).map(\.type)).count == 8)
            try await store.undo(searches.gone.activity)
            try await store.undo(searches.deleted.activity)
            let now = try await store.keptSearches()
            #expect(now.first { $0.id == searches.deleted.id }?.name == searches.deleted.name)
            let whole = try #require(now.first { $0.id == searches.gone.id })
            for case .tag(let tag) in whole.conditions { #expect(tag.gone == nil) }
        }
        // Every description that stood stands, whose it was; what lay under it is not found, and one
        // that the person took away comes back as the agent wrote it.
        for (id, was) in (expected.descriptions?.kept ?? []).map({ ($0.item, $0.description) }) {
            let now = try #require(try await store.items([id]).first?.description)
            #expect(now.words == was.words && now.origin == was.origin.rawValue)
            #expect(now.madeBy == was.madeBy && now.writtenAt == was.writtenAt)
            #expect(now.language == was.language && !now.isOfEarlierPicture)
        }
        if let descriptions = expected.descriptions {
            #expect(descriptions.kept.count == 3)
            func finds(_ text: String) async throws -> [String] {
                try await store.queryLayout(ItemFilter(text: text)).rows.map(\.id.rawValue)
            }
            #expect(try await finds(descriptions.search.text) == descriptions.search.finds)
            #expect(try await finds(descriptions.covered) == [])
            let removed = descriptions.removed
            #expect(try await finds(removed.word) == [])
            try await store.undo(removed.activity)
            #expect(
                try await store.items([removed.item]).first?.description?.words == removed.words)
            #expect(try await finds(removed.word) == [removed.item.rawValue])
        }
        // And what an earlier build did can still be taken back.
        if let undo = expected.undo {
            try await store.undo(undo.activity)
            #expect(try await store.board(undo.board)?.nodes == undo.nodes)
        }
        try await store.close()
    }
}
