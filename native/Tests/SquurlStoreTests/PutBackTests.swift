import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// An add matched by contents puts a lost original back, safely, and answers `duplicate`.
@Suite struct PutBackTests {
    let bytes = Data("the very same bytes".utf8)

    /// A saved file and its original's URL.
    func saved(_ store: LibraryStore, _ dir: TempDir) async throws -> (ItemID, URL) {
        let (outcomes, _) = try await store.addItems([
            NewItem(.data(bytes, mime: "image/png", fileName: "a.png"))
        ])
        guard case .added(let id) = outcomes.first else { throw StoreError.invalid("not added") }
        let original = try #require(try await store.originalFileURL(for: id))
        return (id, original)
    }

    func incoming(_ dir: TempDir) throws -> URL {
        let url = dir.url.appending(path: "incoming.png")
        try bytes.write(to: url)
        return url
    }

    func leftovers(_ folder: URL) throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: folder.path)
            .filter { $0.hasPrefix(PartialFiles.prefix) }
    }

    @Test(arguments: ["file", "data"])
    func aLostOriginalIsPutBack(by input: String) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        let folder = original.deletingLastPathComponent()
        // The whole month folder is gone, as after a person cleaned up by hand.
        try FileManager.default.removeItem(at: folder)
        let source = try incoming(dir)
        let item =
            input == "file"
            ? NewItem(.file(source)) : NewItem(.data(bytes, mime: "image/png", fileName: "b.png"))
        let (outcomes, _) = try await store.addItems([item])
        #expect(
            outcomes == [.duplicate(id, trashed: false, hidden: false, putBack: .restored)])
        #expect(try Data(contentsOf: original) == bytes)
        #expect(try leftovers(folder).isEmpty)
        // The incoming file is copied, never moved.
        #expect(try Data(contentsOf: source) == bytes)
    }

    @Test func addItemFromFilePutsItBackToo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        try FileManager.default.removeItem(at: original)
        #expect(try await store.addItem(fromFile: try incoming(dir)) == .duplicate(id))
        #expect(try Data(contentsOf: original) == bytes)
    }

    @Test func aPresentOriginalIsLeftUntouched() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        let past = Date(timeIntervalSince1970: 1_000_000)
        try FileManager.default.setAttributes(
            [.modificationDate: past], ofItemAtPath: original.path)
        let (outcomes, _) = try await store.addItems([NewItem(.file(try incoming(dir)))])
        #expect(outcomes == [.duplicate(id, trashed: false, hidden: false)])
        #expect(try Data(contentsOf: original) == bytes)
        let modified =
            try FileManager.default.attributesOfItem(atPath: original.path)[
                .modificationDate] as? Date
        #expect(modified == past)
    }

    @Test func linksPostsAndNotesAreNeverPutBack() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let inputs = [
            NewItem(.url("https://example.com/a")), NewItem(.note("a note")),
            NewItem(.url("https://example.com/post/1")),
        ]
        let (first, _) = try await store.addItems(inputs)
        let (second, _) = try await store.addItems(inputs)
        for (a, b) in zip(first, second) {
            guard case .added(let id) = a else {
                Issue.record("not added")
                continue
            }
            #expect(b == .duplicate(id, trashed: false, hidden: false))
        }
        // Even a row given a path where no file is: the kind rules it out.
        guard case .added(let note) = first[1] else { return }
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = 'originals/2000/01/x.txt' WHERE id = ?",
                arguments: [note.rawValue])
        }
        let digest = LibraryStore.sha256(bytes)
        #expect(await store.putBack(note, digest: digest, from: .data(bytes)) == nil)
    }

    @Test func aFailedCopyChangesNothing() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        let folder = original.deletingLastPathComponent()
        try FileManager.default.removeItem(at: original)
        let row = { @Sendable () async throws -> [String: DatabaseValue] in
            try await store.pool.read { db in
                let row = try Row.fetchOne(
                    db, sql: "SELECT * FROM items WHERE id = ?", arguments: [id.rawValue])
                return Dictionary(uniqueKeysWithValues: (row ?? Row()).map { ($0, $1) })
            }
        }
        let before = try await row()
        #expect(chmod(folder.path, 0o555) == 0)
        defer { chmod(folder.path, 0o755) }
        let (outcomes, _) = try await store.addItems([NewItem(.file(try incoming(dir)))])
        guard case .duplicate(id, false, false, .failed(let line)?) = outcomes.first else {
            Issue.record("not a failed put-back: \(outcomes)")
            return
        }
        #expect(line.contains(id.rawValue) && !line.contains("/"))
        #expect(chmod(folder.path, 0o755) == 0)
        #expect(!FileManager.default.fileExists(atPath: original.path))
        #expect(try leftovers(folder).isEmpty)
        #expect(try await row() == before)
    }

    @Test func trashedAndHiddenSavesArePutBackAndStayPut() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        _ = try await store.setItemState(.trashed, true, ids: [id])
        _ = try await store.setItemState(.hidden, true, ids: [id])
        try FileManager.default.removeItem(at: original)
        let (outcomes, _) = try await store.addItems([NewItem(.file(try incoming(dir)))])
        #expect(outcomes == [.duplicate(id, trashed: true, hidden: true, putBack: .restored)])
        #expect(try Data(contentsOf: original) == bytes)
    }

    @Test func aFileThatAppearsIsNotReplaced() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        // A link or any entry at the path counts as present: nothing is written through it.
        try FileManager.default.removeItem(at: original)
        try FileManager.default.createSymbolicLink(
            at: original, withDestinationURL: dir.url.appending(path: "nowhere"))
        let digest = LibraryStore.sha256(bytes)
        #expect(await store.putBack(id, digest: digest, from: .data(bytes)) == nil)
        #expect(!FileManager.default.fileExists(atPath: dir.url.appending(path: "nowhere").path))
    }
}
