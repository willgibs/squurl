import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// The parts of a picture somebody pointed at (packages/api/README.md, "Details").
@Suite struct DetailTests {
    private func place(
        _ x: Double = 0.1, _ y: Double = 0.2, _ width: Double = 0.3, _ height: Double = 0.4,
        page: Int? = nil, at: Double? = nil
    ) throws -> DetailPlace {
        try DetailPlace(
            API.DetailPlace(x: x, y: y, width: width, height: height, page: page, at: at))
    }

    private func picture(_ store: LibraryStore, _ dir: TempDir, seed: UInt8 = 1) async throws
        -> ItemID
    {
        try await store.addItem(fromFile: try dir.png("\(seed).png", seed: seed)).itemID
    }

    private func details(_ store: LibraryStore, _ id: ItemID) async throws -> [DetailRecord] {
        try #require(try await store.items([id]).first).details
    }

    private func found(_ store: LibraryStore, _ words: String) async throws -> [ItemID] {
        try await store.queryLayout(ItemFilter(text: words)).rows.map(\.id)
    }

    private func set(_ store: LibraryStore, _ id: ItemID, _ columns: String) async throws {
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET \(columns) WHERE id = ?", arguments: [id.rawValue])
        }
    }

    private func refusal(_ body: () async throws -> Void) async -> StoreError? {
        do {
            try await body()
            return nil
        } catch { return error as? StoreError }
    }

    /// The index says of every word in the table that it is there, and of no other.
    private func expectIndexWhole(_ store: LibraryStore) async throws {
        try await store.pool.write { db in
            try db.execute(
                sql: "INSERT INTO detail_search (detail_search, rank) VALUES ('integrity-check', 1)"
            )
        }
    }

    // MARK: Places

    @Test func aPlaceIsKeptInMillionths() throws {
        let kept = API.DetailPlace(try place(1.0 / 3, 0.0000005, 0.1, 0.25, at: 12.34567))
        #expect(kept.x == 0.333333 && kept.y == 0.000001)
        #expect(kept.width == 0.1 && kept.height == 0.25)
        #expect(kept.at == 12.346)
        // Both ends are rounded up, which alone puts the edge outside: it is brought in.
        let edge = API.DetailPlace(try place(0.3333335, 0, 0.6666665, 1))
        #expect(edge.x == 0.333334 && edge.width == 0.666666)
        #expect(edge.height == 1)
    }

    @Test(arguments: [
        (0.5, 0.5, 0.6, 0.1, ["width"]), (0.5, 0.5, 0.1, 0.6, ["height"]),
        (0.9, 0.9, 0.2, 0.2, ["width", "height"]), (1, 0, 0.000001, 1, ["width"]),
        (0, 0, 1.000002, 1, ["width"]),
    ])
    func aPlaceOutsideThePictureIsRefused(
        _ x: Double, _ y: Double, _ width: Double, _ height: Double, _ named: [String]
    ) throws {
        do {
            _ = try place(x, y, width, height)
            Issue.record("taken")
        } catch StoreError.placeRefused(let issues) {
            #expect(issues.map(\.path) == named.map { "$.params.place.\($0)" })
        }
    }

    @Test func pagesAreOfAPDFAndMomentsOfAVideo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (pdf, video) = (
            try await picture(store, dir), try await picture(store, dir, seed: 2)
        )
        func paths(_ id: ItemID, _ place: DetailPlace) async -> [String]? {
            let refused = await refusal {
                _ = try await store.addDetail(to: id, at: place, words: nil)
            }
            guard case .placeRefused(let issues)? = refused else { return nil }
            return issues.map(\.path)
        }
        #expect(
            await paths(pdf, try place(page: 1, at: 1)) == [
                "$.params.place.page", "$.params.place.at",
            ])

        try await set(store, pdf, "kind = 'file', mime = 'application/pdf'")
        // Nobody has counted its pages, so any is taken.
        let far = try await store.addDetail(to: pdf, at: try place(page: 90), words: nil)
        #expect(far.detail.place.page == 90)
        let path = try await store.ingestTarget(pdf)?.originalPath
        try await store.recordPDF(pdf, .ready(count: 3, sizes: []), of: path)
        #expect(await paths(pdf, try place(page: 4)) == ["$.params.place.page"])
        #expect(await paths(pdf, try place(at: 0)) == ["$.params.place.at"])
        let first = try await store.addDetail(to: pdf, at: try place(), words: nil)
        #expect(first.detail.place.page == 1)

        try await set(store, video, "kind = 'video', duration = 2.0004")
        #expect(await paths(video, try place(at: 2.002)) == ["$.params.place.at"])
        let last = try await store.addDetail(to: video, at: try place(at: 2.001), words: nil)
        #expect(last.detail.place.moment == 2001)
    }

    @Test func whatHasNoPictureHasNoDetails() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let added = try await store.addItems([NewItem(.note("words alone"))])
        guard case .added(let note)? = added.outcomes.first else {
            throw StoreError.invalid("not added")
        }
        let here = try place()
        #expect(
            await refusal { _ = try await store.addDetail(to: note, at: here, words: "x") }
                == .noPicture(note.rawValue))
        let nobody = ItemID.generate()
        #expect(
            await refusal { _ = try await store.addDetail(to: nobody, at: here, words: "x") }
                == .notFound(nobody.rawValue))
    }

    // MARK: Changes

    @Test func aDetailIsMadeChangedAndRemoved() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir)
        let agent = ClientID.generate()
        try await store.registerClient(id: agent, name: "Curator", kind: .agent, scopes: ["read"])
        let before = try #require(try await store.items([id]).first)

        clock.advance(1)
        let made = try await store.addDetail(
            to: id, at: try place(), words: "  the hinge\n",
            context: MutationContext(client: agent)
        ).detail
        #expect(made.words == "the hinge" && made.itemID == id)
        #expect(made.madeBy.clientId == agent && made.madeBy.clientName == "Curator")
        #expect(made.madeBy.clientKind == .agent)
        #expect(made.createdAt == clock.now && made.updatedAt == clock.now)

        clock.advance(1)
        // The same again changes nothing, and is nobody's activity.
        let same = try await store.updateDetail(
            made.id, place: made.place, words: .set("the hinge "), expectedRev: made.rev)
        #expect(same.activity == nil && same.detail == made)

        let moved = try await store.updateDetail(made.id, place: try place(0.5)).detail
        #expect(moved.place.x == 500_000 && moved.words == "the hinge" && moved.rev > made.rev)
        #expect(moved.updatedAt == clock.now && moved.createdAt == made.createdAt)
        #expect(moved.madeBy == made.madeBy)
        #expect(
            await refusal {
                _ = try await store.updateDetail(made.id, words: .set("x"), expectedRev: made.rev)
            } == .staleRevision(moved.rev))
        let silent = try await store.updateDetail(made.id, words: .set("   ")).detail
        #expect(silent.words == nil && silent.place == moved.place)

        #expect(try await details(store, id) == [silent])
        #expect(try await store.removeDetail(made.id).detail == silent)
        #expect(try await details(store, id) == [])
        #expect(
            await refusal { _ = try await store.removeDetail(made.id) }
                == .notFound(made.id.rawValue))

        // What is said of a part is no change of the item, whose revision others wait on.
        let after = try #require(try await store.items([id]).first)
        #expect(after.rev == before.rev && after.updatedAt == before.updatedAt)
        let log = try await store.activity()
        #expect(
            log.map(\.summary).prefix(4) == [
                "Removed a detail from 1 item", "Edited a detail of 1 item",
                "Edited a detail of 1 item", "Added a detail to 1 item",
            ])
        #expect(log.prefix(4).allSatisfy { $0.touched?.items == 1 })
        #expect(!log.contains { $0.summary?.contains("hinge") ?? false })
        try await expectIndexWhole(store)
    }

    @Test func detailsStandInTheOrderTheyWereMade() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir)
        var made: [DetailID] = []
        for x in [0.6, 0.1, 0.3] {
            made.append(try await store.addDetail(to: id, at: try place(x), words: nil).detail.id)
            clock.advance(1)
        }
        _ = try await store.updateDetail(made[0], words: .set("moved last"))
        #expect(try await details(store, id).map(\.id) == made)
    }

    // MARK: Undo

    @Test func everyChangeIsTakenBackAndDoneAgain() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir)
        let made = try await store.addDetail(to: id, at: try place(at: nil), words: "the hinge")
        clock.advance(1)
        let changed = try await store.updateDetail(
            made.detail.id, place: try place(0.55), words: .set("the clasp"))

        // The first is not taken back from under the second.
        let first = try #require(made.activity)
        guard case .undoConflict? = await refusal({ _ = try await store.undo(first) }) else {
            Issue.record("the change made since was thrown away")
            return
        }
        _ = try await store.undo(try #require(changed.activity))
        var now = try #require(try await details(store, id).first)
        #expect(now.place == made.detail.place && now.words == "the hinge")
        #expect(try await found(store, "hinge") == [id])
        #expect(try await found(store, "clasp") == [])

        let removed = try await store.removeDetail(made.detail.id)
        #expect(try await found(store, "hinge") == [])
        let back = try await store.undo(try #require(removed.activity))
        now = try #require(try await details(store, id).first)
        #expect(now.id == made.detail.id && now.createdAt == made.detail.createdAt)
        #expect(now.madeBy == made.detail.madeBy && now.words == "the hinge")
        #expect(try await found(store, "hinge") == [id])
        _ = try await store.undo(try #require(back))
        #expect(try await details(store, id) == [])
        try await expectIndexWhole(store)
    }

    /// Taking back an add takes what others put on the item too, so they are asked for first.
    @Test func undoingAnAddSaysThatAnotherMadeDetails() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let agent = ClientID.generate()
        try await store.registerClient(
            id: agent, name: "Agent", kind: .agent, scopes: ["read", "organize"])
        let added = try await store.addItems(
            [NewItem(.file(try dir.png("a.png")))], context: MutationContext(client: agent))
        guard case .added(let id)? = added.outcomes.first else {
            throw StoreError.invalid("not added")
        }
        _ = try await store.addDetail(to: id, at: try place(), words: "mine")
        let add = try #require(added.activity)
        let context = MutationContext(client: agent)
        guard
            case .undoDependsOnLater? = await refusal({
                _ = try await store.undo(add, context: context)
            })
        else {
            Issue.record("a person's detail went without a word")
            return
        }
        let gone = try #require(try await store.undo(add, context: context, force: true))
        #expect(try await store.items([id]).isEmpty)
        #expect(try await found(store, "mine").isEmpty)
        _ = try await store.undo(gone)
        #expect(try await details(store, id).map(\.words) == ["mine"])
        #expect(try await found(store, "mine") == [id])
        try await expectIndexWhole(store)
    }

    @Test func deletingAnItemForeverLeavesNothingOfItsDetails() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, other) = (try await picture(store, dir), try await picture(store, dir, seed: 2))
        let mine = try await store.addDetail(
            to: id, at: try place(), words: "the clasp of the hinge")
        _ = try await store.addDetail(to: other, at: try place(), words: "the hinge")
        try await store.trash([id])
        // In the Trash an item still has them.
        #expect(try await details(store, id).count == 1)
        _ = try await store.deleteForever([id])
        let left = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT item_id FROM item_details")
        }
        #expect(left == [other.rawValue])
        #expect(try await found(store, "hinge") == [other])
        // Neither its words nor its place are kept anywhere; the feed says that it went.
        let (journals, feed) = try await store.pool.read { db in
            (
                try String.fetchAll(db, sql: "SELECT forward || inverse FROM activity"),
                try String.fetchAll(
                    db, sql: "SELECT op FROM changes WHERE entity_id = ?",
                    arguments: ["\(id.rawValue)/\(mine.detail.id.rawValue)"])
            )
        }
        #expect(!journals.contains { $0.contains("clasp") })
        #expect(!journals.contains { $0.contains(mine.detail.id.rawValue) })
        #expect(feed == ["delete"])
        guard case .cannotUndo? = await refusal({ _ = try await store.undo(mine.activity!) }) else {
            Issue.record("a detail came back without its item")
            return
        }
        try await expectIndexWhole(store)
    }

    // MARK: Room

    @Test func anItemHoldsSoManyDetails() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir)
        let here = try place()
        var last: DetailID?
        for _ in 0..<API.Limits.detailsMax {
            last = try await store.addDetail(to: id, at: here, words: nil).detail.id
        }
        let full = StoreError.detailsFull(API.Limits.detailsMax)
        #expect(
            await refusal { _ = try await store.addDetail(to: id, at: here, words: nil) } == full)
        #expect(try await details(store, id).count == API.Limits.detailsMax)

        // One goes and another takes its place: the first cannot come back beside it.
        let removed = try await store.removeDetail(try #require(last)).activity
        let another = try await store.addDetail(to: id, at: here, words: nil).detail.id
        #expect(await refusal { _ = try await store.undo(try #require(removed)) } == full)
        // Changing and removing what is there is always possible.
        _ = try await store.updateDetail(another, words: .set("still"))
        _ = try await store.removeDetail(another)
        _ = try await store.undo(try #require(removed))
        #expect(try await details(store, id).count == API.Limits.detailsMax)
    }

    @Test func theirWordsHaveSoMuchRoomTogether() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir)
        let here = try place()
        // Two units in UTF-16 and four bytes, and one character.
        let long = String(repeating: "🪜", count: API.Limits.detailsWordsMax / 10)
        var made: [DetailID] = []
        for _ in 0..<10 {
            made.append(try await store.addDetail(to: id, at: here, words: long).detail.id)
        }
        let full = StoreError.detailsFullOfWords(API.Limits.detailsWordsMax)
        #expect(
            await refusal { _ = try await store.addDetail(to: id, at: here, words: "x") } == full)
        let silent = try await store.addDetail(to: id, at: here, words: nil).detail.id
        #expect(
            await refusal { _ = try await store.updateDetail(silent, words: .set("x")) } == full)
        let shorter = try await store.updateDetail(made[0], words: .set("x"))
        _ = try await store.updateDetail(silent, words: .set("y"))
        #expect(await refusal { _ = try await store.undo(try #require(shorter.activity)) } == full)
    }

    // MARK: Search

    @Test func theirWordsFindTheItem() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir)
        try await store.updateItem(id, ItemDetailsPatch(title: .set("Green chair")))
        let hinge = try await store.addDetail(to: id, at: try place(), words: "Brass hinge").detail
        clock.advance(1)
        let long = String(repeating: "far ", count: 100) + "the woven\nseat and the hinge"
        let seat = try await store.addDetail(to: id, at: try place(), words: long).detail
        // Words of the title and of two details together.
        #expect(try await found(store, "chair brass wov") == [id])
        #expect(try await found(store, "chair brass velvet") == [])

        func match(_ words: String) async throws -> TextMatch? {
            try await store.textMatches(words, ids: [id])[id]
        }
        let first = try #require(try await match("hinge"))
        #expect(first.fields == [.detail] && first.detail?.detail == hinge.id)
        #expect(first.detail?.snippet == "Brass hinge")
        // The one with every word is named, not the first with any.
        let both = try #require(try await match("hinge woven"))
        #expect(both.detail?.detail == seat.id)
        #expect(both.detail?.snippet.contains("the woven seat") == true)
        let mixed = try #require(try await match("chair brass"))
        #expect(mixed.fields == [.title, .detail] && mixed.detail?.detail == hinge.id)
        #expect(try await match("chair")?.detail == nil)
        try await expectIndexWhole(store)
    }

    /// Words come from anyone, so they can hold a character that ends a text for SQLite.
    @Test func aSnippetHoldsTheWordWhateverStandsBeforeIt() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir)
        let far = String(repeating: "far ", count: 20)
        let words = "Cut\u{0} here, \u{1}\(far)\u{0}and the hinge\u{2} at last"
        let made = try await store.addDetail(to: id, at: try place(), words: words).detail
        #expect(made.words == words)
        let match = try #require(try await store.textMatches("hinge", ids: [id])[id])
        #expect(match.detail?.snippet.contains("and the hinge\u{2} at last") == true)
        #expect(match.detail?.snippet.contains("Cut") == false)
    }
}
