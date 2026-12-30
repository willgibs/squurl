import Foundation
import SQLite3
import SquurlCore
import SquurlModels
import SquurlSpool
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlIPC
@testable import SquurlService
@testable import SquurlStore

/// A library that turns out to be damaged after it has opened.
@Suite struct LookSeatTests {
    typealias Mac = LibrarySeatTests.Mac

    /// Holds the look through a library up until `go`: it takes its turn with the copies.
    final class Hold: Sendable {
        private let goes = DispatchSemaphore(value: 0)

        func take(_ store: LibraryStore) async {
            await withCheckedContinuation { held in
                DispatchQueue.global().async { [goes] in
                    try? store.copies.inTurn {
                        held.resume()
                        goes.wait()
                    }
                }
            }
        }

        func go() { goes.signal() }
    }

    /// A library as the app opens it.
    static func opened(_ url: URL, hold: Hold? = nil) async throws -> TestLibrary {
        var options = LibraryStore.OpenOptions(dailySnapshot: false, looksAfter: true)
        // One this small would be looked through before it opens.
        options.looksFirstFor = .zero
        let store = try LibraryStore.open(at: url, options: options)
        await hold?.take(store)
        let library = TestLibrary(url, over: Core(store: store))
        try await library.core.start()
        return library
    }

    /// As if the last look through it were long ago.
    static let longAgo = "DELETE FROM settings WHERE key = 'integrity.checked_at';"

    /// Breaks a table that holds what a person did, as a fault of the disk does.
    static func damage(_ url: URL) throws {
        try breakPage(
            url, of: "activity",
            after: """
                WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
                INSERT INTO activity (id, batch_id, client_id, kind, at, forward, inverse, rev)
                SELECT 'act_' || i, 'bat_' || i, 'T', 'items.update', 0, hex(randomblob(60)), '', 0
                FROM n;
                """)
    }

    /// Overwrites a page in the middle of a table, which only a look through all of the database
    /// finds. The look of the day is due.
    static func breakPage(_ url: URL, of table: String, after sql: String = "") throws {
        let file = url.appending(path: "squurl.db")
        let page = try ask(
            file,
            """
            \(sql)
            \(longAgo)
            PRAGMA wal_checkpoint(TRUNCATE);
            SELECT pageno FROM dbstat WHERE name = '\(table)' AND pagetype = 'leaf'
            ORDER BY pageno LIMIT 1 OFFSET 3
            """)
        let handle = try FileHandle(forUpdating: file)
        try handle.seek(toOffset: UInt64(page - 1) * 4096)
        try handle.write(contentsOf: Data(count: 4096))
        try handle.close()
    }

    /// Runs `sql` in the database at `file` and returns the last number it answers with.
    static func ask(_ file: URL, _ sql: String) throws -> Int {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        try #require(sqlite3_open(file.path, &database) == SQLITE_OK)
        var last = 0
        let code = sqlite3_exec(
            database, sql,
            { last, count, values, _ in
                if count == 1, let text = values?[0], let number = Int(String(cString: text)) {
                    last?.assumingMemoryBound(to: Int.self).pointee = number
                }
                return 0
            }, &last, nil)
        try #require(code == SQLITE_OK, "\(String(cString: sqlite3_errmsg(database)))")
        try #require(last > 1)
        return last
    }

    /// The usual library with notes in it.
    static func library(_ mac: Mac, notes: Int = 1) async throws {
        let library = try TestLibrary(mac.usual, making: true)
        let words = String(repeating: "acorn ", count: 80)
        let inputs = (0..<notes).map { #"{"kind":"note","text":"\#(words)\#($0)"}"# }
        let answer = try await ask(
            library, "items.add", #"{"inputs":[\#(inputs.joined(separator: ","))]}"#)
        try #require(answer.contains(#""status":"ok""#), "\(answer)")
        await library.close()
    }

    /// The answer of a library to a command of the app's.
    static func ask(_ library: TestLibrary, _ command: String, _ params: String) async throws
        -> String
    {
        let session = try await library.core.openSession(
            id: library.core.store.appClientID, name: "T", kind: .app, scopes: API.Scope.allCases)
        defer { session.close() }
        let request = #"{"v":1,"id":"t","command":"\#(command)","params":\#(params)}"#
        return String(decoding: await session.handle(Data(request.utf8)), as: UTF8.self)
    }

    @Test func isClosedAndTheWindowIsToldInTheOrderOfAnyOtherThatGoes() async throws {
        let mac = try Mac()
        try await Self.library(mac)
        try Self.damage(mac.usual)
        var configuration = LibrarySeat<TestLibrary>.Configuration(
            usual: mac.usual, notes: mac.notes, volumes: mac.disks, home: mac.home)
        configuration.saves = .seconds(3)
        let steps = Mutex<[String]>([])
        let first = Mutex<TestLibrary?>(nil)
        let seat = LibrarySeat<TestLibrary>(configuration) { url, _ in
            let library = try await Self.opened(url)
            first.withLock { $0 = library }
            return library
        }
        seat.beforeLettingGo { _ in
            // What is being typed can still be saved.
            let isOpen = first.withLock { $0?.isClosed == false }
            steps.withLock { $0.append(isOpen ? "typed words" : "typed words, too late") }
        }
        seat.onChange { event in
            if case .placeChanged(let change) = event {
                steps.withLock { $0.append(change.place.state.rawValue) }
            }
        }
        // The seat stands so a moment before it says so.
        for _ in 0..<4000 {
            if steps.withLock({ $0.last }) == "failed" { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        guard case .failed(let error) = seat.stand,
            case StoreError.integrityCheckFailed = error
        else {
            Issue.record("it says \(seat.stand)")
            return
        }
        #expect(first.withLock { $0?.isClosed } == true)
        let said = steps.withLock { $0 }
        #expect(said.filter { $0.hasPrefix("typed") } == ["typed words"])
        // The window goes by this order when it says that the library was closed (`heard`,
        // usePlace.ts). That it was open can have been told before anybody listened here.
        #expect(said.filter { !$0.hasPrefix("typed") }.suffix(2) == ["opening", "failed"])
        #expect(await seat.get().place.state == .failed)
        await seat.close()
        // The next start knows before it opens anything.
        let next = LibrarySeat<TestLibrary>(configuration) { url, _ in try await Self.opened(url) }
        await #expect(throws: StoreError.self) { try await next.library() }
        await next.close()
    }

    /// Nothing can be added while a part of the search index cannot be read, and opening mends that.
    @Test func oneWhoseSearchAloneIsBrokenIsOpenedAgainAtOnce() async throws {
        let mac = try Mac()
        try await Self.library(mac, notes: 100)
        try Self.breakPage(mac.usual, of: "item_search_content")
        let opened = Mutex<[TestLibrary]>([])
        let states = Mutex<[API.PlaceState]>([])
        let seat = LibrarySeat<TestLibrary>(
            .init(usual: mac.usual, notes: mac.notes, volumes: mac.disks, home: mac.home)
        ) { url, _ in
            let library = try await Self.opened(url)
            opened.withLock { $0.append(library) }
            return library
        }
        seat.onChange { event in
            if case .placeChanged(let change) = event {
                states.withLock { $0.append(change.place.state) }
            }
        }
        for _ in 0..<4000 {
            if opened.withLock({ $0.count }) == 2, seat.now != nil { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        let both = opened.withLock { $0 }
        try #require(both.count == 2)
        #expect(both[0].isClosed && seat.now === both[1])
        #expect(await both[1].core.lookedThrough() == .passed)
        #expect(states.withLock { !$0.contains(.failed) })
        let found = try await Self.ask(
            both[1], "items.query", #"{"filter":{"text":"acorn"},"limit":1}"#)
        #expect(found.contains(#""total":100"#), "\(found.prefix(300))")
        await seat.close()
    }

    /// The Inbox of a service.
    static func spool(_ host: ServiceComposition.Host) throws -> Spool {
        var limits = Spool.Limits()
        limits.minimumFreeBytes = 0
        let spool = Spool(root: host.service.folder.appending(path: "Inbox"), limits: limits)
        try spool.prepare()
        return spool
    }

    /// Saves a note as the browser extension does while Squurl is closed.
    static func queue(_ text: String, in spool: Spool) throws -> String {
        try spool.write(
            SpoolDraft(
                command: .itemsAdd,
                params: [
                    "inputs": .array([.object(["kind": .string("note"), "text": .string(text)])])
                ]))
    }

    /// The first start of a day finds the library damaged, and saves wait in the Inbox. They are not
    /// brought into a library that is then set aside: each comes into the copy that takes its place.
    @Test func whatIsQueuedIsNotLostWithADamagedLibrary() async throws {
        let mac = try Mac()
        try await Self.library(mac)
        let whole = try LibraryStore.open(at: mac.usual)
        let copy = try whole.snapshot()
        try await whole.close()
        try Self.damage(mac.usual)
        let socket = SocketLocation(
            supportFolder: mac.support.path(percentEncoded: false), fallbackFolder: nil)
        // Its process holds it for as long as it runs.
        let lock = try InstanceLock.acquire(socket)
        /// As the app starts: the library, and the service over it.
        func start(_ hold: Hold?) async throws -> (
            LibrarySeat<TestLibrary>, ServiceComposition, Spool
        ) {
            let seat = LibrarySeat<TestLibrary>(mac.configuration) { url, _ in
                try await Self.opened(url, hold: hold)
            }
            let host = ServiceComposition.Host(
                lock: lock, socket: socket,
                service: ClientService.Configuration(folder: mac.support), interface: { _ in })
            let service = try await seat.serve { stand in
                guard case .open(let library) = stand else { throw LibraryMissing.notThere }
                return try await ServiceComposition(core: library.core, host: host)
            }
            return (seat, service, try Self.spool(host))
        }
        func waiting(_ spool: Spool) throws -> Set<String> {
            Set(try spool.waiting() + spool.inProcessing())
        }

        let hold = Hold()
        let (seat, service, inbox) = try await start(hold)
        try service.service.makeExtensionClient()
        let queued = Set(try ["One", "Two", "Three"].map { try Self.queue($0, in: inbox) })
        hold.go()
        for _ in 0..<4000 {
            if case .failed = seat.stand { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        guard case .failed = seat.stand else {
            Issue.record("it says \(seat.stand)")
            return
        }
        #expect(try waiting(inbox) == queued)
        #expect(try inbox.failedEntries().isEmpty)
        #expect(service.service.activeExtension() != nil, "what is queued has nobody to run as")
        await service.stop()
        await seat.close()

        try LibraryStore.restore(libraryAt: mac.usual, from: copy)
        let (next, serving, same) = try await start(nil)
        for _ in 0..<6000 {
            if try waiting(same).isEmpty { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(try waiting(same).isEmpty && same.failedEntries().isEmpty)
        let library = try await next.library()
        let found = try await Self.ask(library, "items.query", #"{"filter":{},"limit":1}"#)
        #expect(found.contains(#""total":4"#), "\(found.prefix(300))")
        await serving.stop()
        await next.close()
    }

    /// With the extension on in no browser its client goes as the library opens, once what it had queued
    /// was imported. That waits for the look, and the client with it; the opening does not.
    @Test func whatTheExtensionQueuedComesInBeforeItsClientGoes() async throws {
        let (folder, making) = try ServiceCompositionTests.open()
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = making.store.package.root
        try await making.store.close()
        _ = try Self.ask(url.appending(path: "squurl.db"), "\(Self.longAgo) SELECT 2")
        let hold = Hold()
        let library = try await Self.opened(url, hold: hold)
        let core = library.core
        let host = try ServiceCompositionTests.host(folder)
        let composition = try await ServiceComposition(core: nil, missing: .moving, host: host)
        let service = composition.service
        try service.makeExtensionClient()
        let spool = try Self.spool(host)
        let id = try Self.queue("Kept", in: spool)
        await composition.attach(core)
        await composition.attached()
        #expect(!core.store.isLookedThrough)
        #expect(try spool.waiting() == [id])
        #expect(service.activeExtension() != nil, "what is queued has nobody to run as")
        hold.go()
        #expect(await core.lookedThrough() == .passed)
        for _ in 0..<6000 {
            if service.activeExtension() == nil { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(service.activeExtension() == nil)
        #expect(try spool.waiting().isEmpty && spool.inProcessing().isEmpty)
        #expect(try spool.failedEntries().isEmpty)
        let found = try await Self.ask(library, "items.query", #"{"filter":{},"limit":1}"#)
        #expect(found.contains(#""total":1"#), "\(found.prefix(300))")
        await composition.stop()
        await library.close()
    }

    @Test func oneThatIsWholeStaysOpen() async throws {
        let mac = try Mac()
        try await Self.library(mac)
        _ = try Self.ask(mac.usual.appending(path: "squurl.db"), "\(Self.longAgo) SELECT 2")
        let seat = LibrarySeat<TestLibrary>(
            .init(usual: mac.usual, notes: mac.notes, volumes: mac.disks, home: mac.home)
        ) { url, _ in try await Self.opened(url) }
        let library = try await seat.library()
        #expect(await library.core.lookedThrough() == .passed)
        #expect(seat.now === library)
        await seat.close()
    }
}
