import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import Synchronization
import Testing

@testable import SquurlService

/// Which library Squurl opens, what it says when there is none, and what becomes of it when its disk
/// goes and comes (`LibrarySeat`), on temporary folders and stand-in disks.
@Suite struct LibrarySeatTests {
    typealias Seat = LibrarySeat<TestLibrary>

    /// A Mac with a home folder, a support folder and disks.
    final class Mac: Sendable {
        let root: URL
        let disks: StandInDisks
        var home: URL { root.appending(path: "home", directoryHint: .isDirectory) }
        var support: URL { root.appending(path: "support", directoryHint: .isDirectory) }
        var usual: URL {
            home.appending(
                path: "Pictures/Squurl/Main.squurllibrary", directoryHint: .isDirectory)
        }
        var notes: LibraryPlaceFile {
            LibraryPlaceFile(support: support.path(percentEncoded: false))
        }

        init() throws {
            root = FileManager.default.temporaryDirectory.appending(
                path: "sqp\(UUID().uuidString.prefix(8))", directoryHint: .isDirectory)
            disks = StandInDisks(root.appending(path: "Volumes", directoryHint: .isDirectory))
            for folder in [home, support] {
                try FileManager.default.createDirectory(
                    at: folder, withIntermediateDirectories: true)
            }
        }
        deinit { try? FileManager.default.removeItem(at: root) }

        var configuration: Seat.Configuration {
            Seat.Configuration(usual: usual, notes: notes, volumes: disks, home: home)
        }

        /// A start of Squurl.
        func start(
            leftAlone: Duration = .seconds(20), saves: Duration = .seconds(3)
        ) -> Seat {
            var configuration = configuration
            configuration.leftAlone = leftAlone
            configuration.saves = saves
            return Seat(configuration) { try TestLibrary($0, making: $1.makes) }
        }

        /// A library with a name of its own that nobody has open.
        @discardableResult func library(_ url: URL) async throws -> LibraryID {
            let library = try TestLibrary(url, making: true)
            defer { withExtendedLifetime(library) {} }
            await library.close()
            return library.core.store.manifest.id
        }

        /// What the version before this one leaves behind, wherever its library was.
        func usedBefore() throws {
            for folder in ["credentials", "Inbox/new", "Inbox/processing", "run"] {
                try FileManager.default.createDirectory(
                    at: support.appending(path: folder), withIntermediateDirectories: true)
            }
            for file in [
                "clients.json", "preferences.json", "appearance.json", "window.json",
                "updates.json",
            ] { try Data("{}".utf8).write(to: support.appending(path: file)) }
        }

        func there(_ url: URL) -> Bool {
            LibraryWhereabouts.isTaken(trimmed(url.path(percentEncoded: false)))
        }
    }

    /// Waits for what a disk's coming or going brings about.
    func place(
        of seat: Seat, _ isSo: @Sendable (API.LibraryPlace) -> Bool
    ) async throws -> API.LibraryPlace {
        for _ in 0..<2000 {
            let place = await seat.get().place
            if isSo(place) { return place }
            try await Task.sleep(for: .milliseconds(5))
        }
        return await seat.get().place
    }

    /// Opens the library that was left last.
    func goBack(_ seat: Seat) async throws -> API.PlaceResult {
        let id = try #require(await seat.get().earlier?.first?.id)
        return try await seat.openEarlier(.init(id: id))
    }

    func reason(_ error: any Error) -> String? {
        guard case .string(let reason)? = (error as? ServiceError)?.error.details?["reason"]
        else { return nil }
        return reason
    }

    // MARK: The start

    @Test func theFirstStartMakesALibraryAndNotesIt() async throws {
        let mac = try Mac()
        let seat = mac.start()
        let library = try await seat.library()
        let place = await seat.get().place
        #expect(place.state == .open && place.disk?.own == true)
        #expect(place.displayPath == "~/Pictures/Squurl/Main.squurllibrary")
        guard case .library(let record, let earlier) = mac.notes.load(), earlier.isEmpty else {
            Issue.record("not noted: \(mac.notes.load())")
            return
        }
        #expect(record.id == library.core.store.manifest.id)
        await seat.close()
        // The next one opens that very library.
        let again = mac.start()
        #expect(try await again.library().core.store.manifest.id == record.id)
        await again.close()
    }

    /// A start that ended while the first library was being made has left its traces, and no library
    /// is missing.
    @Test func aFirstStartThatWasCutShortIsMadeUpFor() async throws {
        let mac = try Mac()
        try mac.notes.save(.making(mac.usual.path(percentEncoded: false)))
        try mac.usedBefore()
        let seat = mac.start()
        _ = try await seat.library()
        #expect(await seat.get().place.state == .open)
        await seat.close()
    }

    @Test func anEarlierVersionsLibraryOpensAndIsNoted() async throws {
        let mac = try Mac()
        try mac.usedBefore()
        let id = try await mac.library(mac.usual)
        let seat = mac.start()
        #expect(try await seat.library().core.store.manifest.id == id)
        guard case .library(let record, _) = mac.notes.load() else {
            Issue.record("not noted")
            return
        }
        #expect(record.id == id)
        await seat.close()
    }

    /// The version before noted nothing. Its support folder alone says that there was a library.
    @Test func whereSquurlWasBeforeNoLibraryIsMade() async throws {
        let mac = try Mac()
        try mac.usedBefore()
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        let place = await seat.get().place
        #expect(place.state == .notThere && place.found == .nothing)
        #expect(!mac.there(mac.usual), "a library was made where one is missing")
        #expect(mac.notes.load() == .nothing)
        await seat.close()
    }

    @Test(arguments: [
        "clients.json", "credentials", "Inbox", "watched-folders.json", "preferences.json",
        "appearance.json", "window.json", "updates.json", "any-app.json",
    ])
    func eachTraceIsEnough(_ name: String) async throws {
        let mac = try Mac()
        try Data().write(to: mac.support.appending(path: name))
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        #expect(!mac.there(mac.usual))
        await seat.close()
    }

    /// `run` is there at every start: this one has made it.
    @Test func theFolderOfTheSocketIsNoTrace() async throws {
        let mac = try Mac()
        try FileManager.default.createDirectory(
            at: mac.support.appending(path: "run"), withIntermediateDirectories: true)
        let seat = mac.start()
        _ = try await seat.library()
        await seat.close()
    }

    /// Some people keep their library on another disk by a link of their own.
    @Test func aLinkToADiskThatIsAwaySaysSo() async throws {
        let mac = try Mac()
        try mac.usedBefore()
        try FileManager.default.createDirectory(
            at: mac.usual.deletingLastPathComponent(), withIntermediateDirectories: true)
        let path = trimmed(mac.usual.path(percentEncoded: false))
        let target = "/Volumes/squurl-there-is-none/Main.squurllibrary"
        try FileManager.default.createSymbolicLink(
            atPath: path, withDestinationPath: target)
        let seat = mac.start()
        await #expect(throws: LibraryMissing.diskAway) { _ = try await seat.library() }
        #expect(await seat.get().place.disk?.name == "squurl-there-is-none")
        #expect(try FileManager.default.destinationOfSymbolicLink(atPath: path) == target)
        // A new one goes beside the link, never through it or in its place.
        _ = try await seat.openNew()
        #expect(try FileManager.default.destinationOfSymbolicLink(atPath: path) == target)
        #expect(await seat.get().earlier?.first?.disk?.name == "squurl-there-is-none")
        await seat.close()
    }

    // MARK: What is noted

    @Test func aNoteThatCannotBeReadNeverLeadsToANewLibrary() async throws {
        let mac = try Mac()
        let file = mac.support.appending(path: "library-place.json")
        try Data("{\"v\":1,".utf8).write(to: file)
        chmod(file.path(percentEncoded: false), 0o600)
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        #expect(!mac.there(mac.usual))
        await seat.close()
        // And what lies at the usual place may be what was left there when it was moved.
        let id = try await mac.library(mac.usual)
        let again = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await again.library() }
        #expect(await again.get().place.found == .anotherLibrary)
        // Until the person says which it is.
        _ = try await again.open(.init(path: mac.usual.path(percentEncoded: false)))
        #expect(try await again.library().core.store.manifest.id == id)
        #expect(mac.there(mac.support.appending(path: "library-place.json.unreadable")))
        await again.close()
    }

    @Test func aNewerNoteIsFollowedAndNeverRewritten() async throws {
        let mac = try Mac()
        let top = try mac.disks.make("T7")
        let url = top.appending(path: "Main.squurllibrary", directoryHint: .isDirectory)
        let id = try await mac.library(url)
        let path = trimmed(url.path(percentEncoded: false))
        let file = mac.support.appending(path: "library-place.json")
        let newer = Data(
            #"{"v":2,"library":{"id":"\#(id.rawValue)","path":"\#(path)","kept":true},"more":1}"#
                .utf8)
        try newer.write(to: file)
        chmod(file.path(percentEncoded: false), 0o600)
        let seat = mac.start()
        #expect(try await seat.library().core.store.manifest.id == id)
        #expect(try Data(contentsOf: file) == newer)
        await seat.close()
        // Nothing can be noted, so no other library is taken either.
        try FileManager.default.removeItem(at: url)
        let again = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await again.library() }
        await #expect(throws: ServiceError.self) { _ = try await again.openNew() }
        #expect(try Data(contentsOf: file) == newer)
        await again.close()
    }

    // MARK: Its disk

    func onDisk(_ mac: Mac) async throws -> (id: LibraryID, url: URL) {
        let top = try mac.disks.make("T7")
        let url = top.appending(path: "Kept/Main.squurllibrary", directoryHint: .isDirectory)
        let id = try await mac.library(url)
        let whereabouts = LibraryWhereabouts(volumes: mac.disks)
        try mac.notes.save(.library(whereabouts.record(id, at: url), earlier: []))
        return (id, url)
    }

    @Test func itOpensByItselfAsItsDiskComes() async throws {
        let mac = try Mac()
        let (id, url) = try await onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await #expect(throws: LibraryMissing.diskAway) { _ = try await seat.library() }
        let away = await seat.get().place
        #expect(away.state == .diskAway && away.disk?.name == "T7" && away.disk?.own == false)
        #expect(!mac.there(url) && !mac.there(mac.usual))
        try mac.disks.bring("T7")
        _ = try await place(of: seat) { $0.state == .open }
        #expect(try await seat.library().core.store.manifest.id == id)
        await seat.close()
    }

    @Test func aDiskUnderAnotherNameIsTheSame() async throws {
        let mac = try Mac()
        let (id, _) = try await onDisk(mac)
        try mac.disks.take("T7")
        // Another disk has taken the name in the meantime, with a library in the same place.
        let other = try mac.disks.make("other", name: "T7")
        try await mac.library(other.appending(path: "Kept/Main.squurllibrary"))
        let seat = mac.start()
        await #expect(throws: LibraryMissing.diskAway) { _ = try await seat.library() }
        try mac.disks.bring("T7", as: "T7 1")
        _ = try await place(of: seat) { $0.state == .open }
        #expect(try await seat.library().core.store.manifest.id == id)
        guard case .library(let record, _) = mac.notes.load() else {
            Issue.record("not noted")
            return
        }
        #expect(record.path.hasSuffix("/T7 1/Kept/Main.squurllibrary"))
        #expect(record.disk?.name == "T7 1")
        await seat.close()
    }

    @Test func anotherLibraryInItsPlaceIsNotTakenForIt() async throws {
        let mac = try Mac()
        let (_, url) = try await onDisk(mac)
        try FileManager.default.removeItem(at: url)
        let other = try await mac.library(url)
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        #expect(await seat.get().place.found == .anotherLibrary)
        // The person says that it is the one.
        _ = try await seat.open(.init(path: url.path(percentEncoded: false)))
        #expect(try await seat.library().core.store.manifest.id == other)
        await seat.close()
    }

    /// Eject in Finder: the disk may go only once nothing of the library is open, and it is not
    /// opened again under the hands of whoever ejects it.
    @Test func ejectingWaitsUntilTheLibraryIsClosed() async throws {
        let mac = try Mac()
        let (_, url) = try await onDisk(mac)
        // Not within this test, which has the library open itself: that it comes back is the next one's.
        let seat = mac.start(leftAlone: .seconds(3600))
        let library = try await seat.library()
        let serving = TestServing()
        serving.library.withLock { $0 = library }
        _ = try await seat.serve { _ in serving }
        await mac.disks.ask("T7")
        #expect(library.isClosed)
        #expect(serving.heard.withLock { $0 } == ["detach disk_away"])
        // Nobody has it any more, from the moment the disk may go.
        let mine = try LibraryStore.open(at: url, options: .init(dailySnapshot: false))
        try await mine.close()
        // What Disk Arbitration tells while the disk is on its way out opens nothing.
        mac.disks.tell()
        try await Task.sleep(for: .milliseconds(100))
        #expect(await seat.get().place.state == .diskAway)
        let still = try LibraryStore.open(at: url, options: .init(dailySnapshot: false))
        try await still.close()
        await seat.close()
    }

    /// Another app would not let go, so the disk stays: the library comes back by itself.
    @Test func aDiskThatStaysHasItsLibraryOpenedAgain() async throws {
        let mac = try Mac()
        let (id, _) = try await onDisk(mac)
        let seat = mac.start(leftAlone: .milliseconds(100))
        let library = try await seat.library()
        let serving = TestServing()
        serving.library.withLock { $0 = library }
        _ = try await seat.serve { _ in serving }
        await mac.disks.ask("T7")
        #expect(library.isClosed)
        _ = try await place(of: seat) { $0.state == .open }
        #expect(try await seat.library().core.store.manifest.id == id)
        #expect(
            serving.heard.withLock { $0 } == ["detach disk_away", "attach \(id.rawValue)"])
        await seat.close()
    }

    /// What somebody is typing as they eject the disk is saved while the library still takes it.
    @Test func whatIsBeingTypedIsSavedBeforeTheDiskGoes() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        let seat = mac.start()
        let library = try await seat.library()
        let wasOpen = Mutex<[Bool]>([])
        seat.beforeLettingGo { [weak seat] _ in
            // As a page that takes a moment to answer.
            try? await Task.sleep(for: .milliseconds(50))
            wasOpen.withLock { $0.append(!library.isClosed && seat?.now === library) }
        }
        await mac.disks.ask("T7")
        #expect(wasOpen.withLock { $0 } == [true])
        #expect(library.isClosed)
        await seat.close()
    }

    @Test func aPageThatDoesNotAnswerHoldsNoDisk() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        let seat = mac.start(saves: .milliseconds(100))
        let library = try await seat.library()
        let (never, end) = AsyncStream.makeStream(of: Void.self)
        defer { end.finish() }
        seat.beforeLettingGo { _ in for await _ in never {} }
        await mac.disks.ask("T7")
        #expect(library.isClosed)
        await seat.close()
    }

    /// Then there is nothing to save to any more.
    @Test func afterAPulledCableNothingIsAskedOfThePage() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        let seat = mac.start()
        _ = try await seat.library()
        let asked = Mutex(0)
        seat.beforeLettingGo { _ in asked.withLock { $0 += 1 } }
        try mac.disks.take("T7")
        _ = try await place(of: seat) { $0.state == .diskAway }
        #expect(asked.withLock { $0 } == 0)
        await seat.close()
    }

    @Test func ejectingAnotherDiskIsNoneOfItsBusiness() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        try mac.disks.make("Camera")
        let seat = mac.start()
        let library = try await seat.library()
        await mac.disks.ask("Camera")
        try mac.disks.take("Camera")
        try await Task.sleep(for: .milliseconds(50))
        #expect(!library.isClosed && seat.now === library)
        await seat.close()
    }

    @Test func aPulledCableAndTheDiskAgain() async throws {
        let mac = try Mac()
        let (id, _) = try await onDisk(mac)
        let seat = mac.start()
        let library = try await seat.library()
        let serving = TestServing()
        serving.library.withLock { $0 = library }
        _ = try await seat.serve { _ in serving }
        for _ in 0..<3 {
            try mac.disks.take("T7")
            _ = try await place(of: seat) { $0.state == .diskAway }
            try mac.disks.bring("T7")
            _ = try await place(of: seat) { $0.state == .open }
        }
        #expect(library.isClosed)
        #expect(
            serving.heard.withLock { $0 }.filter { $0.hasPrefix("attach") }
                == Array(repeating: "attach \(id.rawValue)", count: 3))
        await seat.close()
    }

    /// In Finder a disk can be given another name while the library on it is open.
    @Test func aDiskThatIsRenamedUnderAnOpenLibrary() async throws {
        let mac = try Mac()
        let (id, _) = try await onDisk(mac)
        let seat = mac.start()
        let first = try await seat.library()
        try mac.disks.rename("T7", to: "Pictures")
        _ = try await place(of: seat) { $0.state == .open && $0.disk?.name == "Pictures" }
        let second = try await seat.library()
        #expect(first.isClosed && second !== first)
        #expect(second.core.store.manifest.id == id)
        #expect(second.url.path(percentEncoded: false).contains("/Pictures/Kept/"))
        await seat.close()
    }

    // MARK: Another library

    @Test func aNewLibraryAndTheWayBack() async throws {
        let mac = try Mac()
        let (id, _) = try await onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        let place = try await seat.openNew().place
        #expect(place.state == .open)
        #expect(place.displayPath == "~/Pictures/Squurl/Main.squurllibrary")
        let new = try await seat.library()
        #expect(new.core.store.manifest.id != id)
        #expect(await seat.get().earlier?.first?.there == false)
        await seat.close()

        // After a restart the new one opens, and the other is remembered still.
        let again = mac.start()
        #expect(try await again.library().core.store.manifest.id == new.core.store.manifest.id)
        await #expect(throws: ServiceError.self) { _ = try await goBack(again) }
        #expect(again.now != nil, "the open library went, though the other cannot be opened")
        try mac.disks.bring("T7")
        for _ in 0..<2000 where await again.get().earlier?.first?.there != true {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(try await goBack(again).place.disk?.name == "T7")
        #expect(try await again.library().core.store.manifest.id == id)
        #expect(await again.get().earlier == nil)
        await again.close()
        #expect(mac.there(mac.usual), "the new one was touched")

        let last = mac.start()
        #expect(try await last.library().core.store.manifest.id == id)
        await last.close()
    }

    @Test func forgettingTheEarlierOne() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        try mac.disks.take("T7")
        let seat = mac.start()
        await seat.settled()
        _ = try await seat.openNew()
        let id = try #require(await seat.get().earlier?.first?.id)
        try await seat.forgetEarlier(.init(id: .generate()))
        #expect(await seat.get().earlier?.count == 1)
        try await seat.forgetEarlier(.init(id: id))
        try await seat.forgetEarlier(.init(id: id))
        #expect(await seat.get().earlier == nil)
        let error = await #expect(throws: ServiceError.self) {
            _ = try await seat.openEarlier(.init(id: id))
        }
        #expect(error?.error.code == .notFound)
        await seat.close()
        let again = mac.start()
        _ = try await again.library()
        #expect(await again.get().earlier == nil)
        await again.close()
    }

    @Test func whatStandsAtTheUsualPlaceStays() async throws {
        let mac = try Mac()
        let (_, url) = try await onDisk(mac)
        let there = try await mac.library(mac.usual)
        try FileManager.default.removeItem(at: url)
        let seat = mac.start()
        await seat.settled()
        let place = try await seat.openNew().place
        #expect(place.displayPath == "~/Pictures/Squurl/Main 2.squurllibrary")
        #expect(LibraryStore.id(ofLibraryAt: mac.usual) == there)
        await seat.close()
    }

    @Test func whileOneIsOpenNoNewOneIsMade() async throws {
        let mac = try Mac()
        let seat = mac.start()
        let library = try await seat.library()
        let error = await #expect(throws: ServiceError.self) { _ = try await seat.openNew() }
        #expect(error.flatMap(reason) == "library_open")
        #expect(seat.now === library && !library.isClosed)
        await seat.close()
    }

    @Test func whatCannotBeOpenedChangesNothing() async throws {
        let mac = try Mac()
        let (id, _) = try await onDisk(mac)
        try mac.disks.take("T7")
        let before = mac.notes.load()
        let seat = mac.start()
        await seat.settled()
        // A folder, a file, nothing at all.
        for path in [mac.home.path(percentEncoded: false), "/etc/hosts", "/nothing/here", "x"] {
            let error = await #expect(throws: ServiceError.self) {
                _ = try await seat.open(.init(path: path))
            }
            #expect(error.flatMap(reason) == "not_a_library", "\(path)")
        }
        // One that is open somewhere else.
        let other = mac.root.appending(path: "Other.squurllibrary", directoryHint: .isDirectory)
        let held = try TestLibrary(other, making: true)
        let error = await #expect(throws: ServiceError.self) {
            _ = try await seat.open(.init(path: other.path(percentEncoded: false)))
        }
        #expect(error.flatMap(reason) == "not_opened")
        await held.close()
        #expect(mac.notes.load() == before)
        #expect(await seat.get().place.state == .diskAway)
        try mac.disks.bring("T7")
        _ = try await place(of: seat) { $0.state == .open }
        #expect(try await seat.library().core.store.manifest.id == id)
        await seat.close()
    }

    /// Whoever hears that a library is open may connect at once, so it is served before that is said,
    /// and what the service does beside it comes after.
    @Test func itIsSaidToBeOpenOnceItIsServed() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        let seat = mac.start()
        _ = try await seat.library()
        let (begun, begins) = AsyncStream.makeStream(of: Void.self)
        let (served, isServed) = AsyncStream.makeStream(of: Void.self)
        let serving = TestServing {
            begins.finish()
            for await _ in served {}
        }
        _ = try await seat.serve { _ in serving }
        seat.onChange { event in
            guard case .placeChanged(let change) = event else { return }
            serving.steps.withLock { $0.append("told \(change.place.state.rawValue)") }
        }

        try mac.disks.take("T7")
        _ = try await place(of: seat) { $0.state == .diskAway }
        try mac.disks.bring("T7")
        for await _ in begun {}
        // However long the service takes.
        try await Task.sleep(for: .milliseconds(50))
        #expect(await seat.get().place.state == .diskAway && seat.now == nil)
        isServed.finish()
        _ = try await place(of: seat) { $0.state == .open }
        await seat.close()
        #expect(
            serving.steps.withLock { $0 } == ["told disk_away", "attach", "told open", "attached"])
    }

    /// The page hears of each change once, and nothing twice.
    @Test func eachChangeIsToldOnce() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        let seat = mac.start()
        _ = try await seat.library()
        let heard = Mutex<[API.PlaceState]>([])
        seat.onChange { event in
            guard case .placeChanged(let change) = event else { return }
            heard.withLock { $0.append(change.place.state) }
        }
        try mac.disks.take("T7")
        _ = try await place(of: seat) { $0.state == .diskAway }
        for _ in 0..<5 { mac.disks.tell() }
        try await Task.sleep(for: .milliseconds(50))
        try mac.disks.bring("T7")
        _ = try await place(of: seat) { $0.state == .open }
        await seat.close()
        // Nor is a quit told: the window would begin anew for it.
        #expect(heard.withLock { $0 } == [.diskAway, .open])
    }

    /// Some disk does not answer, as one in a network can. The library before this one is looked for on
    /// all of them, and this one opens all the same.
    @Test func aDiskThatDoesNotAnswerKeepsNobodyFromTheirLibrary() async throws {
        let mac = try Mac()
        let (id, url) = try await onDisk(mac)
        let other = try await mac.library(mac.usual)
        let whereabouts = LibraryWhereabouts(volumes: mac.disks)
        try mac.notes.save(
            .library(
                whereabouts.record(other, at: mac.usual),
                earlier: [EarlierRecord(library: whereabouts.record(id, at: url))]))
        // It has another name now, so all disks are asked for the one.
        try mac.disks.take("T7", tell: false)
        try mac.disks.bring("T7", as: "Pictures")
        let answers = DispatchSemaphore(value: 0)
        mac.disks.holdsAll.withLock { $0 = answers }
        let seat = mac.start()
        let isOpen = await endsWithin(.seconds(20)) { _ = try? await seat.library() }
        #expect(isOpen)
        #expect(await seat.get().earlier?.first?.there == false)
        // Once it answers, that is told.
        mac.disks.holdsAll.withLock { $0 = nil }
        answers.signal()
        for _ in 0..<2000 where await seat.get().earlier?.first?.there != true {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(await seat.get().earlier?.first?.there == true)
        await seat.close()
    }

    /// Whoever has the library has also been told where it is, so no older news can follow.
    @Test func theNewsComesBeforeTheLibrary() async throws {
        let mac = try Mac()
        _ = try await onDisk(mac)
        let (opens, open) = AsyncStream.makeStream(of: Void.self)
        let seat = Seat(mac.configuration) { url, how in
            for await _ in opens { break }
            return try TestLibrary(url, making: how.makes, how.options)
        }
        let heard = Mutex<[API.PlaceState]>([])
        seat.onChange { event in
            guard case .placeChanged(let change) = event else { return }
            // Long enough for the library to be handed out meanwhile, if it were.
            Thread.sleep(forTimeInterval: 0.1)
            heard.withLock { $0.append(change.place.state) }
        }
        open.yield()
        _ = try await seat.library()
        #expect(heard.withLock { $0 } == [.open])
        await seat.close()
    }

    /// A quit while the library is still opening, or before that has begun, leaves nobody waiting and
    /// no library open.
    @Test func aQuitLeavesNobodyWaiting() async throws {
        for _ in 0..<20 {
            let mac = try Mac()
            let seat = mac.start()
            let stands = seat.stands()
            async let waiting = try? seat.library()
            await seat.close()
            _ = await waiting
            for await _ in stands {}
            for await _ in seat.stands() { Issue.record("it says something after its end") }
            await #expect(throws: StoreError.closed) { _ = try await seat.library() }
            try await Task.sleep(for: .milliseconds(5))
            #expect(seat.now == nil)
            if mac.there(mac.usual) {
                let mine = try LibraryStore.open(
                    at: mac.usual, options: .init(dailySnapshot: false))
                try await mine.close()
            }
        }
    }

    /// Moved away in Finder and put back: it opens as the person comes back to Squurl.
    @Test func aLibraryThatIsPutBackOpens() async throws {
        let mac = try Mac()
        let id = try await mac.library(mac.usual)
        try mac.notes.save(
            .library(
                LibraryWhereabouts(volumes: mac.disks).record(id, at: mac.usual), earlier: []))
        let elsewhere = mac.home.appending(path: "Moved.squurllibrary")
        try FileManager.default.moveItem(at: mac.usual, to: elsewhere)
        let seat = mac.start()
        await #expect(throws: LibraryMissing.notThere) { _ = try await seat.library() }
        #expect(await seat.get().place.disk?.own == true)
        seat.lookAgain()
        try await Task.sleep(for: .milliseconds(30))
        #expect(!mac.there(mac.usual))
        try FileManager.default.moveItem(at: elsewhere, to: mac.usual)
        seat.lookAgain()
        _ = try await place(of: seat) { $0.state == .open }
        #expect(try await seat.library().core.store.manifest.id == id)
        await seat.close()
    }

    /// A Mac that was set up from another has another home folder, with the same library in it.
    @Test func aHomeFolderWithAnotherName() async throws {
        let mac = try Mac()
        let id = try await mac.library(mac.usual)
        try mac.notes.save(
            .library(
                LibraryRecord(
                    id: id, path: "/Users/before/Pictures/Squurl/Main.squurllibrary",
                    disk: .init(uuid: "UUID-other-mac", name: "Macintosh HD", own: true, below: "")),
                earlier: []))
        let seat = mac.start()
        #expect(try await seat.library().core.store.manifest.id == id)
        await seat.close()
        // On another disk that would be the copy that was left behind.
        try mac.notes.save(
            .library(
                LibraryRecord(
                    id: id, path: "/Volumes/T7/Main.squurllibrary",
                    disk: .init(
                        uuid: "UUID-T7", name: "T7", own: false, below: "Main.squurllibrary")),
                earlier: []))
        let again = mac.start()
        await #expect(throws: LibraryMissing.diskAway) { _ = try await again.library() }
        await again.close()
    }
}
