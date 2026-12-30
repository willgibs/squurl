import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlStore

/// The store operations the command bus needs.
@Suite struct BusStoreTests {
    func note(_ store: LibraryStore, _ text: String, context: MutationContext? = nil)
        async throws -> ItemID
    {
        let (outcomes, _) = try await store.addItems([NewItem(.note(text))], context: context)
        guard case .added(let id) = outcomes.first else { throw StoreError.invalid("not added") }
        return id
    }

    /// v5_bus upgrades a library left at every earlier version, rows and references included.
    @Test(arguments: ["v1", "v2", "v3", "v4_ingest"])
    func busMigrationUpgradesEveryEarlierVersion(from version: String) throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: version)
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, sha256, width, height, added_at, updated_at, rev)
                    VALUES ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'image', 'abc', 1, 1, 0, 0, 1);
                    INSERT INTO external_refs
                        (system, external_id, entity, entity_id, synced_at, rev)
                    VALUES ('x', '1', 'items', 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 0, 2);
                    """)
        }
        try Schema.migrator().migrate(queue)
        try queue.write { db in
            let row = try #require(
                try Row.fetchOne(
                    db, sql: "SELECT content_key FROM items WHERE sha256 = 'abc'"))
            #expect(row["content_key"] as String? == nil)
            #expect(
                try Int.fetchOne(db, sql: "SELECT synced_rev IS NULL FROM external_refs") == 1)
            // content_key is unique where set; nulls do not clash.
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, width, height, added_at, updated_at, rev)
                    VALUES ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F', 'note', 1, 1, 0, 0, 3)
                    """)
            try db.execute(sql: "UPDATE items SET content_key = 'note:k' WHERE rev = 3")
            #expect(throws: DatabaseError.self) {
                try db.execute(sql: "UPDATE items SET content_key = 'note:k' WHERE rev = 1")
            }
        }
    }

    @Test func feedActivitiesReadOnlyTheTailOfTheFeed() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let plan = try await store.pool.read { db in
            try Row.fetchAll(
                db, sql: "EXPLAIN QUERY PLAN " + LibraryStore.feedTailSQL,
                arguments: [0]
            ).map { $0["detail"] as String }
        }
        #expect(
            plan.contains { $0.contains("SEARCH changes USING INTEGER PRIMARY KEY") }, "\(plan)")
        #expect(!plan.contains { $0.hasPrefix("SCAN changes") }, "\(plan)")

        // Each activity once, in commit order, with its own last seq; an external reference
        // names its item, also when the system or the external id holds a slash.
        let start = try await store.feedCursor()
        let a = try await note(store, "a")
        let (upserted, _) = try await store.upsert(
            system: "drive/x", [UpsertInput(externalID: "folder/1", item: NewItem(.note("b")))])
        guard case .created(let b) = upserted.first else {
            Issue.record("not created")
            return
        }
        let (_, activities) = try await store.feedActivities(after: start.seq)
        #expect(activities.count == 2)
        #expect(activities.first?.itemIDs == [a])
        #expect(
            activities.last?.itemIDs == [b]
                && activities.last?.tables.contains("external_refs") == true)
        #expect(activities.last?.cursor == (try await store.feedCursor()))
        #expect(
            try await store.feedActivities(after: activities[0].cursor.seq).activities.count == 1)
    }

    @Test func aBatchBelongsToTheClientThatWroteInItFirst() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let owner = MutationContext(client: .generate())
        let id = try await note(store, "mine", context: owner)
        let intruder = MutationContext(client: .generate(), batch: owner.batch)
        await #expect(throws: StoreError.batchOfAnotherClient(owner.batch.rawValue)) {
            _ = try await store.tagItems(named: "sneaky", [id], context: intruder)
        }
        // Nothing was written, not even the tag.
        #expect(try await store.tagInfos().isEmpty)
        // Any write is held to the rule, and an undo by the owner still works.
        let other = try await note(store, "other's")
        await #expect(throws: StoreError.batchOfAnotherClient(owner.batch.rawValue)) {
            _ = try await store.setItemState(.trashed, true, ids: [other], context: intruder)
        }
        _ = try await store.tagItems(named: "mine", [id], context: owner)
        #expect(try await store.undo(.batch(owner.batch), context: owner).count == 2)
    }

    @Test func fileRootsAreCheckedOnTheOpenedFile() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let files = FileManager.default
        let root = dir.url.appending(path: "inbox", directoryHint: .isDirectory)
        let outside = dir.url.appending(path: "elsewhere", directoryHint: .isDirectory)
        try files.createDirectory(at: root, withIntermediateDirectories: true)
        try files.createDirectory(at: outside, withIntermediateDirectories: true)
        let secret = outside.appending(path: "secret.txt")
        try Data("secret".utf8).write(to: secret)
        let link = root.appending(path: "link.txt")
        try files.createSymbolicLink(at: link, withDestinationURL: secret)
        // A folder inside the root that is a link to one outside it.
        let tunnel = root.appending(path: "tunnel")
        try files.createSymbolicLink(at: tunnel, withDestinationURL: outside)
        let fifo = root.appending(path: "pipe")
        #expect(mkfifo(fifo.path, 0o600) == 0)
        let inside = root.appending(path: "a.txt")
        try Data("inside".utf8).write(to: inside)

        func add(_ url: URL) async throws -> ItemAddOutcome? {
            try await store.addItems([NewItem(.file(url), fileRoots: [root])]).outcomes.first
        }
        for url in [secret, link, tunnel.appending(path: "secret.txt")] {
            #expect(try await add(url) == .failed(.outsideFileRoots(url.lastPathComponent)))
        }
        // Refused without blocking on the open.
        guard case .failed(.invalid) = try await add(fifo) else {
            Issue.record("a FIFO was not refused")
            return
        }
        guard case .added(let id) = try await add(inside) else {
            Issue.record("a file inside the root was not added")
            return
        }
        let record = try #require(try await store.items([id]).first)
        #expect(record.byteSize == 6 && record.originalName == "a.txt")
        #expect(record.sha256 == LibraryStore.sha256(Data("inside".utf8)))
        let copy = store.package.url(forRelativePath: try #require(record.originalPath))
        #expect(try Data(contentsOf: copy) == Data("inside".utf8))
        // Without roots the same link is followed to its target.
        guard case .added = try await store.addItems([NewItem(.file(link))]).outcomes.first
        else {
            Issue.record("a link was not followed without roots")
            return
        }
    }

    @Test func duplicatesAreFoundForEveryInputKind() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let png = try Data(contentsOf: try dir.png("a.png", width: 2, height: 3))
        let inputs = [
            NewItem(.data(png, mime: "image/png", fileName: "a.png")),
            NewItem(.url("https://example.com/a")), NewItem(.note("hello")),
        ]
        // The size comes from the caller's measure (ingest's header probe in the core), read
        // from the stored copy.
        let measured = Mutex<[String]>([])
        let (first, activity) = try await store.addItems(
            inputs,
            measure: { url in
                measured.withLock { $0.append(url.lastPathComponent) }
                return MediaHeader(width: 2, height: 3, author: "Lena Orsund")
            })
        #expect(activity != nil)
        #expect(measured.withLock { $0.count } == 1)
        guard case .added(let image) = first[0] else {
            Issue.record("not added")
            return
        }
        let record = try #require(try await store.items([image]).first)
        #expect(record.width == 2 && record.height == 3 && record.originalName == "a.png")
        #expect(record.mimeType == "image/png" && record.kind == .image)
        #expect(record.author == "Lena Orsund")

        // Again, plus a file with the same bytes and a repeat inside the call.
        let file = try dir.png("b.png", width: 2, height: 3)
        let (second, none) = try await store.addItems(
            inputs + [NewItem(.file(file)), NewItem(.note("new")), NewItem(.note("new"))])
        for (index, outcome) in second.prefix(4).enumerated() {
            guard case .duplicate(let id, false, false, nil) = outcome else {
                Issue.record("input \(index) was not a duplicate: \(outcome)")
                continue
            }
            if case .added(let original) = first[index % 3] { #expect(id == original) }
        }
        guard case .added(let new) = second[4], case .duplicate(let repeated, _, _, _) = second[5]
        else {
            Issue.record("the repeat inside one call was not a duplicate")
            return
        }
        #expect(repeated == new && none != nil)

        // A trashed duplicate says so; nothing is recorded.
        _ = try await store.setItemState(.trashed, true, ids: [image])
        let (third, nothing) = try await store.addItems([inputs[0]])
        #expect(third == [.duplicate(image, trashed: true, hidden: false)])
        #expect(nothing == nil)
        // The copy made for the duplicate file is gone again.
        let originals = try FileManager.default.subpathsOfDirectory(
            atPath: store.package.originalsURL.path
        ).filter { $0.hasSuffix(".png") }
        #expect(originals.count == 1)
    }

    @Test func fileInputsMustBeRegularFiles() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (outcomes, activity) = try await store.addItems([
            NewItem(.file(dir.url)), NewItem(.file(dir.url.appending(path: "missing.png"))),
        ])
        #expect(activity == nil)
        guard case .failed(.invalid) = outcomes[0], case .failed(.notFound) = outcomes[1] else {
            Issue.record("unexpected \(outcomes)")
            return
        }
    }

    @Test func detailPatchesWithExpectedRevision() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await note(store, "patch me")
        let rev = try #require(try await store.items([id]).first?.rev)
        let captured = Date(timeIntervalSince1970: 1_700_000_000)
        let activity = try await store.updateItemDetails(
            id,
            ItemDetailsPatch(
                sourceURL: .set("https://example.com"), sourceTitle: .set("Field notes"),
                author: .set("  Ada "), capturedAt: .set(captured)), expectedRev: rev)
        #expect(activity != nil)
        let record = try #require(try await store.items([id]).first)
        #expect(record.sourceURL == "https://example.com" && record.author == "Ada")
        #expect(record.sourceTitle == "Field notes" && record.capturedAt == captured)
        // The same values again change nothing.
        #expect(try await store.updateItemDetails(id, ItemDetailsPatch(author: .set("Ada"))) == nil)
        await #expect(throws: StoreError.staleRevision(record.rev)) {
            try await store.updateItemDetails(
                id, ItemDetailsPatch(title: .set("late")), expectedRev: rev)
        }
        _ = try await store.updateItemDetails(id, ItemDetailsPatch(author: .set("")))
        #expect(try await store.items([id]).first?.author == nil)
    }

    @Test func collectionsUpdateAndDelete() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await note(store, "cover")
        let (parent, _) = try await store.createCollection(
            named: "Posters", parent: nil, color: "#112233")
        let (child, _) = try await store.createCollection(
            named: "Swiss", parent: parent, color: nil)
        let (other, _) = try await store.createCollection(named: "Other", parent: nil, color: nil)
        await #expect(throws: StoreError.nestingTooDeep) {
            try await store.updateCollection(other, CollectionPatch(parent: .set(child)))
        }
        let missing = ItemID.generate()
        await #expect(throws: StoreError.notFound(missing.rawValue)) {
            try await store.updateCollection(other, CollectionPatch(cover: .set(missing)))
        }
        _ = try await store.updateCollection(
            other, CollectionPatch(name: "Elsewhere", color: .set("#abcdef"), cover: .set(item)))
        var infos = try await store.collectionInfos()
        #expect(infos.map(\.id) == [parent, child, other])
        #expect(infos[2].name == "Elsewhere" && infos[2].coverItemID == item)
        #expect(try await store.updateCollection(other, CollectionPatch(name: "Elsewhere")) == nil)

        let added = try await store.addToCollection([item, item], parent)
        #expect(added.added == 1 && added.alreadyPresent == 0)
        let (deleted, activity) = try await store.deleteCollection(parent)
        #expect(Set(deleted) == [parent, child])
        infos = try await store.collectionInfos()
        #expect(infos.map(\.id) == [other])
        _ = try await store.undo(try #require(activity))
        #expect(try await store.collectionInfos().count == 3)
    }

    @Test func tagsByNameRenameColourDelete() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let a = try await note(store, "a")
        let ghost = ItemID.generate()
        await #expect(throws: StoreError.itemsMissing([ghost.rawValue])) {
            try await store.tagItems(named: "Ghost", [ghost])
        }
        #expect(try await store.tagInfos().isEmpty)

        let first = try await store.tagItems(
            named: "Grain", [a, ghost], origin: .agent, confidence: 0.5)
        #expect(first.created && first.added == 1 && first.missing == [ghost])
        let again = try await store.tagItems(named: "GRAIN", [a])
        #expect(!again.created && again.alreadyTagged == 1 && again.tag == first.tag)
        // A user tag replaces the agent's suggestion.
        #expect(try await store.items([a]).first?.tags.first?.origin == .user)

        let blue = try await store.tagItems(named: "Blue", [a]).tag
        await #expect(throws: StoreError.nameTaken(first.tag.rawValue)) {
            try await store.renameTag(blue, to: "grain")
        }
        _ = try await store.renameTag(blue, to: "Cobalt")
        _ = try await store.setTagColor(blue, "#0047ab")
        let infos = try await store.tagInfos()
        #expect(infos.map(\.name) == ["Cobalt", "Grain"] && infos[0].color == "#0047ab")
        let (untagged, activity) = try await store.deleteTag(first.tag)
        #expect(untagged == 1 && activity != nil)
        #expect(try await store.tagInfos().map(\.name) == ["Cobalt"])
    }

    @Test func historyPagesByClientAndBefore() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let agent = ClientID.generate()
        try await store.registerClient(id: agent, name: "Agent", kind: .agent, scopes: ["add"])
        for index in 0..<5 {
            _ = try await note(
                store, "n\(index)",
                context: index.isMultiple(of: 2) ? MutationContext(client: agent) : nil)
        }
        let page = try await store.activities(client: agent, limit: 2)
        #expect(page.activities.count == 2 && page.hasMore)
        #expect(page.activities.allSatisfy { $0.clientID == agent })
        let rest = try await store.activities(
            client: agent, before: page.activities.last?.id, limit: 2)
        #expect(rest.activities.count == 1 && !rest.hasMore)
        #expect(try await store.activities().activities.count == 5)
        // Registering a client is a system write: no activity, no feed row.
        #expect(try await store.changes().changes.allSatisfy { $0.entity != "clients" })
        #expect(try await store.clientNames([agent]) == [agent: "Agent"])
    }

    @Test func undoOfAnAddAfterLaterEditsIsChangedSince() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (outcomes, add) = try await store.addItems([NewItem(.note("edit me"))])
        guard case .added(let id) = outcomes.first else { return }
        _ = try await store.updateItemDetails(id, ItemDetailsPatch(title: .set("Edited")))
        await #expect(
            throws: StoreError.undoChanged(table: "items", id: id.rawValue, column: "title")
        ) {
            try await store.undo(.activity(try #require(add)), force: true)
        }
        #expect(try await store.items([id]).count == 1)
    }

    @Test func feedCursorPastTheEndExpires() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await note(store, "one")
        let latest = try await store.feedCursor()
        let past = FeedCursor(epoch: latest.epoch, seq: latest.seq + 1)
        await #expect(throws: StoreError.cursorExpired) { try await store.changes(after: past) }
        let filtered = try await store.changes(after: nil, tables: ["tags"])
        #expect(filtered.changes.isEmpty && filtered.cursor == latest && !filtered.hasMore)
    }

    @Test func upsertReportsLocalEditsByRevision() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        func record(_ title: String) -> UpsertInput {
            UpsertInput(
                externalID: "1",
                item: NewItem(.url("https://example.com/1"), details: ItemDetails(title: title)),
                tags: ["imported"])
        }
        let (created, _) = try await store.upsert(system: "raindrop", [record("A")])
        guard case .created(let id) = created.first else { return }
        let (same, none) = try await store.upsert(system: "raindrop", [record("A")])
        #expect(same == [.unchanged(id)] && none == nil)
        #expect(
            try await store.upsert(system: "raindrop", [record("B")]).outcomes == [.updated(id)])
        _ = try await store.updateItemDetails(id, ItemDetailsPatch(title: .set("Mine")))
        #expect(
            try await store.upsert(system: "raindrop", [record("C")]).outcomes == [
                .conflict(id, .editedLocally)
            ])
        #expect(
            try await store.upsert(system: "raindrop", [record("C")], force: true).outcomes == [
                .updated(id)
            ])
        // The same content under another record of the system is linked elsewhere.
        let other = UpsertInput(externalID: "2", item: NewItem(.url("https://example.com/1")))
        #expect(
            try await store.upsert(system: "raindrop", [other]).outcomes == [
                .conflict(id, .linkedElsewhere)
            ])
        #expect(try await store.items([id]).first?.title == "C")
    }
}
