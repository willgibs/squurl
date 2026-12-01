import Foundation
import GRDB
import SquurlModels
import Synchronization
import Testing

@testable import SquurlStore

/// Deleting forever removes only an item's own original and derived folder, checked when the
/// files are removed, for every path in `pending_removals`.
@Suite struct TrashOwnFilesTests {
    private let files = FileManager.default

    private func picture(_ store: LibraryStore, _ dir: TempDir, seed: UInt8) async throws -> ItemID
    {
        guard
            case .added(let id) = try await store.addItem(
                fromFile: try dir.png("p\(seed).png", seed: seed))
        else { throw StoreError.invalid("no add") }
        return id
    }

    private func queue(_ store: LibraryStore, _ path: String) async throws {
        try await store.pool.write { db in
            try db.execute(
                sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, 0)",
                arguments: [path])
        }
    }

    private func waiting(_ store: LibraryStore) async throws -> Int {
        try await store.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") ?? 0
        }
    }

    private func derivedFolder(_ store: LibraryStore, _ id: ItemID) throws -> URL {
        let folder = store.package.root.appending(path: LibraryStore.derivedFolder(of: id.rawValue))
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appending(path: "thumb256.heic"))
        return folder
    }

    private func retry(_ store: LibraryStore) -> (Int, [String]) {
        let lines = Mutex<[String]>([])
        let left = store.retryPendingRemovals { line in lines.withLock { $0.append(line) } }
        return (left, lines.withLock { $0 })
    }

    @Test func pathsThatAreNotAnItemsOwnFilesAreLeftAndForgotten() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let living = try await picture(store, dir, seed: 1)
        let livingOriginal = try #require(try await store.originalFileURL(for: living))
        let livingDerived = try derivedFolder(store, living)
        let root = store.package.root
        let month = livingOriginal.deletingLastPathComponent()
        let monthRelative = "originals/" + month.pathComponents.suffix(2).joined(separator: "/")
        let livingRelative = monthRelative + "/" + livingOriginal.lastPathComponent
        let named = [
            "squurl.db", "library.json", "originals", monthRelative, "derived", "snapshots",
            livingRelative, LibraryStore.derivedFolder(of: living.rawValue),
            "originals/2026/01/notes.txt", "derived/zz/loose",
        ]
        try files.createDirectory(
            at: root.appending(path: "snapshots"), withIntermediateDirectories: true)
        try files.createDirectory(
            at: root.appending(path: "originals/2026/01"), withIntermediateDirectories: true)
        try Data("x".utf8).write(to: root.appending(path: "originals/2026/01/notes.txt"))
        for path in named { try await queue(store, path) }
        let (left, lines) = retry(store)
        #expect(left == 0)
        #expect(try await waiting(store) == 0)
        for path in ["squurl.db", "library.json", "originals", "derived", "snapshots"] {
            #expect(files.fileExists(atPath: root.appending(path: path).path), "\(path)")
        }
        #expect(files.fileExists(atPath: month.path))
        #expect(files.fileExists(atPath: livingOriginal.path))
        #expect(files.fileExists(atPath: livingDerived.appending(path: "thumb256.heic").path))
        #expect(files.fileExists(atPath: root.appending(path: "originals/2026/01/notes.txt").path))
        #expect(lines == ["Left \(named.count) queued paths in place: not an item's own files."])
        #expect(try await store.originalFileURL(for: living) != nil)
    }

    @Test func aFolderWhereAnOriginalShouldBeIsNeverRemoved() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = ItemID.generate()
        let relative = "originals/2026/05/gone--\(id.rawValue).png"
        let folder = store.package.root.appending(path: relative)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appending(path: "inside.txt"))
        try await queue(store, relative)
        let (left, lines) = retry(store)
        #expect(left == 0)
        #expect(files.fileExists(atPath: folder.appending(path: "inside.txt").path))
        #expect(lines.count == 1)
    }

    @Test func aLivingItemKeepsItsFilesWhateverIsQueued() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        let derived = try derivedFolder(store, id)
        let relative = "originals/" + original.pathComponents.suffix(3).joined(separator: "/")
        try await queue(store, relative)
        try await queue(store, LibraryStore.derivedFolder(of: id.rawValue))
        #expect(retry(store).0 == 0)
        #expect(files.fileExists(atPath: original.path))
        #expect(files.fileExists(atPath: derived.appending(path: "thumb256.heic").path))
    }

    @Test func aRowThatNamesAnotherPathProtectsThatPath() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let other = ItemID.generate()
        let original = try #require(try await store.originalFileURL(for: id))
        // A path in the shape of another item's file that the living item's row names.
        let odd = "originals/2026/05/odd--\(other.rawValue).png"
        let url = store.package.root.appending(path: odd)
        try files.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("x".utf8).write(to: url)
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = ? WHERE id = ?",
                arguments: [odd, id.rawValue])
        }
        try await queue(store, odd)
        #expect(retry(store).0 == 0)
        #expect(files.fileExists(atPath: url.path))
        _ = original
    }

    @Test func theOrdinaryCaseStillRemovesTheOriginalAndTheDerivedFolder() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let other = try await picture(store, dir, seed: 2)
        let original = try #require(try await store.originalFileURL(for: id))
        let otherOriginal = try #require(try await store.originalFileURL(for: other))
        let derived = try derivedFolder(store, id)
        try await store.trash([id])
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect(!files.fileExists(atPath: original.path))
        #expect(!files.fileExists(atPath: derived.path))
        #expect(files.fileExists(atPath: otherOriginal.path))
        #expect(try await waiting(store) == 0)
    }

    @Test func aLinkAtTheOriginalsPlaceIsRemovedAndItsTargetStays() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        let target = dir.url.appending(path: "target.png")
        try Data("keep".utf8).write(to: target)
        try files.removeItem(at: original)
        try files.createSymbolicLink(at: original, withDestinationURL: target)
        try await store.trash([id])
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect((try? files.destinationOfSymbolicLink(atPath: original.path)) == nil)
        #expect(files.fileExists(atPath: target.path))
    }

    @Test func aFileThatCannotBeRemovedWaitsAndIsNotCountedAsRefused() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        let folder = original.deletingLastPathComponent()
        try await store.trash([id])
        try files.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.path)
        defer { try? files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path) }
        #expect(try await store.deleteForever([id]).deleted == 1)
        let (left, lines) = retry(store)
        #expect(left == 1)
        #expect(lines.isEmpty)
        #expect(files.fileExists(atPath: original.path))
    }

    @Test func theShapesAreExactlyTwo() {
        let id = "itm_" + String(repeating: "0", count: 26)
        let tail = String(id.suffix(2))
        #expect(LibraryStore.ownFile("originals/2026/05/a--\(id).png") == .original(id: id))
        #expect(LibraryStore.ownFile("originals/2026/05/a--\(id)") == .original(id: id))
        #expect(LibraryStore.ownFile("originals/2026/05/a--\(id).") == nil)
        #expect(LibraryStore.ownFile("originals/2026/05/a--\(id)x.png") == nil)
        #expect(LibraryStore.ownFile("originals/26/05/a--\(id).png") == nil)
        #expect(LibraryStore.ownFile("originals/2026/05/sub/a--\(id).png") == nil)
        #expect(LibraryStore.ownFile("derived/\(tail)/\(id)") == .derived(id: id))
        #expect(LibraryStore.ownFile("derived/zz/\(id)") == nil)
        #expect(LibraryStore.ownFile("derived/\(tail)/\(id)/thumb.heic") == nil)
    }
}
