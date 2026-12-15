import Foundation
import GRDB
import SquurlIntelligence
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A reading that failed or ran out of time is not one that found nothing: it is tried again,
/// at most once per launch (items 6 and 7 of lane CE2).
@Suite struct AnalysisRetryTests {
    /// The labels row of `id`: nil when there is none, the stored text when there is.
    static func labelsRow(_ store: LibraryStore, _ id: String) async throws -> String? {
        try await store.pool.read { db in
            try String.fetchOne(
                db, sql: "SELECT text FROM item_text WHERE item_id = ? AND source = 'ai'",
                arguments: [id])
        }
    }

    /// Adds one picture, lets ingest finish while the queue is paused, and stores the reading an
    /// earlier pass made (done, no labels row), so the queue only reads its labels.
    static func readPicture(_ h: Harness, _ pause: PauseSwitch) async throws -> String {
        let app = try await h.session()
        let id = try #require(try await h.addPictures(1, app).first)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO item_analysis (item_id, state, text_method, text_length, analyzed_at, rev)
                    VALUES (?, 'done', 'fake/v1', 0, 0, 0)
                    """, arguments: [id])
        }
        return id
    }

    /// Waits until `analyzer` has read labels `count` times; false after a minute.
    static func waitForLabelled(_ analyzer: ScriptedLabels, _ count: Int) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        while ContinuousClock.now < end {
            if analyzer.labelled >= count { return true }
            try await Task.sleep(for: .milliseconds(20))
        }
        return false
    }

    @Test(arguments: ["fails", "times out"])
    func aLabelsReadingThatFailsLeavesNoRowAndIsTriedOncePerLaunch(_ how: String) async throws {
        let analyzer = ScriptedLabels { _ in
            if how == "fails" { throw AnalysisFailure(.failed, "the request failed") }
            try await Task.sleep(for: .seconds(30))
            return ["late"]
        }
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, limit: 0.3, pause: pause))
        try await h.core.start()
        let id = try await Self.readPicture(h, pause)
        pause.on.withLock { $0 = false }
        #expect(try await Self.waitForLabelled(analyzer, 1))
        // Many idle turns (50 ms each): the queue does not pick the picture again.
        try await Task.sleep(for: .milliseconds(800))
        #expect(analyzer.labelled == 1)
        #expect(try await Self.labelsRow(h.core.store, id) == nil)
        await h.core.stop()

        // A new launch reads it once more.
        let again = Core(store: h.core.store, analysis: analysisConfiguration(analyzer, limit: 0.3))
        try await again.start()
        #expect(try await Self.waitForLabelled(analyzer, 2))
        try await Task.sleep(for: .milliseconds(800))
        #expect(analyzer.labelled == 2)
        #expect(try await Self.labelsRow(h.core.store, id) == nil)
        await again.stop()
    }

    @Test(arguments: ["no picture loads", "unreadable", "nothing found"])
    func aPictureThatCannotBeReadOrShowsNothingStoresTheEmptyRow(_ how: String) async throws {
        let analyzer = ScriptedLabels { _ in
            if how == "unreadable" { throw AnalysisFailure(.unreadableImage, "too many pixels") }
            // No picture loads, or the reading found nothing: both answer no labels.
            return []
        }
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, pause: pause))
        try await h.core.start()
        let id = try await Self.readPicture(h, pause)
        pause.on.withLock { $0 = false }
        #expect(try await Self.waitForLabelled(analyzer, 1))
        try await Task.sleep(for: .milliseconds(400))
        #expect(try await Self.labelsRow(h.core.store, id) == "")
        await h.core.stop()

        let again = Core(store: h.core.store, analysis: analysisConfiguration(analyzer))
        try await again.start()
        try await Task.sleep(for: .milliseconds(600))
        #expect(analyzer.labelled == 1)
        await again.stop()
    }

    /// The main reading: labels that failed inside a done reading write no row, so the labels
    /// pass reads them once more; labels found empty write the empty row, as today.
    @Test(arguments: [true, false])
    func aDoneReadingWritesItsLabelsRowOnlyWhenTheLabelsPartAnswered(_ failed: Bool) async throws {
        let analyzer = RecordingAnalyzer(labels: ["later"]) { _ in
            .done(
                AnalysisResult(
                    text: "", textMethod: "fake/v1", labels: failed ? nil : []))
        }
        let h = try Harness(analysis: analysisConfiguration(analyzer))
        try await h.core.start()
        let app = try await h.session()
        let id = try #require(try await h.addPictures(1, app).first)
        #expect(try await h.waitUntilAnalysed())
        let end = ContinuousClock.now + .seconds(60)
        while try await Self.labelsRow(h.core.store, id) == nil, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        try await Task.sleep(for: .milliseconds(300))
        #expect(try await Self.labelsRow(h.core.store, id) == (failed ? "later" : ""))
        #expect(analyzer.labelled == (failed ? [id] : []))
        await h.core.stop()
    }

    /// What Vision's labels part answered, as the lane stores it: nil (try again) unless the
    /// picture itself could not be read.
    @Test func theLabelsPartsOutcomeDecidesWhetherARowIsWritten() {
        #expect(VisionPictureAnalyzer.labels(from: .done(["a"])) == ["a"])
        #expect(VisionPictureAnalyzer.labels(from: .done([])) == [])
        #expect(
            VisionPictureAnalyzer.labels(from: .failed(AnalysisFailure(.unreadableImage, "x")))
                == [])
        #expect(VisionPictureAnalyzer.labels(from: .failed(AnalysisFailure(.timedOut, "x"))) == nil)
        #expect(VisionPictureAnalyzer.labels(from: .failed(AnalysisFailure(.failed, "x"))) == nil)
        #expect(VisionPictureAnalyzer.labels(from: .skipped) == nil)
    }

    @Test func aReadingThatRanOutOfTimeIsReadAgainAtTheNextLaunch() async throws {
        let slow = Mutex(true)
        let ids = Mutex<[String]>([])
        let analyzer = RecordingAnalyzer { id in
            let all = ids.withLock { $0 }
            if id == all.first, slow.withLock({ $0 }) {
                try await Task.sleep(for: .seconds(30))
            }
            if all.count > 2, id == all[1] { return .failed("unreadableImage: too many pixels") }
            if all.count > 2, id == all[2] { return .failed("failed: the request failed") }
            return .done(AnalysisResult(text: "", textMethod: "fake/v1"))
        }
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, limit: 0.3, pause: pause))
        try await h.core.start()
        let app = try await h.session()
        let added = try await h.addPictures(3, app)
        ids.withLock { $0 = added }
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        pause.on.withLock { $0 = false }
        #expect(try await h.waitUntilAnalysed())
        try await Task.sleep(for: .milliseconds(600))
        // The same launch does not read any of them twice.
        #expect(analyzer.order.sorted() == added.sorted())
        let errors = try await h.core.store.pool.read { db in
            try String.fetchAll(
                db, sql: "SELECT error FROM item_analysis WHERE item_id = ?",
                arguments: [added[0]])
        }
        #expect(errors.first?.hasPrefix("timedOut:") == true)
        await h.core.stop()

        slow.withLock { $0 = false }
        let again = Core(store: h.core.store, analysis: analysisConfiguration(analyzer, limit: 0.3))
        try await again.start()
        let end = ContinuousClock.now + .seconds(60)
        while analyzer.order.count < 4, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        try await Task.sleep(for: .milliseconds(600))
        // Only the one that ran out of time is read again, once.
        #expect(analyzer.order.count == 4)
        #expect(analyzer.order.last == added[0])
        let got = try await app.send("items.get", ["ids": added])
        let items = try #require(got.result["items"] as? [[String: Any]])
        #expect(items.map { $0["analysis"] as? String } == ["done", "failed", "failed"])
        await again.stop()
    }

    /// Only a stored error that begins `timedOut:` is a passed limit: not one that holds it
    /// further in, not another case, not an empty or absent error.
    @Test func onlyAnErrorThatBeginsTimedOutIsReadAgain() async throws {
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(
            analysis: analysisConfiguration(RecordingAnalyzer(), pause: pause))
        try await h.core.start()
        let app = try await h.session()
        let ids = try await h.addPictures(6, app)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        let errors: [String?] = [
            "timedOut: the limit passed", "failed: timedOut: inside", "", nil, "TimedOut: x",
            "timedOut",
        ]
        try await h.core.store.pool.write { db in
            for (id, error) in zip(ids, errors) {
                try db.execute(
                    sql: """
                        INSERT INTO item_analysis (item_id, state, text_method, error, analyzed_at, rev)
                        VALUES (?, 'failed', 'fake/v1', ?, 0, 0)
                        """, arguments: [id, error])
            }
        }
        let found = try await h.core.store.timedOutAnalysisCandidates()
        #expect(found.map(\.id.rawValue) == [ids[0]])
        let left = try await h.core.store.timedOutAnalysisCandidates(
            excluding: [ItemID(unchecked: ids[0])])
        #expect(left.isEmpty)
        await h.core.stop()
    }
}

/// A stand-in whose main reading is never asked (every test stores the reading itself) and
/// whose labels reading answers as the test says, counting each time it is asked.
final class ScriptedLabels: PictureAnalyzing {
    let count = Mutex(0)
    let answer: @Sendable (URL?) async throws -> [String]

    init(answer: @escaping @Sendable (URL?) async throws -> [String]) { self.answer = answer }

    var method: String { "fake/v1" }
    var labelled: Int { count.withLock { $0 } }
    func analyze(_ pictures: [URL]) async throws -> PictureOutcome { .failed("not asked") }
    func labels(_ pictures: [URL]) async throws -> [String] {
        count.withLock { $0 += 1 }
        return try await answer(pictures.first)
    }
}
