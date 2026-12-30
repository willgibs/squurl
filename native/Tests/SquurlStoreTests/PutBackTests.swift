import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// An add matched by contents puts a lost original back, safely, and answers `duplicate`; where
/// that cannot be done it fails, since the library does not hold what was added.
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
        // Even a link, a post or a note given these bytes' SHA-256 and a path where no file
        // is: the kind alone rules it out.
        let digest = LibraryStore.sha256(bytes)
        for (index, kind) in ["url", "note", "post"].enumerated() {
            guard case .added(let id) = first[index] else { continue }
            let path = "originals/2000/01/\(kind).png"
            try await store.pool.write { db in
                try db.execute(
                    sql: "UPDATE items SET kind = ?, original_path = ?, sha256 = ? WHERE id = ?",
                    arguments: [kind, path, digest, id.rawValue])
            }
            #expect(await store.putBack(id, digest: digest, from: .data(bytes)) == nil)
            #expect(!FileManager.default.fileExists(atPath: dir.url.appending(path: path).path))
            // `sha256` is unique: one row holds it at a time.
            try await store.pool.write { db in
                try db.execute(
                    sql: "UPDATE items SET sha256 = NULL WHERE id = ?", arguments: [id.rawValue])
            }
        }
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
        let (outcomes, activity, putBacks, _, _, _) = try await store.addItemsReportingPutBacks([
            NewItem(.file(try incoming(dir)))
        ])
        #expect(outcomes == [.failed(LibraryStore.notHeld)] && activity == nil)
        guard case .failed(let line)? = putBacks.first?.result, putBacks.first?.id == id else {
            Issue.record("not a failed put-back: \(putBacks)")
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

    @Test func bytesThatDoNotMatchAreNotPutBack() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        try FileManager.default.removeItem(at: original)
        let other = Data("other bytes".utf8)
        let result = await store.putBack(
            id, digest: LibraryStore.sha256(bytes), from: .data(other))
        guard case .failed(let line)? = result else {
            Issue.record("not a failed put-back: \(String(describing: result))")
            return
        }
        #expect(line.contains(id.rawValue) && !line.contains("/"))
        #expect(!FileManager.default.fileExists(atPath: original.path))
        #expect(try leftovers(original.deletingLastPathComponent()).isEmpty)
    }

    @Test func theRenameNeverReplaces() throws {
        let dir = try TempDir()
        let source = dir.url.appending(path: "source")
        let destination = dir.url.appending(path: "destination")
        try Data("new".utf8).write(to: source)
        try Data("there".utf8).write(to: destination)
        #expect(try LibraryStore.renameExclusively(source, to: destination) == false)
        #expect(try Data(contentsOf: destination) == Data("there".utf8))
        #expect(try Data(contentsOf: source) == Data("new".utf8))
        try FileManager.default.removeItem(at: destination)
        #expect(try LibraryStore.renameExclusively(source, to: destination))
        #expect(try Data(contentsOf: destination) == Data("new".utf8))
    }

    /// A folder at the original's path, an odd incoming name, the original itself as the
    /// input: nothing is replaced and nothing is written anywhere but `original_path`.
    @Test func hostileInputsWriteNothingElse() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        let files = FileManager.default
        func everything() -> Set<String> {
            Set((files.subpaths(atPath: dir.url.path) ?? []).filter { !$0.contains("squurl.db") })
        }
        // The original itself as the input: present, so untouched.
        let (same, _) = try await store.addItems([NewItem(.file(original))])
        #expect(same == [.duplicate(id, trashed: false, hidden: false)])
        // A folder where the original was: not replaced, nothing written into it.
        try files.removeItem(at: original)
        try files.createDirectory(at: original, withIntermediateDirectories: false)
        let odd = dir.url.appending(
            path: "\u{202E}gnp.\u{7}\n" + String(repeating: "n", count: 200) + ".png")
        try bytes.write(to: odd)
        let before = everything()
        let (outcomes, _) = try await store.addItems([NewItem(.file(odd))])
        #expect(outcomes == [.failed(LibraryStore.notHeld)])
        #expect(try files.contentsOfDirectory(atPath: original.path).isEmpty)
        #expect(everything() == before)
        // The folder gone: put back at `original_path` and nowhere else.
        try files.removeItem(at: original)
        let (again, _) = try await store.addItems([NewItem(.file(odd))])
        #expect(again == [.duplicate(id, trashed: false, hidden: false, putBack: .restored)])
        #expect(try Data(contentsOf: original) == bytes)
        #expect(everything() == before)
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

    /// Rows waiting in `pending_removals`.
    func pendingRemovals(_ store: LibraryStore) async throws -> Int {
        try await store.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") ?? 0
        }
    }

    /// Delete forever commits, and its pass finds no file, between the put-back's read of the
    /// row and its rename: the file the put-back placed is removed by the put-back itself.
    @Test func aDeleteForeverInsideThePutBackLeavesNoFile() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        try await store.trash([id])
        try FileManager.default.removeItem(at: original)
        store.putBackWillRename.withLock { hook in
            hook = {
                let outcome = try? await store.deleteForever([id])
                #expect(outcome?.deleted == 1)
            }
        }
        let digest = LibraryStore.sha256(bytes)
        #expect(await store.putBack(id, digest: digest, from: .data(bytes)) == nil)
        #expect(!FileManager.default.fileExists(atPath: original.path))
        #expect(try leftovers(original.deletingLastPathComponent()).isEmpty)
        #expect(try await pendingRemovals(store) == 0)
    }

    /// The other order: the rename lands first, then delete forever's pass removes the file.
    @Test func aDeleteForeverAfterThePutBackRemovesTheFile() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, original) = try await saved(store, dir)
        try await store.trash([id])
        try FileManager.default.removeItem(at: original)
        let digest = LibraryStore.sha256(bytes)
        #expect(await store.putBack(id, digest: digest, from: .data(bytes)) == .restored)
        #expect(FileManager.default.fileExists(atPath: original.path))
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect(!FileManager.default.fileExists(atPath: original.path))
        #expect(try await pendingRemovals(store) == 0)
    }
}
