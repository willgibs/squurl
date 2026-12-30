import Darwin
import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A library that is open, and what lies at its path meanwhile.
@Suite struct LibraryPlaceTests {
    /// Moves the library away and puts a copy in its place, as another mounting of its disk does:
    /// the same names, other files.
    private func replaced(_ dir: TempDir) throws -> URL {
        let aside = dir.url.appending(path: "Aside.squurllibrary")
        try FileManager.default.moveItem(at: dir.libraryURL, to: aside)
        try FileManager.default.copyItem(at: aside, to: dir.libraryURL)
        return aside
    }

    /// Its disk was pulled and is back. The copy was never closed, and is checked as it opens.
    @Test func closingSaysNothingOfWhatLiesThereNow() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try replaced(dir)
        try await store.close()
        #expect(
            !FileManager.default.fileExists(
                atPath: dir.libraryURL.appending(path: "squurl.closed").path))
        let again = try LibraryStore.open(at: dir.libraryURL)
        #expect(again.ranIntegrityCheck)
        try await again.close()
        #expect(
            FileManager.default.fileExists(
                atPath: dir.libraryURL.appending(path: "squurl.closed").path))
    }

    @Test func itKnowsWhetherItIsInItsPlace() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        #expect(store.isInPlace)
        let aside = dir.url.appending(path: "Aside.squurllibrary")
        try FileManager.default.moveItem(at: dir.libraryURL, to: aside)
        #expect(!store.isInPlace)
        try FileManager.default.moveItem(at: aside, to: dir.libraryURL)
        #expect(store.isInPlace)
        _ = try replaced(dir)
        #expect(!store.isInPlace)
        try await store.close()
    }

    /// The folders in a library are made as they are needed, and the library's own never.
    @Test func noFolderIsMadeWhereItWas() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let folder = store.package.originalsURL.appending(path: "2026/12")
        try store.package.makeFolder(folder)
        #expect(FileManager.default.fileExists(atPath: folder.path))
        try FileManager.default.moveItem(
            at: dir.libraryURL, to: dir.url.appending(path: "Aside.squurllibrary"))
        #expect(throws: CocoaError.self) { try store.package.makeFolder(folder) }
        #expect(throws: (any Error).self) { try store.snapshot() }
        #expect(!FileManager.default.fileExists(atPath: dir.libraryURL.path))
        try await store.close()
    }

    @Test func whatIsALibrary() async throws {
        let dir = try TempDir()
        #expect(!LibraryStore.isLibrary(at: dir.libraryURL))
        try FileManager.default.createDirectory(
            at: dir.libraryURL.appending(path: "originals"), withIntermediateDirectories: true)
        #expect(!LibraryStore.isLibrary(at: dir.libraryURL))
        try FileManager.default.removeItem(at: dir.libraryURL)
        let store = try makeStore(dir)
        #expect(LibraryStore.isLibrary(at: dir.libraryURL))
        try await store.close()
        try FileManager.default.removeItem(at: store.package.manifestURL)
        #expect(LibraryStore.isLibrary(at: dir.libraryURL), "its database is there")
    }

    /// The Mac's own system disk can only be read, whoever asks: its top stands in for a library on such
    /// a disk.
    @Test func aDiskThatCanOnlyBeReadIsSaid() {
        let system = LibraryPackage(root: URL(filePath: "/", directoryHint: .isDirectory))
        #expect(throws: StoreError.diskReadOnly) { _ = try LibraryLock.acquire(system) }
    }

    /// Another person's library, say, which can be read and not written.
    @Test func aLockNobodyMayWriteIsNoRiddle() async throws {
        let dir = try TempDir()
        try await makeStore(dir).close()
        let package = LibraryPackage(root: dir.libraryURL)
        #expect(chmod(package.lockURL.path, 0o444) == 0)
        let refused = #expect(throws: CocoaError.self) { _ = try LibraryLock.acquire(package) }
        #expect(refused?.code == .fileWriteNoPermission)
    }

    /// Asked of a library once it is closed: with the log that macOS leaves beside its database, which
    /// still holds what was written last, and with the database alone, as another Mac can leave it.
    @Test func whetherAnythingIsInAClosedOne() async throws {
        let dir = try TempDir()
        func isEmpty() throws -> Bool {
            let first = LibraryStore.isEmpty(closedLibraryAt: dir.libraryURL)
            let database = dir.libraryURL.appending(path: "squurl.db")
            guard FileManager.default.fileExists(atPath: database.path) else { return first }
            DatabaseFiles.foldWAL(into: database)
            for suffix in ["-wal", "-shm"] { unlink(database.path + suffix) }
            #expect(LibraryStore.isEmpty(closedLibraryAt: dir.libraryURL) == first)
            return first
        }
        #expect(try !isEmpty(), "what cannot be read is not called empty")
        let store = try makeStore(dir)
        try await store.close()
        #expect(try isEmpty())
        let again = try LibraryStore.open(at: dir.libraryURL)
        let item = try await again.addItem(fromFile: try dir.png("a.png")).itemID
        try await again.trash([item])
        try await again.close()
        #expect(try !isEmpty(), "what is in the Trash can be put back")
    }

    /// Somebody made a search and saved nothing yet: that is something to go back to. And one from
    /// before there were any has no table for them, so it cannot be told.
    @Test func aKeptSearchIsSomething() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.keepSearch(named: "Lamps", words: "lamp", conditions: [])
        try await store.close()
        #expect(!LibraryStore.isEmpty(closedLibraryAt: dir.libraryURL))

        let older = try TempDir()
        try await makeStore(older).close()
        #expect(LibraryStore.isEmpty(closedLibraryAt: older.libraryURL))
        let queue = try DatabaseQueue(path: older.libraryURL.appending(path: "squurl.db").path)
        try await queue.write { try $0.execute(sql: "DROP TABLE searches") }
        try queue.close()
        #expect(!LibraryStore.isEmpty(closedLibraryAt: older.libraryURL))
    }
}
