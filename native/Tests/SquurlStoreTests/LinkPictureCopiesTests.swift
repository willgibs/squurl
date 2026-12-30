import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A link's picture and the copies of the database: a copy names files by their paths, and the
/// files are in one folder for all of them.
@Suite struct LinkPictureCopiesTests {
    let dir: TempDir
    let clock: TestClock
    private let day: TimeInterval = 86_400

    init() throws {
        dir = try TempDir()
        clock = TestClock()
    }

    private func save(_ store: LibraryStore, seed: UInt8) async throws
        -> (id: ItemID, picture: API.AddPicture?)
    {
        let bytes = try Data(contentsOf: dir.png("\(UUID().uuidString).png", seed: seed))
        let facts = LinkPictureFacts(mime: "image/png", fileExtension: "png", width: 30, height: 20)
        let answer = try await store.addItemsReportingPutBacks([
            NewItem(.url("https://example.com/work"), picture: .picture(bytes, facts))
        ])
        switch try #require(answer.outcomes.first) {
        case .added(let id), .duplicate(let id, _, _, _): return (id, answer.pictures[0])
        case .failed(let error): throw error
        }
    }

    private func remove(_ store: LibraryStore, _ id: ItemID) async throws -> ActivityID {
        try #require(
            try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true)))
    }

    /// Whether the picture the link names is there; nil when it names none.
    private func holds(_ store: LibraryStore, _ id: ItemID) async throws -> Bool? {
        guard let path = try await store.items([id]).first?.originalPath else { return nil }
        return FileManager.default.fileExists(
            atPath: store.package.root.appending(path: path).path)
    }

    private func reopened(_ store: LibraryStore, from copy: Snapshot) async throws -> LibraryStore {
        try await store.close()
        clock.advance(60)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        return try LibraryStore.open(at: dir.libraryURL, options: clock.options)
    }

    /// Taken away, copied, brought back, and then the copy is restored: that library sweeps what
    /// it knows as taken away, and the one it replaced still shows it.
    @Test func aPictureTheReplacedLibraryShowsIsKeptForIt() async throws {
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, seed: 1)
        let taken = try await remove(store, saved.id)
        clock.advance(day)
        let backup = try store.snapshot()
        clock.advance(day)
        try await store.undo(taken)
        #expect(try await holds(store, saved.id) == true)

        let restored = try await reopened(store, from: backup)
        #expect(try await holds(restored, saved.id) == nil)
        clock.advance(31 * day)
        try restored.expire()
        let replaced = try #require(try restored.snapshots().first { $0.reason == .prerestore })
        let back = try await reopened(restored, from: replaced)
        #expect(try await holds(back, saved.id) == true)
    }

    /// With the copy of the replaced library gone, nothing needs the picture any longer.
    @Test func withoutThatCopyItGoes() async throws {
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, seed: 1)
        let file = try #require(try await store.items([saved.id]).first?.originalPath)
        let taken = try await remove(store, saved.id)
        let backup = try store.snapshot()
        clock.advance(day)
        try await store.undo(taken)
        let restored = try await reopened(store, from: backup)
        let replaced = try #require(try restored.snapshots().first { $0.reason == .prerestore })
        clock.advance(31 * day)
        try restored.expire()
        let url = restored.package.root.appending(path: file)
        #expect(FileManager.default.fileExists(atPath: url.path))
        try FileManager.default.removeItem(at: replaced.url)
        try restored.expire()
        #expect(!FileManager.default.fileExists(atPath: url.path))
    }

    /// The copy made before a migration has the tables and columns of its version.
    @Test(arguments: Schema.migrator().migrations.dropLast())
    func aCopyOfAnyEarlierVersionIsRestored(version: String) async throws {
        let store = try makeStore(dir, clock: clock)
        let database = store.package.databaseURL
        try await store.close()
        for suffix in ["", "-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: database.path + suffix)
        }
        let old = try DatabasePool(path: database.path, configuration: .searchWords)
        try Schema.migrator().migrate(old, upTo: version)
        let id = ItemID.generate(at: clock.now)
        try await old.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, source_url, width, height, added_at, updated_at, rev)
                    VALUES (?, 'url', 'https://example.com/old', 800, 600, 1, 1, 0)
                    """, arguments: [id.rawValue])
        }
        try old.close()

        let opened = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let copy = try #require(try opened.snapshots().first { $0.reason == .premigration })
        let restored = try await reopened(opened, from: copy)
        #expect(try await restored.items([id]).map(\.id) == [id])
        #expect(try await save(restored, seed: 1).picture == .added)
        try await restored.close()
    }

    /// A copy from before the picture was taken away, restored after its file was swept: the
    /// link names a file that is gone, and saving the page again gives it another.
    @Test func aPictureSweptSinceTheCopyIsGivenAnew() async throws {
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, seed: 1)
        let backup = try store.snapshot()
        _ = try await remove(store, saved.id)
        clock.advance(31 * day)
        try store.expire()
        let restored = try await reopened(store, from: backup)
        #expect(try await holds(restored, saved.id) == false)
        #expect(try await save(restored, seed: 2).picture == .added)
        #expect(try await holds(restored, saved.id) == true)
    }
}
