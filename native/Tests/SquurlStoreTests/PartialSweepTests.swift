import Foundation
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A crash mid-add can leave the add's temporary copy in `originals/YYYY/MM/`. Opening the
/// library removes those, and nothing else.
@Suite struct PartialSweepTests {
    private let files = FileManager.default

    private func month(_ dir: TempDir) throws -> URL {
        let folder = dir.libraryURL.appending(
            path: "originals/2026/11", directoryHint: .isDirectory)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private func plant(_ folder: URL, _ name: String) throws -> URL {
        let url = folder.appending(path: name)
        try Data("bytes".utf8).write(to: url)
        return url
    }

    @Test func aLeftoverPartialIsRemovedOnOpenAndTheRestIsKept() async throws {
        let dir = try TempDir()
        let png = try dir.png("keep.png")
        let store = try makeStore(dir)
        let id = try await store.addItem(fromFile: png).itemID
        try await store.close()

        let folder = try month(dir)
        let leftover = try plant(folder, ".partial-\(UUID().uuidString)")
        // Close to the store's name but not it: a lower-case UUID, a suffix, no UUID at all.
        let lookalikes = try [
            ".partial-\(UUID().uuidString.lowercased())", ".partial-\(UUID().uuidString).jpg",
            ".partial-", "partial-\(UUID().uuidString)",
        ].map { try plant(folder, $0) }
        // Outside `originals/YYYY/MM/`: in `originals/` itself and in `derived/`.
        let shallow = try plant(
            dir.libraryURL.appending(path: "originals"), ".partial-\(UUID().uuidString)")
        let derived = try plant(
            dir.libraryURL.appending(path: "derived"), ".partial-\(UUID().uuidString)")

        let reopened = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(!files.fileExists(atPath: leftover.path))
        for url in lookalikes + [shallow, derived] {
            #expect(files.fileExists(atPath: url.path), "\(url.lastPathComponent) was removed")
        }
        let original = try #require(try await reopened.ingestTarget(id)?.originalURL)
        #expect(files.fileExists(atPath: original.path))
        try await reopened.close()
    }

    /// A temporary an add in this process is still writing is not touched.
    @Test func aLivePartialIsKept() throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        defer { try? store.close() }
        let folder = try month(dir)
        let name = PartialFiles.begin()
        defer { PartialFiles.finished(name) }
        let live = try plant(folder, name)
        let dead = try plant(folder, ".partial-\(UUID().uuidString)")

        let removed = PartialFiles.sweep(originals: store.package.originalsURL)
        #expect(removed == ["2026/11/\(dead.lastPathComponent)"])
        #expect(files.fileExists(atPath: live.path))
    }

    /// Symbolic links are never followed: not a partial-named link (its target stays), not a
    /// linked month or year folder (the partial inside stays), not a linked `originals/`.
    @Test func symbolicLinksAreNeverFollowed() throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        defer { try? store.close() }
        let outside = dir.url.appending(path: "outside", directoryHint: .isDirectory)
        try files.createDirectory(at: outside, withIntermediateDirectories: true)
        let target = try plant(outside, ".partial-\(UUID().uuidString)")

        let folder = try month(dir)
        let link = folder.appending(path: ".partial-\(UUID().uuidString)")
        try files.createSymbolicLink(at: link, withDestinationURL: target)
        let year = dir.libraryURL.appending(path: "originals/2026")
        try files.createSymbolicLink(at: year.appending(path: "12"), withDestinationURL: outside)
        try files.createSymbolicLink(
            at: dir.libraryURL.appending(path: "originals/2027"), withDestinationURL: outside)

        #expect(PartialFiles.sweep(originals: store.package.originalsURL).isEmpty)
        #expect(files.fileExists(atPath: target.path))
        #expect((try? files.destinationOfSymbolicLink(atPath: link.path)) != nil)

        // `originals/` itself a link: nothing is swept through it.
        let linked = dir.url.appending(path: "linked-originals")
        try files.createSymbolicLink(at: linked, withDestinationURL: folder)
        let inMonth = try plant(folder, ".partial-\(UUID().uuidString)")
        #expect(PartialFiles.sweep(originals: linked).isEmpty)
        #expect(files.fileExists(atPath: inMonth.path))
    }
}
