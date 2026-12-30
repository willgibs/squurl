import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// v10_trash: deleting forever, emptying the trash, and the thirty-day rules, on a test clock.
@Suite struct TrashTests {
    private let day: TimeInterval = 86_400

    private func picture(_ store: LibraryStore, _ dir: TempDir, seed: UInt8) async throws
        -> ItemID
    {
        guard
            case .added(let id) = try await store.addItem(
                fromFile: try dir.png("p\(seed).png", seed: seed))
        else { throw StoreError.invalid("no add") }
        return id
    }

    /// Everything one analysed, tagged, collected picture has, as BE2 stores it.
    private func furnish(_ store: LibraryStore, _ id: ItemID) async throws {
        try await store.recordAnalysis(
            id,
            AnalysisResult(
                text: "Quokka lantern", textMethod: "t1", tags: "[]", tagsMethod: "g1",
                vector: Data(repeating: 1, count: 16), vectorMethod: "v1", vectorDimensions: 4))
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                    VALUES (?, 0, '#112233', 1, 2, 3, 1, 0)
                    """, arguments: [id.rawValue])
        }
        try await store.addTag(named: "kept", to: [id])
        let collection = try await store.createCollection(named: "Board")
        try await store.addItems([id], to: collection)
    }

    private func rows(_ store: LibraryStore, _ id: ItemID) async throws -> [String: Int] {
        try await store.pool.read { db in
            var counts: [String: Int] = [:]
            for table in [
                "items", "item_tags", "collection_items", "item_colors", "item_text",
                "item_analysis", "embeddings", "jobs",
            ] {
                let column = table == "items" ? "id" : "item_id"
                counts[table] = try Int.fetchOne(
                    db, sql: "SELECT COUNT(*) FROM \(table) WHERE \(column) = ?",
                    arguments: [id.rawValue])
            }
            counts["search"] = try Int.fetchOne(
                db, sql: "SELECT COUNT(*) FROM item_search WHERE item_search MATCH 'quokka'")
            return counts
        }
    }

    private func derived(_ store: LibraryStore, _ id: ItemID) throws -> URL {
        let folder = store.package.root.appending(path: LibraryStore.derivedFolder(of: id.rawValue))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appending(path: "thumb256.heic"))
        return folder
    }

    @Test func deletingForeverLeavesNothingBehindAndOnlyTakesTrashedItems() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let gone = try await picture(store, dir, seed: 1)
        let kept = try await picture(store, dir, seed: 2)
        try await furnish(store, gone)
        let original = try #require(try await store.originalFileURL(for: gone))
        let folder = try derived(store, gone)
        try await store.trash([gone])

        let missing = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        let outcome = try await store.deleteForever([gone, kept, missing])
        #expect(outcome.deleted == 1)
        #expect(outcome.notInTrash == [kept])
        #expect(outcome.missing == [missing])
        let after = try await rows(store, gone)
        #expect(after.values.allSatisfy { $0 == 0 }, "\(after)")
        #expect(!FileManager.default.fileExists(atPath: original.path))
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        #expect(try await store.originalFileURL(for: kept) != nil)
        #expect(store.retryPendingRemovals() == 0)

        // The record keeps counts only, and nothing before it can be undone.
        let log = try await store.activity(limit: 20)
        let deletion = try #require(log.first)
        #expect(deletion.kind == "items.deleteForever" && deletion.deleted == 1)
        #expect(deletion.cannotUndo == "deleted_forever")
        #expect(deletion.summary == "Deleted 1 item forever")
        let journal = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT forward || inverse FROM activity")
        }
        #expect(!journal.contains { $0.contains(gone.rawValue) || $0.contains("p1.png") })
        let earlier = log.dropFirst().filter { $0.cannotUndo == "needs_deleted_item" }
        #expect(earlier.count >= 4)  // the add, analysis aside, tag, membership, trash
        for activity in log where activity.cannotUndo != nil {
            await #expect(throws: StoreError.self) { try await store.undo(activity.id) }
        }
        do {
            try await store.undo(deletion.id)
            Issue.record("the deletion was undone")
        } catch StoreError.cannotUndo(_, let reason) {
            #expect(reason == "deleted_forever")
        }
    }

    /// A tag or membership the item lost before it went to the trash is not among the rows the
    /// deletion removes, yet the activities that added and removed it need the item too.
    @Test func rowsTheItemLostBeforeTheTrashStillMarkTheirActivities() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let gone = try await picture(store, dir, seed: 1)
        let said = MutationContext(client: store.appClientID, summary: "Tagged Quokka lantern")
        let tag = try await store.addTag(named: "brief", to: [gone], context: said)
        try await store.removeTag(tag, from: [gone], context: said)
        let collection = try await store.createCollection(named: "Board")
        try await store.addItems([gone], to: collection, context: said)
        try await store.removeItems([gone], from: collection, context: said)
        try await store.trash([gone])
        try await store.deleteForever([gone])

        let stored = try await store.pool.read { db in
            try String.fetchAll(
                db, sql: "SELECT forward || inverse || coalesce(summary, '') FROM activity")
        }
        #expect(!stored.contains { $0.contains(gone.rawValue) || $0.contains("Quokka") })
        for activity in try await store.activity(limit: 50)
        where activity.kind != "collections.create" && activity.kind != "items.deleteForever" {
            do {
                try await store.undo(activity.id)
                Issue.record("\(activity.kind) was undone")
            } catch StoreError.cannotUndo(_, let reason) {
                #expect(reason == "needs_deleted_item", "\(activity.kind)")
            }
        }
    }

    /// A library made before v10_trash keeps its activity, which can still be undone, and the
    /// thirty-day rules run on it.
    @Test func anOldLibraryIsMigrated() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v9_analysis")
        let made: Int64 = 1_780_000_000_000
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO activity (id, batch_id, client_id, kind, summary, at, forward,
                        inverse, rev)
                    VALUES ('act_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E',
                            'cli_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'items.trash', 'Old', ?, '[]', '[]',
                            1),
                           ('act_01JD3R5V8Q2W6Y9Z0A1B2C3D4F', 'bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E',
                            'cli_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'items.trash', 'New', ?, '[]', '[]',
                            2)
                    """, arguments: [made, made + 40 * Int64(day) * 1000])
        }
        try Schema.migrator().migrate(queue)
        try queue.write { db in
            let rows = try Row.fetchAll(db, sql: "SELECT cannot_undo, deleted FROM activity")
            #expect(rows.count == 2)
            #expect(rows.allSatisfy { $0["cannot_undo"] == nil && $0["deleted"] == nil })
            #expect(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") == 0)
            let cutoff =
                made + 40 * Int64(day) * 1000 - Int64(LibraryStore.activityKeepDays) * 86_400_000
            #expect(try LibraryStore.pruneActivity(db, before: cutoff) == 1)
            #expect(try String.fetchAll(db, sql: "SELECT summary FROM activity") == ["New"])
        }
    }

    @Test func emptyingTheTrashIsOneActivityAndTheFeedReportsEachDeletion() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let a = try await picture(store, dir, seed: 1)
        let b = try await picture(store, dir, seed: 2)
        try await store.trash([a, b])
        let start = try await store.feedCursor()
        let outcome = try await store.emptyTrash()
        #expect(outcome.deleted == 2)
        let feed = try await store.changes(after: start, tables: ["items"])
        #expect(feed.changes.map(\.entityID) == [a.rawValue, b.rawValue])
        #expect(feed.changes.allSatisfy { $0.op == .delete })
        // The deleted items' earlier entries leave the feed.
        let all = try await store.changes(tables: ["items"])
        #expect(all.changes.count == 2)
        #expect(try await store.emptyTrash().activity == nil)
    }

    /// One flipped bit says of a picture that nobody deleted that it has been in the Trash since 1970, or
    /// since before it was saved. It can be seen there, and only a person takes it away.
    @Test(arguments: ["0", "added_at - 1", "-5", "\(Int64.max)"])
    func aDateThatCannotBeTrueDeletesNothing(_ date: String) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        try await store.addItem(fromFile: dir.png("a.png"))
        clock.advance(100 * day)
        try await store.pool.write { db in
            try db.execute(sql: "UPDATE items SET trashed_at = \(date)")
            try db.execute(
                sql: """
                    INSERT INTO boards (id, name, created_at, updated_at, rev)
                    SELECT 'brd_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'Lamps', added_at, added_at, 1 FROM items
                    """)
            let ofBoards = date.replacing("added_at", with: "created_at")
            try db.execute(sql: "UPDATE boards SET trashed_at = \(ofBoards)")
        }
        let outcome = try store.expire()
        #expect(outcome.deleted == 0 && outcome.deletedBoards == 0)
        #expect(try await store.emptyTrash().deleted == 1)
        try await store.close()
    }

    @Test func thirtyDaysInTheTrashAreDeletedForeverBySquurl() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let old = try await picture(store, dir, seed: 1)
        let young = try await picture(store, dir, seed: 2)
        try await store.trash([old])
        clock.advance(20 * day)
        try await store.trash([young])
        clock.advance(10 * day - 60)
        #expect(try store.expire().deleted == 0)
        clock.advance(120)
        let outcome = try store.expire()
        #expect(outcome.deleted == 1)
        let ids = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT id FROM items")
        }
        #expect(ids == [young.rawValue])
        let record = try #require(try await store.activity(limit: 1).first)
        #expect(record.kind == "trash.expire" && record.clientID == store.appClientID)
    }

    /// A thing that goes to the Trash and comes back by a command, each an activity.
    private enum Kind: String, CaseIterable { case item, board }

    private struct Binned {
        let store: LibraryStore
        let item: ItemID
        let board: BoardID
        let kind: Kind

        func put(inTrash: Bool, _ context: MutationContext? = nil) async throws -> ActivityID {
            switch kind {
            case .item where inTrash: try await store.trash([item], context: context)
            case .item: try await store.restore([item], context: context)
            case .board:
                _ = try await store.setBoards([board], trashed: inTrash, context: context)
            }
            return try #require(try await store.activity(limit: 1).first?.id)
        }

        /// When it was put in the Trash; nil when it is not there.
        func since() async throws -> Date? {
            let (table, id) =
                kind == .item ? ("items", item.rawValue) : ("boards", board.rawValue)
            return try await store.pool.read { db in
                let row = try #require(
                    try Row.fetchOne(
                        db, sql: "SELECT trashed_at FROM \(table) WHERE id = ?", arguments: [id]))
                return (row["trashed_at"] as Int64?).map(Date.init(millis:))
            }
        }
    }

    private func binned(_ dir: TempDir, _ clock: TestClock, _ kind: Kind) async throws -> Binned {
        let store = try makeStore(dir, clock: clock)
        return Binned(
            store: store, item: try await picture(store, dir, seed: 1),
            board: try await store.createBoard { _ in ("Wall", ()) }.change.id, kind: kind)
    }

    /// Trashed on day 0, restored on day 25, the restore undone on day 29: a person expects it to
    /// be there for thirty days from then, not to be gone on day 30.
    @Test(arguments: Kind.allCases)
    private func whatAnUndoPutsBackInTheTrashHasThirtyDaysThere(kind: Kind) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let thing = try await binned(dir, clock, kind)
        func expired() throws -> Int {
            let outcome = try thing.store.expire()
            return outcome.deleted + outcome.deletedBoards
        }
        _ = try await thing.put(inTrash: true)
        clock.advance(25 * day)
        let restored = try await thing.put(inTrash: false)
        clock.advance(4 * day)
        let undo = try #require(try await thing.store.undo(restored))
        clock.advance(2 * day)
        try #require(try expired() == 0)
        // A redo of the trash starts them again too.
        let out = try #require(try await thing.store.undo(undo))
        #expect(try await thing.since() == nil)
        clock.advance(20 * day)
        try await thing.store.undo(out)
        clock.advance(30 * day - 60)
        #expect(try expired() == 0)
        clock.advance(120)
        #expect(try expired() == 1)
    }

    /// The date an undo wrote is no change since: everything done before it can still be undone and
    /// redone, in any order that worked when undos put the old date back.
    @Test(arguments: Kind.allCases)
    private func theDateAnUndoWroteStopsNoOtherUndo(kind: Kind) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let thing = try await binned(dir, clock, kind)
        func undo(_ activity: ActivityID, leavesItInTrash: Bool) async throws -> ActivityID {
            clock.advance(60)
            let undo = try #require(try await thing.store.undo(activity))
            let since = try await thing.since()
            #expect((since != nil) == leavesItInTrash)
            // The date is the undo's own.
            if leavesItInTrash {
                #expect(since == (try await thing.store.activity(limit: 1).first?.at))
            }
            return undo
        }
        let trashed = try await thing.put(inTrash: true)
        clock.advance(60)
        let restored = try await thing.put(inTrash: false)
        let first = try await undo(restored, leavesItInTrash: true)
        clock.advance(60)
        let again = try await thing.put(inTrash: false)
        _ = try await undo(again, leavesItInTrash: true)
        // Two undos later it is in the Trash as `trashed` left it.
        let second = try await undo(trashed, leavesItInTrash: false)
        let third = try await undo(second, leavesItInTrash: true)
        let fourth = try await undo(first, leavesItInTrash: false)
        _ = try await undo(fourth, leavesItInTrash: true)
        _ = try await undo(third, leavesItInTrash: false)

        // Undone and made again by two ways round: the date there and the one it was left with are
        // both an undo's, and both of the same trashing.
        let start = try await thing.put(inTrash: true)
        let out = try await undo(start, leavesItInTrash: false)
        let back = try await undo(out, leavesItInTrash: true)
        let outAgain = try await undo(start, leavesItInTrash: false)
        let backAgain = try await undo(outAgain, leavesItInTrash: true)
        _ = try await undo(back, leavesItInTrash: false)
        _ = try await undo(out, leavesItInTrash: true)
        _ = try await undo(backAgain, leavesItInTrash: false)

        // Trashed twice by hand: what is there is the second, however often that was undone.
        let one = try await thing.put(inTrash: true)
        clock.advance(60)
        _ = try await thing.put(inTrash: false)
        clock.advance(60)
        let two = try await thing.put(inTrash: true)
        await #expect(throws: StoreError.self) { try await thing.store.undo(one) }
        clock.advance(60)
        let last = try await thing.put(inTrash: false)
        _ = try await undo(last, leavesItInTrash: true)
        await #expect(throws: StoreError.self) { try await thing.store.undo(one) }
        #expect(try await thing.since() != nil)
        _ = try await undo(two, leavesItInTrash: false)
    }

    /// One batch that trashed, restored and trashed again, undone and redone whole.
    @Test(arguments: Kind.allCases)
    private func aBatchThroughTheTrashIsUndoneAndRedoneWhole(kind: Kind) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let thing = try await binned(dir, clock, kind)
        let context = MutationContext(client: thing.store.appClientID)
        for inTrash in [true, false, true] {
            _ = try await thing.put(inTrash: inTrash, context)
            clock.advance(60)
        }
        var batch = context.batch
        for inTrash in [false, true, false, true] {
            clock.advance(day)
            let undo = MutationContext(client: thing.store.appClientID)
            _ = try await thing.store.undo(batch: batch, context: undo)
            batch = undo.batch
            #expect((try await thing.since() != nil) == inTrash)
        }
    }

    /// An add can be undone while its item is in the Trash, and made again long after.
    @Test func anItemAddedAgainIntoTheTrashHasThirtyDaysThere() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir, seed: 1)
        let added = try #require(try await store.activity(limit: 1).first?.id)
        clock.advance(day)
        try await store.trash([id])
        let trashed = try #require(try await store.activity(limit: 1).first?.id)
        let undo = try #require(try await store.undo(added))
        clock.advance(20 * day)
        let redo = try #require(try await store.undo(undo))
        #expect(try await store.items([id]).first?.trashedAt == clock.now)
        clock.advance(9 * day)
        try store.expire()
        #expect(try await store.items([id]).count == 1)
        // What the redo brought back is still what it brought back once the trash was undone and
        // made again.
        let out = try #require(try await store.undo(trashed))
        #expect(try await store.items([id]).first?.trashedAt == nil)
        clock.advance(60)
        try await store.undo(out)
        try await store.undo(redo)
        #expect(try await store.items([id]).isEmpty)
    }

    @Test func anActivityAndAnUndoOfItAsOldAreBothRemovedAfterThirtyDays() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir, seed: 1)
        try await store.trash([id])
        let trashed = try #require(try await store.activity(limit: 1).first?.id)
        let undo = try #require(try await store.undo(trashed))
        clock.advance(5 * day)
        try await store.addTag(named: "young", to: [id])
        clock.advance(25 * day + 60)
        let outcome = try store.expire()
        #expect(outcome.activitiesRemoved == 3)  // the add, the trash and its undo
        #expect(try await store.activity().map(\.kind) == ["tags.add"])
        await #expect(throws: StoreError.notFound(trashed.rawValue)) {
            try await store.undo(trashed)
        }
        await #expect(throws: StoreError.notFound(undo.rawValue)) { try await store.undo(undo) }
    }

    @Test func theMarkerStaysThirtyDaysThenAnOlderCursorExpires() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir, seed: 1)
        let start = try await store.feedCursor()
        try await store.trash([id])
        try await store.deleteForever([id])
        clock.advance(30 * day - 60)
        try store.expire()
        let seen = try await store.changes(after: start, tables: ["items"])
        #expect(seen.changes.map(\.op) == [.delete])
        clock.advance(120)
        try store.expire()
        await #expect(throws: StoreError.cursorExpired) {
            _ = try await store.changes(after: start)
        }
        _ = try await store.changes(after: seen.cursor)
        #expect(try await store.changes(tables: ["items"]).changes.isEmpty)
    }

    /// A gesture writes an entry for each thing it moves. They go with the activity, but for the
    /// last edit of whatever is still on a board.
    @Test func whatWasDoneOnABoardLeavesTheFeedWithItsActivity() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let item = try await picture(store, dir, seed: 1)
        let start = try await store.feedCursor()
        let ids = "ABC".map { NodeID(unchecked: "nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4\($0)") }
        let (made, _, _) = try await store.createBoard { draft in
            for id in ids {
                draft.add(
                    API.BoardNode(
                        id: id, x: 0, y: 0, w: 9, h: 9, z: 1,
                        color: API.BoardNodeColor(color: "#112233")))
            }
            return ("Wall", ())
        }
        func move(_ ids: [NodeID], to x: Double) async throws {
            _ = try await store.editBoard(made.id, command: "boards.applyOps") { draft in
                for id in ids {
                    var node = draft.thing(id)!
                    node.x = x
                    draft.put(node)
                }
            }
        }
        for x in 1...20 { try await move(ids, to: Double(x)) }
        _ = try await store.editBoard(made.id, command: "boards.applyOps") { $0.remove(ids[2]) }
        let before = try await store.feedCursor()
        clock.advance(20 * day)
        try await move([ids[0]], to: 50)
        let tables: Set<String> = ["boards", "board_nodes"]
        #expect(try await store.changes(after: start, tables: tables).changes.count > 80)
        clock.advance(11 * day)
        try store.expire()

        // What a reader that starts now is told of: each thing there is, and nothing that went.
        let left = try await store.changes(tables: tables).changes
        #expect(
            left.map(\.entityID).sorted()
                == [ids[0].rawValue, ids[1].rawValue, made.id.rawValue].sorted())
        #expect(left.allSatisfy { $0.op == .upsert })
        // One that had read as far as the gestures reads on; one from before them starts again.
        let since = try await store.changes(after: before, tables: tables).changes
        #expect(since.map(\.entityID) == [ids[0].rawValue, made.id.rawValue])
        await #expect(throws: StoreError.cursorExpired) {
            _ = try await store.changes(after: start)
        }
        // Nothing else leaves the feed, and who made the last edit is still known to an undo.
        #expect(
            try await store.changes(tables: ["items"]).changes.map(\.entityID) == [item.rawValue])
        let revs = try await store.pool.read { db in
            try Int.fetchOne(
                db,
                sql: """
                    SELECT COUNT(*) FROM board_nodes n JOIN changes c
                    ON c.seq = n.rev AND c.entity_id = n.id
                    """)
        }
        #expect(revs == 2)
    }

    @Test func theRulesRunWhenTheLibraryOpens() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        var store: LibraryStore? = try makeStore(dir, clock: clock)
        let id = try await picture(try #require(store), dir, seed: 1)
        try await store?.trash([id])
        clock.advance(20 * day)
        _ = try await picture(try #require(store), dir, seed: 2)
        try await store?.close()
        store = nil
        clock.advance(11 * day)
        let reopened = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let left = try await reopened.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM items")
        }
        #expect(left == 1)
    }

    /// What is in the Trash of a library that is opened at `clock`, and closed again.
    private func trashed(_ dir: TempDir, _ clock: TestClock) async throws -> Int {
        let store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let count = try await store.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM items WHERE trashed_at IS NOT NULL")
        }
        try await store.close()
        return try #require(count)
    }

    /// A library with one picture in its Trash, closed.
    private func closedLibrary(_ dir: TempDir, _ clock: TestClock) async throws {
        let store = try makeStore(dir, clock: clock)
        try await store.trash([try await picture(store, dir, seed: 1)])
        try await store.close()
    }

    @Test func whoComesBackAfterThirtyDaysFindsTheTrashForADay() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        try await closedLibrary(dir, clock)
        clock.advance(31 * day)
        #expect(try await trashed(dir, clock) == 1)
        clock.advance(day / 2)
        #expect(try await trashed(dir, clock) == 1, "the same day, opened again")
        clock.advance(day / 2)
        #expect(try await trashed(dir, clock) == 0)
    }

    /// Whoever opens Squurl now and then was not away, whether they save anything or not.
    @Test func whoOnlyLooksIsNotAway() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        try await closedLibrary(dir, clock)
        for days in [12, 12] as [TimeInterval] {
            clock.advance(days * day)
            #expect(try await trashed(dir, clock) == 1)
        }
        clock.advance(7 * day)
        #expect(try await trashed(dir, clock) == 0)
    }

    /// Saves one thing on a day, and closes the library.
    private func saveOne(_ dir: TempDir, _ clock: TestClock, seed: UInt8) async throws {
        let store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        _ = try await picture(store, dir, seed: seed)
        try await store.close()
    }

    /// What is saved on the day somebody comes back is no sign that they were there before.
    @Test func aSaveOnTheDayOfTheReturnEmptiesNoTrash() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        try await closedLibrary(dir, clock)
        clock.advance(60 * day)
        try await saveOne(dir, clock, seed: 2)
        clock.advance(day / 4)
        #expect(try await trashed(dir, clock) == 1, "the same day, opened again")
        clock.advance(day)
        #expect(try await trashed(dir, clock) == 0)
    }

    /// The app looks through a library after it has opened, and the thirty days wait for that. What the
    /// look writes down is of today, and does not say that the library was open before.
    @Test func theTrashIsNotKeptForEverWhileLooksAreOwed() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        try await closedLibrary(dir, clock)
        clock.advance(60 * day)
        for _ in 0..<2 {
            let store = try LookTests.opened(dir, clock)
            store.endLook()
            #expect(store.lookThrough() == .stopped)
            try await store.close()
            clock.advance(day)
        }
        for deleted in [0, 1] {
            let store = try LookTests.opened(dir, clock)
            #expect(!store.isLookedThrough)
            #expect(store.lookThrough() == .passed)
            #expect(try await store.runThirtyDayRules().deleted == deleted)
            try await store.close()
            clock.advance(day)
        }
    }

    /// Opened for a moment every two months, and nothing changed: it waits once, not each time.
    @Test func aLibraryThatIsOnlyLookedAtDoesNotKeepItsTrash() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        try await closedLibrary(dir, clock)
        clock.advance(60 * day)
        #expect(try await trashed(dir, clock) == 1)
        clock.advance(60 * day)
        #expect(try await trashed(dir, clock) == 0)
    }

    /// A clock that is a year ahead, is put right, and is ahead once more, with something saved each time.
    @Test func aClockThatIsAheadEmptiesNoTrash() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        try await closedLibrary(dir, clock)
        for round in UInt8(0)..<2 {
            clock.advance(365 * day)
            #expect(try await trashed(dir, clock) == 1)
            try await saveOne(dir, clock, seed: 2 + 2 * round)
            #expect(try await trashed(dir, clock) == 1, "what is saved then says nothing")
            clock.advance(-364 * day)
            try await saveOne(dir, clock, seed: 3 + 2 * round)
            #expect(try await trashed(dir, clock) == 1)
        }
    }

    /// The Mac slept for two months with the library open.
    @Test func anOpenLibraryWaitsForADayAsWell() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        try await store.trash([try await picture(store, dir, seed: 1)])
        clock.advance(60 * day)
        for _ in 0..<2 { #expect(try await store.runThirtyDayRules().deleted == 0) }
        clock.advance(day)
        #expect(try await store.runThirtyDayRules().deleted == 1)
        try await store.close()
    }

    /// The rules of a day run while the library stays open. On the thirtieth nobody was away.
    @Test func aLibraryThatStaysOpenDoesNotWait() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        try await store.trash([try await picture(store, dir, seed: 1)])
        for _ in 0..<30 {
            #expect(try await store.runThirtyDayRules().deleted == 0)
            clock.advance(day)
        }
        #expect(try await store.runThirtyDayRules().deleted == 1)
        try await store.close()
    }

    @Test func aFileThatCannotBeRemovedIsRemovedAtTheNextOpen() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        let folder = original.deletingLastPathComponent()
        try await store.trash([id])
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.path)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o755], ofItemAtPath: folder.path)
        }
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect(FileManager.default.fileExists(atPath: original.path))
        #expect(store.retryPendingRemovals() == 1)
        try await store.close()
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
        let reopened = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(!FileManager.default.fileExists(atPath: original.path))
        #expect(reopened.retryPendingRemovals() == 0)
    }

    @Test func aLinkThatPointsOutsideTheLibraryIsNeverFollowed() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let other = try await picture(store, dir, seed: 2)
        // Outside the library: a file the original's link points at, and a folder a derived
        // shard's link points at.
        let outsideFile = dir.url.appending(path: "outside.png")
        try Data("keep".utf8).write(to: outsideFile)
        let outsideFolder = dir.url.appending(path: "outside-folder", directoryHint: .isDirectory)
        let otherFolderName = id.rawValue
        try FileManager.default.createDirectory(
            at: outsideFolder.appending(path: otherFolderName), withIntermediateDirectories: true)
        let keep = outsideFolder.appending(path: otherFolderName).appending(path: "thumb256.heic")
        try Data("keep".utf8).write(to: keep)

        let original = try #require(try await store.originalFileURL(for: id))
        try FileManager.default.removeItem(at: original)
        try FileManager.default.createSymbolicLink(at: original, withDestinationURL: outsideFile)
        let shard = store.package.derivedURL.appending(path: String(id.rawValue.suffix(2)))
        try? FileManager.default.removeItem(at: shard)
        try FileManager.default.createSymbolicLink(at: shard, withDestinationURL: outsideFolder)

        try await store.trash([id])
        #expect(try await store.deleteForever([id]).deleted == 1)
        // The link in the library went; what it pointed at did not.
        #expect((try? FileManager.default.destinationOfSymbolicLink(atPath: original.path)) == nil)
        #expect(FileManager.default.fileExists(atPath: outsideFile.path))
        #expect(FileManager.default.fileExists(atPath: keep.path))
        #expect(store.retryPendingRemovals() == 0)
        #expect(try await store.originalFileURL(for: other) != nil)
    }

    @Test func aYoungerUndoOfARemovedActivityStaysAndCannotBeUndone() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await picture(store, dir, seed: 1)
        clock.advance(day)
        try await store.trash([id])
        let trashed = try #require(try await store.activity(limit: 1).first?.id)
        clock.advance(29 * day)
        let undo = try #require(try await store.undo(trashed))
        clock.advance(2 * day)
        #expect(try store.expire().activitiesRemoved == 2)  // the add and the trash, not the undo
        let left = try await store.activity()
        #expect(left.map(\.id) == [undo])
        #expect(left.first?.undoes == trashed)
        await #expect(throws: StoreError.notFound(trashed.rawValue)) { try await store.undo(undo) }
        await #expect(throws: StoreError.notFound(trashed.rawValue)) {
            try await store.undo(batch: try #require(left.first?.batchID))
        }
        // The library still opens and lists, and no row points at a missing one.
        try await store.close()
        let reopened = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await reopened.activity().map(\.id) == [undo])
        let broken = try await reopened.pool.read { db in
            try Row.fetchAll(db, sql: "PRAGMA foreign_key_check").count
        }
        #expect(broken == 0)
    }

    @Test func theExpiryHasABatchOfItsOwnThatNoUndoOfAPersonsBatchMeets() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let old = try await picture(store, dir, seed: 1)
        let kept = try await picture(store, dir, seed: 2)
        try await store.trash([old])
        clock.advance(30 * day)
        let person = MutationContext(client: store.appClientID)
        _ = try await store.addTag(named: "before", to: [kept], context: person)
        #expect(try store.expire().deleted == 1)
        _ = try await store.addTag(named: "after", to: [kept], context: person)
        let expiry = try #require(try await store.activity().first { $0.kind == "trash.expire" })
        #expect(expiry.batchID != person.batch && expiry.clientID == store.appClientID)
        #expect(try await store.activity(batch: person.batch).count == 2)
        let undone = try await store.undo(batch: person.batch, context: person)
        #expect(undone.count == 2)
        let after = try #require(try await store.activity().first { $0.id == expiry.id })
        #expect(after.undoneBy == nil && after.batchID == expiry.batchID)
        let ids = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT id FROM items")
        }
        #expect(ids == [kept.rawValue])
    }
}
