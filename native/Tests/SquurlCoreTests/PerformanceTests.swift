import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// items.query against 50,000 items, end to end through `Session.handle` (decode, query,
/// encode the whole envelope). The budget is 50 ms at p95; numbers from a loaded machine or a
/// debug build are upper bounds, so the test prints the timings and only guards against a
/// gross regression on the fastest run (any single run can be descheduled under load).
@Suite struct PerformanceTests {
    static let count = 50_000

    @Test func firstPageOfFiftyThousandItems() async throws {
        let h = try Harness()
        try await seed(h.core.store, count: Self.count)
        let app = try await h.session()

        let all = try await measure(app, [:])
        let text = try await measure(app, ["filter": ["text": "poster"]])
        print(
            "items.query, \(Self.count) items, first page: p50 \(ms(all.p50)) p95 \(ms(all.p95)); "
                + "text filter: p50 \(ms(text.p50)) p95 \(ms(text.p95)) (load \(load()))")
        #expect(all.fastest < 2.0 && text.fastest < 2.0)
    }

    /// Words in every script (contract 0.21.0): a phrase of characters written without spaces
    /// against 50,000 Japanese titles, and the time the migration takes to rebuild the index of
    /// those items. Printed; the guard is against a gross regression only, as above.
    @Test func aPhraseWithoutSpacesOnFiftyThousandItems() async throws {
        let h = try Harness()
        try await seed(h.core.store, count: Self.count) { index in
            index % 100 == 0 ? "東京タワーのポスター \(index)" : "額縁の写真 \(index)"
        }
        let started = Date()
        try await h.core.store.pool.write { db in try Schema.v14SearchScripts(db) }
        let rebuild = Date().timeIntervalSince(started)
        let app = try await h.session()

        let phrase = try await measure(app, ["filter": ["text": "タワー"]])
        let total = try await app.send("items.query", ["filter": ["text": "タワー"]])
        print(
            "items.query, \(Self.count) Japanese titles, phrase タワー: p50 \(ms(phrase.p50)) "
                + "p95 \(ms(phrase.p95)); index rebuilt in \(ms(rebuild)) (load \(load()))")
        #expect(total.result["total"] as? Int == Self.count / 100)
        #expect(phrase.fastest < 2.0)
    }

    /// An agent's search is recorded (contract 0.14.0): the same first page, 50 timed calls each
    /// after 3 untimed, by an agent (each call writes its read: the first a new activity, every
    /// later one merged into it) and by the app (not recorded). Printed; the guard is against a
    /// gross regression only, as above.
    @Test func anAgentsRecordedSearchOfFiftyThousandItems() async throws {
        let h = try Harness()
        try await seed(h.core.store, count: Self.count)
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Timer")

        let unrecorded = try await measure(app, [:], runs: 53)
        let recorded = try await measure(agent, [:], runs: 53)
        print(
            "items.query, \(Self.count) items, first page, median of 50: by an agent, recorded, "
                + "\(ms(recorded.p50)); by the app, not recorded, \(ms(unrecorded.p50)) "
                + "(load \(load()))")
        #expect(recorded.fastest < 2.0)
    }

    /// Several tags at once (contract 0.11.0): three tags and a word, beside one tag and the same
    /// word, one tag alone and three tags alone. Printed; the guard is on the fastest runs, as
    /// above: a word in a tag stays near the tag alone, which is quick (`QueryWorkTests` counts the
    /// steps), and three tags within twice one tag with the same word.
    @Test func threeTagsAndWordsOnFiftyThousandItems() async throws {
        let h = try Harness()
        try await seed(h.core.store, count: Self.count)
        let tags = try await tagEvery(h.core.store)
        let app = try await h.session()

        let one = try await measure(app, ["filter": ["tagIds": [tags[0]]]])
        let oneWord = try await measure(app, ["filter": ["tagIds": [tags[0]], "text": "poster"]])
        let three = try await measure(app, ["filter": ["tagIds": tags, "text": "poster"]])
        let threeAlone = try await measure(app, ["filter": ["tagIds": tags]])
        print(
            "items.query, \(Self.count) items: one tag p50 \(ms(one.p50)) p95 \(ms(one.p95)); "
                + "one tag and a word p50 \(ms(oneWord.p50)) p95 \(ms(oneWord.p95)); "
                + "three tags and a word p50 \(ms(three.p50)) p95 \(ms(three.p95)); "
                + "three tags p50 \(ms(threeAlone.p50)) p95 \(ms(threeAlone.p95)); "
                + "fastest \(ms(one.fastest)) \(ms(oneWord.fastest)) \(ms(three.fastest)) "
                + "(load \(load()))")
        #expect(oneWord.fastest <= 2 * one.fastest + 0.02)
        #expect(three.fastest <= 2 * oneWord.fastest + 0.02)
    }

    /// Three tags, on every 2nd, 3rd and 5th item, written straight into the tables.
    func tagEvery(_ store: LibraryStore) async throws -> [String] {
        let ids = (1...3).map { "tag_01JD3T0000000000000000000\($0)" }
        try await store.pool.write { db in
            for (n, id) in ids.enumerated() {
                try db.execute(
                    sql: "INSERT INTO tags (id, name, created_at, rev) VALUES (?, ?, 0, 0)",
                    arguments: [id, "t\(n)"])
            }
            try db.execute(
                sql: """
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT i.id, t.id, 'user', 0, 0 FROM items i JOIN tags t
                    ON (t.name = 't0' AND i.rid % 2 = 0) OR (t.name = 't1' AND i.rid % 3 = 0)
                       OR (t.name = 't2' AND i.rid % 5 = 0)
                    """)
        }
        return ids
    }

    func measure(_ session: Session, _ params: [String: Any], runs: Int = 25) async throws -> (
        p50: Double, p95: Double, fastest: Double
    ) {
        var times: [Double] = []
        for run in 0..<runs {
            let start = ContinuousClock.now
            let reply = try await session.send("items.query", params, id: "q\(run)")
            let elapsed = ContinuousClock.now - start
            #expect(reply.ok)
            if run >= 3 {  // warm-up
                times.append(
                    Double(elapsed.components.seconds)
                        + Double(elapsed.components.attoseconds) / 1e18)
            }
        }
        times.sort()
        return (times[times.count / 2], times[Int(Double(times.count - 1) * 0.95)], times[0])
    }

    func ms(_ seconds: Double) -> String { String(format: "%.1f ms", seconds * 1000) }

    func load() -> String {
        var averages = [Double](repeating: 0, count: 3)
        return getloadavg(&averages, 3) > 0 ? String(format: "%.1f", averages[0]) : "unknown"
    }

    /// Synthetic items written straight into the table (no feed or activity), as the store's
    /// own scale tests do.
    func seed(
        _ store: LibraryStore, count: Int,
        title: @escaping @Sendable (Int) -> String = {
            $0 % 100 == 0 ? "poster \($0)" : "frame \($0)"
        }
    ) async throws {
        try await store.pool.write { db in
            let insert = try db.makeStatement(
                sql: """
                    INSERT INTO items (id, kind, title, width, height, added_at, updated_at,
                                       view_count, rev)
                    VALUES (?, 'image', ?, ?, ?, ?, ?, 0, 0)
                    """)
            let start = Date(timeIntervalSince1970: 1_700_000_000)
            for index in 0..<count {
                let added = start.addingTimeInterval(Double(index))
                let millis = Int64(added.timeIntervalSince1970 * 1000)
                try insert.execute(arguments: [
                    ItemID.generate(at: added).rawValue,
                    title(index),
                    100 + index % 400, 100 + index % 300, millis, millis,
                ])
            }
        }
    }
}
