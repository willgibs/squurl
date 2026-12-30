import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// An original edited or replaced outside Squurl no longer holds what it was saved with: adding
/// that picture again saves it, and never answers that it is already here.
@Suite struct ReplacedOriginalTests {
    let first = Data("the first bytes".utf8)
    /// As long as the first, so only reading the file tells them apart.
    let edited = Data("the other bytes".utf8)

    private func png(_ data: Data) -> NewItem {
        NewItem(.data(data, mime: "image/png", fileName: "a.png"))
    }

    private func add(_ store: LibraryStore, _ data: Data) async throws -> ItemAddOutcome {
        try #require(try await store.addItems([png(data)]).outcomes.first)
    }

    /// Saves `data` and answers the new item and where its original lies.
    private func saved(_ store: LibraryStore, _ data: Data) async throws -> (ItemID, URL) {
        guard case .added(let id) = try await add(store, data) else {
            throw StoreError.invalid("not added")
        }
        return (id, try #require(try await store.originalFileURL(for: id)))
    }

    private func digest(_ store: LibraryStore, _ id: ItemID) async throws -> String? {
        try await store.items([id]).first?.sha256
    }

    private func lastAdd(_ store: LibraryStore) async throws -> ActivityID {
        try #require(try await store.activity().first { $0.kind == "items.add" }?.id)
    }

    @Test(arguments: ["file", "data"])
    func theFirstBytesAreSavedAgain(by input: String) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        try edited.write(to: original)
        let source = dir.url.appending(path: "again.png")
        try first.write(to: source)
        let (outcomes, _) = try await store.addItems([
            input == "file" ? NewItem(.file(source)) : png(first)
        ])
        guard case .added(let again) = try #require(outcomes.first) else {
            Issue.record("the library no longer has these bytes: \(outcomes)")
            return
        }
        #expect(again != id)
        let copy = try #require(try await store.originalFileURL(for: again))
        #expect(try Data(contentsOf: copy) == first)
        // The edited one is left as the person made it, and now answers for what it holds.
        #expect(try Data(contentsOf: original) == edited)
        #expect(try await add(store, edited) == .duplicate(id, trashed: false, hidden: false))
        #expect(try await add(store, first) == .duplicate(again, trashed: false, hidden: false))
    }

    @Test func addItemFromFileSavesThemAgainToo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        try edited.write(to: original)
        let source = dir.url.appending(path: "again.png")
        try first.write(to: source)
        guard case .added(let again) = try await store.addItem(fromFile: source) else {
            Issue.record("the library no longer has these bytes")
            return
        }
        #expect(again != id)
    }

    @Test func aReplacedOriginalInTheTrashDoesNotStandForTheFirstBytes() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        try edited.write(to: original)
        try await store.trash([id])
        guard case .added = try await add(store, first) else {
            Issue.record("the library no longer has these bytes")
            return
        }
    }

    /// `sha256` is unique, so two saves of the same bytes cannot both hold it.
    @Test func anOriginalMadeTheSameAsAnotherLeavesTheMatchToThatOne() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        let (other, _) = try await saved(store, edited)
        try edited.write(to: original)
        guard case .added = try await add(store, first) else {
            Issue.record("the library no longer has these bytes")
            return
        }
        #expect(try await add(store, edited) == .duplicate(other, trashed: false, hidden: false))
        #expect(try await digest(store, id) == nil)
    }

    @Test func anImportSavesThemAgainToo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (_, original) = try await saved(store, first)
        try edited.write(to: original)
        let (outcomes, _) = try await store.upsert(
            system: "raindrop", [UpsertInput(externalID: "r1", item: png(first))])
        guard case .created = try #require(outcomes.first) else {
            Issue.record("the library no longer has these bytes: \(outcomes)")
            return
        }
    }

    /// An original that cannot be read may hold anything: the answer is a failure, which the
    /// person can act on, and nothing is changed.
    @Test func anOriginalThatCannotBeReadIsNotAnsweredAsSaved() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        let before = try await digest(store, id)
        #expect(chmod(original.path, 0) == 0)
        guard case .failed = try await add(store, first) else {
            Issue.record("answered for a file it could not read")
            return
        }
        #expect(chmod(original.path, 0o644) == 0)
        #expect(try await digest(store, id) == before)
        #expect(try await add(store, first) == .duplicate(id, trashed: false, hidden: false))
    }

    /// An import neither says so nor links its record to that save; the next one does.
    @Test func anImportFailsOnAnOriginalThatCannotBeRead() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        let record = [UpsertInput(externalID: "r1", item: png(first))]
        #expect(chmod(original.path, 0) == 0)
        let (failed, _) = try await store.upsert(system: "raindrop", record)
        #expect(failed == [.failed(LibraryStore.notHeld)])
        #expect(chmod(original.path, 0o644) == 0)
        let (outcomes, _) = try await store.upsert(system: "raindrop", record)
        #expect(outcomes == [.unchanged(id)])
    }

    /// Undo and redo of the add still work, whether or not Squurl has seen the new bytes.
    @Test(arguments: [true, false])
    func theAddIsStillUndoneAndRedone(seen: Bool) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, first)
        let activity = try await lastAdd(store)
        try edited.write(to: original)
        if seen {
            // Adding the first bytes makes the store look at the original.
            guard case .added = try await add(store, first) else {
                Issue.record("the library no longer has these bytes")
                return
            }
        }
        let undo = try #require(try await store.undo(activity))
        #expect(try await store.items([id]).isEmpty)
        #expect(try Data(contentsOf: original) == edited)
        if !seen {
            // With the item gone nothing matches, so the first bytes are saved again.
            guard case .added = try await add(store, first) else {
                Issue.record("nothing holds these bytes")
                return
            }
        }
        try await store.undo(undo)
        #expect(try await store.items([id]).count == 1)
        #expect(try Data(contentsOf: original) == edited)
        #expect(try await add(store, edited) == .duplicate(id, trashed: false, hidden: false))
    }

    /// The same bytes saved again in between is still a conflict, as before.
    @Test func aRedoStillClashesWithTheSamePictureSavedAgain() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, _) = try await saved(store, first)
        let undo = try #require(try await store.undo(try await lastAdd(store)))
        guard case .added = try await add(store, first) else {
            Issue.record("nothing holds these bytes")
            return
        }
        await #expect(throws: StoreError.undoConflict("the same thing was added again")) {
            try await store.undo(undo)
        }
        #expect(try await store.items([id]).isEmpty)
    }
}
