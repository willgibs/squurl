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

    func measure(_ session: Session, _ params: [String: Any]) async throws -> (
        p50: Double, p95: Double, fastest: Double
    ) {
        var times: [Double] = []
        for run in 0..<25 {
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
    func seed(_ store: LibraryStore, count: Int) async throws {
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
                    index % 100 == 0 ? "poster \(index)" : "frame \(index)",
                    100 + index % 400, 100 + index % 300, millis, millis,
                ])
            }
        }
    }
}
