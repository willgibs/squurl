import Foundation
import GRDB
import SquurlIntelligence
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Real nearness: pictures made in the test, read on this Mac through the core's own queue
/// (one Vision request at a time, through `VisionLane`).
@Suite(.serialized) struct SimilarPicturesTests {
    @Test func nearCopiesComeBeforeAnUnrelatedPicture() async throws {
        let h = try Harness(
            analysis: AnalysisConfiguration(errorWait: .milliseconds(50), pauseReason: { nil }))
        try await h.core.start()
        let app = try await h.session()
        let harbor: [(rgb: UInt32, share: Double)] = [(0x2050C0, 0.6), (0xF2EEE4, 0.4)]
        let orchard: [(rgb: UInt32, share: Double)] = [
            (0xD03020, 0.25), (0x10A040, 0.5), (0xF0D020, 0.25),
        ]
        // Each copy is the same picture drawn a little smaller: other bytes, the same look.
        let pictures = [
            Pictures.png(width: 600, height: 400, bands: harbor, words: ["HARBOR"]),
            Pictures.png(width: 570, height: 380, bands: harbor, words: ["HARBOR"]),
            Pictures.png(width: 400, height: 600, bands: orchard, words: ["ORCHARD"]),
            Pictures.png(width: 380, height: 570, bands: orchard, words: ["ORCHARD"]),
        ]
        let add = try await app.send(
            "items.add",
            [
                "inputs": pictures.map {
                    ["kind": "data", "mime": "image/png", "base64": $0.base64EncodedString()]
                }
            ])
        let ids = (add.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        #expect(ids.count == 4)
        #expect(try await h.waitUntilAnalysed())

        for (start, copy) in [(0, 1), (1, 0), (2, 3), (3, 2)] {
            let found = try await SimilarTests.similar(app, ["id": ids[start]])
            #expect(found.state == "ready")
            #expect(found.ids.count == 3 && found.ids.first == ids[copy], "\(found)")
            #expect(found.distances == found.distances.sorted())
            #expect((found.distances.first ?? 2) < (found.distances.dropFirst().first ?? 0))
            print("similar: from picture \(start), distances \(found.distances)")
        }
        await h.core.stop()
    }
}

/// The time `items.similar` takes over 50,000 analyzed pictures with the database warm, end to
/// end through `Session.handle` (decode, the walk, encode). The budget is 150 ms; a loaded
/// machine says nothing about it, so the test is skipped when the load average is above the
/// number of cores, and it judges the fastest of ten runs.
@Suite(.serialized) struct SimilarTimingTests {
    static let count = 50_000

    static var load: Double {
        var averages = [Double](repeating: 0, count: 3)
        return getloadavg(&averages, 3) > 0 ? averages[0] : .infinity
    }

    /// `SQUURL_SIMILAR_TIMING=1` runs it whatever the load, to measure.
    static var quiet: Bool {
        ProcessInfo.processInfo.environment["SQUURL_SIMILAR_TIMING"] == "1"
            || load < Double(ProcessInfo.processInfo.activeProcessorCount)
    }

    /// 50,000 pictures, each read with a 768-byte vector of the real method (random bytes with
    /// the scale of a unit vector), written straight into the tables.
    static func seed(_ store: LibraryStore) async throws -> [String] {
        let method = VisionFeaturePrinter.method
        let header = ImageVector(
            method: method, scale: 1, components: [Int8](repeating: 1, count: 768)
        )
        .bytes.dropLast(768 + 4)
        return try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO models (id, name, version, dims, created_at, rev)
                    VALUES (?, 'image-vector', ?, 768, 0, 0)
                    """, arguments: [method, method])
            let item = try db.makeStatement(
                sql: """
                    INSERT INTO items (id, kind, original_path, ingest_state, width, height,
                                       added_at, updated_at, view_count, rev)
                    VALUES (?, 'image', 'originals/x.png', 'ready', 40, 30, ?, ?, 0, 0)
                    """)
            let analysis = try db.makeStatement(
                sql: """
                    INSERT INTO item_analysis (item_id, state, vector_method, analyzed_at)
                    VALUES (?, 'done', ?, 0)
                    """)
            let embedding = try db.makeStatement(
                sql:
                    "INSERT INTO embeddings (item_id, model_id, vector, created_at, rev) VALUES (?, ?, ?, 0, 0)"
            )
            var ids: [String] = []
            var codes = [UInt8](repeating: 0, count: 768)
            var scale = Data()
            withUnsafeBytes(of: (Float(1) / 2048).bitPattern.littleEndian) {
                scale.append(contentsOf: $0)
            }
            let start = Date(timeIntervalSince1970: 1_700_000_000)
            for n in 0..<count {
                let added = start.addingTimeInterval(Double(n))
                let id = ItemID.generate(at: added).rawValue
                let millis = Int64(added.timeIntervalSince1970 * 1000)
                arc4random_buf(&codes, codes.count)
                try item.execute(arguments: [id, millis, millis])
                try analysis.execute(arguments: [id, method])
                try embedding.execute(arguments: [id, method, header + scale + Data(codes)])
                ids.append(id)
            }
            return ids
        }
    }

    @Test(
        .enabled(
            if: SimilarTimingTests.quiet, "the machine is busy; a time measured now says nothing"))
    func fiftyThousandPicturesWithin150Milliseconds() async throws {
        let h = try Harness()
        let ids = try await Self.seed(h.core.store)
        let app = try await h.session()
        var times: [Double] = []
        for run in 0..<12 {
            let started = ContinuousClock.now
            let reply = try await app.send("items.similar", ["id": ids[run * 4_001]], id: "s\(run)")
            let took = ContinuousClock.now - started
            #expect(reply.ok)
            #expect((reply.result["rows"] as? [Any])?.count == 50)
            if run >= 2 {  // the first two warm the database
                times.append(
                    Double(took.components.seconds) + Double(took.components.attoseconds) / 1e18)
            }
        }
        times.sort()
        #if DEBUG
            let build = "debug"
        #else
            let build = "release"
        #endif
        print(
            String(
                format:
                    "items.similar, %d pictures, limit 50, %@ build: fastest %.1f ms, median %.1f ms (load %.1f)",
                Self.count, build, times[0] * 1000, times[times.count / 2] * 1000, Self.load))
        #expect(times[0] < 0.150)
    }
}
