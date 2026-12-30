import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlStore

/// Hardening decisions taken after the first review.
@Suite struct HardeningTests {
    /// Only one store may have a library open; restore needs it closed.
    @Test func aLibraryIsOpenedExclusively() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let snapshot = try store.snapshot()
        #expect(throws: StoreError.libraryLocked) {
            try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        }
        #expect(throws: StoreError.libraryLocked) {
            try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        }
        try await store.close()
        let again = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        try await again.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        try await LibraryStore.open(at: dir.libraryURL, options: clock.options).close()
    }

    /// A restore rewinds the change feed, so cursors from before it must be refused.
    @Test func restoreExpiresFeedCursors() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: try dir.png("a.png", seed: 1))
        let snapshot = try store.snapshot()
        _ = try await store.addItem(fromFile: try dir.png("b.png", seed: 2))
        let before = try await store.changes().cursor
        #expect(try await store.changes(after: before).changes.isEmpty)
        let token = before.token
        #expect(FeedCursor(token: token) == before)
        try await store.close()

        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        await #expect(throws: StoreError.cursorExpired) {
            try await restored.changes(after: before)
        }
        let fresh = try await restored.changes()
        #expect(fresh.cursor.epoch != before.epoch)
        #expect(try await restored.changes(after: fresh.cursor).changes.isEmpty)
        #expect(try await restored.feedCursor() == fresh.cursor)
        try await restored.close()
    }

    /// Undone state stays right through undo, redo, undo again, and every flip is in the feed.
    @Test func undoRedoChainKeepsActivityStateAndFeedsIt() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        try await store.updateItem(item, ItemDetailsPatch(title: .set("X")))
        let edit = try #require(try await store.activity().first).id
        func state(_ id: ActivityID) async throws -> ActivityID? {
            try await store.activity(limit: 1000).first { $0.id == id }?.undoneBy
        }
        func title() async throws -> String? { try await store.items([item]).first?.title }

        var cursor = try await store.feedCursor()
        let undo = try #require(try await store.undo(edit))
        #expect(try await state(edit) == undo)
        #expect(try await title() == nil)
        var fed = try await store.changes(after: cursor)
        #expect(fed.changes.contains { $0.entity == "activity" && $0.entityID == edit.rawValue })

        cursor = fed.cursor
        let redo = try #require(try await store.undo(undo))
        #expect(try await state(edit) == nil)
        #expect(try await state(undo) == redo)
        #expect(try await title() == "X")
        fed = try await store.changes(after: cursor)
        #expect(
            Set(fed.changes.filter { $0.entity == "activity" }.map(\.entityID))
                == [edit.rawValue, undo.rawValue])

        let again = try #require(try await store.undo(redo))
        #expect(try await state(redo) == again)
        #expect(try await state(undo) == nil)
        #expect(try await state(edit) == undo)
        #expect(try await title() == nil)
        await #expect(throws: StoreError.alreadyUndone(edit.rawValue)) {
            try await store.undo(edit)
        }
    }

    /// Activity ids only follow commit order within one process; batch undo must follow the
    /// change feed instead.
    @Test func batchUndoFollowsFeedOrderNotIDs() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let context = MutationContext(client: store.appClientID)
        let collection = try await store.createCollection(named: "Refs", context: context)
        try await store.addItems([item], to: collection, context: context)
        // Give the later activity an id that sorts first, as another process's clock might.
        let later = try #require(try await store.activity(batch: context.batch).first).id
        let early = "act_00000000000000000000000000"
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE activity SET id = ? WHERE id = ?", arguments: [early, later.rawValue])
            try db.execute(
                sql: "UPDATE changes SET activity_id = ? WHERE activity_id = ?",
                arguments: [early, later.rawValue])
        }
        let undone = try await store.undo(batch: context.batch)
        #expect(undone.count == 2)
        #expect(try await store.collections().isEmpty)
    }

    /// Undoing an add must not quietly take another client's later work with it.
    @Test func undoRefusesToCascadeAnotherClientsLaterRows() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let agent = ClientID.generate()
        try await store.registerClient(id: agent, name: "Agent", kind: .agent, scopes: ["*"])
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let add = try #require(try await store.activity().first { $0.kind == "items.add" })
        let tag = try await store.addTag(
            named: "blue", to: [item], context: MutationContext(client: agent))

        await #expect(
            throws: StoreError.undoDependsOnLater(
                "item_tags \(item.rawValue)/\(tag.rawValue) was added later by another client")
        ) {
            try await store.undo(add.id)
        }
        #expect(try await store.items([item]).count == 1)

        // Forcing cascades as before, and the cascade is redoable.
        let removal = try #require(try await store.undo(add.id, force: true))
        #expect(try await store.items([item]).isEmpty)
        try await store.undo(removal)
        #expect(try await store.items([item]).first?.tags.map(\.name) == ["blue"])

        // Rows from the same batch go quietly.
        let session = MutationContext(client: agent)
        let other = try await store.addItem(
            fromFile: try dir.png("b.png", seed: 9), context: session
        ).itemID
        try await store.addTag(named: "red", to: [other], context: session)
        let undone = try await store.undo(batch: session.batch)
        #expect(undone.count == 2)
    }

    /// Hashing a large file must not hold a cooperative-pool thread.
    @Test func hashesFilesOffTheCooperativePool() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.addItem(fromFile: try dir.png("a.png"))
        #expect(LibraryStore.fileWorkRanOnFileQueue.withLock { $0 })
    }

    /// `quick_check` runs at most once a day, or on the first open after an unclean close.
    @Test func integrityCheckRunsDailyOrAfterAnUncleanClose() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let created = try makeStore(dir, clock: clock)
        #expect(created.ranIntegrityCheck)
        try await created.close()

        let quick = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(!quick.ranIntegrityCheck)
        try await quick.close()

        clock.advance(25 * 3600)
        let daily = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(daily.ranIntegrityCheck)
        // Simulate a crash: the lock goes with the process, but close never runs.
        daily.lock.release()

        let afterCrash = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(afterCrash.ranIntegrityCheck)
        try await afterCrash.close()
    }

    /// Premigration and prerestore snapshots keep the newest 3 of each; manual ones all stay.
    @Test func prunesSafetySnapshotsToThreeEach() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let manual = try store.snapshot()
        let files = FileManager.default
        for index in 1...5 {
            for reason in [Snapshot.Reason.premigration, .prerestore, .manual] {
                let date = clock.now.addingTimeInterval(Double(-index * 3600))
                try files.copyItem(
                    at: manual.url,
                    to: store.package.snapshotsURL.appending(
                        path: Snapshots.name(date: date, reason: reason)))
            }
        }
        try store.snapshotIfDue()
        let kept = try store.snapshots()
        #expect(kept.filter { $0.reason == .premigration }.count == 3)
        #expect(kept.filter { $0.reason == .prerestore }.count == 3)
        #expect(kept.filter { $0.reason == .manual }.count == 6)
        // The newest of each are the ones kept.
        let newest = kept.filter { $0.reason == .prerestore }.map(\.date).max()
        #expect(newest == clock.now.addingTimeInterval(-3600))

        // A restore prunes too, without waiting for the next daily snapshot.
        try await store.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: manual, now: clock.now)
        let reopened = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try reopened.snapshots().filter { $0.reason == .prerestore }.count == 3)
        try await reopened.close()
    }

    /// Adding a file whose twin is in the trash says so, so the caller can offer a restore.
    @Test func duplicateAddReportsATrashedTwin() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let file = try dir.png("a.png")
        let id = try await store.addItem(fromFile: file).itemID
        #expect(try await store.addItem(fromFile: file) == .duplicate(id))
        try await store.trash([id])
        #expect(try await store.addItem(fromFile: file) == .duplicateInTrash(id))
        #expect(AddItemResult.duplicateInTrash(id).itemID == id)
    }

    /// Removing an item takes its external references with it, through the feed, and a redo
    /// brings them back.
    @Test func hardDeleteRemovesExternalReferences() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let add = try #require(try await store.activity().first)
        _ = try await store.recordedWrite("test.ref", nil) { tx in
            try tx.insert(
                "external_refs",
                [
                    "system": .text("pinterest"), "external_id": .text("123"),
                    "entity": .text("items"), "entity_id": .text(item.rawValue),
                    "synced_at": .int(tx.now),
                ])
        }
        func refs() async throws -> Int {
            try await store.pool.read { db in
                try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM external_refs") ?? 0
            }
        }
        let cursor = try await store.feedCursor()
        let removal = try #require(try await store.undo(add.id))
        #expect(try await refs() == 0)
        let fed = try await store.changes(after: cursor)
        #expect(fed.changes.contains { $0.entity == "external_refs" && $0.op == .delete })
        try await store.undo(removal)
        #expect(try await refs() == 1)
    }

    /// Tag names match ignoring case and Unicode normalisation, not just ASCII case.
    @Test func tagNamesMatchAcrossCaseAndNormalisation() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let first = try await store.addTag(named: "Été", to: [item])
        #expect(try await store.addTag(named: "été", to: [item]) == first)
        #expect(try await store.addTag(named: "ÉTÉ", to: [item]) == first)
        #expect(try await store.addTag(named: "E\u{301}te\u{301}", to: [item]) == first)
        #expect(try await store.tagInfos().map(\.name) == ["Été"])
        // The database enforces it too.
        await #expect(throws: DatabaseError.self) {
            try await store.pool.write { db in
                try db.execute(
                    sql:
                        "INSERT INTO tags (id, name, name_key, created_at, rev) VALUES (?, ?, ?, 0, 0)",
                    arguments: [TagID.generate().rawValue, "ÉtÉ", LibraryStore.tagKey("ÉtÉ")])
            }
        }
    }

    /// Upgrading a library whose tag names already clash under the new key still succeeds.
    @Test func tagKeyMigrationToleratesExistingClashes() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v2")
        try queue.write { db in
            for (id, name) in [("tag_1", "Été"), ("tag_2", "été")] {
                try db.execute(
                    sql: "INSERT INTO tags (id, name, created_at, rev) VALUES (?, ?, 0, 0)",
                    arguments: [id, name])
            }
        }
        try Schema.migrator().migrate(queue)
        let keys = try queue.read { db in
            try String.fetchAll(db, sql: "SELECT name_key FROM tags ORDER BY id")
        }
        #expect(keys == [LibraryStore.tagKey("Été"), LibraryStore.tagKey("Été") + "#tag_2"])
    }

    /// A copy that fails partway leaves nothing behind in the destination folder.
    @Test func aFailedCopyLeavesNoPartialFile() throws {
        let dir = try TempDir()
        let source = dir.url.appending(path: "bundle", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: source, withIntermediateDirectories: true)
        try Data("readable".utf8).write(to: source.appending(path: "a.txt"))
        let locked = source.appending(path: "b.txt")
        try Data("secret".utf8).write(to: locked)
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: locked.path)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o644], ofItemAtPath: locked.path)
        }
        let folder = dir.url.appending(path: "originals/2026/11", directoryHint: .isDirectory)
        let destination = folder.appending(path: "bundle--itm_x")
        #expect(throws: (any Error).self) {
            try LibraryStore.cloneFile(from: source, to: destination)
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty)
    }
}
