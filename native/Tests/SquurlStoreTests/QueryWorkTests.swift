import Foundation
import GRDB
import SQLite3
import SquurlModels
import Synchronization
import Testing

@testable import SquurlStore

/// What the store asks its database often, or while it holds the writer, costs the same in a
/// large library as in a small one.
///
/// Measured in the steps SQLite's machine takes, which neither the build nor a busy Mac changes,
/// on two libraries that differ only in how many other pictures they hold. The words of a query
/// plan do not say it: a page of a small collection that walks the whole library in order reads
/// the same as the first page of the library, which stops at its last row.
@Suite struct QueryWorkTests {
    /// Something the store does, and the statements in it whose work may grow with the library,
    /// each named by a piece of its SQL, with the reason: as the library does, and no faster. A
    /// statement run while holding the writer, which every save waits for, may not grow at all.
    struct Work: Sendable {
        var name: String
        var grows: [String: String] = [:]
        var run: @Sendable (LibraryStore) async throws -> Void

        init(
            _ name: String, grows: [String: String] = [:],
            _ run: @escaping @Sendable (LibraryStore) async throws -> Void
        ) {
            (self.name, self.grows, self.run) = (name, grows, run)
        }
    }

    static let total = ["SELECT COUNT(*) FROM items": "a total counts every match"]
    static let everyPicture = "asks of every picture whether it was read"

    /// In this order, on both libraries: the later ones change what they hold.
    static let works: [Work] = [
        Work("the grid's first page", grows: total) { _ = try await $0.queryLayout() },
        Work("the grid's next page", grows: total) {
            let first = try await $0.queryLayout(limit: 50)
            _ = try await $0.queryLayout(after: first.next, limit: 50)
        },
        Work("oldest first", grows: total) { _ = try await $0.queryLayout(sort: .oldest) },
        Work("most viewed first", grows: total) { _ = try await $0.queryLayout(sort: .mostViewed) },
        Work("the unsorted ones", grows: total) {
            _ = try await $0.queryLayout(ItemFilter(scope: .unsorted))
        },
        Work("a small collection's items") {
            let page = try await $0.queryLayout(ItemFilter(collections: [Library.small]))
            #expect(page.total == Library.few)
        },
        Work(
            "a large collection's first page",
            grows: ["AS part CROSS JOIN items": "a total counts every match"]
        ) {
            let page = try await $0.queryLayout(ItemFilter(collections: [Library.large]))
            #expect(page.total > LibraryStore.smallPart)
        },
        Work("a rare tag's items") {
            let page = try await $0.queryLayout(ItemFilter(tags: [Library.tag]))
            #expect(page.total == Library.few)
        },
        Work(
            "the first page of a kind that most are of",
            grows: ["AS part CROSS JOIN items": "a total counts every match"]
        ) {
            let first = try await $0.queryLayout(ItemFilter(kinds: [.image]), limit: 50)
            _ = try await $0.queryLayout(
                ItemFilter(kinds: [.image]), after: first.next, limit: 50)
            #expect(first.total > LibraryStore.smallPart)
        },
        Work("a kind few are of") {
            let page = try await $0.queryLayout(ItemFilter(kinds: [.gif]))
            #expect(page.total == Library.few)
        },
        Work(
            "the first pictures of a large collection",
            grows: ["AS part CROSS JOIN items": "a total counts every match"]
        ) {
            let page = try await $0.queryLayout(
                ItemFilter(collections: [Library.large], kinds: [.image, .gif]), limit: 24)
            #expect(page.total > LibraryStore.smallPart)
        },
        Work("the Trash, and the hidden ones") {
            let trashed = try await $0.queryLayout(ItemFilter(scope: .trash))
            let hidden = try await $0.queryLayout(ItemFilter(scope: .hidden))
            #expect(trashed.total == Library.few && hidden.total == Library.few)
        },
        Work("a search for a word few have") {
            let page = try await $0.queryLayout(ItemFilter(text: "quokka"))
            #expect(page.total == Library.few)
        },
        Work("the same, the best match first") {
            let filter = ItemFilter(text: "quokka")
            let page = try await $0.queryLayout(filter, sort: .bestMatch, limit: 8)
            let next = try await $0.queryLayout(
                filter, sort: .bestMatch, after: page.next, limit: 8)
            #expect(page.total == Library.few && next.total == Library.few)
        },
        Work(
            "the library by color",
            grows: ["ORDER BY items.id": "a place is known only once the colors are read"]
        ) {
            let first = try await $0.queryLayout(
                sort: .byColor, place: { $0.count }, run: 1, limit: 50)
            _ = try await $0.queryLayout(
                sort: .byColor, place: { $0.count }, run: 1, after: first.next, limit: 50)
        },
        Work("a small collection by color") {
            let page = try await $0.queryLayout(
                ItemFilter(collections: [Library.small]), sort: .byColor, place: { $0.count })
            #expect(page.total == Library.few)
        },
        Work("a color in a small collection") {
            try await $0.pool.write { db in
                try db.execute(
                    sql: """
                        INSERT OR REPLACE INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                        SELECT item_id, 0, '#102030', 0, 0, 0, 1, 0
                        FROM collection_items WHERE collection_id = ?
                        """, arguments: [Library.small.rawValue])
            }
            let color = ColorCondition(color: 0) { ColorMatch(tenths: $0.count, share: 1) }
            let page = try await $0.queryLayout(
                ItemFilter(collections: [Library.small], color: color), sort: .nearestColor)
            #expect(page.total == Library.few)
        },
        Work("the records of a screenful") { _ = try await $0.items(Library.ids(1...60)) },
        Work("the texts in a picture") { _ = try await $0.imageTexts(Library.ids(1...3)) },
        Work("why a search matched") {
            _ = try await $0.textMatches("quokka", ids: Library.ids(1...60))
        },
        Work(
            "the collections and their counts",
            grows: ["FROM collections c": "each count reads the collection's members"]
        ) { _ = try await $0.collectionInfos() },
        Work("the counts in library.info", grows: ["AS library": "counts every item"]) {
            _ = try await $0.counts()
        },
        Work(
            "how many pictures wait to be read",
            grows: ["AS one": everyPicture]
        ) { _ = try await $0.analysisPendingCount() },
        Work("the end of the change feed") { _ = try await $0.feedCursor() },
        Work("the changes just made") {
            let end = try await $0.feedCursor()
            let near = FeedCursor(epoch: end.epoch, seq: end.seq - 20)
            let changes = try await $0.changes(after: near).changes
            let activities = try await $0.feedActivities(after: near.seq).activities
            #expect(changes.count == 20 && activities.count == 20)
        },
        Work("the newest activity") { _ = try await $0.activity(limit: 50) },
        Work("looking for a job when there is none") {
            let claimed = try await $0.claimJobs(prefix: "ingest.", limit: 1)
            let due = try await $0.untilNextJob(prefix: "ingest.")
            let left = try await $0.itemsAwaitingIngest()
            #expect(claimed.isEmpty && due == nil && left.isEmpty)
        },
        Work("a PDF's pages and words, kept as they are read, and found") {
            let id = Library.id(40)
            let path = try await $0.ingestTarget(id)?.originalPath
            try await $0.recordPDF(id, .ready(count: 2, sizes: []), of: path)
            let words = ["a wombat", "asleep"].map { PageWords(text: $0, truncated: false) }
            _ = try await $0.recordPageTexts(id, from: 1, words, of: path)
            #expect(try await $0.pageTexts(id, pages: [1, 2]).count == 2)
            #expect(try await $0.textMatches("wombat", ids: [id])[id]?.page?.page == 1)
        },
        Work("a detail made, changed, found and removed") {
            let id = Library.id(42)
            let place = try DetailPlace(API.DetailPlace(x: 0.1, y: 0.1, width: 0.2, height: 0.2))
            let made = try await $0.addDetail(to: id, at: place, words: "the bilby").detail
            _ = try await $0.updateDetail(made.id, words: .set("the numbat's tail"))
            #expect(try await $0.queryLayout(ItemFilter(text: "numbat")).rows.map(\.id) == [id])
            #expect(try await $0.textMatches("numbat", ids: [id])[id]?.detail?.detail == made.id)
            #expect(try await $0.items([id]).first?.details.count == 1)
            _ = try await $0.removeDetail(made.id)
        },
        Work("a description written, corrected, found and removed") {
            let id = Library.id(44)
            let says = { (words: String?) in [(item: id, words: words)] }
            let store = $0
            func write(_ words: String?) async throws -> API.DescriptionStatus? {
                try await store.writeDescriptions(
                    says(words), language: nil, replace: false, asPerson: true
                ).outcomes.first?.status
            }
            #expect(try await write("A quoll asleep") == .written)
            #expect(try await write("A potoroo asleep") == .written)
            #expect(try await store.queryLayout(ItemFilter(text: "potoroo")).rows.map(\.id) == [id])
            let match = try await store.textMatches("potoroo", ids: [id])[id]
            #expect(match?.description?.snippet == "A potoroo asleep")
            #expect(try await write(nil) == .removed)
        },
        Work("the first pictures without a description", grows: total) {
            let page = try await $0.queryLayout(ItemFilter(description: .wanted), limit: 20)
            #expect(page.rows.count == 20)
        },
        Work("the next PDF to read, with none left") {
            let next = try await $0.nextUnreadPDF()
            #expect(next == nil)
        },
        Work("the next picture to read, and one just added") {
            let next = try await $0.analysisCandidate(1, .reading)
            let added = try await $0.unreadRows(among: Library.ids(1...3))
            #expect(next == nil && added.isEmpty)
        },
        Work("what waits to be read, asked once a launch", grows: ["AS need": everyPicture]) {
            let backlog = try await $0.analysisBacklog()
            #expect(backlog.next == nil)
        },
        Work("a step of the look at every original") {
            let looked = try await $0.lookAtOriginals(after: Library.id(500), limit: 200)
            #expect(looked.last == Library.id(700))
        },
        Work("an original that other content took the place of") {
            let id = Library.id(41)
            let store = $0
            let known = try #require(try await store.pool.read { try KnownOriginal.of(id, $0) })
            let held = LibraryStore.HeldNow.holds("other", FileMark(byteSize: 1, modified: 1))
            #expect(try await store.settle(id, known, held, .whileOpen) == .replaced)
        },
        Work("adding a note") {
            _ = try await $0.addItems([NewItem(.note("Dyed with indigo, by hand"))])
        },
        Work("editing an item") {
            _ = try await $0.updateItemDetails(
                Library.id(30), ItemDetailsPatch(title: .set("Lantern")))
        },
        Work("moving an item to the Trash") {
            _ = try await $0.setItemState(.trashed, true, ids: [Library.id(31)])
        },
        Work("undoing it") {
            let newest = try #require(try await $0.activity(limit: 1).first)
            _ = try await $0.undo(.activity(newest.id))
        },
        Work(
            "deleting an item forever",
            grows: [
                "AS journal FROM activity": "only the journals say where an item was named",
                "SELECT original_path FROM items": "no item may name the file that goes",
            ]
        ) {
            let id = Library.id(32)
            _ = try await $0.setItemState(.trashed, true, ids: [id])
            let outcome = try await $0.deleteForever([id])
            #expect(outcome.deleted == 1)
        },
        Work("emptying a Trash with nothing in it") {
            let store = $0
            try await store.pool.write { db in
                try db.execute(sql: "UPDATE items SET trashed_at = NULL WHERE trashed_at > 0")
            }
            let outcome = try await store.emptyTrash()
            #expect(outcome.deleted == 0)
        },
        Work("the thirty-day rules with nothing to do") {
            let store = $0
            try await LibraryStore.fileWork { _ = try store.expire() }
        },
    ]

    /// One pass over the small library and one over the large, statement by statement.
    @Test func whatIsAskedOftenCostsTheSameInALargeLibrary() async throws {
        let small = try await Library(pictures: 4_000)
        let large = try await Library(pictures: 12_000)
        for work in Self.works {
            let few = try await small.steps(of: work)
            let many = try await large.steps(of: work)
            var reasons = work.grows
            for (statement, steps) in many.sorted(by: { $0.value > $1.value }) {
                let sql = statement.sql
                // Three times the pictures: work that grows with them takes about three times the
                // steps, and work that does not a few more at most (one level more of a tree).
                let before = few[statement] ?? 0
                guard steps > before * 2 + 200 else { continue }
                if !statement.holdsWriter,
                    let named = work.grows.keys.first(where: { sql.contains($0) })
                {
                    reasons[named] = nil
                    // One list read again for each row of another takes nine times the steps.
                    if steps <= before * 4 + 200 { continue }
                }
                let plan = try await large.plan(of: sql)
                Issue.record(
                    """
                    \(work.name): \(before) steps with 4,000 pictures, \(steps) with 12,000\
                    \(statement.holdsWriter ? ", while holding the writer" : "")
                    \(sql)
                    \(plan)
                    """)
            }
            #expect(
                reasons.isEmpty,
                "\(work.name): no longer grows, so its reason can go: \(reasons.keys.sorted())")
        }
    }

    /// A window lays a list out from many pages. Those after the first cost what they show, however
    /// many the list has: nothing is ordered or counted a second time while nothing changes.
    @Test func laterPagesCostWhatTheyShow() async throws {
        let small = try await Library(pictures: 4_000)
        let large = try await Library(pictures: 12_000)
        for library in [small, large] {
            try await library.store.pool.write { db in
                try db.execute(
                    sql: """
                        INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                        SELECT id, 0, printf('#%06X', rid % 50), 0, 0, 0, 1, 0 FROM items
                        """)
            }
        }
        let color = ColorCondition(color: 0) { ColorMatch(tenths: $0.count, share: 1) }
        let lists: [(name: String, filter: ItemFilter, sort: ItemSort)] = [
            ("the library", ItemFilter(), .newest),
            ("a kind", ItemFilter(kinds: [.image]), .oldest),
            ("a large collection", ItemFilter(collections: [Library.large]), .newest),
            ("by color", ItemFilter(), .byColor),
            ("a word", ItemFilter(text: "poster"), .bestMatch),
            ("a word, newest first", ItemFilter(text: "poster"), .newest),
            ("a word, oldest first", ItemFilter(text: "poster"), .oldest),
            ("a color", ItemFilter(color: color), .nearestColor),
            ("a word in a color", ItemFilter(text: "poster", color: color), .bestMatch),
        ]
        for (number, (name, filter, sort)) in lists.enumerated() {
            /// The steps of the first page, and those of the two after it.
            func pages(_ library: Library) async throws -> (first: Int, later: Int, sql: [String]) {
                var (cursor, taken): (PageCursor?, [[StepMeter.Statement: Int]]) = (nil, [])
                _ = library.meter.take()
                for _ in 1...3 {
                    let page = try await library.store.queryLayout(
                        filter, sort: sort, place: { $0.first?.color ?? 99 }, run: number,
                        after: cursor, limit: 1000)
                    taken.append(library.meter.take())
                    #expect(page.rows.count == 1000 && page.next != nil, "\(name)")
                    cursor = page.next
                }
                let later = taken.dropFirst()
                return (
                    taken[0].values.reduce(0, +), later.flatMap(\.values).reduce(0, +),
                    later.flatMap { $0.keys.map(\.sql) }
                )
            }
            let few = try await pages(small)
            let many = try await pages(large)
            #expect(
                many.later < few.later + few.later / 4,
                "\(name): \(few.later) steps with 4,000 pictures, \(many.later) with 12,000")
            #expect(!many.sql.contains { $0.contains("SELECT COUNT(*) FROM items") }, "\(name)")
            print("[steps] \(name): the first page \(many.first), the two after it \(many.later)")
        }
    }

    /// Every palette has to be measured for a color, as for the order by color, and one pass over all
    /// of them does for both. Looking each item's colors up takes several times as many steps.
    @Test func aColorCostsNoMoreThanTheOrderByColor() async throws {
        let library = try await Library(pictures: 4_000)
        try await library.store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                    SELECT i.id, n.value, printf('#%06X', i.rid % 50 + n.value), 0, 0, 0, 0.2, 0
                    FROM items i CROSS JOIN json_each('[0, 1, 2, 3, 4]') n
                    """)
        }
        func steps(_ filter: ItemFilter, _ sort: ItemSort) async throws -> Int {
            _ = library.meter.take()
            let page = try await library.store.queryLayout(
                filter, sort: sort, place: { $0.first?.color ?? 99 }, limit: 100)
            #expect(page.rows.count == 100)
            return library.meter.take().values.reduce(0, +)
        }
        let color = ColorCondition(color: 0) { ColorMatch(tenths: $0.count, share: 1) }
        let byColor = try await steps(ItemFilter(), .byColor)
        let ofColor = try await steps(ItemFilter(color: color), .nearestColor)
        #expect(
            ofColor < byColor + byColor / 4, "\(ofColor) steps, and by color \(byColor)")
        print("[steps] a color: \(ofColor), by color: \(byColor)")
    }

    /// A window asks for these after every change, of others' too. Counting in an index takes a few
    /// steps an item, and looking each item up several times as many.
    @Test func theSidebarsCountsLookUpNoItem() async throws {
        let pictures = 4_000
        let library = try await Library(pictures: pictures)
        try await library.store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO tags (id, name, created_at, rev) VALUES (:tag, 'often', 0, 0);
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT id, :tag, 'user', 0, 0 FROM items;
                    """, arguments: ["tag": Self.bigTag.rawValue])
        }
        let asked: [(name: String, most: Int, run: @Sendable (LibraryStore) async throws -> Void)] =
            [
                ("the items", 5, { _ = try await $0.counts() }),
                ("the collections", 7, { _ = try await $0.collectionInfos() }),
                ("the tags", 7, { _ = try await $0.tagInfos() }),
                ("what waits to be read", 14, { _ = try await $0.analysisPendingCount() }),
            ]
        for (name, most, run) in asked {
            let steps = try await library.steps(of: Work("", run)).values.reduce(0, +)
            #expect(steps < most * pictures, "\(name): \(steps) steps")
        }

        // What each count says, with items that are hidden, in the Trash and both.
        let store = library.store
        _ = try await store.setItemState(.hidden, true, ids: Library.ids(1...6))
        _ = try await store.setItemState(.trashed, true, ids: Library.ids(4...8))
        let counts = try await store.counts()
        let trash = try await store.queryLayout(ItemFilter(scope: .trash)).total
        let hidden = try await store.queryLayout(ItemFilter(scope: .hidden)).total
        #expect(counts.trashed == trash && trash == Library.few + 5)
        #expect(counts.hidden == hidden && hidden == Library.few + 3)
        #expect(counts.library == pictures - trash - hidden)
        for info in try await store.collectionInfos() {
            let page = try await store.queryLayout(ItemFilter(scope: .all, collections: [info.id]))
            #expect(info.itemCount == page.total && page.total > 0, "\(info.name)")
            let one = try await store.collectionInfos([info.id])
            #expect(one == [info])
        }
        for info in try await store.tagInfos() {
            let page = try await store.queryLayout(ItemFilter(scope: .all, tags: [info.id]))
            #expect(info.itemCount == page.total && page.total > 0, "\(info.name)")
            let one = try await store.tagInfos([info.id])
            #expect(one == [info])
        }
    }

    /// Its places are read to find the last, so once for all that one command files: read again for
    /// each, many into a large collection would hold the writer for seconds.
    @Test func filingManyReadsTheCollectionOnce() async throws {
        let library = try await Library(pictures: 4_000)
        // The large collection has none of every fifth picture.
        let others = (1...101).map { Library.id($0 * 5) }
        func steps(_ file: @escaping @Sendable (LibraryStore) async throws -> Void) async throws
            -> Int
        {
            try await library.steps(of: Work("", file))
                .filter { $0.key.sql.contains("MAX(position)") }.values.reduce(0, +)
        }
        let one = try await steps {
            let filing = try await $0.addToCollection([others[0]], Library.large)
            #expect(filing.added == 1)
        }
        #expect(one > 3 * 3_200, "it no longer reads the collection, so this test can go")
        let many = try await steps {
            let filing = try await $0.addToCollection(Array(others[1...]), Library.large)
            #expect(filing.added == 100)
        }
        #expect(many < 2 * one, "\(many) steps to file 100, \(one) to file one")
        let added = try await steps {
            let notes = (1...50).map { NewItem(.note("The note numbered \($0)")) }
            _ = try await $0.addItems(notes, collection: Library.large)
        }
        #expect(added < 2 * one, "\(added) steps to add 50 into it, \(one) to file one")

        // Each behind the one before, in the order they were given.
        let last = try await library.store.pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT item_id FROM collection_items WHERE collection_id = ?
                    ORDER BY position DESC LIMIT 151
                    """, arguments: [Library.large.rawValue])
        }
        #expect(last.dropFirst(50).reversed() == others.map(\.rawValue))
    }

    static let bigTag = TagID(unchecked: "tag_01K70000000000000000000002")
    static let batch = BatchID(unchecked: "bat_01K70000000000000000000009")

    /// The conditions that name items by a list of their own or walk the library for them, each
    /// with a good part of it.
    static let lists: [(name: String, filter: ItemFilter)] = [
        ("a collection", ItemFilter(collections: [Library.large])),
        ("a tag", ItemFilter(tags: [bigTag])),
        ("a collection and a tag", ItemFilter(collections: [Library.large], tags: [bigTag])),
        ("a small collection", ItemFilter(collections: [Library.small])),
        ("a small collection and a tag", ItemFilter(collections: [Library.small], tags: [bigTag])),
        ("a batch", ItemFilter(batch: batch)),
        ("a batch in a collection", ItemFilter(collections: [Library.large], batch: batch)),
        ("the Inbox", ItemFilter(scope: .unsorted)),
        ("the Trash", ItemFilter(scope: .trash)),
        ("no tag", ItemFilter(untagged: true)),
        ("a kind", ItemFilter(kinds: [.image])),
        ("a kind few are of", ItemFilter(kinds: [.gif])),
        ("a kind in a collection", ItemFilter(collections: [Library.large], kinds: [.image])),
        ("a picture", ItemFilter(picture: true)),
        ("a date", ItemFilter(addedAfter: Date(timeIntervalSince1970: 0))),
    ]

    /// Words beside another condition: what the words found is read once, and so is the other list.
    /// Either read again for each item of the other takes the one times the other. So together they
    /// may take a few times what the two take apart, and each apart so many steps a picture.
    @Test func wordsBesideAnotherListAreReadOnce() async throws {
        let pictures = 4_000
        let library = try await Library(pictures: pictures)
        try await library.store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO tags (id, name, created_at, rev) VALUES (:tag, 'often', 0, 0);
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT id, :tag, 'user', 0, 0 FROM items WHERE rid % 2 = 0;
                    INSERT INTO activity (id, batch_id, client_id, kind, at, forward, inverse, rev)
                    SELECT 'act_01K79999999999999999999999', :batch, :client, 'items.add', 0,
                           json_array(json_group_array(
                               json_object('table', 'items', 'key', json_object('id', id)))),
                           '[]', 0
                    FROM items WHERE rid % 4 = 0;
                    UPDATE items SET trashed_at = 1 WHERE rid % 7 = 0;
                    INSERT INTO models (id, name, version, dims, created_at, rev)
                    VALUES ('m', 'm', '1', 1, 0, 0);
                    INSERT INTO embeddings (item_id, model_id, vector, created_at, rev)
                    SELECT id, 'm', x'00', 0, 0 FROM items;
                    INSERT INTO page_text (rid, item_id, page, text)
                    SELECT rid * :apart + 1, id, 1, 'poster' FROM items WHERE rid % 8 = 0;
                    INSERT INTO item_details (id, item_id, x, y, w, h, words, made_by,
                                              created_at, updated_at, rev)
                    SELECT 'det_' || id, id, 0, 0, 1, 1, 'poster', 'cli_1', 0, 0, 0
                    FROM items WHERE rid % 8 = 1;
                    INSERT INTO item_descriptions (item_id, layer, words, origin, made_by,
                                                   created_at, updated_at, rev)
                    SELECT id, 'written', 'a poster of 1 thing', 'agent', 'cli_1', 0, 0, 0
                    FROM items WHERE rid % 2 = 1;
                    """,
                arguments: [
                    "tag": Self.bigTag.rawValue, "batch": Self.batch.rawValue,
                    "client": library.store.appClientID.rawValue, "apart": Schema.pagesApart,
                ])
        }
        let asked: [(name: String, run: @Sendable (LibraryStore, ItemFilter) async throws -> Int)] =
            [
                ("newest", { try await $0.queryLayout($1).total }),
                ("oldest", { try await $0.queryLayout($1, sort: .oldest).total }),
                ("most viewed", { try await $0.queryLayout($1, sort: .mostViewed).total }),
                ("the best match", { try await $0.queryLayout($1, sort: .bestMatch).total }),
                (
                    "by color",
                    {
                        try await $0.queryLayout($1, sort: .byColor, place: { $0.count }).total
                    }
                ),
                (
                    "alike",
                    {
                        let start = ItemID(unchecked: "itm_none")
                        return try await $0.nearest(to: start, method: "m", filter: $1, limit: 50) {
                            _ in 1
                        }.rows.count
                    }
                ),
            ]
        for (order, run) in asked {
            func steps(_ filter: ItemFilter) async throws -> Int {
                try await library.steps(
                    of: Work("") {
                        let found = try await run($0, filter)
                        #expect(found > 0)
                    }
                ).values.reduce(0, +)
            }
            // Every picture has the first, and a good many a number that begins with the second.
            for words in ["poster", "poster 1"] {
                let alone = try await steps(ItemFilter(text: words))
                #expect(alone < 150 * pictures, "\(words), \(order): \(alone) steps")
                for (name, filter) in Self.lists {
                    let list = try await steps(filter)
                    #expect(list < 150 * pictures, "\(name), \(order): \(list) steps")
                    var both = filter
                    both.text = words
                    let together = try await steps(both)
                    #expect(
                        together < 4 * (alone + list),
                        "\(words) in \(name), \(order): \(together) steps, \(alone) and \(list) apart"
                    )
                }
            }
        }
    }
}

/// A library of pictures that were added one by one, read, and have their activity, with a meter
/// on its database.
private final class Library: Sendable {
    let dir: TempDir
    let store: LibraryStore
    let meter = StepMeter()

    /// How many pictures the small collection, the tag and the search word have, and how many are
    /// GIFs. They are old, so that a walk from the newest passes most of the others first.
    static let few = 20
    static let small = CollectionID(unchecked: "col_01K70000000000000000000001")
    static let large = CollectionID(unchecked: "col_01K70000000000000000000002")
    static let tag = TagID(unchecked: "tag_01K70000000000000000000001")

    static func id(_ n: Int) -> ItemID { ItemID(unchecked: String(format: "itm_01K7%022d", n)) }
    static func ids(_ range: ClosedRange<Int>) -> [ItemID] { range.map(id) }

    init(pictures: Int) async throws {
        dir = try TempDir()
        var options = TestClock().options
        options.prepare = { [meter] db in meter.watch(db) }
        store = try LibraryStore.create(at: dir.libraryURL, name: "Test", options: options)
        try await store.pool.write { db in
            let arguments: StatementArguments = [
                "count": pictures, "few": Self.few, "client": self.store.appClientID.rawValue,
                "small": Self.small.rawValue, "large": Self.large.rawValue,
                "tag": Self.tag.rawValue, "at": self.store.clock().millis - 10_000_000,
            ]
            try db.execute(
                sql: """
                    CREATE TEMP TABLE n AS
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < :count)
                    SELECT i, printf('itm_01K7%022d', i) AS item, printf('act_01K7%022d', i) AS act,
                           :at + i AS at FROM n;
                    INSERT INTO items (id, kind, title, original_path, sha256, width, height,
                                       added_at, updated_at, view_count, ingest_state,
                                       trashed_at, hidden_at, rev)
                    SELECT item, iif(i > 1000 AND i <= 1000 + :few, 'gif', 'image'),
                           iif(i <= :few, 'quokka ', 'frame ') || i,
                           'originals/2026/10/frame--' || item || '.png', printf('%064d', i),
                           100, 80, at, at, i % 50, 'ready',
                           iif(i > 100 AND i <= 100 + :few, at, NULL),
                           iif(i > 200 AND i <= 200 + :few, at, NULL), i FROM n;
                    INSERT INTO item_analysis (item_id, state, analyzed_at)
                    SELECT item, 'done', at FROM n;
                    INSERT INTO item_text (item_id, source, text, updated_at, rev)
                    SELECT item, 'ai', 'poster', at, 0 FROM n;
                    INSERT INTO activity (id, batch_id, client_id, kind, at, forward, inverse, rev)
                    SELECT act, 'bat' || i, :client, 'items.add', at,
                           json_array(json_object('table', 'items', 'id', item)), '[]', i FROM n;
                    INSERT INTO changes (entity, entity_id, op, client_id, activity_id, at)
                    SELECT 'items', item, 'upsert', :client, act, at FROM n;
                    INSERT INTO collections (id, name, created_at, updated_at, rev)
                    VALUES (:small, 'Small', 0, 0, 0), (:large, 'Large', 0, 0, 0);
                    INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                    SELECT :small, item, at, 0 FROM n WHERE i <= :few
                    UNION ALL SELECT :large, item, at, 0 FROM n WHERE i % 5 > 0;
                    INSERT INTO tags (id, name, created_at, rev) VALUES (:tag, 'rare', 0, 0);
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT item, :tag, 'user', at, 0 FROM n WHERE i <= :few;
                    DROP TABLE n;
                    """, arguments: arguments)
        }
    }

    /// The steps each statement of `work` took.
    func steps(of work: QueryWorkTests.Work) async throws -> [StepMeter.Statement: Int] {
        _ = meter.take()
        try await work.run(store)
        return meter.take()
    }

    /// How SQLite answers `sql`, asked where temporary tables are.
    func plan(of sql: String) async throws -> String {
        try await store.pool.write { db in
            let statement = try db.makeStatement(sql: "EXPLAIN QUERY PLAN " + sql)
            statement.setUncheckedArguments(StatementArguments())
            return try Row.fetchAll(statement).map { "    " + ($0["detail"] as String) }
                .joined(separator: "\n")
        }
    }
}

/// Counts the steps SQLite takes for each statement on the connections it watches. A write inside
/// a trigger counts for the statement that set it off.
private final class StepMeter: Sendable {
    struct Statement: Hashable {
        var sql: String
        /// Run on the one connection that writes, and not on one of those that only read.
        var holdsWriter: Bool
    }

    private let steps = Mutex<[Statement: Int]>([:])

    /// The steps since the last take.
    func take() -> [Statement: Int] {
        steps.withLock { steps in
            defer { steps = [:] }
            return steps
        }
    }

    /// The meter must outlive the connection.
    func watch(_ db: Database) {
        sqlite3_trace_v2(
            db.sqliteConnection, UInt32(SQLITE_TRACE_PROFILE),
            { _, meter, statement, _ in
                guard let meter, let statement = statement.map(OpaquePointer.init),
                    let sql = sqlite3_sql(statement)
                else { return 0 }
                let taken = Int(sqlite3_stmt_status(statement, SQLITE_STMTSTATUS_VM_STEP, 1))
                let asked = Statement(
                    sql: String(cString: sql),
                    holdsWriter: sqlite3_db_readonly(sqlite3_db_handle(statement), "main") == 0)
                Unmanaged<StepMeter>.fromOpaque(meter).takeUnretainedValue()
                    .steps.withLock { $0[asked, default: 0] += taken }
                return 0
            }, Unmanaged.passUnretained(self).toOpaque())
    }
}
