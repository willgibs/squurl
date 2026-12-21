import Foundation
import SquurlStore
import Testing

@testable import SquurlShell

/// The app takes the daily copy once the library is open, and a damaged library offers the newest
/// copy that passes the check. Temporary folders only.
@Suite struct LibraryCopiesTests {
    final class Folder: Sendable {
        let url: URL
        init() throws {
            url = FileManager.default.temporaryDirectory
                .appending(path: "squurl-copies-\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        }
        deinit { try? FileManager.default.removeItem(at: url) }
        var library: URL { url.appending(path: "T.squurllibrary") }
        var snapshots: URL { library.appending(path: "snapshots") }
        var database: URL { library.appending(path: "squurl.db") }
    }

    /// A library made in the folder and closed, with no daily copy yet (as `create` leaves it).
    static func made(_ folder: Folder) throws {
        try LibraryStore.create(at: folder.library, name: "T").close()
    }

    /// Opens the library as the app does, and closes it once the daily copy, which the open does
    /// not wait for, is there.
    static func openedForADay(_ folder: Folder) async throws {
        let host = try await LibraryHost.open(at: folder.library)
        try await copied(folder)
        await host.close()
    }

    /// Waits for the first copy (a minute at most, for a loaded machine).
    static func copied(_ folder: Folder) async throws {
        let deadline = ContinuousClock.now + .seconds(60)
        while try LibraryStore.snapshots(libraryAt: folder.library).isEmpty {
            guard ContinuousClock.now < deadline else {
                Issue.record("no daily copy was taken")
                return
            }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    static func files(_ url: URL) throws -> [String: Data] {
        var found: [String: Data] = [:]
        let walk = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
        while let file = walk?.nextObject() as? URL {
            if let data = FileManager.default.contents(atPath: file.path) {
                found[file.lastPathComponent] = data
            }
        }
        return found
    }

    @Test func theAppTakesTheDailyCopyOnceTheLibraryIsOpen() async throws {
        let folder = try Folder()
        try Self.made(folder)
        #expect(try LibraryStore.snapshots(libraryAt: folder.library).isEmpty)
        try await Self.openedForADay(folder)
        let reasons = try LibraryStore.snapshots(libraryAt: folder.library).map(\.reason)
        #expect(reasons == [.daily])
    }

    @Test func aDamagedLibraryOffersTheNewestGoodCopyAndOpensIt() async throws {
        let folder = try Folder()
        try Self.made(folder)
        try await Self.openedForADay(folder)
        let daily = try #require(try LibraryStore.snapshots(libraryAt: folder.library).first)
        // Newer than the daily copy: a raw copy that carries its WAL, and one that is garbage.
        let garbage = Data(repeating: 0x5A, count: 8_192)
        let raw = folder.snapshots.appending(path: "squurl-29990101-000000-prerestore.db")
        try FileManager.default.copyItem(at: daily.url, to: raw)
        try garbage.write(to: URL(filePath: raw.path + "-wal"))
        try garbage.write(to: folder.snapshots.appending(path: "squurl-29990102-000000-manual.db"))
        // A file in originals/ that a restore must not touch.
        let originals = folder.library.appending(path: "originals")
        try FileManager.default.createDirectory(at: originals, withIntermediateDirectories: true)
        try Data("kept".utf8).write(to: originals.appending(path: "left.png"))
        let before = try Self.files(originals)
        // Damaged whole: a WAL left beside it would still hold every page.
        try garbage.write(to: folder.database)
        for suffix in ["-wal", "-shm"] {
            try? FileManager.default.removeItem(at: URL(filePath: folder.database.path + suffix))
        }
        do {
            try await LibraryStore.open(at: folder.library).close()
            Issue.record("a garbage database opened")
        } catch StoreError.integrityCheckFailed {
        } catch { Issue.record("the open failed with \(error)") }

        let copies = LibraryCopies(
            url: folder.library, library: Task { try await LibraryHost.open(at: folder.library) })
        #expect(await copies.openFailedDamaged())
        #expect(LibraryStore.snapshotPassesCheck(daily))
        let offered = await copies.offered()
        #expect(offered.map(\.url.lastPathComponent) == [daily.url.lastPathComponent])
        // Nothing was written beside the copies by the check.
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.snapshots.path)
        #expect(!names.contains { $0.hasSuffix("-shm") })

        try await copies.open(date: daily.date)
        let after = try LibraryStore.snapshots(libraryAt: folder.library)
        let kept = try #require(
            after.first {
                $0.reason == .prerestore && $0.url.lastPathComponent != raw.lastPathComponent
            })
        #expect(try Data(contentsOf: kept.url) == garbage)  // the damaged state, kept
        #expect(try Self.files(originals) == before)
        let again = try await LibraryHost.open(at: folder.library)
        await again.close()
    }

    @Test func aCopyIsNotOfferedForAnyOtherFailure() async throws {
        let folder = try Folder()
        try Self.made(folder)
        let host = try await LibraryHost.open(at: folder.library)
        try await Self.copied(folder)
        // Locked: the library is open elsewhere.
        let locked = LibraryCopies(
            url: folder.library, library: Task { try await LibraryHost.open(at: folder.library) })
        #expect(await locked.offered().isEmpty)
        await host.close()
        // A newer format.
        let manifest = folder.library.appending(path: "library.json")
        var json = try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
        json["formatVersion"] = 99
        try JSONSerialization.data(withJSONObject: json).write(to: manifest)
        let newer = LibraryCopies(
            url: folder.library, library: Task { try await LibraryHost.open(at: folder.library) })
        #expect(await newer.offered().isEmpty)
        #expect(try LibraryStore.snapshots(libraryAt: folder.library).count == 1)
    }

    /// A damaged library (garbage over `squurl.db`, no WAL) whose one daily copy is good.
    static func damaged(_ folder: Folder) async throws -> (Snapshot, LibraryCopies) {
        try Self.made(folder)
        try await Self.openedForADay(folder)
        let daily = try #require(try LibraryStore.snapshots(libraryAt: folder.library).first)
        try Data(repeating: 0x5A, count: 8_192).write(to: folder.database)
        for suffix in ["-wal", "-shm"] {
            try? FileManager.default.removeItem(at: URL(filePath: folder.database.path + suffix))
        }
        let copies = LibraryCopies(
            url: folder.library, library: Task { try await LibraryHost.open(at: folder.library) })
        return (daily, copies)
    }

    @Test func onlyGoodCopiesInTheFolderAreOffered() async throws {
        let folder = try Folder()
        let (daily, copies) = try await Self.damaged(folder)
        let files = FileManager.default
        // Newer than the good copy, and none of them a copy to offer: an empty file, a link to a
        // good database outside the library, a folder, and names that do not parse.
        try Data().write(to: folder.snapshots.appending(path: "squurl-29990101-000000-daily.db"))
        let outside = folder.url.appending(path: "outside.db")
        try files.copyItem(at: daily.url, to: outside)
        try files.createSymbolicLink(
            at: folder.snapshots.appending(path: "squurl-29990102-000000-manual.db"),
            withDestinationURL: outside)
        try files.createDirectory(
            at: folder.snapshots.appending(path: "squurl-29990103-000000-daily.db"),
            withIntermediateDirectories: true)
        for name in [
            "squurl-2999-daily.db", "squurl-29990104-000000-weekly.db",
            "x-29990104-000000-daily.db",
            "squurl-29990104-000000-daily.db.bak", "squurl-29991399-000000-daily.db",
        ] {
            try files.copyItem(at: daily.url, to: folder.snapshots.appending(path: name))
        }
        let offered = await copies.offered()
        #expect(offered.map(\.url.lastPathComponent) == [daily.url.lastPathComponent])
    }

    @MainActor @Test func theCommandOpensOnlyAnOfferedCopyAndOnce() async throws {
        let folder = try Folder()
        let (daily, copies) = try await Self.damaged(folder)
        var relaunched = 0
        let commands = LibraryCopyCommands(copies: copies) { relaunched += 1 }
        let damaged = try Data(contentsOf: folder.database)
        for date in ["../squurl.db", "", "yesterday", "2999-01-01T00:00:00Z"] {
            await #expect(throws: (any Error).self) {
                try await commands.open(#"{"date":"\#(date)"}"#)
            }
        }
        #expect(try Data(contentsOf: folder.database) == damaged)
        #expect(try LibraryStore.snapshots(libraryAt: folder.library).count == 1)
        let listed = try await commands.list()
        let date = LibraryCopyCommands.iso(daily.date)
        let answer = try JSONSerialization.jsonObject(with: Data(listed.utf8)) as? [String: Any]
        let rows = try #require(answer?["copies"] as? [[String: String]])
        #expect(rows == [["date": date, "reason": "daily"]])
        // Checked again before use: a copy damaged after it was offered is not put in place.
        let good = try Data(contentsOf: daily.url)
        try Data(repeating: 0xA5, count: 8_192).write(to: daily.url)
        await #expect(throws: (any Error).self) {
            try await commands.open(#"{"date":"\#(date)"}"#)
        }
        #expect(try Data(contentsOf: folder.database) == damaged)
        #expect(try LibraryStore.snapshots(libraryAt: folder.library).count == 1)
        try good.write(to: daily.url)
        // Two at once: one opens, the other is refused.
        async let first = try? commands.open(#"{"date":"\#(date)"}"#)
        async let second = try? commands.open(#"{"date":"\#(date)"}"#)
        let answers = await [first, second].compactMap { $0 }
        #expect(answers == [#"{"opened":true}"#])
        await Task.yield()
        try await Task.sleep(for: .milliseconds(100))
        #expect(relaunched == 1)
        #expect(try Data(contentsOf: folder.database) != damaged)
    }
}
