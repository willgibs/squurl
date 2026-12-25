import Foundation
import GRDB
import SquurlIngest
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The app sits in the menu bar for days. With nothing to do its core does nothing, and whatever
/// gives it something to do wakes it.
///
/// One at a time: one test says for macOS that the machine changed, which every core here hears.
@Suite(.serialized) struct IdleCoreTests {
    /// A core with the app's own settings, but for how long after a write ingest looks round.
    /// `doings` counts what it asks its library, and how often its queues look up from their sleep
    /// (each turn asks why it should pause).
    private func core(
        _ dir: TempDir, _ doings: Doings = Doings(), analyzer: any PictureAnalyzing,
        paused: PauseSwitch = PauseSwitch()
    ) throws -> Core {
        var options = LibraryStore.OpenOptions(dailySnapshot: false)
        options.prepare = { db in db.trace { _ in doings.note() } }
        let store = try LibraryStore.create(
            at: dir.url.appending(path: "Test.squurllibrary"), name: "Test", options: options)
        let reason: @Sendable () -> IngestPauseReason? = {
            doings.note()
            return paused.reason()
        }
        return Core(
            store: store,
            ingest: IngestConfiguration(
                reconcileInterval: .milliseconds(100), pauseReason: reason),
            analysis: AnalysisConfiguration(analyzer: analyzer, pauseReason: reason))
    }

    private func app(_ core: Core) async throws -> Session {
        try await core.openSession(
            id: core.store.appClientID, name: "app", kind: .app, scopes: Harness.allScopes)
    }

    private func add(_ session: Session, _ data: Data) async throws -> String {
        let reply = try await session.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": data.base64EncodedString()]
                ]
            ])
        let outcomes = reply.result["outcomes"] as? [[String: Any]]
        return try #require(outcomes?.first?["id"] as? String)
    }

    private func waitUntil(_ reached: () async throws -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        while ContinuousClock.now < end {
            if try await reached() { return true }
            try await Task.sleep(for: .milliseconds(20))
        }
        return false
    }

    /// Low Power Mode, which can last for days, included.
    @Test(arguments: [false, true])
    func withNothingToDoItDoesNothing(lowPower: Bool) async throws {
        let dir = try TempDir()
        let doings = Doings()
        let pause = PauseSwitch()
        let core = try core(dir, doings, analyzer: StubAnalyzer(), paused: pause)
        try await core.start()
        let app = try await app(core)
        _ = try await add(app, Pictures.png(bands: [(0x336699, 1)]))
        let read = try await waitUntil { try await core.store.analysisPendingCount() == 0 }
        #expect(read)
        pause.on.withLock { $0 = lowPower }
        #expect(doings.count > 0)
        #expect(try await doings.cease(for: .seconds(2)))
        await core.stop()
        try await core.store.close()
    }

    /// Nothing asks again and again whether a pause is over: macOS says so. A program adds the picture
    /// here: what a person adds does not wait for the end of a pause.
    @Test func workPausedByTheMachineGoesOnWhenMacOSSaysItMay() async throws {
        let dir = try TempDir()
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let core = try core(dir, analyzer: StubAnalyzer(), paused: pause)
        try await core.start()
        let program = try await core.openSession(
            id: .generate(), name: "terminal", kind: .cli, scopes: [.read, .add])
        let id = try await add(program, Pictures.png(bands: [(0x336699, 1)]))
        try await Task.sleep(for: .milliseconds(300))
        #expect(try await core.store.ingestTarget(ItemID(unchecked: id))?.state == .pending)
        pause.on.withLock { $0 = false }
        NotificationCenter.default.post(name: .NSProcessInfoPowerStateDidChange, object: nil)
        #expect(await core.waitUntilIngestIdle(timeout: .seconds(60)))
        // Made and read: the picture's queue was paused by the same switch.
        let read = try await waitUntil { try await core.store.analysisPendingCount() == 0 }
        #expect(read)
        await core.stop()
        try await core.store.close()
    }

    /// An add undone before its picture was read, and done again, is read: with its previews still
    /// there ingest has nothing to make, and of a file that cannot be read it says nothing.
    @Test(arguments: [true, false])
    func anItemBroughtBackUnreadIsRead(readable: Bool) async throws {
        let dir = try TempDir()
        let analyzer = RecordingAnalyzer(delay: .zero)
        let core = try core(dir, analyzer: analyzer)
        try await core.start()
        await core.analysis.stop()
        let app = try await app(core)
        let picture = Pictures.png(bands: [(0x336699, 1)])
        let id = try await add(app, readable ? picture : Data(picture.prefix(20)))
        #expect(await core.waitUntilIngestIdle(timeout: .seconds(60)))
        let state = try await core.store.ingestTarget(ItemID(unchecked: id))?.state
        #expect(state == (readable ? .ready : .failed))
        #expect(analyzer.order.isEmpty)

        // The queue starts on a library without the item, so only its return can name it.
        let added = try #require(try await core.store.activity(limit: 1).first)
        let undone = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": added.id.rawValue]])
        #expect(undone.ok)
        core.analysis.start()
        try await Task.sleep(for: .milliseconds(200))
        let undo = try #require((undone.result["activityIds"] as? [String])?.first)
        let redone = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": undo]])
        #expect(redone.ok)
        let read = try await waitUntil { analyzer.order == [id] }
        #expect(read)
        await core.stop()
        try await core.store.close()
    }
}
