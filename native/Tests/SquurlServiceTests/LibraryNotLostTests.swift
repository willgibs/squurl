import Darwin
import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import Synchronization
import Testing

@testable import SquurlService

/// The ways in which a library that still exists could be taken for gone, or another for it, on
/// temporary folders and stand-in disks.
@Suite struct LibraryNotLostTests {
    typealias Mac = LibrarySeatTests.Mac
    typealias Seat = LibrarySeatTests.Seat
    private let seats = LibrarySeatTests()

    /// The library at the usual place, noted as the one.
    private func atHome(_ mac: Mac) async throws -> LibraryID {
        let id = try await mac.library(mac.usual)
        try mac.notes.save(
            .library(
                LibraryWhereabouts(volumes: mac.disks).record(id, at: mac.usual), earlier: []))
        return id
    }

    /// Whether `isSo` comes true.
    private func soon(_ isSo: () async -> Bool) async throws -> Bool {
        for _ in 0..<1000 {
            if await isSo() { return true }
            try await Task.sleep(for: .milliseconds(5))
        }
        return await isSo()
    }

    /// A start whose openings wait, from the one with the number `held` on, until they may go on.
    private final class Held: Sendable {
        let count = Mutex(0)
        private let may = Mutex(false)
        func goOn() { may.withLock { $0 = true } }
        func start(_ mac: Mac, from held: Int) -> Seat {
            var configuration = Seat.Configuration(
                usual: mac.usual, notes: mac.notes, volumes: mac.disks, home: mac.home)
            configuration.leftAlone = .seconds(60)
            return Seat(configuration) { [self] url, making in
                let number = count.withLock { count in
                    count += 1
                    return count
                }
                while number >= held, !may.withLock({ $0 }) {
                    try await Task.sleep(for: .milliseconds(2))
                }
                return try TestLibrary(url, making: making)
            }
        }
    }

    // MARK: Moved in Finder

    /// Nobody quits an app to move a folder. Squurl goes on with the files it has open, but looks for
    /// every picture at the old place: it says so as the person comes back to it, and lets go.
    @Test func oneThatIsMovedWhileItIsOpenIsSaid() async throws {
        let mac = try Mac()
        let id = try await atHome(mac)
        let seat = mac.start()
        let library = try await seat.library()
        let elsewhere = mac.home.appending(
            path: "Kept/Mine.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(
            at: elsewhere.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.moveItem(at: mac.usual, to: elsewhere)
        seat.lookAgain()
        #expect(try await soon { await seat.get().place.state == .notThere })
        // Whoever draws from it hears that first, then it is closed.
        #expect(try await soon { library.isClosed })
        #expect(!mac.there(mac.usual))
        if seat.now == nil {
            _ = try await seat.open(.init(path: elsewhere.path(percentEncoded: false)))
            #expect(seat.now?.core.store.manifest.id == id)
            #expect(await seat.get().earlier == nil)
        }
        await seat.close()
    }

    /// Coming back to Squurl with everything in its place changes nothing.
    @Test func lookingAgainLeavesAnOpenLibraryOpen() async throws {
        let mac = try Mac()
        _ = try await atHome(mac)
        let seat = mac.start()
        let library = try await seat.library()
        for _ in 0..<5 { seat.lookAgain() }
        try await Task.sleep(for: .milliseconds(60))
        #expect(seat.now === library && !library.isClosed)
        await seat.close()
    }

    /// What an earlier Squurl wrote at the old place after the library was moved: folders, and no
    /// library in them. With the words for a folder that cannot be read nobody finds a way out.
    @Test(arguments: [true, false])
    func foldersLeftAtItsPlaceAreNoLibrary(_ noted: Bool) async throws {
        let mac = try Mac()
        try mac.usedBefore()
        if noted {
            _ = try await atHome(mac)
            try FileManager.default.removeItem(at: mac.usual)
        }
        try FileManager.default.createDirectory(
            at: mac.usual.appending(path: "originals/2026/12"), withIntermediateDirectories: true)
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        let place = await seat.get().place
        #expect(place.state == .notThere && place.found == .nothing)
        // A new one goes beside them.
        if place.state == .notThere {
            #expect(
                try await seat.openNew().place.displayPath
                    == "~/Pictures/Squurl/Main 2.squurllibrary")
        }
        await seat.close()
    }

    /// With its database there, it is the library, and what is wrong with it is said.
    @Test func oneWithoutItsManifestIsStillThere() async throws {
        let mac = try Mac()
        _ = try await atHome(mac)
        try FileManager.default.removeItem(at: mac.usual.appending(path: "library.json"))
        let seat = mac.start()
        await #expect(throws: StoreError.self) { _ = try await seat.library() }
        #expect(await seat.get().place.state == .failed)
        await seat.close()
    }

    /// A folder that may not be looked into is no folder that went.
    @Test func whatMayNotBeLookedAtIsNotMissing() async throws {
        let mac = try Mac()
        _ = try await atHome(mac)
        let pictures = mac.home.appending(path: "Pictures").path(percentEncoded: false)
        chmod(pictures, 0)
        defer { chmod(pictures, 0o755) }
        let seat = mac.start()
        await seat.settled()
        #expect(await seat.get().place.state == .failed)
        await seat.close()
    }

    // MARK: Another in its stead

    /// A copy of the library, from a backup say, that lies where it used to be. A person who went on
    /// saving into it would not know that weeks are missing.
    @Test func anOlderCopyAtTheUsualPlaceIsNotTakenForIt() async throws {
        let mac = try Mac()
        let id = try await mac.library(mac.usual)
        let kept = mac.home.appending(path: "Kept/Mine.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(
            at: kept.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: mac.usual, to: kept)
        try mac.notes.save(
            .library(LibraryWhereabouts(volumes: mac.disks).record(id, at: kept), earlier: []))
        // It is given another name.
        try FileManager.default.moveItem(
            at: kept, to: mac.home.appending(path: "Kept/Other.squurllibrary"))
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        #expect(await seat.get().place.state == .notThere)
        await seat.close()
    }

    /// The disk came back before anybody looked. What Squurl has open is of the disk that went, and
    /// answers nothing any more, though the same library lies at the same path.
    @Test func aDiskThatWentAndCameInOneMoment() async throws {
        let mac = try Mac()
        let (id, _) = try await seats.onDisk(mac)
        let seat = mac.start()
        let first = try await seat.library()
        try mac.disks.take("T7", tell: false)
        // Other files under the same names, as after every mounting.
        let away = mac.disks.folder.appending(path: ".away-T7")
        let again = mac.disks.folder.appending(path: ".again")
        try FileManager.default.copyItem(at: away, to: again)
        try FileManager.default.removeItem(at: away)
        try FileManager.default.moveItem(at: again, to: away)
        try mac.disks.bring("T7")
        #expect(try await soon { seat.now.map { $0 !== first } ?? false })
        #expect(first.isClosed)
        #expect(seat.now?.core.store.manifest.id == id)
        await seat.close()
    }

    // MARK: The way back

    /// The library that was opened in the meantime is moved, and shown to Squurl. The one that was
    /// missing before that is on its disk all the while.
    @Test func theOneBeforeIsRememberedWhenThisOneIsFoundAgain() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        #expect(await seat.get().earlier?.first?.disk?.name == "T7")
        await seat.close()

        let elsewhere = mac.home.appending(path: "New.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.moveItem(at: mac.usual, to: elsewhere)
        let again = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await again.library() }
        #expect(await again.get().earlier?.first?.disk?.name == "T7")
        _ = try await again.open(.init(path: elsewhere.path(percentEncoded: false)))
        #expect(await again.get().earlier?.first?.disk?.name == "T7", "nothing leads back to it")
        await again.close()
        let last = mac.start()
        _ = try await last.library()
        #expect(await last.get().earlier?.first?.disk?.name == "T7")
        await last.close()
    }

    /// The contract's word for it is CONFLICT: the library that is open is not locked.
    @Test func theOneBeforeThatIsAwayIsAConflict() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        let error = await #expect(throws: ServiceError.self) { _ = try await seats.goBack(seat) }
        #expect(error?.error.code == .conflict)
        #expect(error.flatMap(seats.reason) == "disk_away")
        await seat.close()
    }

    /// Something a person saved.
    private func save(_ text: String, in seat: Seat) async throws {
        try await Self.save(text, in: try await seat.library().core)
    }

    private static func save(_ text: String, in core: Core) async throws {
        let session = try await core.openSession(
            id: core.store.appClientID, name: "T", kind: .app, scopes: API.Scope.allCases)
        let request =
            #"{"v":1,"id":"a","command":"items.add","params":{"inputs":[{"kind":"note","text":"\#(text)"}]}}"#
        let answer = String(decoding: await session.handle(Data(request.utf8)), as: UTF8.self)
        #expect(answer.contains(#""status":"ok""#), "\(answer)")
        session.close()
    }

    private func names(_ seat: Seat) async -> [String] {
        (await seat.get().earlier ?? []).map {
            (($0.displayPath as NSString).lastPathComponent as NSString).deletingPathExtension
        }
    }

    /// The disk was away for weeks, and what was saved in that time is in another library. Whoever goes
    /// back to the one on the disk finds that other one again.
    @Test func whatWasSavedWhileTheDiskWasAwayHasAWayBack() async throws {
        let mac = try Mac()
        let (id, _) = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        let weeks = try await seat.library().core.store.manifest.id
        try await save("weeks of work", in: seat)
        try mac.disks.bring("T7")
        #expect(try await soon { await seat.get().earlier?.first?.there == true })
        _ = try await seats.goBack(seat)
        #expect(seat.now?.core.store.manifest.id == id)
        #expect(await seat.get().earlier?.count == 1, "nothing leads back to the weeks")
        #expect(await seat.get().earlier?.first?.disk?.own == true)
        try await save("on the disk", in: seat)
        await seat.close()

        let again = mac.start()
        #expect(try await again.library().core.store.manifest.id == id)
        #expect(try await soon { await again.get().earlier?.first?.there == true })
        _ = try await seats.goBack(again)
        #expect(again.now?.core.store.manifest.id == weeks)
        #expect(await again.get().earlier?.map(\.disk?.name) == ["T7"])
        await again.close()
    }

    /// One disk away, a second library moved, a third one made: all three hold something.
    @Test func noneIsForgottenForAnother() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let first = mac.start()
        await first.settled()
        _ = try await first.openNew()
        try await save("in the second", in: first)
        await first.close()
        let moved = mac.home.appending(path: "Second.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.moveItem(at: mac.usual, to: moved)

        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        _ = try await seat.openNew()
        try await save("in the third", in: seat)
        let earlier = await seat.get().earlier ?? []
        #expect(earlier.map(\.disk?.name) == ["Macintosh HD", "T7"])
        await seat.close()

        // The second is found again: it is one library wherever it lies, and is not listed while it is
        // open. The other two are.
        try FileManager.default.moveItem(
            at: mac.usual, to: mac.home.appending(path: "Third.squurllibrary"))
        let last = mac.start()
        await last.settled()
        _ = try await last.open(.init(path: moved.path(percentEncoded: false)))
        #expect(await last.get().earlier?.map(\.disk?.name) == ["Macintosh HD", "T7"])
        #expect(await names(last) == ["Main", "Main"])
        // A person forgets one, and no other goes with it.
        if let own = await last.get().earlier?.first {
            try await last.forgetEarlier(.init(id: own.id))
        }
        #expect(await last.get().earlier?.map(\.disk?.name) == ["T7"])
        await last.close()
    }

    /// Saves something as the library is let go, when it was empty until then.
    private final class SavesAtTheLast: LibraryServing {
        let save: @Sendable () async throws -> Void
        init(_ save: @escaping @Sendable () async throws -> Void) { self.save = save }
        func attach(_ core: Core) async {}
        func detach(_ why: LibraryMissing) async {
            do { try await save() } catch { Issue.record(error) }
        }
        func missing(_ why: LibraryMissing?) {}
    }

    /// Somebody goes back to the library on the disk while the first thing is still being saved.
    @Test func whatIsSavedAsItIsLeftHasAWayBackToo() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        let core = try await seat.library().core
        try mac.disks.bring("T7")
        #expect(try await soon { await seat.get().earlier?.first?.there == true })
        _ = try await seat.serve { _ in
            SavesAtTheLast { try await Self.save("at the last", in: core) }
        }
        _ = try await seats.goBack(seat)
        #expect(await seat.get().earlier?.map(\.disk?.own) == [true])
        await seat.close()
    }

    /// The row names the disk as it is called now, and there is still one row.
    @Test func anEarlierOneOnADiskWithAnotherName() async throws {
        let mac = try Mac()
        let (id, _) = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        let entry = try #require(await seat.get().earlier?.first?.id)
        try mac.disks.bring("T7", as: "Pictures")
        #expect(try await soon { await seat.get().earlier?.first?.there == true })
        let earlier = await seat.get().earlier
        #expect(earlier?.map(\.id) == [entry])
        #expect(earlier?.first?.disk?.name == "Pictures")
        #expect(earlier?.first?.displayPath.contains("/Pictures/Kept/") == true)
        _ = try await seat.openEarlier(.init(id: entry))
        #expect(seat.now?.core.store.manifest.id == id)
        await seat.close()
    }

    /// Made by mistake, or only to look: there is nothing to go back to.
    @Test func anOpenOneWithNothingInItIsNotListed() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        try mac.disks.bring("T7")
        #expect(try await soon { await seat.get().earlier?.first?.there == true })
        _ = try await seats.goBack(seat)
        #expect(await seat.get().earlier == nil)
        await seat.close()
    }

    // MARK: A new one

    /// "Squurl could not note where that library is, so it did not open it." Then none may lie there:
    /// where nothing is noted, the next start would open it, empty, without a word.
    @Test func aNewOneThatCannotBeNotedIsNotLeftBehind() async throws {
        let mac = try Mac()
        try mac.usedBefore()
        let seat = mac.start()
        await seat.settled()
        // Nothing can be written there. Its rights alone would be set right again.
        let support = mac.support.path(percentEncoded: false)
        #expect(chflags(support, UInt32(UF_IMMUTABLE)) == 0)
        for _ in 0..<2 {
            await #expect(throws: ServiceError.self) { _ = try await seat.openNew() }
        }
        #expect(chflags(support, 0) == 0)
        #expect(await seat.get().place.state == .notThere)
        #expect(!mac.there(mac.usual))
        let beside = mac.usual.deletingLastPathComponent().appending(path: "Main 2.squurllibrary")
        #expect(!mac.there(beside))
        await seat.close()
        let again = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await again.library() }
        await again.close()
    }

    /// The Mac went dark after a note that could not be read was moved aside, and before the new one
    /// was written.
    @Test func aNoteThatWasMovedAsideIsATraceToo() async throws {
        let mac = try Mac()
        try Data("{".utf8).write(
            to: mac.support.appending(path: "library-place.json.unreadable"))
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        #expect(!mac.there(mac.usual), "a library was made where one is missing")
        await seat.close()
    }

    // MARK: Eject

    /// Ejected while Squurl starts: what macOS tells of the disk on its way out opens nothing.
    @Test func anEjectDuringTheStartHolds() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        let held = Held()
        let seat = held.start(mac, from: 1)
        #expect(try await soon { held.count.withLock { $0 } == 1 })
        async let asked: Void = mac.disks.ask("T7")
        try await Task.sleep(for: .milliseconds(50))
        held.goOn()
        await asked
        #expect(seat.now == nil)
        mac.disks.tell()
        try await Task.sleep(for: .milliseconds(200))
        #expect(seat.now == nil, "it was opened again under the hands of whoever ejects it")
        await seat.close()
    }

    /// Ejected, and connected again a moment later: that is a person who wants it, and not the disk
    /// that somebody is about to take away.
    @Test func anEjectedDiskThatIsConnectedAgainOpensAtOnce() async throws {
        let mac = try Mac()
        let (id, _) = try await seats.onDisk(mac)
        let seat = mac.start(leftAlone: .seconds(60))
        _ = try await seat.library()
        await mac.disks.ask("T7")
        try mac.disks.take("T7")
        #expect(try await soon { await seat.get().place.state == .diskAway })
        try await Task.sleep(for: .milliseconds(50))
        try mac.disks.bring("T7")
        #expect(try await soon { seat.now?.core.store.manifest.id == id })
        await seat.close()
    }

    /// Ejected in the moment it comes back, while the library is about to open.
    @Test func anEjectWhileItComesBackWaitsForIt() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        let held = Held()
        let seat = held.start(mac, from: 2)
        _ = try await seat.library()
        try mac.disks.take("T7")
        #expect(try await soon { await seat.get().place.state == .diskAway })
        try mac.disks.bring("T7")
        #expect(try await soon { held.count.withLock { $0 } == 2 })
        async let asked: Void = mac.disks.ask("T7")
        try await Task.sleep(for: .milliseconds(50))
        held.goOn()
        await asked
        try await Task.sleep(for: .milliseconds(200))
        #expect(seat.now == nil, "the disk may go, and the library on it is open")
        await seat.close()
    }
}
