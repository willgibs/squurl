import Foundation
import GRDB
import SquurlIntelligence
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Pictures written straight into the tables with a stored analysis, as the store's scale tests
/// write items: `state` nil leaves a picture unread, and a vector is stored under its method.
func seedPictures(
    _ store: LibraryStore, _ pictures: [(state: String?, vector: ImageVector?)],
    insertOrder: [Int]? = nil
) async throws -> [String] {
    try await store.pool.write { db in
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        // Ids are made in order; rows go in `insertOrder`, so a row added later can have the lower id.
        let ids = pictures.indices.map {
            ItemID.generate(at: start.addingTimeInterval(Double($0))).rawValue
        }
        for n in insertOrder ?? Array(pictures.indices) {
            let picture = pictures[n]
            let added = start.addingTimeInterval(Double(n))
            let id = ids[n]
            let millis = Int64(added.timeIntervalSince1970 * 1000)
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, original_path, ingest_state, width, height,
                                       added_at, updated_at, view_count, rev)
                    VALUES (?, 'image', ?, 'ready', 40, 30, ?, ?, 0, 0)
                    """, arguments: [id, "originals/\(n).png", millis, millis])
            if let state = picture.state {
                try db.execute(
                    sql: """
                        INSERT INTO item_analysis (item_id, state, vector_method, analyzed_at)
                        VALUES (?, ?, ?, ?)
                        """, arguments: [id, state, picture.vector?.method, millis])
            }
            if let vector = picture.vector {
                try db.execute(
                    sql: """
                        INSERT OR IGNORE INTO models (id, name, version, dims, created_at, rev)
                        VALUES (?, 'image-vector', ?, ?, 0, 0)
                        """, arguments: [vector.method, vector.method, vector.dimension])
                try db.execute(
                    sql: """
                        INSERT INTO embeddings (item_id, model_id, vector, created_at, rev)
                        VALUES (?, ?, ?, 0, 0)
                        """, arguments: [id, vector.method, vector.bytes])
            }
        }
        return ids
    }
}

@Suite struct SimilarTests {
    /// A unit vector turned `degrees` away from the first axis, towards the second.
    static func turned(_ degrees: Double, method: String = "m1") -> ImageVector {
        var values = [Float](repeating: 0, count: 8)
        values[0] = Float(cos(degrees * .pi / 180))
        values[1] = Float(sin(degrees * .pi / 180))
        return ImageVector(method: method, values: values)!
    }

    static func similar(_ app: Session, _ params: [String: Any]) async throws -> (
        ids: [String], distances: [Double], state: String?
    ) {
        let reply = try await app.send("items.similar", params)
        #expect(reply.ok, "\(reply.json)")
        let rows = reply.result["rows"] as? [[Any]] ?? []
        return (
            rows.compactMap { $0.first as? String },
            (reply.result["distances"] as? [Any] ?? []).compactMap {
                ($0 as? NSNumber)?.doubleValue
            },
            reply.result["state"] as? String
        )
    }

    @Test func nearestFirstWithTheirDistancesAndOnlyTheStartingMethod() async throws {
        let h = try Harness()
        let ids = try await seedPictures(
            h.core.store,
            [
                ("done", Self.turned(0)), ("done", Self.turned(60)), ("done", Self.turned(10)),
                ("done", Self.turned(180)), ("done", Self.turned(30)),
                // The same direction under another method: never compared.
                ("done", Self.turned(0, method: "m2")),
            ])
        let app = try await h.session()
        let found = try await Self.similar(app, ["id": ids[0]])
        #expect(found.ids == [ids[2], ids[4], ids[1], ids[3]])
        let expected = [10.0, 30, 60, 180].map { 1 - cos($0 * .pi / 180) }
        #expect(found.distances.count == 4)
        for (got, want) in zip(found.distances, expected) { #expect(abs(got - want) < 0.005) }
        #expect(found.distances.last == 2)
        #expect(found.state == "ready")
        let two = try await Self.similar(app, ["id": ids[0], "limit": 2])
        #expect(two.ids == [ids[2], ids[4]])
        // From the other method's item, nothing of the first method is a candidate.
        let other = try await Self.similar(app, ["id": ids[5]])
        #expect(other.ids.isEmpty && other.state == "ready")
    }

    /// Equal as answered (four decimal places) are ordered by id, whichever row was added first.
    @Test func equalDistancesAreOrderedById() async throws {
        let h = try Harness()
        // The rows are stored in the reverse order of their ids: the lowest id has the highest rid.
        let ids = try await seedPictures(
            h.core.store,
            [
                ("done", Self.turned(0)), ("done", Self.turned(20)), ("done", Self.turned(20)),
                ("done", Self.turned(20.00001)),
            ], insertOrder: [0, 3, 2, 1])
        let app = try await h.session()
        let found = try await Self.similar(app, ["id": ids[0]])
        #expect(found.ids == [ids[1], ids[2], ids[3]])
        let one = try await Self.similar(app, ["id": ids[0], "limit": 2])
        #expect(one.ids == [ids[1], ids[2]])
    }

    /// The candidates are the items `items.query` finds for the same filter, in every scope and
    /// with none (every picture here has a vector of the method, so none is left out for that),
    /// whichever scope the starting item is in itself.
    @Test func theCandidatesAreWhatItemsQueryFindsInEveryScope() async throws {
        let h = try Harness()
        let ids = try await seedPictures(
            h.core.store, (0..<8).map { ("done", Self.turned(Double($0) * 20)) })
        let app = try await h.session()
        let made = try await app.send("collections.create", ["name": "Picks"])
        let picks = try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
        #expect(
            try await app.send("collections.addItems", ["id": picks, "itemIds": [ids[1], ids[2]]])
                .ok)
        #expect(try await app.send("items.hide", ["ids": [ids[3], ids[4]]]).ok)
        #expect(try await app.send("items.trash", ["ids": [ids[4], ids[5]]]).ok)
        for scope in [nil, "library", "unsorted", "hidden", "trash", "all"] as [String?] {
            let filter: [String: Any] = scope.map { ["scope": $0] } ?? [:]
            let query = try await app.send("items.query", ["filter": filter, "limit": 200])
            let queried = Set(
                (query.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String })
            #expect(!queried.isEmpty, "\(scope ?? "no scope")")
            for start in [ids[0], ids[1], ids[3], ids[4], ids[5]] {
                let found = try await Self.similar(
                    app, ["id": start, "limit": 200, "filter": filter])
                #expect(
                    Set(found.ids) == queried.subtracting([start]) && found.state == "ready",
                    "\(scope ?? "no scope") from \(start)")
            }
        }
    }

    @Test func pendingNoneAndWhereTheItemStands() async throws {
        let h = try Harness()
        let ids = try await seedPictures(
            h.core.store,
            [
                ("done", Self.turned(0)), ("done", Self.turned(20)), ("failed", nil),
                (nil, nil), ("done", nil),
            ])
        let app = try await h.session()
        // An unread picture among the candidates: the rows found so far, and pending.
        let start = try await Self.similar(app, ["id": ids[0]])
        #expect(start.ids == [ids[1]] && start.state == "pending")
        #expect(try await Self.similar(app, ["id": ids[3]]).state == "pending")
        // Failed, or read with no vector: nothing to compare.
        for id in [ids[2], ids[4]] {
            let none = try await Self.similar(app, ["id": id])
            #expect(none.ids.isEmpty && none.distances.isEmpty && none.state == "none")
        }
        // A trashed item can be the start; as a candidate it follows the scope.
        try await app.send("items.trash", ["ids": [ids[1], ids[3]]])
        let trashedStart = try await Self.similar(app, ["id": ids[1]])
        #expect(trashedStart.ids == [ids[0]] && trashedStart.state == "ready")
        #expect(try await Self.similar(app, ["id": ids[0]]).ids.isEmpty)
        let inTrash = try await Self.similar(app, ["id": ids[0], "filter": ["scope": "trash"]])
        #expect(inTrash.ids == [ids[1]] && inTrash.state == "pending")
        let missing = try await app.send("items.similar", ["id": "itm_00000000000000000000000000"])
        #expect(missing.code == "NOT_FOUND")
    }
}
