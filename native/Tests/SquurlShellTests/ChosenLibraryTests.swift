import Foundation
import GRDB
import SquurlIPC
import SquurlModels
import SquurlService
import Testing

@testable import SquurlShell
@testable import SquurlStore

/// A library that a person chooses while theirs is missing is looked through before anything is written
/// into it, unless it lies where it is noted. In their own only what could do something is refused, so
/// that nobody is locked out of it. The app's own seat and opening, temporary folders only.
@Suite struct ChosenLibraryTests {
    /// A Mac whose library is missing, and a library somewhere else on it.
    private final class Mac {
        let root: URL
        let support: URL
        let own: LibraryRecord
        var usual: URL { root.appending(path: "Mine.squurllibrary", directoryHint: .isDirectory) }
        let other: URL

        /// `isTheirs`: the other one has the id of the one that is missing, as when it was moved in
        /// Finder. One thing is in it, and one copy of it was made.
        init(isTheirs: Bool) async throws {
            root = try AppServiceTests.folder()
            support = root.appending(path: "support", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
            other = root.appending(path: "Other.squurllibrary", directoryHint: .isDirectory)
            let host = try await LibraryHost.open(at: other)
            let session = try await host.openAppSession()
            let request =
                #"{"v":1,"id":"a","command":"items.add","params":{"inputs":[{"kind":"note","text":"kept"}]}}"#
            let answer = String(
                decoding: await session.handle(Data(request.utf8)), as: UTF8.self)
            #expect(answer.contains(#""status":"ok""#), "\(answer)")
            session.close()
            _ = try host.store.snapshot(reason: .manual)
            await host.close()
            let id = isTheirs ? LibraryStore.id(ofLibraryAt: other) : LibraryID.generate()
            own = LibraryRecord(
                id: try #require(id),
                path: root.appending(path: "Mine.squurllibrary").path(percentEncoded: false),
                disk: nil)
            try note(own)
        }

        deinit { try? FileManager.default.removeItem(at: root) }

        func note(_ record: LibraryRecord) throws {
            try LibraryPlaceFile(support: support.path(percentEncoded: false)).save(
                .library(record, earlier: []))
        }

        func start() async -> AppLibrary {
            let library = AppLibrary.ofApp(usual: usual, support: support, volumes: OneDisk())
            await library.settled()
            return library
        }

        func change(_ sql: String, in database: URL? = nil) throws {
            var configuration = Configuration()
            configuration.registerSearchWords()
            let queue = try DatabaseQueue(
                path: (database ?? LibraryPackage(root: other).databaseURL).path,
                configuration: configuration)
            try queue.writeWithoutTransaction { db in try db.execute(sql: sql) }
            try queue.close()
        }

        /// A link in the library that leads to a file of this Mac.
        func link(_ name: String) throws {
            let folder = other.appending(path: "originals/2026", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let secret = root.appending(path: "secret.txt")
            try Data("mine".utf8).write(to: secret)
            try FileManager.default.createSymbolicLink(
                at: folder.appending(path: name), withDestinationURL: secret)
        }
    }

    private static let trigger =
        "CREATE TRIGGER extra AFTER INSERT ON activity BEGIN DELETE FROM tags; END"

    private func choose(_ library: AppLibrary, _ url: URL) async throws {
        _ = try await library.open(.init(path: url.path(percentEncoded: false)))
    }

    /// What the page says when it does not open. Nothing in the library was changed.
    private func refusal(_ library: AppLibrary, _ url: URL) async throws -> String {
        let before = try NewerLibraryTests.fingerprint(url)
        let refused = await #expect(throws: ServiceError.self) { try await choose(library, url) }
        #expect(try NewerLibraryTests.fingerprint(url) == before)
        #expect(await library.get().place.state == .notThere)
        return refused?.error.message ?? ""
    }

    @Test(arguments: [true, false])
    func whatLeadsOutIsNamed(_ isTheirs: Bool) async throws {
        let mac = try await Mac(isTheirs: isTheirs)
        try mac.link("lamp.png")
        let library = await mac.start()
        let said = try await refusal(library, mac.other)
        #expect(said.contains("originals/2026/lamp.png"), "\(said)")
        #expect(!said.contains("secret"))
        // Put right, it opens.
        try FileManager.default.removeItem(
            at: mac.other.appending(path: "originals/2026/lamp.png"))
        try await choose(library, mac.other)
        #expect(library.now != nil)
        await library.close()
    }

    @Test(arguments: [true, false])
    func whatDoesSomethingByItselfKeepsItClosed(_ isTheirs: Bool) async throws {
        let mac = try await Mac(isTheirs: isTheirs)
        try mac.change(Self.trigger)
        let library = await mac.start()
        let said = try await refusal(library, mac.other)
        #expect(said == LibraryOpenFailure(StoreError.notOurs(""), of: "Other").sentence)
        // It is not damaged, so no copy of it is offered.
        #expect(await LibraryCopies(library: library).offered(chosen: true).isEmpty)
        await library.close()
    }

    /// Moved in Finder, no more: no question, and nothing is said.
    @Test func theirOwnOpensWhereTheyMovedIt() async throws {
        let mac = try await Mac(isTheirs: true)
        let library = await mac.start()
        #expect(await library.get().place.state == .notThere)
        try await choose(library, mac.other)
        #expect(library.now?.store.manifest.id == mac.own.id)
        #expect(library.now?.store.ranIntegrityCheck == true, "it was looked through")
        #expect(await library.get().earlier == nil)
        await library.close()
    }

    /// What is only broken is mended in their own. In somebody else's it keeps it closed.
    @Test func whatIsOnlyBrokenIsMendedInTheirOwn() async throws {
        for isTheirs in [true, false] {
            let mac = try await Mac(isTheirs: isTheirs)
            try mac.change("UPDATE items SET note = x'FF'")
            let library = await mac.start()
            if isTheirs {
                try await choose(library, mac.other)
                let counts = try await library.now?.store.counts()
                #expect(counts?.library == 1)
            } else {
                let said = try await refusal(library, mac.other)
                let damaged = StoreError.integrityCheckFailed([])
                #expect(said == LibraryOpenFailure(damaged, of: "Other").sentence)
                #expect(await LibraryCopies(library: library).offered(chosen: true).isEmpty)
            }
            await library.close()
        }
    }

    /// Where it is noted it opens as at any start: nobody looks through it, whatever it holds.
    @Test func oneAtItsPlaceIsNotLookedThrough() async throws {
        let mac = try await Mac(isTheirs: true)
        try mac.change(Self.trigger)
        let library = await mac.start()
        // It came back after the last look, and the person points at it.
        try FileManager.default.moveItem(at: mac.other, to: mac.usual)
        if library.now == nil { try await choose(library, mac.usual) }
        #expect(library.now?.store.manifest.id == mac.own.id)
        await library.close()
    }

    /// It is damaged. A copy is written to as well once it has the database's place, so one that holds
    /// something of somebody else is not offered, and the next that does not is.
    @Test func aCopyIsLookedThroughAsWell() async throws {
        let mac = try await Mac(isTheirs: true)
        let good = try #require(try LibraryStore.snapshots(libraryAt: mac.other).first)
        let newer = good.url.deletingLastPathComponent().appending(
            path: "squurl-29990101-000000-daily.db")
        try FileManager.default.copyItem(at: good.url, to: newer)
        try mac.change(Self.trigger, in: newer)
        let database = LibraryPackage(root: mac.other).databaseURL
        for suffix in ["-wal", "-shm"] {
            try? FileManager.default.removeItem(at: URL(filePath: database.path + suffix))
        }
        try Data(repeating: 0x5A, count: 8_192).write(to: database)

        let library = await mac.start()
        _ = try await refusal(library, mac.other)
        let copies = LibraryCopies(library: library)
        let offered = await copies.offered(chosen: true)
        #expect(offered.map(\.url.lastPathComponent) == [good.url.lastPathComponent])
        let foreign = try #require(
            try LibraryStore.snapshots(libraryAt: mac.other).first {
                $0.url.lastPathComponent == newer.lastPathComponent
            })
        await #expect(throws: StoreError.self) {
            _ = try await copies.open(date: foreign.date, chosen: true)
        }
        #expect(try await copies.open(date: good.date, chosen: true) == false)
        #expect(try await library.now?.store.counts().library == 1)
        await library.close()
    }

    /// With one open, a stranger's is looked through all the same, and the open one stays when that is
    /// refused. What a person reads names the one they chose.
    @Test func overAnOpenOneItIsLookedThroughToo() async throws {
        let mac = try await Mac(isTheirs: false)
        try FileManager.default.createDirectory(
            at: mac.usual.deletingLastPathComponent(), withIntermediateDirectories: true)
        let library = AppLibrary.ofApp(
            usual: mac.usual, support: mac.root.appending(path: "s"), volumes: OneDisk())
        let mine = try await library.library()
        try mac.link("picture.png")
        let before = try NewerLibraryTests.fingerprint(mac.other)
        let refused = await #expect(throws: ServiceError.self) {
            try await choose(library, mac.other)
        }
        #expect(refused?.error.message.contains("picture.png") == true)
        #expect(refused?.error.message.contains("Other") == true)
        #expect(try NewerLibraryTests.fingerprint(mac.other) == before)
        #expect(library.now === mine)
        #expect(try await mine.store.counts().library == 0)
        await library.close()
    }

    /// A person goes by the date of each. That Squurl was started, or looked into one, is no change of
    /// it, and yet it writes to the database.
    @Test func openingALibraryIsNoChangeOfIt() async throws {
        let mac = try await Mac(isTheirs: false)
        // What is made of the note is made.
        let first = try await LibraryHost.open(at: mac.other, making: false)
        #expect(await first.waitUntilIngestIdle())
        await first.close()
        let day = try #require(LibraryStore.lastChanged(libraryAt: mac.other))
        try await Task.sleep(for: .milliseconds(20))
        let host = try await LibraryHost.open(at: mac.other, making: false)
        let session = try await host.openAppSession()
        #expect(await host.waitUntilIngestIdle())
        #expect(try await host.store.lastChanged() == day)
        session.close()
        await host.close()
        #expect(LibraryStore.lastChanged(libraryAt: mac.other) == day)
        // Without the note of its last close it is when the database was written.
        try FileManager.default.removeItem(at: LibraryPackage(root: mac.other).cleanCloseURL)
        #expect(try #require(LibraryStore.lastChanged(libraryAt: mac.other)) > day)
    }

    /// The note comes with the library, from whoever made it, and so does the file's own date.
    @Test(arguments: [
        "yesterday", "", "-1", "0", "9999999999999999", "9223372036854775807",
        // The last moment of 2019, and three days from now.
        "1577836799999", "\(Int64((Date().timeIntervalSince1970 + 3 * 86_400) * 1000))",
    ])
    func aDateThatCannotBeTrueIsNotTaken(noted: String) async throws {
        let mac = try await Mac(isTheirs: false)
        let package = LibraryPackage(root: mac.other)
        try Data(noted.utf8).write(to: package.cleanCloseURL)
        let written = Date(timeIntervalSince1970: 1_750_000_000)
        func date(_ day: Date) throws {
            for file in try FileManager.default.contentsOfDirectory(atPath: mac.other.path)
            where file.hasPrefix("squurl.db") {
                try FileManager.default.setAttributes(
                    [.modificationDate: day],
                    ofItemAtPath: mac.other.appending(path: file).path)
            }
        }
        try date(written)
        #expect(LibraryStore.lastChanged(libraryAt: mac.other) == written)
        for day in [Date().addingTimeInterval(3 * 86_400), Date(timeIntervalSince1970: 0)] {
            try date(day)
            #expect(LibraryStore.lastChanged(libraryAt: mac.other) == nil)
        }
        // A clock that is an hour ahead is a clock.
        let soon = Int64((Date().timeIntervalSince1970 + 3600) * 1000)
        try Data("\(soon)".utf8).write(to: package.cleanCloseURL)
        #expect(
            LibraryStore.lastChanged(libraryAt: mac.other)
                == Date(timeIntervalSince1970: Double(soon) / 1000))
    }

    /// The Mac's clock was years ahead as something was saved, and is right again.
    @Test func aChangeFromDaysToComeSaysNothingOfTheOpenOne() async throws {
        let mac = try await Mac(isTheirs: false)
        let path = LibraryPackage(root: mac.other).databaseURL.path(percentEncoded: false)
        let queue = try DatabaseQueue(path: path)
        try await queue.write { db in
            try db.execute(sql: "UPDATE changes SET at = 9999999999999999")
        }
        try queue.close()
        let store = try LibraryStore.open(at: mac.other)
        #expect(try await store.lastChanged() == nil)
        try await store.close()
        let note = try Data(contentsOf: LibraryPackage(root: mac.other).cleanCloseURL)
        #expect(note.isEmpty)
        // The file was written now.
        #expect(try #require(LibraryStore.lastChanged(libraryAt: mac.other)) <= Date())
    }

    /// Whoever opens a pipe waits for the other end of it.
    @Test(.timeLimit(.minutes(2))) func aPipeKeepsNobodyWaiting() async throws {
        let mac = try await Mac(isTheirs: true)
        let manifest = LibraryPackage(root: mac.other).manifestURL
        try FileManager.default.removeItem(at: manifest)
        #expect(mkfifo(manifest.path, 0o600) == 0)
        let library = await mac.start()
        await #expect(throws: ServiceError.self) { try await choose(library, mac.other) }
        #expect(library.now == nil)
        await library.close()
    }
}
