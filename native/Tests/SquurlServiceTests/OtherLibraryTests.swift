import Darwin
import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlService

/// A person opens another library while theirs is open: what they are told of it before, that nothing
/// is done when it does not open, and that there is a way back. Temporary folders and stand-in disks.
@Suite struct OtherLibraryTests {
    typealias Mac = LibrarySeatTests.Mac
    typealias Seat = LibrarySeatTests.Seat
    private let seats = LibrarySeatTests()

    private func soon(_ isSo: () async -> Bool) async throws -> Bool {
        for _ in 0..<1000 {
            if await isSo() { return true }
            try await Task.sleep(for: .milliseconds(5))
        }
        return await isSo()
    }

    private func path(_ url: URL) -> String { url.path(percentEncoded: false) }

    private func save(_ text: String, in seat: Seat) async throws {
        _ = try await seat.library().core.store.createCollection(named: text)
    }

    private func names(_ seat: Seat) async throws -> [String] {
        try await seat.library().core.store.collections().map(\.name).sorted()
    }

    /// Everything in a folder with the time it was written, and what is in it.
    private func contents(_ folder: URL) throws -> [String: String] {
        var all: [String: String] = [:]
        let files = FileManager.default.enumerator(atPath: path(folder))
        while let name = files?.nextObject() as? String {
            var info = stat()
            guard lstat(path(folder) + "/" + name, &info) == 0 else { continue }
            all[name] =
                "\(info.st_size) \(info.st_mtimespec.tv_sec).\(info.st_mtimespec.tv_nsec) \(info.st_ino)"
        }
        return all
    }

    /// As a library is that was closed when nothing had been changed since `date`.
    private func changed(_ library: URL, _ date: Date) throws {
        try Data(String(Int(date.timeIntervalSince1970 * 1000)).utf8).write(
            to: library.appending(path: "squurl.closed"))
    }

    /// Asked about, the other one is not touched. Opened, it is the library, and the one before leads
    /// back with all that was in it.
    @Test func anotherOpensAndTheOneBeforeLeadsBack() async throws {
        let mac = try Mac()
        let other = mac.home.appending(
            path: "Work/Studio.squurllibrary", directoryHint: .isDirectory)
        let id = try await mac.library(other)
        let day = Date(timeIntervalSince1970: 1_760_000_000)
        try changed(other, day)
        let seat = mac.start()
        try await save("mine", in: seat)
        let before = try contents(other)
        let note = mac.notes.load()

        let about = try await seat.about(.init(path: path(other)))
        #expect(about.displayPath == "~/Work/Studio.squurllibrary")
        #expect(about.disk?.own == true)
        #expect(about.changedAt == day)
        #expect(!about.copy && about.currentRemembered)
        #expect(try #require(about.currentChangedAt) > day)
        #expect(try contents(other) == before)
        #expect(mac.notes.load() == note)

        let mine = try #require(seat.now)
        let place = try await seat.open(.init(path: path(other))).place
        #expect(place.state == .open && place.displayPath == "~/Work/Studio.squurllibrary")
        #expect(seat.now?.core.store.manifest.id == id && mine.isClosed)
        #expect(try await names(seat) == [])
        #expect(
            await seat.get().earlier?.map(\.displayPath) == ["~/Pictures/Squurl/Main.squurllibrary"]
        )
        await seat.close()

        // The next start opens the one that was chosen, and leads back.
        let again = mac.start()
        #expect(try await again.library().core.store.manifest.id == id)
        try await save("theirs", in: again)
        #expect(try await soon { await again.get().earlier?.first?.there == true })
        _ = try await seats.goBack(again)
        #expect(try await names(again) == ["mine"])
        await again.close()
    }

    /// What somebody is typing goes into the library they typed it into, and that is let go of only
    /// once the other one has opened.
    @Test func whatIsBeingTypedStaysInTheOneThatIsLeft() async throws {
        let mac = try Mac()
        let other = mac.home.appending(path: "Studio.squurllibrary", directoryHint: .isDirectory)
        try await mac.library(other)
        let opened = Mutex(0)
        let seat = Seat(mac.configuration) { url, how in
            let library = try TestLibrary(url, making: how.makes, how.options)
            opened.withLock { $0 += 1 }
            return library
        }
        let mine = try await seat.library()
        try await save("mine", in: seat)
        let openedByThen = Mutex<[Int]>([])
        seat.beforeLettingGo { [weak seat] _ in
            openedByThen.withLock { $0.append(opened.withLock { $0 }) }
            _ = try? await seat?.now?.core.store.createCollection(named: "typed")
        }
        _ = try await seat.open(.init(path: path(other)))
        #expect(openedByThen.withLock { $0 } == [2])
        #expect(mine.isClosed)
        #expect(try await names(seat) == [])
        _ = try await seats.goBack(seat)
        #expect(try await names(seat) == ["mine", "typed"])
        await seat.close()
    }

    /// A copy has the id of the open one, and each goes on by itself.
    @Test func aCopyOfTheOpenOne() async throws {
        let mac = try Mac()
        let first = mac.start()
        try await save("in both", in: first)
        await first.close()
        let top = try mac.disks.make("T7")
        let copy = top.appending(path: "Kept/Main.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(
            at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: mac.usual, to: copy)
        let day = Date(timeIntervalSince1970: 1_760_000_000)
        try changed(copy, day)

        let seat = mac.start()
        try await save("here", in: seat)
        let about = try await seat.about(.init(path: path(copy)))
        #expect(about.copy && about.currentRemembered)
        #expect(about.changedAt == day && about.disk?.name == "T7")
        #expect(try #require(about.currentChangedAt) > day)
        _ = try await seat.open(.init(path: path(copy)))
        #expect(try await names(seat) == ["in both"])
        try await save("on the disk", in: seat)
        #expect(await seat.get().earlier?.map(\.disk?.own) == [true])
        #expect(try await soon { await seat.get().earlier?.first?.there == true })
        _ = try await seats.goBack(seat)
        #expect(try await names(seat) == ["here", "in both"])
        #expect(await seat.get().earlier?.map(\.disk?.name) == ["T7"])
        await seat.close()
    }

    /// Nothing leads back to one with nothing in it, and that is known before.
    @Test func anEmptyOneIsLeftForGood() async throws {
        let mac = try Mac()
        let other = mac.home.appending(path: "Studio.squurllibrary", directoryHint: .isDirectory)
        try await mac.library(other)
        let seat = mac.start()
        _ = try await seat.library()
        #expect(try await !seat.about(.init(path: path(other))).currentRemembered)
        _ = try await seat.open(.init(path: path(other)))
        #expect(await seat.get().earlier == nil)
        #expect(mac.there(mac.usual))
        await seat.close()
    }

    // MARK: Refused

    private enum Fault: String, CaseIterable, Sendable {
        case open, openByALink, none, noFile, newer, held, damaged
    }

    /// Each is said, and nothing is done: the open one is not even let go for a moment.
    @Test(arguments: Fault.allCases) private func whatIsRefused(_ fault: Fault) async throws {
        let mac = try Mac()
        let seat = mac.start()
        let mine = try await seat.library()
        try await save("mine", in: seat)
        let serving = TestServing()
        _ = try await seat.serve { _ in serving }
        var chosen = mac.home.appending(path: "Studio.squurllibrary", directoryHint: .isDirectory)
        try await mac.library(chosen)
        var holder: TestLibrary?
        /// Whether it is known before a person says yes.
        var isSaidAtOnce = true
        let reason: String
        switch fault {
        case .open: (chosen, reason) = (mac.usual, "already_open")
        case .openByALink:
            let link = mac.home.appending(path: "Link.squurllibrary")
            try FileManager.default.createSymbolicLink(at: link, withDestinationURL: mac.usual)
            (chosen, reason) = (link, "already_open")
        case .none:
            chosen = mac.home.appending(path: "Empty.squurllibrary", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: chosen, withIntermediateDirectories: true)
            reason = "not_a_library"
        case .noFile:
            chosen = mac.home.appending(path: "Gone.squurllibrary", directoryHint: .isDirectory)
            reason = "not_a_library"
        case .newer:
            let file = URL(filePath: LibraryStore.manifest(ofLibraryAt: chosen))
            let text = try String(contentsOf: file, encoding: .utf8)
            let newer = text.replacing(/"formatVersion"\s*:\s*\d+/, with: "\"formatVersion\": 999")
            #expect(newer != text)
            try Data(newer.utf8).write(to: file)
            reason = "not_opened"
        case .held:
            holder = try TestLibrary(chosen, making: false)
            (reason, isSaidAtOnce) = ("not_opened", false)
        case .damaged:
            for name in ["squurl.db", "squurl.db-wal"] {
                try Data(repeating: 7, count: 8192).write(to: chosen.appending(path: name))
            }
            (reason, isSaidAtOnce) = ("not_opened", false)
        }
        let (note, ask) = (mac.notes.load(), path(chosen))
        if isSaidAtOnce {
            let error = await #expect(throws: ServiceError.self) {
                _ = try await seat.about(.init(path: ask))
            }
            #expect(error.flatMap(seats.reason) == reason)
        } else {
            _ = try await seat.about(.init(path: ask))
        }
        let error = await #expect(throws: ServiceError.self) {
            _ = try await seat.open(.init(path: ask))
        }
        #expect(error.flatMap(seats.reason) == reason)
        #expect(seat.now === mine && !mine.isClosed)
        #expect(serving.heard.withLock { $0 } == [])
        #expect(mac.notes.load() == note)
        #expect(await seat.get().earlier == nil)
        #expect(try await names(seat) == ["mine"])
        await holder?.close()
        await seat.close()
    }

    /// It opened, and where it is cannot be written down: the next start would open the other one.
    @Test func oneThatCannotBeNotedIsNotTaken() async throws {
        let mac = try Mac()
        let other = mac.home.appending(path: "Studio.squurllibrary", directoryHint: .isDirectory)
        try await mac.library(other)
        let seat = mac.start()
        let mine = try await seat.library()
        // Its rights alone would be set right again.
        #expect(chflags(path(mac.support), UInt32(UF_IMMUTABLE)) == 0)
        defer { chflags(path(mac.support), 0) }
        let error = await #expect(throws: ServiceError.self) {
            _ = try await seat.open(.init(path: path(other)))
        }
        #expect(error.flatMap(seats.reason) == "not_opened")
        #expect(seat.now === mine && !mine.isClosed)
        // Nobody holds the other one.
        await (try TestLibrary(other, making: false)).close()
        await seat.close()
    }

    /// Moved in Finder while it is open, and opened there before Squurl has looked: it is their own at
    /// another place, and not one that somebody else has open.
    @Test func theOpenOneMovedAndOpenedThere() async throws {
        let mac = try Mac()
        let seat = mac.start()
        try await save("mine", in: seat)
        let id = try #require(seat.now?.core.store.manifest.id)
        let there = mac.home.appending(path: "Moved.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.moveItem(at: mac.usual, to: there)
        let about = try await seat.about(.init(path: path(there)))
        #expect(about.copy && !about.currentRemembered && about.currentChangedAt == nil)
        #expect(await seat.get().place.state == .notThere)
        _ = try await seat.open(.init(path: path(there)))
        #expect(seat.now?.core.store.manifest.id == id)
        #expect(try await names(seat) == ["mine"])
        #expect(await seat.get().earlier == nil)
        await seat.close()
    }

    // MARK: Held as it comes back

    /// A start in which somebody else has the library for the openings after the first.
    private func start(_ mac: Mac, held times: Int, heldFor: Duration) -> (Seat, asked: () -> Int) {
        let counted = Counted()
        var configuration = mac.configuration
        configuration.heldFor = heldFor
        let seat = Seat(configuration) { url, how in
            let number = counted.next()
            if number > 1, number <= times + 1 { throw StoreError.libraryLocked }
            return try TestLibrary(url, making: how.makes, how.options)
        }
        return (seat, { counted.count })
    }

    private final class Counted: Sendable {
        private let value = Mutex(0)
        var count: Int { value.withLock { $0 } }
        func next() -> Int {
            value.withLock { value in
                value += 1
                return value
            }
        }
    }

    @Test func oneThatIsHeldForAMomentAsItsDiskComesOpensByItself() async throws {
        let mac = try Mac()
        let (id, _) = try await seats.onDisk(mac)
        let (seat, asked) = start(mac, held: 2, heldFor: .seconds(20))
        _ = try await seat.library()
        try mac.disks.take("T7")
        #expect(try await soon { await seat.get().place.state == .diskAway })
        let states = Mutex<[API.PlaceState]>([])
        seat.onChange { event in
            if case .placeChanged(let change) = event {
                states.withLock { $0.append(change.place.state) }
            }
        }
        try mac.disks.bring("T7")
        #expect(try await soon { await seat.get().place.state == .open })
        #expect(seat.now?.core.store.manifest.id == id)
        #expect(asked() == 4)
        #expect(states.withLock { $0 } == [.open], "it was said to have failed meanwhile")
        await seat.close()
    }

    @Test func oneThatStaysHeldIsSaid() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        let (seat, _) = start(mac, held: .max - 1, heldFor: .milliseconds(300))
        _ = try await seat.library()
        try mac.disks.take("T7")
        #expect(try await soon { await seat.get().place.state == .diskAway })
        try mac.disks.bring("T7")
        #expect(try await soon { await seat.get().place.state == .failed })
        await #expect(throws: StoreError.libraryLocked) { _ = try await seat.library() }
        await seat.close()
    }

    /// Nobody waits with a quit for it.
    @Test func aQuitEndsTheTrying() async throws {
        let mac = try Mac()
        _ = try await seats.onDisk(mac)
        let (seat, asked) = start(mac, held: .max - 1, heldFor: .seconds(600))
        _ = try await seat.library()
        try mac.disks.take("T7")
        #expect(try await soon { await seat.get().place.state == .diskAway })
        try mac.disks.bring("T7")
        #expect(try await soon { asked() > 1 })
        await seat.close()
        #expect(seat.now == nil)
    }
}
