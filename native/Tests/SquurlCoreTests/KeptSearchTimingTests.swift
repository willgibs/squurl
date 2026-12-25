import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What kept searches cost at 50,000 pictures, end to end through `Session.handle`: the list the
/// window reads at launch with none, 20 and 50 of them, the one read of their pictures, and the
/// shelf of each kind of condition. Skipped on a busy machine, which says nothing of a time; the
/// numbers are printed, and the guard is that the list and its pictures stay within one frame.
@Suite(.serialized) struct KeptSearchTimingTests {
    static let teal = 0x128C84

    @Test(
        .enabled(
            if: SimilarTimingTests.quiet, "the machine is busy; a time measured now says nothing"))
    func keptSearchesOnFiftyThousandPictures() async throws {
        let h = try Harness()
        let ids = try await SimilarTimingTests.seed(h.core.store)
        try await paint(h.core.store)
        let app = try await h.session()
        let tag = try await app.send(
            "tags.add", ["name": "poster", "itemIds": Array(ids.prefix(500))])
        let tagID = try #require((tag.result["tag"] as? [String: Any])?["id"] as? String)
        let made = try await app.send("collections.create", ["name": "Spaces"])
        let place = try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
        _ = try await app.send(
            "collections.addItems", ["id": place, "itemIds": Array(ids.suffix(500))])

        var said: [String] = []
        let none = try await time(app, "searches.list", [:])
        said.append("list of 0 \(none)")
        let kinds: [[[String: Any]]] = [
            [["type": "color", "color": Self.teal, "word": "teal"]],
            [["type": "tag", "id": tagID], ["type": "added", "range": "this_year"]],
            [["type": "collection", "id": place]],
            [["type": "like", "id": ids[7]]],
            [["type": "untagged"], ["type": "kinds", "kinds": ["image"]]],
        ]
        for n in 1...50 {
            let reply = try await app.send(
                "searches.create",
                ["name": "Search \(n)", "words": "n\(n)", "conditions": kinds[n % kinds.count]])
            #expect(reply.ok)
            if n == 20 { said.append("of 20 \(try await time(app, "searches.list", [:]))") }
        }
        let list = try await time(app, "searches.list", [:])
        said.append("of 50 \(list)")
        let pictures = try await time(app, "items.get", ["ids": Array(ids.prefix(20))])
        said.append("their 20 pictures \(pictures)")

        let shelves: [(String, [String: Any], String)] = [
            ("words", ["text": "poster"], "best_match"),
            ("color", ["color": Self.teal], "nearest_color"),
            ("color and words", ["color": Self.teal, "text": "poster"], "nearest_color"),
            ("tag", ["tagIds": [tagID]], "newest"),
            ("collection", ["collectionIds": [place]], "newest"),
            ("kind", ["kinds": ["image"]], "newest"),
            ("untagged", ["untagged": true], "newest"),
            ("dates", ["addedAfter": "2023-11-14T23:00:00.000Z"], "newest"),
        ]
        for (name, filter, sort) in shelves {
            let took = try await time(
                app, "items.query", ["filter": filter, "sort": sort, "limit": 60])
            said.append("\(name) \(took)")
        }
        said.append("like \(try await time(app, "items.similar", ["id": ids[7]]))")
        #if DEBUG
            let build = "debug"
        #else
            let build = "release"
        #endif
        print(
            "kept searches at \(ids.count) pictures, \(build) build, fastest and median: "
                + said.joined(separator: "; ")
                + String(format: " (load %.1f)", SimilarTimingTests.load))
        #expect(list.fastest < 0.016 && pictures.fastest < 0.016)
    }

    struct Took: CustomStringConvertible {
        let fastest: Double
        let median: Double
        var description: String {
            String(format: "%.1f / %.1f ms", fastest * 1000, median * 1000)
        }
    }

    private func time(
        _ app: Session, _ command: String, _ params: [String: Any], runs: Int = 22
    ) async throws -> Took {
        var times: [Double] = []
        for run in 0..<runs {
            let started = ContinuousClock.now
            let reply = try await app.send(command, params, id: "\(command)\(run)")
            let took = ContinuousClock.now - started
            #expect(reply.ok)
            if run >= 2 {  // the first two warm the database
                times.append(
                    Double(took.components.seconds) + Double(took.components.attoseconds) / 1e18)
            }
        }
        times.sort()
        return Took(fastest: times[0], median: times[times.count / 2])
    }

    /// Five colors and a title for each picture: one in twelve has teal, one in a hundred is a poster.
    private func paint(_ store: LibraryStore) async throws {
        let hexes = [
            "#128C84", "#BA6C73", "#1F2D3A", "#F2C230", "#FFFFFF", "#101010", "#7A4CE0", "#E84A7F",
            "#8AA05A", "#C7B299", "#4B6EA8", "#D9482B",
        ]
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE items SET title =
                        CASE WHEN rid % 100 = 0 THEN 'poster ' ELSE 'frame ' END || rid
                    """)
            for idx in 0..<5 {
                for (n, hex) in hexes.enumerated() {
                    try db.execute(
                        sql: """
                            INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                            SELECT id, ?, ?, 0, 0, 0, ?, 0 FROM items WHERE (rid + ?) % 12 = ?
                            """,
                        arguments: [idx, hex, 0.4 - 0.07 * Double(idx), idx * 5, n])
                }
            }
        }
    }
}
