import Foundation
import SquurlIngest
import SquurlModels
import SquurlSpool
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A library that opened before its database was looked through: what waits for the look, and what
/// does not.
@Suite struct LookCoreTests {
    /// A library whose look is due, opened as the app opens it, with the look held until `go`.
    final class Open: Sendable {
        let dir: TempDir
        let core: Core
        private let hold = Hold()

        final class Hold: Sendable {
            let until = DispatchSemaphore(value: 0)
            let isOn = Mutex(false)
        }

        init(dailySnapshot: Bool = false) async throws {
            dir = try TempDir()
            let url = dir.url.appending(path: "Test.squurllibrary")
            let yesterday = LibraryStore.OpenOptions(
                dailySnapshot: false, clock: { Date(timeIntervalSinceNow: -25 * 3600) })
            try await LibraryStore.create(at: url, name: "Test", options: yesterday).close()
            var options = LibraryStore.OpenOptions(
                dailySnapshot: dailySnapshot, looksAfter: true)
            // One this small would be looked through before it opens.
            options.looksFirstFor = .zero
            let store = try LibraryStore.open(at: url, options: options)
            core = Core(
                store: store,
                analysis: AnalysisConfiguration(
                    analyzer: StubAnalyzer(), errorWait: .milliseconds(50), pauseReason: { nil }))
            // It takes its turn with the copies: who has it holds the look up.
            let hold = hold
            DispatchQueue.global().async {
                try? store.copies.inTurn {
                    hold.isOn.withLock { $0 = true }
                    hold.until.wait()
                }
            }
            while !hold.isOn.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(1)) }
            try await core.start()
        }

        func go() { hold.until.signal() }

        func session(_ kind: API.ClientKind) async throws -> Session {
            try await core.openSession(
                id: kind == .app ? core.store.appClientID : .generate(), name: kind.rawValue,
                kind: kind, scopes: kind == .app ? Harness.allScopes : [.read, .add])
        }

        func close() async throws {
            await core.stop()
            try await core.store.close()
        }
    }

    static var note: [String: Any] { ["inputs": [["kind": "note", "text": "Meanwhile"]]] }

    @Test func aPersonsWorkGoesThroughAndOthersOnlyReadUntilItHasPassed() async throws {
        let o = try await Open()
        o.core.waitsForLook.withLock { $0 = .milliseconds(50) }
        let (app, agent, tool, browser) = (
            try await o.session(.app), try await o.session(.agent), try await o.session(.cli),
            try await o.session(.extension)
        )
        #expect(try await app.send("items.add", Self.note).ok)
        #expect(try await browser.send("items.add", Self.note).ok)
        for session in [agent, tool] {
            #expect(try await session.send("items.query").ok)
            let refused = try await session.send("items.add", Self.note)
            #expect(refused.code == "LIBRARY_LOCKED")
            #expect(refused.error["retryable"] as? Bool == true)
        }
        o.go()
        #expect(await o.core.lookedThrough() == .passed)
        for session in [agent, tool] { #expect(try await session.send("items.add", Self.note).ok) }
        try await o.close()
    }

    /// An agent does not have to ask again when the look ends in time.
    @Test func aChangeThatWaitedGoesThroughOnceItHasPassed() async throws {
        let o = try await Open()
        let agent = try await o.session(.agent)
        async let added = agent.send("items.add", Self.note)
        while !o.core.store.look.isAwaited { try await Task.sleep(for: .milliseconds(1)) }
        o.go()
        #expect(try await added.ok)
        #expect(!o.core.store.look.isAwaited)
        try await o.close()
    }

    // MARK: What brings things in by itself

    /// What the browser queued while Squurl was closed. Its entry goes once it is in the library, so it
    /// waits until that is known to be whole.
    @Test func whatWasQueuedComesInOnceItHasPassed() async throws {
        let o = try await Open()
        var limits = Spool.Limits()
        limits.minimumFreeBytes = 0
        let client = InboxClient(
            id: .generate(), name: "Browser extension", kind: .extension, scopes: [.read, .add])
        let inbox = InboxImporter(
            core: o.core, spool: Spool(root: o.dir.url.appending(path: "Inbox"), limits: limits),
            clients: { _ in client })
        func waiting() throws -> [String] { try inbox.spool.waiting() + inbox.spool.inProcessing() }
        try inbox.spool.prepare()
        let id = try inbox.spool.write(
            SpoolDraft(
                command: .itemsAdd,
                params: [
                    "inputs": .array([.object(["kind": .string("note"), "text": .string("Kept")])])
                ]))
        try await inbox.start()
        await inbox.scan()
        #expect(try waiting() == [id])
        #expect(try await o.core.store.counts().library == 0)
        o.go()
        #expect(await o.core.lookedThrough() == .passed)
        // By itself: nothing new arrives that would call for it.
        for _ in 0..<6000 {
            if try waiting().isEmpty { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(try waiting().isEmpty)
        #expect(try await o.core.store.counts().library == 1)
        try await o.close()
    }

    /// A file in a watched folder goes to the Mac's Trash once the library has it, as every one from
    /// the iPhone does.
    @Test func aWatchedFileStaysWhereItIsUntilItHasPassed() async throws {
        let o = try await Open()
        let drop = o.dir.url.appending(path: "Drop", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: drop, withIntermediateDirectories: true)
        let place = drop.resolvingSymlinksInPath()
        let now = Mutex(Date(timeIntervalSince1970: 2_000_000_000))
        let trashed = Mutex<[String]>([])
        var configuration = FolderWatcher.Configuration(
            stateFile: o.dir.url.appending(path: "watch-state.json"))
        configuration.watch = false
        configuration.now = { now.withLock { $0 } }
        configuration.trash = { url in
            trashed.withLock { $0.append(url.lastPathComponent) }
            try FileManager.default.removeItem(at: url)
        }
        let watcher = FolderWatcher(core: o.core, configuration: configuration, arrived: { _ in })
        await watcher.watch([
            FolderWatcher.Folder(
                id: "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", path: place.path(percentEncoded: false),
                trash: true,
                client: InboxClient(id: .generate(), name: "iPhone", kind: .phone, scopes: [.add]))
        ])
        try Pictures.png(bands: [(0x112233, 1)]).write(to: place.appending(path: "photo.png"))
        func settle() async {
            await watcher.scan()
            now.withLock { $0 += 2 }
            await watcher.scan()
        }
        await settle()
        #expect(trashed.withLock { $0 }.isEmpty)
        #expect(try await o.core.store.counts().library == 0)
        o.go()
        #expect(await o.core.lookedThrough() == .passed)
        await settle()
        #expect(trashed.withLock { $0 } == ["photo.png"])
        #expect(try await o.core.store.counts().library == 1)
        try await o.close()
    }

    @Test func theDailyCopyIsTakenRightAfterItAndNotBefore() async throws {
        let o = try await Open(dailySnapshot: true)
        let app = try await o.session(.app)
        #expect(try await app.send("items.add", Self.note).ok)
        #expect(try LibraryStore.snapshots(libraryAt: o.core.store.package.root).isEmpty)
        o.go()
        #expect(await o.core.lookedThrough() == .passed)
        // Also with what was just written: who closes Squurl in a minute would never have one.
        for _ in 0..<6000 {
            guard try LibraryStore.snapshots(libraryAt: o.core.store.package.root).isEmpty else {
                break
            }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(
            try LibraryStore.snapshots(libraryAt: o.core.store.package.root).map(\.reason)
                == [.daily])
        try await o.close()
    }

    @Test func aCoreThatStopsLeavesItOwed() async throws {
        let o = try await Open(dailySnapshot: true)
        o.core.store.endLook()
        o.go()
        try await o.close()
        #expect(await o.core.lookedThrough() == .stopped)
        #expect(!o.core.store.isLookedThrough)
        #expect(try LibraryStore.snapshots(libraryAt: o.core.store.package.root).isEmpty)
    }

    @Test func aLibraryThatOwesNoneIsAsBefore() async throws {
        let h = try Harness()
        try await h.core.start()
        #expect(await h.core.lookedThrough() == .passed)
        await h.core.stop()
        try await h.core.store.close()
    }
}
