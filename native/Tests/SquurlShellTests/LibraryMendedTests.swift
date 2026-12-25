import Foundation
import GRDB
import Testing

@testable import SquurlShell
@testable import SquurlStore

/// A library that was mended as it opened says so once, and shows its database as it was. Temporary
/// folders only; Finder is a recording stand-in.
@MainActor @Suite(.serialized) struct LibraryMendedTests {
    /// A library in which `change` was made by hand, as if Squurl had ended in the middle.
    static func library(in root: URL, _ change: String) async throws -> AppLibrary {
        let url = try await LibraryFailureTests.made(in: root)
        let package = LibraryPackage(root: url)
        let queue = try DatabaseQueue(
            path: package.databaseURL.path, configuration: .searchWords)
        try await queue.write { db in try db.execute(sql: change) }
        try queue.close()
        try FileManager.default.removeItem(at: package.cleanCloseURL)
        return .test(at: url)
    }

    static func scratch() throws -> URL {
        let root = FileManager.default.temporaryDirectory.appending(
            path: "squurl-mended-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        return root
    }

    static let shelf = "INSERT INTO collections (id, name, position, created_at, updated_at, rev)"

    @Test func whatWasLeftOutIsToldOnceAndCanBeSeen() async throws {
        let root = try Self.scratch()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await Self.library(
            in: root, Self.shelf + " VALUES ('col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', x'FF', 1, 0, 0, 1)")
        let effects = FakeHostEffects()
        let commands = LibraryMendedCommands(library: library, effects: effects)
        let host = try await library.library()
        #expect(await commands.mended() == #"{"leftOut":true}"#)
        let kept = try await host.store.keptBeforeMending()
        #expect(kept.deletingLastPathComponent().lastPathComponent == "snapshots")
        #expect(try await commands.told(#"{"show":true}"#) == #"{"told":true}"#)
        #expect(effects.revealed == [kept])
        #expect(await commands.mended() == #"{"leftOut":false}"#)
        await host.close()
    }

    /// A value that was read as what it should be is nothing a person could miss.
    @Test func whatWasReadAfterAllIsNotTold() async throws {
        let root = try Self.scratch()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await Self.library(
            in: root,
            Self.shelf
                + " VALUES ('col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', CAST('Lamps' AS BLOB), 1, 0, 0, 1)")
        let commands = LibraryMendedCommands(library: library, effects: FakeHostEffects())
        let host = try await library.library()
        #expect(await commands.mended() == #"{"leftOut":false}"#)
        await host.close()
    }

    /// The library itself says which copy it was, and can name anything.
    @Test func onlyACopyOfTheLibraryIsShown() async throws {
        let root = try Self.scratch()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await Self.library(in: root, "SELECT 1")
        let host = try await library.library()
        for name in ["../../elsewhere", "/etc/hosts", "", "gone.db"] {
            try await host.store.pool.write { db in
                var mended = LibraryStore.Mended()
                mended.reset = 1
                mended.kept = name
                try LibraryStore.note(mended, db)
            }
            let effects = FakeHostEffects()
            let commands = LibraryMendedCommands(library: library, effects: effects)
            _ = try await commands.told(#"{"show":true}"#)
            #expect(effects.revealed.map(\.lastPathComponent) == ["snapshots"], "\(name)")
        }
        await host.close()
    }

    @Test func aLibraryThatDidNotOpenHasNothingToTell() async throws {
        let library = AppLibrary.failing(CancellationError())
        let effects = FakeHostEffects()
        let commands = LibraryMendedCommands(library: library, effects: effects)
        #expect(await commands.mended() == #"{"leftOut":false}"#)
        await #expect(throws: BridgeError.self) { try await commands.told(#"{"show":true}"#) }
        #expect(effects.revealed.isEmpty)
    }
}
