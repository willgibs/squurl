import Foundation
import SquurlIPC
import SquurlModels
import SquurlService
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
            library: .test(at: folder.library))
        #expect(await copies.openFailedDamaged())
        #expect(LibraryStore.snapshotPassesCheck(daily))
        let offered = await copies.offered()
        #expect(offered.map(\.url.lastPathComponent) == [daily.url.lastPathComponent])
        // Nothing was written beside the copies by the check.
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.snapshots.path)
        #expect(!names.contains { $0.hasSuffix("-shm") })

        #expect(try await copies.open(date: daily.date), "Squurl starts again with it")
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
            library: .test(at: folder.library))
        #expect(await locked.offered().isEmpty)
        await host.close()
        // A newer format.
        let manifest = folder.library.appending(path: "library.json")
        var json = try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
        json["formatVersion"] = 99
        try JSONSerialization.data(withJSONObject: json).write(to: manifest)
        let newer = LibraryCopies(
            library: .test(at: folder.library))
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
            library: .test(at: folder.library))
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

    /// The person's library was moved by hand and is damaged. They choose it where it is now, while
    /// Squurl says it is missing: its copy is offered as if it had been found there, and opens at once.
    @MainActor @Test func oneOfTheirsThatTheyChoseIsOfferedItsCopy() async throws {
        let folder = try Folder()
        let (daily, _) = try await Self.damaged(folder)
        let support = folder.url.appending(path: "support", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        let notes = LibraryPlaceFile(support: support.path(percentEncoded: false))
        let id = try #require(LibraryStore.id(ofLibraryAt: folder.library))
        let was = LibraryRecord(
            id: id, path: folder.url.appending(path: "Was.squurllibrary").path, disk: nil)
        try notes.save(.library(was, earlier: []))
        let library = AppLibrary.ofApp(
            usual: URL(filePath: was.path, directoryHint: .isDirectory), support: support,
            volumes: OneDisk())
        await library.settled()
        #expect(await library.get().place.state == .notThere)

        var relaunched = 0
        let commands = LibraryCopyCommands(copies: LibraryCopies(library: library)) {
            relaunched += 1
        }
        let chosen = #"{"chosen":true}"#
        #expect(try await commands.list(chosen) == #"{"copies":[]}"#)
        await #expect(throws: ServiceError.self) {
            _ = try await library.open(.init(path: folder.library.path(percentEncoded: false)))
        }
        // The page stays, and what is noted too: nothing was opened.
        #expect(await library.get().place.state == .notThere)
        #expect(notes.load() == .library(was, earlier: []))
        let date = LibraryCopyCommands.iso(daily.date)
        #expect(try await commands.list(chosen).contains(date))
        #expect(try await commands.list("{}") == #"{"copies":[]}"#, "the app's own is missing")
        let answer = try await commands.open(#"{"date":"\#(date)","chosen":true}"#)
        #expect(answer == #"{"opened":true}"#)
        #expect(library.now?.store.manifest.id == id)
        #expect(relaunched == 0)
        guard case .library(let now, let earlier) = notes.load() else {
            Issue.record("not noted: \(notes.load())")
            return
        }
        #expect(now.id == id && now.path.hasSuffix("/T.squurllibrary") && earlier.isEmpty)
        #expect(try await commands.list(chosen) == #"{"copies":[]}"#)
        await library.close()
    }

    /// The library of the app is damaged, and so is a copy of it made in Finder, which the person tries:
    /// the two have the same id and copies of the same dates. Each page gets the copies of the one it
    /// tells of, and only that one is changed.
    @MainActor @Test func ofTwoThatAreDamagedEachHasItsOwn() async throws {
        let folder = try Folder()
        let (daily, _) = try await Self.damaged(folder)
        let other = folder.url.appending(path: "Other.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.copyItem(at: folder.library, to: other)
        let support = folder.url.appending(path: "support", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        let id = try #require(LibraryStore.id(ofLibraryAt: folder.library))
        try LibraryPlaceFile(support: support.path(percentEncoded: false)).save(
            .library(
                LibraryRecord(id: id, path: folder.library.path, disk: nil), earlier: []))
        let library = AppLibrary.ofApp(
            usual: folder.library, support: support, volumes: OneDisk())
        let copies = LibraryCopies(library: library)
        /// Whether the newest copy that is offered lies in this library.
        func isOf(_ url: URL, chosen: Bool = false) async -> Bool {
            let copy = await copies.offered(chosen: chosen).first?.url.resolvingSymlinksInPath()
            return copy?.path.hasPrefix(url.resolvingSymlinksInPath().path + "/") == true
        }
        #expect(await isOf(folder.library))
        #expect(await copies.offered(chosen: true).isEmpty)
        await #expect(throws: ServiceError.self) {
            _ = try await library.open(.init(path: other.path(percentEncoded: false)))
        }
        #expect(await isOf(other, chosen: true))
        #expect(await isOf(folder.library))

        let theirs = other.appending(path: "squurl.db")
        let damaged = try Data(contentsOf: theirs)
        #expect(try await copies.open(date: daily.date))
        #expect(try Data(contentsOf: theirs) == damaged)
        #expect(try Data(contentsOf: folder.database) != damaged)
        await library.close()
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
        let listed = try await commands.list("{}")
        let date = LibraryCopyCommands.iso(daily.date)
        let answer = try JSONSerialization.jsonObject(with: Data(listed.utf8)) as? [String: Any]
        let rows = try #require(answer?["copies"] as? [[String: String]])
        #expect(rows == [["date": date, "reason": "daily"]])
        // What the look that found the damage knew of the time since that copy goes with it.
        let taken = daily.date.timeIntervalSinceReferenceDate
        let note =
            #"{"since":[{"copy":\#(taken),"added":12,"files":9,"folder":"originals/2026/12"}]}"#
        try Data(note.utf8).write(to: folder.library.appending(path: "squurl.damaged"))
        let known = try await commands.list("{}")
        #expect(known.contains(#""added":12"#) && known.contains(#""files":9"#), "\(known)")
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
