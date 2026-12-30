import Foundation
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// The last look before a person's own file is moved to the Mac's Trash: anything but the same
/// bytes, on the disk, out of Squurl's Trash, is a no.
@Suite struct SafelyHoldsTests {
    let bytes = Data("the only copy".utf8)

    private func saved(_ dir: TempDir) async throws -> (LibraryStore, ItemID, URL, String) {
        let store = try makeStore(dir)
        let source = dir.url.appending(path: "theirs.png")
        try bytes.write(to: source)
        guard case .added(let id) = try await store.addItem(fromFile: source) else {
            throw StoreError.invalid("no add")
        }
        return (store, id, try #require(try await store.originalFileURL(for: id)), source.path)
    }

    @Test func theSameBytesOnTheDiskAreHeld() async throws {
        let dir = try TempDir()
        let (store, id, _, theirs) = try await saved(dir)
        #expect(await store.safelyHolds(id, fileAt: theirs))
        // Hidden is still in the library.
        _ = try await store.setItemState(.hidden, true, ids: [id])
        #expect(await store.safelyHolds(id, fileAt: theirs))
        #expect(await store.safelyHolds(.generate(), fileAt: theirs) == false)
    }

    @Test func anItemInTheTrashIsNot() async throws {
        let dir = try TempDir()
        let (store, id, _, theirs) = try await saved(dir)
        try await store.trash([id])
        #expect(await store.safelyHolds(id, fileAt: theirs) == false)
        try await store.restore([id])
        #expect(await store.safelyHolds(id, fileAt: theirs))
    }

    @Test func anOriginalGoneReplacedOrLinkedIsNot() async throws {
        let dir = try TempDir()
        let (store, id, original, theirs) = try await saved(dir)
        let files = FileManager.default
        try Data("another copy!".utf8).write(to: original)
        #expect(await store.safelyHolds(id, fileAt: theirs) == false, "the same length")
        try files.removeItem(at: original)
        #expect(await store.safelyHolds(id, fileAt: theirs) == false)
        // A link to the very file that would go.
        try files.createSymbolicLink(atPath: original.path, withDestinationPath: theirs)
        #expect(await store.safelyHolds(id, fileAt: theirs) == false)
        try files.removeItem(at: original)
        try bytes.write(to: original)
        #expect(await store.safelyHolds(id, fileAt: theirs))
    }

    @Test func theOriginalItselfIsNotACopyOfItself() async throws {
        let dir = try TempDir()
        let (store, id, original, _) = try await saved(dir)
        #expect(await store.safelyHolds(id, fileAt: original.path) == false)
        // Nor by any other way to it: a second hard link does not make either name a copy, and a
        // folder that is a link leads to the library's own.
        let link = dir.url.appending(path: "link.png")
        try FileManager.default.linkItem(at: original, to: link)
        #expect(await store.safelyHolds(id, fileAt: original.path) == false)
        #expect(await store.safelyHolds(id, fileAt: link.path) == false)
        let folder = dir.url.appending(path: "folder")
        try FileManager.default.createSymbolicLink(
            at: folder, withDestinationURL: original.deletingLastPathComponent())
        let through = folder.path + "/" + original.lastPathComponent
        #expect(await store.safelyHolds(id, fileAt: through) == false)
    }
}
