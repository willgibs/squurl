import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

@Suite struct HistoryTests {
    @Test func changeFeedCursorsAndEchoSuppression() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        #expect(try await store.latestChangeSeq() == 0)
        let agent = ClientID.generate()
        try await store.registerClient(
            id: agent, name: "Agent", kind: .agent, scopes: ["read", "organize"])
        let agentContext = MutationContext(client: agent)

        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let collection = try await store.createCollection(named: "Refs", context: agentContext)
        try await store.addItems([item], to: collection, context: agentContext)
        try await store.updateItem(item, ItemDetailsPatch(title: .set("Hello")))

        let all = try await store.changes()
        #expect(
            all.changes.map(\.entity) == ["items", "collections", "collection_items", "items"])
        #expect(all.changes.map(\.seq) == all.changes.map(\.seq).sorted())
        #expect(all.changes[2].entityID == "\(collection.rawValue)/\(item.rawValue)")
        #expect(all.hasMore == false)
        #expect(all.cursor.seq == (try await store.latestChangeSeq()))

        // Every row's rev is the sequence of its last write.
        let record = try #require(try await store.items([item]).first)
        #expect(record.rev == all.changes[3].seq)
        let collectionRev = try #require(try await store.collections().first?.rev)
        #expect(collectionRev == all.changes[1].seq)

        // The agent does not see its own writes; the cursor still moves past them.
        let forAgent = try await store.changes(excluding: agent)
        #expect(forAgent.changes.allSatisfy { $0.clientID != agent })
        #expect(forAgent.changes.map(\.entity) == ["items", "items"])
        #expect(forAgent.cursor == all.cursor)

        // Cursors resume where they left off, in small pages.
        var cursor: FeedCursor? = nil
        var paged: [Change] = []
        while true {
            let batch = try await store.changes(after: cursor, limit: 2)
            paged += batch.changes
            cursor = batch.cursor
            if !batch.hasMore { break }
        }
        #expect(paged == all.changes)
        let excludedPage = try await store.changes(
            after: FeedCursor(epoch: all.cursor.epoch, seq: all.changes[1].seq), limit: 2,
            excluding: agent)
        // Excluded rows are skipped in the query, so a page holds the next rows that remain.
        let remaining = all.changes.dropFirst(2).filter { $0.clientID != agent }
        #expect(excludedPage.changes == Array(remaining.prefix(2)))
        #expect(excludedPage.changes.allSatisfy { $0.clientID != agent })

        try await store.updateItem(item, ItemDetailsPatch(note: .set("later")))
        let fresh = try await store.changes(after: all.cursor)
        #expect(fresh.changes.count == 1)
        #expect(fresh.changes[0].op == .upsert && fresh.changes[0].entityID == item.rawValue)
        #expect(fresh.changes[0].clientID == store.appClientID)

        // A no-op write records nothing.
        try await store.updateItem(item, ItemDetailsPatch(note: .set("later")))
        #expect(try await store.latestChangeSeq() == fresh.cursor.seq)
    }

    @Test func undoesAndRedoesSingleActivities() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        try await store.updateItem(item, ItemDetailsPatch(title: .set("First")))
        try await store.updateItem(item, ItemDetailsPatch(title: .set("Second")))
        let log = try await store.activity()
        #expect(log.map(\.kind) == ["items.update", "items.update", "items.add"])
        #expect(log.allSatisfy { $0.clientID == store.appClientID })

        let undo = try #require(try await store.undo(log[0].id))
        #expect(try await store.items([item]).first?.title == "First")
        await #expect(throws: StoreError.alreadyUndone(log[0].id.rawValue)) {
            try await store.undo(log[0].id)
        }
        // Undoing the undo is a redo.
        try await store.undo(undo)
        #expect(try await store.items([item]).first?.title == "Second")
        #expect(try await store.activity().first { $0.id == log[0].id }?.undoneBy == nil)

        // The older edit cannot be undone over the newer one.
        await #expect(throws: StoreError.undoConflict("items.title changed since")) {
            try await store.undo(log[1].id)
        }
        #expect(try await store.items([item]).first?.title == "Second")

        // Undoing an add removes the rows but keeps the original file, so it can be redone.
        let other = try await store.addItem(fromFile: try dir.png("b.png", seed: 5)).itemID
        try await store.addTag(named: "blue", to: [other])
        let path = try #require(try await store.items([other]).first?.originalPath)
        let add = try #require(try await store.activity().first { $0.kind == "items.add" })
        // The tag was added after, but undoing the add takes its dependent rows with it.
        let removal = try #require(try await store.undo(add.id))
        #expect(try await store.items([other]).isEmpty)
        #expect(try await store.queryLayout(ItemFilter(text: "b")).total == 0)
        #expect(
            FileManager.default.fileExists(atPath: store.package.url(forRelativePath: path).path))
        try await store.undo(removal)
        let back = try #require(try await store.items([other]).first)
        #expect(back.originalPath == path)
        #expect(back.tags.map(\.name) == ["blue"])
        #expect(try await store.queryLayout(ItemFilter(text: "b")).total == 1)
    }

    /// What an undo would put back may belong to something that has gone since: a conflict, as any
    /// other change since is, and never a failure of the database.
    @Test func undoingIntoWhatIsGoneIsAConflict() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let add = try #require(try await store.activity().first)
        let collection = try await store.createCollection(named: "Refs")
        try await store.addItems([item], to: collection)
        try await store.removeItems([item], from: collection)
        let removal = try #require(try await store.activity().first)
        let away = try #require(try await store.undo(add.id))
        await #expect(
            throws: StoreError.undoConflict("collection_items row names something that is gone")
        ) { try await store.undo(removal.id) }
        // With the item back, so is its place in the collection.
        try await store.undo(away)
        try await store.undo(removal.id)
        #expect(try await store.items([item]).first?.collectionIDs == [collection])
    }

    @Test func undoesAWholeAgentBatch() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let first = try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        let second = try await store.addItem(fromFile: try dir.png("b.png", seed: 2)).itemID
        let existing = try await store.createCollection(named: "Existing")
        try await store.addItems([first], to: existing)

        let agent = ClientID.generate()
        try await store.registerClient(id: agent, name: "Agent", kind: .agent, scopes: ["organize"])
        let session = MutationContext(client: agent, summary: "Tidy up")
        let tag = try await store.addTag(
            named: "Poster", to: [first, second], origin: .agent, confidence: 0.8, context: session)
        let created = try await store.createCollection(named: "Agent picks", context: session)
        try await store.addItems([first, second], to: created, context: session)
        try await store.removeItems([first], from: existing, context: session)
        try await store.renameCollection(existing, to: "Renamed", context: session)
        try await store.trash([second], context: session)
        try await store.updateItem(
            first, ItemDetailsPatch(title: .set("Agent title")), context: session)

        let batch = try await store.activity(batch: session.batch)
        #expect(batch.count == 7)
        #expect(batch.allSatisfy { $0.clientID == agent && $0.summary == "Tidy up" })
        var record = try #require(try await store.items([first]).first)
        #expect(record.tags.map(\.origin) == [.agent])
        #expect(record.tags.first?.confidence == 0.8)

        let undone = try await store.undo(batch: session.batch)
        #expect(undone.count == 7)
        record = try #require(try await store.items([first]).first)
        #expect(record.title == nil)
        #expect(record.tags.isEmpty)
        #expect(record.collectionIDs == [existing])
        #expect(try await store.items([second]).first?.trashedAt == nil)
        let collections = try await store.collections()
        #expect(collections.map(\.name) == ["Existing"])
        #expect(try await store.tagInfos().isEmpty)
        #expect(try await store.activity(batch: session.batch).allSatisfy { $0.undoneBy != nil })
        await #expect(throws: StoreError.notFound(session.batch.rawValue)) {
            try await store.undo(batch: session.batch)
        }
        _ = tag

        // The undo batch can itself be undone, which redoes the agent's work.
        let undoBatch = try #require(try await store.activity().first?.batchID)
        try await store.undo(batch: undoBatch)
        record = try #require(try await store.items([first]).first)
        #expect(record.title == "Agent title")
        #expect(Set(record.collectionIDs) == [created])
        #expect(try await store.collections().map(\.name).sorted() == ["Agent picks", "Renamed"])
    }

    @Test func userTagReplacesASuggestion() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let tag = try await store.addTag(named: "Red", to: [item], origin: .auto, confidence: 0.4)
        #expect(try await store.addTag(named: "red", to: [item]) == tag)
        let tags = try #require(try await store.items([item]).first?.tags)
        #expect(tags.count == 1)
        #expect(tags[0].origin == .user && tags[0].confidence == nil && tags[0].name == "Red")
        try await store.removeTag(tag, from: [item])
        #expect(try await store.items([item]).first?.tags.isEmpty == true)
        #expect(try await store.tagInfos().map(\.itemCount) == [0])
        // One out of range is refused by the database itself, with nothing of the write left.
        await #expect(throws: (any Error).self) {
            try await store.addTag(named: "x", to: [item], origin: .auto, confidence: 2)
        }
        #expect(try await store.tagInfos().map(\.name) == ["Red"])
    }

    @Test func collectionsNestOneLevelOnly() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let parent = try await store.createCollection(named: "Type")
        let child = try await store.createCollection(named: "Serif", parent: parent)
        await #expect(throws: StoreError.nestingTooDeep) {
            try await store.createCollection(named: "Old style", parent: child)
        }
        let other = try await store.createCollection(named: "Color")
        #expect(try await store.collections().map(\.name) == ["Type", "Serif", "Color"])
        #expect(try await store.collections().map(\.parentID) == [nil, parent, nil])

        // The database enforces it too, whoever writes.
        await #expect(throws: StoreError.nestingTooDeep) {
            _ = try await store.recordedWrite("test.nest", nil) { tx in
                try tx.update(
                    "collections", key: ["id": .text(parent.rawValue)],
                    set: ["parent_id": .text(other.rawValue)])
            }
        }
        await #expect(throws: StoreError.nestingTooDeep) {
            _ = try await store.recordedWrite("test.nest", nil) { tx in
                try tx.update(
                    "collections", key: ["id": .text(other.rawValue)],
                    set: ["parent_id": .text(child.rawValue)])
            }
        }
        await #expect(throws: StoreError.invalid("collection name is empty")) {
            try await store.createCollection(named: "   ")
        }
    }
}
