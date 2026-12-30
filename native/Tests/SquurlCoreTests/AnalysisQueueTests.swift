import Foundation
import GRDB
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A stand-in whose labels reading hangs and ignores cancellation, as a stalled Vision request may.
final class HungLabels: PictureAnalyzing {
    let waiting = Mutex<CheckedContinuation<Void, Never>?>(nil)
    var method: String { "fake/v1" }
    func analyze(_ pictures: [URL]) async throws -> PictureOutcome { .failed("not asked") }
    func labels(_ pictures: [URL]) async throws -> [String] {
        await withCheckedContinuation { c in waiting.withLock { $0 = c } }
        return ["late"]
    }
}

/// A stand-in analyser that records what it was asked, how many ran at once, and answers by
/// the item id in the picture's file name.
final class RecordingAnalyzer: PictureAnalyzing {
    struct State {
        var order: [String] = []
        var running = 0
        var peak = 0
        /// Items whose labels alone were read (pictures read before labels were kept).
        var labelled: [String] = []
    }

    let state = Mutex(State())
    let delay: Duration
    let answer: @Sendable (String) async throws -> PictureOutcome
    let labelWords: [String]
    /// How long a reading goes on after it is cancelled, as Vision's own cancel may take.
    let linger: Duration

    init(
        delay: Duration = .milliseconds(20), labels: [String] = [], linger: Duration = .zero,
        answer: @escaping @Sendable (String) async throws -> PictureOutcome = { _ in
            .done(AnalysisResult(text: "QUOKKA\nlantern", textMethod: "fake/v1", languages: ["en"]))
        }
    ) {
        self.delay = delay
        self.labelWords = labels
        self.linger = linger
        self.answer = answer
    }

    func labels(_ pictures: [URL]) async throws -> [String] {
        let name = pictures.first?.lastPathComponent ?? ""
        state.withLock {
            $0.labelled.append(
                String(name.split(separator: "--").last?.split(separator: ".").first ?? ""))
        }
        return labelWords
    }

    var method: String { "fake/v1" }

    func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        let name = pictures.first?.lastPathComponent ?? ""
        let id = String(name.split(separator: "--").last?.split(separator: ".").first ?? "")
        state.withLock {
            $0.order.append(id)
            $0.running += 1
            $0.peak = max($0.peak, $0.running)
        }
        defer { state.withLock { $0.running -= 1 } }
        do {
            try await Task.sleep(for: delay)
        } catch {
            let linger = self.linger
            try? await Task.detached { try await Task.sleep(for: linger) }.value
            throw error
        }
        return try await answer(id)
    }

    var order: [String] { state.withLock { $0.order } }
    var labelled: [String] { state.withLock { $0.labelled } }
    var running: Int { state.withLock { $0.running } }
    var peak: Int { state.withLock { $0.peak } }
}

/// A switch the tests flip to pause the queue as Low Power Mode would.
final class PauseSwitch: Sendable {
    let on = Mutex(false)
    var reason: @Sendable () -> IngestPauseReason? {
        { [self] in on.withLock { $0 } ? .lowPower : nil }
    }
}

func analysisConfiguration(
    _ analyzer: any PictureAnalyzing, limit: Double = 30, pause: PauseSwitch = PauseSwitch()
) -> AnalysisConfiguration {
    AnalysisConfiguration(
        analyzer: analyzer, itemLimit: limit, errorWait: .milliseconds(50),
        pausedPoll: .milliseconds(20), pauseReason: pause.reason)
}

extension Harness {
    /// Adds distinct generated pictures in one request; their ids in input order.
    func addPictures(_ count: Int, _ session: Session, words: [String] = []) async throws
        -> [String]
    {
        let inputs = (0..<count).map { n -> [String: Any] in
            let data = Pictures.png(
                width: 40 + n, height: 30, bands: [(UInt32(0x204060 + n * 3), 1)], words: words,
                fontSize: 8)
            return ["kind": "data", "mime": "image/png", "base64": data.base64EncodedString()]
        }
        let reply = try await session.send("items.add", ["inputs": inputs])
        return (reply.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
    }

    /// Waits until nothing waits for analysis; false after `seconds`.
    func waitUntilAnalysed(_ seconds: Double = 600, core: Core? = nil) async throws -> Bool {
        let store = (core ?? self.core).store
        let end = ContinuousClock.now + .seconds(seconds)
        while ContinuousClock.now < end {
            if try await store.analysisPendingCount() == 0 { return true }
            try await Task.sleep(for: .milliseconds(20))
        }
        return false
    }
}

@Suite struct AnalysisQueueTests {
    @Test func oneAtATimeNewestFirstAndPausedUntilTheMachineAllows() async throws {
        let analyzer = RecordingAnalyzer()
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, pause: pause))
        try await h.core.start()
        let app = try await h.session()
        let ids = try await h.addPictures(6, app)
        #expect(ids.count == 6)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        try await Task.sleep(for: .milliseconds(200))
        // Paused: nothing read, all pending, and an add answered without waiting for it.
        #expect(analyzer.order.isEmpty)
        #expect(h.core.analysis.pauseReason == .lowPower)
        let info = try await app.send("library.info")
        #expect(info.result["analysisPendingCount"] as? Int == 6)
        let pending = try await app.send("items.get", ["ids": ids])
        let items = try #require(pending.result["items"] as? [[String: Any]])
        #expect(items.allSatisfy { $0["analysis"] as? String == "pending" && $0["palette"] == nil })

        pause.on.withLock { $0 = false }
        #expect(try await h.waitUntilAnalysed())
        #expect(analyzer.order == ids.reversed())
        #expect(analyzer.peak == 1)
        await h.core.stop()
    }

    /// One that stalled is told as still to be read, since it is, at the next start or some minutes on.
    @Test func aStalledOrFailedReadingFailsOnceAndIsNotTriedAgain() async throws {
        let stall = Mutex<String?>(nil)
        let analyzer = RecordingAnalyzer { id in
            if stall.withLock({ $0 }) == id {
                try await Task.sleep(for: .seconds(30))
            }
            return .failed("unreadable")
        }
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, limit: 0.3, pause: pause))
        try await h.core.start()
        let app = try await h.session()
        let ids = try await h.addPictures(2, app)
        stall.withLock { $0 = ids[1] }
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        pause.on.withLock { $0 = false }
        #expect(try await h.waitUntilAnalysed())
        try await Task.sleep(for: .milliseconds(300))
        #expect(analyzer.order == ids.reversed())
        let got = try await app.send("items.get", ["ids": ids])
        let items = try #require(got.result["items"] as? [[String: Any]])
        #expect(items.map { $0["analysis"] as? String } == ["failed", "pending"])
        #expect(items.allSatisfy { $0["imageTextLength"] == nil && $0["palette"] == nil })
        let text = try await app.send("items.imageText", ["ids": ids])
        #expect(text.result["none"] as? [String] == [ids[0]])
        #expect(text.result["pending"] as? [String] == [ids[1]])
        await h.core.stop()
    }

    @Test func quittingMidQueueResumesWhenTheLibraryOpensAgain() async throws {
        let analyzer = RecordingAnalyzer(delay: .milliseconds(150), linger: .milliseconds(300))
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, pause: pause))
        try await h.core.start()
        let app = try await h.session()
        let ids = try await h.addPictures(8, app)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        pause.on.withLock { $0 = false }
        while analyzer.order.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        await h.core.stop()
        let left = try await h.core.store.analysisPendingCount()
        #expect(left > 0 && left < 8)
        // `stop()` returns once the queue's loop has, without waiting for the reading in hand:
        // `Bounded.run` gives up on cancel and leaves it to end by itself, as a stalled Vision
        // request must not hold up a quit (aHungReadingNeitherBlocksStopNorWritesAfterIt), and
        // it stores nothing once cancelled. So the test waits for that reading to end before the
        // next core starts reading; `peak` counts readings of one queue at a time.
        while analyzer.running > 0 { try await Task.sleep(for: .milliseconds(10)) }

        let again = Core(store: h.core.store, analysis: analysisConfiguration(analyzer))
        try await again.start()
        #expect(try await h.waitUntilAnalysed(core: again))
        // Each picture read once, apart from the one in hand when the core stopped.
        #expect(Set(analyzer.order) == Set(ids))
        #expect(analyzer.order.count <= 9)
        #expect(analyzer.peak == 1)
        await again.stop()
    }

    /// A reading that hangs and ignores cancellation (as a stalled Vision request may) does not
    /// hold up the core's stop, and when it returns at last it writes nothing.
    @Test func aHungReadingNeitherBlocksStopNorWritesAfterIt() async throws {
        let hung = Mutex<CheckedContinuation<Void, Never>?>(nil)
        let analyzer = RecordingAnalyzer(delay: .zero) { _ in
            await withCheckedContinuation { c in hung.withLock { $0 = c } }
            return .done(AnalysisResult(text: "late", textMethod: "fake/v1"))
        }
        let h = try Harness(analysis: analysisConfiguration(analyzer))
        try await h.core.start()
        let app = try await h.session()
        _ = try await h.addPictures(1, app)
        while hung.withLock({ $0 }) == nil { try await Task.sleep(for: .milliseconds(10)) }
        let start = ContinuousClock.now
        await h.core.stop()
        #expect(ContinuousClock.now - start < .seconds(5))
        hung.withLock { $0 }?.resume()
        try await Task.sleep(for: .milliseconds(200))
        #expect(try await h.core.store.analysisPendingCount() == 1)
    }

    /// The same for the labels of a picture read before labels were kept: a hung reading does
    /// not hold up the stop, and when it returns at last it stores nothing.
    @Test func aHungLabelsReadingNeitherBlocksStopNorWritesAfterIt() async throws {
        let h = try Harness(analysis: analysisConfiguration(RecordingAnalyzer()))
        try await h.core.start()
        let app = try await h.session()
        let ids = try await h.addPictures(1, app)
        #expect(try await h.waitUntilAnalysed())
        await h.core.stop()
        try await h.core.store.pool.write { db in
            try db.execute(sql: "DELETE FROM item_text WHERE source = 'ai'")
        }
        let hung = HungLabels()
        let again = Core(store: h.core.store, analysis: analysisConfiguration(hung))
        try await again.start()
        while hung.waiting.withLock({ $0 }) == nil { try await Task.sleep(for: .milliseconds(10)) }
        let start = ContinuousClock.now
        await again.stop()
        #expect(ContinuousClock.now - start < .seconds(5))
        hung.waiting.withLock { $0 }?.resume()
        try await Task.sleep(for: .milliseconds(200))
        #expect(try await h.core.store.waiting(for: .labels).map(\.rawValue) == ids)
    }

    /// `analysis.ready` gathers as `media.ready` does: at most 1000 ids an event, each id once,
    /// the rest when the queue goes idle.
    @Test func theEventIsCappedAt1000AndSendsTheRestWhenIdle() {
        let events = Sent<[ItemID]>()
        let announcer = Gathering<Never>(time: .seconds(3600)) { ids, _ in events.add(ids) }
        announcer.sendNow()
        #expect(events.take().isEmpty)
        let ids = (0..<2500).map { ItemID(unchecked: String(format: "itm_%026d", $0)) }
        for id in ids.prefix(500) + ids.prefix(10) + ids.dropFirst(500) { announcer.note(id) }
        announcer.sendNow()
        let sent = events.take()
        #expect(sent.map(\.count) == [1000, 1000, 500])
        #expect(sent.flatMap(\.self) == ids)
        announcer.sendNow()
        #expect(events.take().isEmpty)
    }

    /// Notes which previews each picture had when it was read.
    private final class PreviewLister: PictureAnalyzing {
        let seen = Mutex<[[String]]>([])
        var method: String { "previews/v1" }

        func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
            let previews = pictures.dropFirst().map { $0.deletingPathExtension().lastPathComponent }
            seen.withLock { $0.append(previews) }
            return .done(AnalysisResult(text: "", textMethod: method))
        }
    }

    /// One of so many pixels is not opened whole but read from its largest preview, which is made last:
    /// the smallest, 256 pixels wide, is there first, and nobody can read a page of text in it.
    @Test func aVeryLargePictureIsReadOnceItsLargePreviewIsThere() async throws {
        #expect(LibraryStore.readWholeMax == ImageInput.maxDeclaredPixels)
        let analyzer = PreviewLister()
        let h = try Harness(
            analysis: AnalysisConfiguration(analyzer: analyzer, pauseReason: { nil }))
        try await h.core.start()
        let app = try await h.session()
        #expect(8000 * 5001 > LibraryStore.readWholeMax)
        let picture = Pictures.png(width: 8000, height: 5001).base64EncodedString()
        let input = ["kind": "data", "mime": "image/png", "base64": picture]
        #expect(try await app.send("items.add", ["inputs": [input]]).ok)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        let end = ContinuousClock.now + .seconds(300)
        while analyzer.seen.withLock({ $0.isEmpty }), ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(analyzer.seen.withLock { $0 } == [["thumb1536", "thumb768", "thumb256"]])
        await h.core.stop()
    }

    /// A picture read is announced (a search by its color shows it) while the next one's reading
    /// still runs, which can take as long as a reading may.
    @Test func aReadingIsAnnouncedWithoutWaitingForTheNext() async throws {
        let first = Mutex<String?>(nil)
        let nextEnded = Mutex(false)
        let analyzer = RecordingAnalyzer(delay: .zero) { id in
            if first.withLock({ $0 }) != id {
                // Until the core stops.
                defer { nextEnded.withLock { $0 = true } }
                try await Task.sleep(for: .seconds(600))
            }
            return .done(AnalysisResult(text: "", textMethod: "fake/v1"))
        }
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, pause: pause))
        try await h.core.start()
        let app = try await h.session()
        var events = app.events.makeAsyncIterator()
        let ids = try await h.addPictures(2, app)
        first.withLock { $0 = ids[1] }
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        pause.on.withLock { $0 = false }
        var announced: [String]?
        while announced == nil, let data = await events.next() {
            let event = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
            if event["event"] as? String == "analysis.ready" {
                announced = event["itemIds"] as? [String]
            }
        }
        #expect(announced == [ids[1]])
        #expect(!nextEnded.withLock { $0 })
        await h.core.stop()
    }

    /// Decision 10 on the Swift core: a pure black and a pure white picture each have one
    /// palette entry, the whole picture.
    @Test func aFlatPictureHasOnePaletteEntry() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        var ids: [String] = []
        for rgb: UInt32 in [0x000000, 0xFFFFFF] {
            let data = Pictures.png(width: 64, height: 48, bands: [(rgb, 1)])
            let add = try await app.send(
                "items.add",
                [
                    "inputs": [
                        ["kind": "data", "mime": "image/png", "base64": data.base64EncodedString()]
                    ]
                ])
            ids += (add.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
                $0["id"] as? String
            }
        }
        #expect(try await h.waitUntilAnalysed())
        let got = try await app.send("items.get", ["ids": ids])
        let items = try #require(got.result["items"] as? [[String: Any]])
        let palettes = items.map {
            ($0["palette"] as? [[String: Any]] ?? []).map { $0["color"] as? Int }
        }
        #expect(palettes == [[0x000000], [0xFFFFFF]])
        #expect(
            items.allSatisfy {
                ($0["palette"] as? [[String: Any]])?.first?["share"] as? Int == 1000
            })
        #expect(items.map { $0["color"] as? Int } == [0x000000, 0xFFFFFF])
        await h.core.stop()
    }

    @Test func fieldsTheReadCommandAndTheEvent() async throws {
        let analyzer = RecordingAnalyzer()
        let h = try Harness(analysis: analysisConfiguration(analyzer))
        try await h.core.start()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read, .add])
        var events = agent.events.makeAsyncIterator()
        let ids = try await h.addPictures(1, app)
        let note = try await app.notes(["never analysed"])
        var announced = false
        while !announced, let data = await events.next() {
            let event = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
            if event["event"] as? String == "analysis.ready" {
                #expect(event["itemIds"] as? [String] == ids)
                #expect(event["truncated"] as? Bool == false)
                announced = true
            }
        }
        let got = try await agent.send("items.get", ["ids": ids + note])
        let items = try #require(got.result["items"] as? [[String: Any]])
        #expect(items[0]["analysis"] as? String == "done")
        #expect(items[0]["imageTextLength"] as? Int == 14)
        let palette = try #require(items[0]["palette"] as? [[String: Any]])
        #expect(palette.count == 1 && palette[0]["share"] as? Int == 1000)
        #expect(palette[0]["color"] as? Int == 0x204060)
        #expect(items[1]["analysis"] == nil && items[1]["palette"] == nil)

        let read = try await agent.send(
            "items.imageText", ["ids": ids + note + ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4Z"]])
        #expect(read.ok)
        let texts = try #require(read.result["texts"] as? [[String: Any]])
        #expect(texts.first?["text"] as? String == "QUOKKA\nlantern")
        #expect(texts.first?["languages"] as? [String] == ["en"])
        #expect(read.result["none"] as? [String] == note)
        #expect(read.result["missing"] as? [String] == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4Z"])
        let search = try await agent.send("items.query", ["filter": ["text": "quokka"]])
        #expect((search.result["rows"] as? [[Any]])?.compactMap { $0.first as? String } == ids)
        let info = try await agent.send("library.info")
        #expect(info.result["analysisPendingCount"] as? Int == 0)
        await h.core.stop()
    }

    /// An added picture ends with what it shows: on the record, found by search, named `label`
    /// by "why it matched", and never a tag.
    @Test func anAddedPictureEndsWithLabels() async throws {
        let analyzer = RecordingAnalyzer { _ in
            .done(AnalysisResult(text: "", textMethod: "fake/v1", labels: ["polka dots"]))
        }
        let h = try Harness(analysis: analysisConfiguration(analyzer))
        try await h.core.start()
        let app = try await h.session()
        let ids = try await h.addPictures(1, app)
        #expect(try await h.waitUntilAnalysed())
        let got = try await app.send("items.get", ["ids": ids])
        let item = try #require((got.result["items"] as? [[String: Any]])?.first)
        #expect(item["labels"] as? [String] == ["polka dots"])
        #expect((item["tags"] as? [Any])?.isEmpty == true)
        let search = try await app.send("items.query", ["filter": ["text": "dots"]])
        #expect((search.result["rows"] as? [[Any]])?.compactMap { $0.first as? String } == ids)
        let matches = try await app.send("items.matches", ["text": "polka", "ids": ids])
        let match = try #require((matches.result["matches"] as? [[String: Any]])?.first)
        #expect(match["fields"] as? [String] == ["label"])
        #expect(match["imageTextSnippet"] == nil)
        let tags = try await app.send("tags.list")
        #expect((tags.result["tags"] as? [Any])?.isEmpty == true)
        #expect(analyzer.labelled.isEmpty)
        await h.core.stop()
    }

    /// A library an earlier build wrote and read (the December fixture, its pictures read with
    /// no labels kept) gets the labels of each picture once, in the background, named in
    /// `analysis.ready`, with neither `analysis` nor `rev` changing and nothing read again.
    @Test func picturesReadBeforeGetTheirLabelsOnce() async throws {
        let fixture = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../Fixtures/libraries/main-2026-12/Fixture.squurllibrary")
            .standardized
        let dir = try TempDir()
        let url = dir.url.appending(path: "Fixture.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.copyItem(at: fixture, to: url)
        let store = try LibraryStore.open(at: url, options: .init(dailySnapshot: false))
        // What the earlier build wrote for a picture it read: its reading, no labels row.
        let read = try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO item_analysis (item_id, state, text_method, text_length, analyzed_at, rev)
                    SELECT id, 'done', 'earlier/v1', 0, 0, 0 FROM items
                    WHERE \(LibraryStore.analysable)
                    """)
            return try String.fetchAll(
                db, sql: "SELECT item_id FROM item_analysis ORDER BY item_id")
        }
        #expect(read.count >= 2)
        let before = try await store.items(read.map { ItemID(unchecked: $0) })
        #expect(before.allSatisfy { $0.analysis?.labels == nil })

        let analyzer = RecordingAnalyzer(labels: ["polka dots"])
        let core = Core(store: store, analysis: analysisConfiguration(analyzer))
        let app = try await core.openSession(
            id: store.appClientID, name: "app", kind: .app, scopes: Harness.allScopes,
            options: SessionOptions())
        var events = app.events.makeAsyncIterator()
        try await core.start()
        var announced = Set<String>()
        while announced.count < read.count, let data = await events.next() {
            let event = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
            if event["event"] as? String == "analysis.ready" {
                announced.formUnion(event["itemIds"] as? [String] ?? [])
            }
        }
        #expect(announced == Set(read))
        try await Task.sleep(for: .milliseconds(200))
        #expect(analyzer.order.isEmpty)
        // Each picture once (the video's is its poster, named otherwise).
        #expect(analyzer.labelled.count == read.count)
        let after = try await store.items(read.map { ItemID(unchecked: $0) })
        #expect(after.map(\.rev) == before.map(\.rev))
        #expect(after.map(\.updatedAt) == before.map(\.updatedAt))
        #expect(
            after.allSatisfy {
                $0.analysis?.state == .done && $0.analysis?.labels == ["polka dots"]
            })
        let search = try await app.send("items.query", ["filter": ["text": "polka"]])
        #expect((search.result["rows"] as? [[Any]])?.count == read.count)
        await core.stop()
        try await store.close()
    }

    @Test func paletteMergesEqualColorsAndSharesAddUpTo1000() {
        func color(_ hex: String, _ weight: Double) -> PaletteColor {
            PaletteColor(hex: hex, l: 0, a: 0, b: 0, weight: weight)
        }
        #expect(
            Palette.entries([color("#000000", 0.5), color("#000000", 0.5)])
                == [API.PaletteEntry(color: 0, share: 1000)])
        let seven = (0..<8).map { color(String(format: "#0000%02X", $0), 1.0 / 8) }
        let entries = Palette.entries(seven)
        #expect(entries.count == 6)
        #expect(entries.reduce(0) { $0 + $1.share } == 1000)
        let thirds = Palette.entries([
            color("#FF0000", 1), color("#00FF00", 1), color("#0000FF", 1),
        ])
        #expect(thirds.map(\.share) == [334, 333, 333])
        #expect(Palette.entries([color("#zz", 1)]).isEmpty)
    }
}
