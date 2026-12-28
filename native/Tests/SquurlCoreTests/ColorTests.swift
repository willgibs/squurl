import Foundation
import GRDB
import SquurlIngest
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Pictures of a color (contract 0.22.0) in the Swift core: the shared list both cores read,
/// Sharma's pairs, and every case of CN1's point 8(d) with palettes written straight into a
/// temporary library's `item_colors` beside a done analysis.
@Suite struct ColorTests {
    /// The picked color of the cases: 0xBA6C73. Its pairs in color-pairs.json give 14.4 and 14.5.
    static let picked = 12_217_459
    static let at144 = 10_453_106
    static let at145 = 12_879_983
    static let at53 = 12_287_109
    static let at134 = 11_099_274
    static let far = 0x00FF00

    static func list() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "packages/api/conformance/color-pairs.json")
        return try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    }

    /// Items written straight into the tables, each added a second after the last (or all at
    /// once with `sameTime`). A palette of `(color, weight)` gets a done analysis; nil leaves
    /// the item unread.
    static func seed(
        _ store: LibraryStore, _ palettes: [[(Int, Double)]?], sameTime: Bool = false
    ) async throws -> [String] {
        try await store.pool.write { db in
            let start = Date(timeIntervalSince1970: 1_700_000_000)
            var ids: [String] = []
            for (n, palette) in palettes.enumerated() {
                let id = ItemID.generate(at: start.addingTimeInterval(Double(n))).rawValue
                let millis =
                    Int64(start.timeIntervalSince1970 * 1000) + (sameTime ? 0 : Int64(n) * 1000)
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, original_path, ingest_state, width, height,
                                           added_at, updated_at, view_count, rev)
                        VALUES (?, 'image', ?, 'ready', 40, 30, ?, ?, 0, 0)
                        """, arguments: [id, "originals/\(n).png", millis, millis])
                if let palette {
                    try db.execute(
                        sql:
                            "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, 'done', ?)",
                        arguments: [id, millis])
                    for (idx, (color, weight)) in palette.enumerated() {
                        try db.execute(
                            sql: """
                                INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                                VALUES (?, ?, ?, 0, 0, 0, ?, 0)
                                """,
                            arguments: [id, idx, String(format: "#%06X", color), weight])
                    }
                }
                ids.append(id)
            }
            return ids
        }
    }

    static func ids(_ reply: Reply) -> [String] {
        (reply.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
    }

    @Test func theSharedListsPairsAndBins() throws {
        let list = try Self.list()
        let pairs = try #require(list["pairs"] as? [[Double]])
        let bins = try #require(list["bins"] as? [[Int]])
        #expect(pairs.count >= 40 && bins.count >= 30)
        for pair in pairs {
            let got = Double(Colors.tenths(Colors.lab(Int(pair[0])), Colors.lab(Int(pair[1])))) / 10
            #expect(got == pair[2], "\(pair)")
        }
        for bin in bins {
            #expect(Colors.bin(Colors.oklab(bin[0])) == bin[1], "\(bin)")
        }
    }

    @Test func theSharedListsNamesAndVividColors() throws {
        let list = try Self.list()
        let names = try #require(list["names"] as? [[Any]])
        let vivid = try #require(list["vivid"] as? [[Any]])
        #expect(names.count >= 60 && vivid.count >= 100)
        for row in names {
            let color = try #require(row[0] as? Int)
            let named = NamedColor(color)
            #expect(named.name == row[1] as? Int && named.vivid == row[2] as? Int, "\(row)")
        }
        for row in vivid {
            let (picked, entry) = (try #require(row[0] as? Int), try #require(row[1] as? Int))
            let distance =
                Colors.sameName(NamedColor(picked), NamedColor(entry))
                ? Double(Colors.tenths(Colors.lab(picked), Colors.lab(entry), lightness: 2)) / 10
                : nil
            #expect(distance == row[2] as? Double, "\(row)")
        }
    }

    /// A picture is found by its one vivid color too, however small, after those full of the color,
    /// and by a color of the same name only.
    @Test func aSmallVividColorIsFoundLast() async throws {
        let h = try Harness()
        let (orange, handle, black, amber) = (0xF28C28, 0xCC501B, 0x0D0D0F, 0xF5A623)
        let ids = try await Self.seed(
            h.core.store,
            [
                [(black, 0.997), (handle, 0.003)],  // 0: a radio
                [(black, 0.997), (0xBA3129, 0.003)],  // 1: a ruby, red to anybody
                [(0x2A54E5, 0.96), (orange, 0.04)],  // 2: something more vivid
                [(0x8A8A8A, 1)],  // 3: gray
                [(black, 0.94), (amber, 0.06)],  // 4: full enough of it
                [(0x101010, 0.951), (orange, 0.049)],  // 5: nearer than the radio
            ])
        let app = try await h.session()
        let whole = try await app.send("items.query", ["filter": ["color": orange]])
        #expect(Self.ids(whole) == [ids[4], ids[5], ids[0]])
        var seen: [String] = []
        var reply = try await app.send("items.query", ["filter": ["color": orange], "limit": 1])
        while true {
            #expect(reply.ok, "\(reply.json)")
            seen += Self.ids(reply)
            guard let cursor = reply.result["cursor"] as? String else { break }
            reply = try await app.send("items.query", ["cursor": cursor, "limit": 1])
        }
        #expect(seen == [ids[4], ids[5], ids[0]])
        let red = try await app.send("items.query", ["filter": ["color": 0xD32F2F]])
        #expect(Self.ids(red) == [ids[1]])
        // Too weak to have a name: it finds only what is close to it.
        let brown = try await app.send("items.query", ["filter": ["color": 0x87573A]])
        #expect(Self.ids(brown).isEmpty)
    }

    @Test func sharmasPairsToFourDecimals() {
        typealias L = Colors.Lab
        let pairs: [(L, L, Double)] = [
            (L(l: 50, a: 2.6772, b: -79.7751), L(l: 50, a: 0, b: -82.7485), 2.0425),
            (L(l: 50, a: 0, b: 0), L(l: 50, a: -1, b: 2), 2.3669),
            (L(l: 50, a: 2.49, b: -0.001), L(l: 50, a: -2.49, b: 0.001), 7.1792),
            (L(l: 50, a: 2.49, b: -0.001), L(l: 50, a: -2.49, b: 0.0011), 7.2195),
            (L(l: 50, a: -0.001, b: 2.49), L(l: 50, a: 0.0009, b: -2.49), 4.8045),
            (L(l: 50, a: -0.001, b: 2.49), L(l: 50, a: 0.0011, b: -2.49), 4.7461),
            (L(l: 50, a: 2.5, b: 0), L(l: 73, a: 25, b: -18), 27.1492),
            (L(l: 50, a: 2.5, b: 0), L(l: 56, a: -27, b: -3), 31.9030),
            (
                L(l: 60.2574, a: -34.0099, b: 36.2677), L(l: 60.4626, a: -34.1751, b: 39.4387),
                1.2644
            ),
            (L(l: 61.2901, a: 3.7196, b: -5.3901), L(l: 61.4292, a: 2.2480, b: -4.9620), 1.8731),
            (L(l: 90.8027, a: -2.0831, b: 1.4410), L(l: 91.1528, a: -1.6435, b: 0.0447), 1.4441),
        ]
        for (p, q, want) in pairs {
            #expect(abs(Colors.ciede2000(p, q) - want) < 0.00005, "\(p) \(q)")
        }
    }

    /// No palette; share 49 beside 50; 14.4 beside 14.5; two entries within T (the nearest counts
    /// and its share orders); the default order; a color with newest; nearest_color alone.
    @Test func theConditionAndTheOrder() async throws {
        let h = try Harness()
        let (p, far) = (Self.picked, Self.far)
        let ids = try await Self.seed(
            h.core.store,
            [
                [(p, 0.951), (far, 0.049)],  // 0: distance 0, share 951
                [(far, 0.951), (p, 0.049)],  // 1: share 49, never
                [(far, 0.95), (p, 0.05)],  // 2: distance 0, share 50
                [(Self.at144, 0.6), (far, 0.4)],  // 3: 14.4
                [(Self.at145, 0.6), (far, 0.4)],  // 4: 14.5, never
                nil,  // 5: no palette
                [(Self.at53, 0.3), (Self.at134, 0.7)],  // 6: 5.3 at share 300 counts
                [(Self.at53, 0.8), (Self.at134, 0.2)],  // 7: 5.3 at share 800
            ])
        let app = try await h.session()
        let nearest = try await app.send(
            "items.query", ["filter": ["color": p], "sort": "nearest_color"])
        #expect(nearest.ok, "\(nearest.json)")
        let order = [ids[0], ids[2], ids[7], ids[6], ids[3]]
        #expect(Self.ids(nearest) == order)
        #expect(nearest.result["total"] as? Int == 5)
        let unsorted = try await app.send("items.query", ["filter": ["color": p]])
        #expect(Self.ids(unsorted) == order)
        let newest = try await app.send(
            "items.query", ["filter": ["color": p], "sort": "newest"])
        #expect(Self.ids(newest) == [ids[7], ids[6], ids[3], ids[2], ids[0]])
        let oldest = try await app.send(
            "items.query", ["filter": ["color": p], "sort": "oldest"])
        #expect(Self.ids(oldest) == [ids[0], ids[2], ids[3], ids[6], ids[7]])

        let alone = try await app.send("items.query", ["sort": "nearest_color"])
        #expect(alone.code == "INVALID")
        #expect(alone.error["message"] as? String == "items.query: invalid request")
        #expect(alone.issues.count == 1)
        #expect(alone.issues.first?["path"] as? String == "$.params.sort")
        #expect(alone.issues.first?["message"] as? String == "nearest_color needs filter.color")
    }

    /// Equal distances, shares and added times across page edges: every page continues exactly,
    /// and a cursor whose keys do not fit its order expires.
    @Test func pagingNearestColorAcrossTies() async throws {
        let h = try Harness()
        let palettes: [[(Int, Double)]?] = (0..<9).map {
            $0 % 3 == 0 ? [(Self.picked, 0.5), (Self.far, 0.5)] : [(Self.picked, 1)]
        }
        let ids = try await Self.seed(h.core.store, palettes, sameTime: true)
        let app = try await h.session()
        let whole = try await app.send("items.query", ["filter": ["color": Self.picked]])
        let expected =
            ids.indices.filter { $0 % 3 != 0 }.map { ids[$0] }.reversed()
            + ids.indices.filter { $0 % 3 == 0 }.map { ids[$0] }.reversed()
        #expect(Self.ids(whole) == Array(expected))
        var seen: [String] = []
        var reply = try await app.send(
            "items.query", ["filter": ["color": Self.picked], "limit": 2])
        while true {
            #expect(reply.ok, "\(reply.json)")
            #expect(reply.result["total"] as? Int == 9)
            seen += Self.ids(reply)
            guard let cursor = reply.result["cursor"] as? String else { break }
            let parts = cursor.split(separator: ".")
            #expect(parts[3].split(separator: "~").count == 3)
            var wrong = parts.map(String.init)
            wrong[3] = "0"
            let expired = try await app.send(
                "items.query", ["cursor": wrong.joined(separator: ".")])
            #expect(expired.code == "CURSOR_EXPIRED")
            reply = try await app.send("items.query", ["cursor": cursor, "limit": 2])
        }
        #expect(seen == Array(expected))
    }

    /// A color narrows the pictures `items.similar` compares; the order stays the nearest
    /// picture first.
    @Test func similarWithAColor() async throws {
        let h = try Harness()
        let ids = try await seedPictures(
            h.core.store, (0..<5).map { ("done", SimilarTests.turned(Double($0) * 20)) })
        try await h.core.store.pool.write { db in
            for (n, id) in ids.enumerated() {
                try db.execute(
                    sql: """
                        INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                        VALUES (?, 0, ?, 0, 0, 0, 1, 0)
                        """,
                    arguments: [id, String(format: "#%06X", n % 2 == 0 ? Self.picked : Self.far)])
            }
        }
        let app = try await h.session()
        let all = try await SimilarTests.similar(app, ["id": ids[0]])
        #expect(all.ids == [ids[1], ids[2], ids[3], ids[4]])
        let red = try await SimilarTests.similar(
            app, ["id": ids[0], "filter": ["color": Self.picked]])
        #expect(red.ids == [ids[2], ids[4]])
    }

    /// The stored hex is read on bytes exactly as `Int(hex.trimmingCharacters(in: ["#"]),
    /// radix: 16)` in 0...0xFFFFFF read it.
    @Test func storedHexIsReadAsBefore() {
        let hexes = [
            "#BA6C73", "ba6c73", "##ff00ff#", "#FFFFFF", "#1000000", "-0", "+ff", "-1", "", "#",
            "+", "#12 34", "#ＦＦ", "#ffffffffffffffffffffffff", "-0000", "#ab\u{301}", "0x12",
        ]
        for hex in hexes {
            let before = Int(hex.trimmingCharacters(in: ["#"]), radix: 16).flatMap {
                (0...0xFF_FFFF).contains($0) ? $0 : nil
            }
            #expect(StoredColor(hex: hex, weight: 1)?.color == before, "\(hex)")
        }
        #expect(StoredColor(hex: "#BA6C73", weight: 0) == nil)
        #expect(StoredColor(hex: "#BA6C73", weight: .nan) == nil)
    }

    @Test func theLibrarysColors() async throws {
        #expect(Routes.table["library.colors"] != nil)
        let h = try Harness()
        let app = try await h.session()
        let empty = try await app.send("library.colors")
        #expect(empty.ok, "\(empty.json)")
        #expect((empty.result["colors"] as? [Any])?.isEmpty == true)

        let blue = 0x2050C0
        let ids = try await Self.seed(
            h.core.store,
            [
                [(Self.picked, 1)], [(Self.picked, 0.96), (blue, 0.04)], [(Self.picked, 1)],
                [(blue, 1)], [(blue, 1)], nil,
            ])
        #expect(try await app.send("items.hide", ["ids": [ids[2], ids[4]]]).ok)
        #expect(try await app.send("items.trash", ["ids": [ids[3]]]).ok)
        let some = try await app.send("library.colors")
        let colors = some.result["colors"] as? [[String: Any]] ?? []
        // The picked color weighs 1960 in two pictures; blue only 40, as the vivid color of one.
        #expect(colors.compactMap { $0["items"] as? Int } == [2, 1])
        let color = try #require(colors.first?["color"] as? Int)
        #expect(Colors.bin(Colors.oklab(color)) == Colors.bin(Colors.oklab(Self.picked)))

        // With a filter, those of what it finds: the hidden ones, and only what has the color.
        let hidden = try await app.send("library.colors", ["filter": ["scope": "hidden"]])
        let two = hidden.result["colors"] as? [[String: Any]] ?? []
        #expect(two.compactMap { $0["items"] as? Int } == [1, 1])
        let withBlue = try await app.send(
            "library.colors", ["filter": ["scope": "hidden", "color": blue]])
        let one = withBlue.result["colors"] as? [[String: Any]] ?? []
        #expect(one.count == 1 && one.first?["items"] as? Int == 1)
        let none = try await app.send("library.colors", ["filter": ["kinds": ["note"]]])
        #expect((none.result["colors"] as? [Any])?.isEmpty == true)

        // The shared list's colors, one picture each: the 12 heaviest bins, equal weights in bin order.
        let h2 = try Harness()
        let bins = try #require(try Self.list()["bins"] as? [[Int]])
        _ = try await Self.seed(h2.core.store, bins.map { [($0[0], 1)] })
        let every = try await (try await h2.session()).send("library.colors")
        let twelve = every.result["colors"] as? [[String: Any]] ?? []
        #expect(twelve.count == 12)
        let counts = Dictionary(grouping: bins, by: { $0[1] }).mapValues(\.count)
        let expectedBins = counts.keys.sorted {
            counts[$0]! != counts[$1]! ? counts[$0]! > counts[$1]! : $0 < $1
        }.prefix(12)
        let gotBins = twelve.compactMap { $0["color"] as? Int }.map { Colors.bin(Colors.oklab($0)) }
        #expect(gotBins == Array(expectedBins))
        #expect(twelve.map { $0["items"] as? Int } == expectedBins.map { counts[$0] })
    }

    /// 10,000 generated palettes of six colors: a color query (sixteen picks) and the library's
    /// colors, end to end through the session. Printed, never judged.
    @Test func tenThousandPalettesArePrinted() async throws {
        let h = try Harness()
        var generator = SystemRandomNumberGenerator()
        let palettes: [[(Int, Double)]?] = (0..<10_000).map { _ in
            (0..<6).map { _ in
                (Int.random(in: 0...0xFF_FFFF, using: &generator), Double.random(in: 0.01...1))
            }
        }
        _ = try await Self.seed(h.core.store, palettes)
        let app = try await h.session()
        let picks = (0..<16).map { $0 * 0x10_1010 + 0x0F_0F0F }
        var times: [Double] = []
        for pick in picks {
            let start = ContinuousClock.now
            let reply = try await app.send("items.query", ["filter": ["color": pick], "limit": 50])
            times.append((ContinuousClock.now - start) / .milliseconds(1))
            #expect(reply.ok)
        }
        let start = ContinuousClock.now
        let colors = try await app.send("library.colors")
        let library = (ContinuousClock.now - start) / .milliseconds(1)
        #expect(colors.ok)
        times.sort()
        print(
            "color timing at 10,000: query median \(times[8]) ms, worst \(times[15]) ms;"
                + " library.colors \(library) ms")
    }

    /// Equally near entries in one palette: the larger share counts, in either order.
    @Test func equallyNearTheLargerShareCounts() {
        let picked = Colors.lab(Self.picked)
        let entries = [(Self.picked, 300), (Self.picked, 600)].map {
            API.PaletteEntry(color: $0.0, share: $0.1)
        }
        #expect(Colors.match(entries, picked: picked) == ColorMatch(tenths: 0, share: 600))
        #expect(
            Colors.match(entries.reversed(), picked: picked) == ColorMatch(tenths: 0, share: 600))
    }

    /// The orders without a color keep their one-key cursor: the same text as before, a
    /// hand-made one still continues, and a cursor carried to another query's number expires.
    @Test func oneKeyCursorsAreUnchanged() async throws {
        let h = try Harness()
        let ids = try await Self.seed(h.core.store, Array(repeating: nil, count: 5))
        let app = try await h.session()
        for sort in ["newest", "oldest", "most_viewed"] {
            var seen: [String] = []
            var reply = try await app.send("items.query", ["sort": sort, "limit": 2])
            while let cursor = reply.result["cursor"] as? String {
                #expect(reply.ok, "\(reply.json)")
                seen += Self.ids(reply)
                let parts = cursor.split(separator: ".").map(String.init)
                #expect(parts.count == 5 && Int64(parts[3]) != nil, "\(cursor)")
                reply = try await app.send("items.query", ["cursor": cursor, "limit": 2])
            }
            seen += Self.ids(reply)
            #expect(Set(seen) == Set(ids) && seen.count == 5, "\(sort)")
        }
        let newest = try await app.send("items.query", ["sort": "newest", "limit": 1])
        let near = try await app.send(
            "items.query", ["filter": ["color": Self.picked], "limit": 1])
        let one = try #require(newest.result["cursor"] as? String).split(separator: ".")
        // No palette here: the color query has no next page, so build its cursor by hand.
        #expect(near.ok && near.result["cursor"] as? String == nil, "\(near.json)")
        let mine = try #require(Int(one[2]))
        let queries = h.core.queries
        let nearID = queries.remember(
            QueryCursors.Query(
                filter: API.ItemFilter(color: Self.picked), sort: .nearestColor),
            client: app.caller.id)
        #expect(nearID != mine)
        let crossed = try await app.send(
            "items.query", ["cursor": "\(one[0]).\(one[1]).\(nearID).\(one[3]).\(one[4])"])
        #expect(crossed.code == "CURSOR_EXPIRED")
        let back = try await app.send(
            "items.query", ["cursor": "\(one[0]).\(one[1]).\(mine).0~0~0.\(one[4])"])
        #expect(back.code == "CURSOR_EXPIRED")
        let bad = try await app.send(
            "items.query", ["cursor": "\(one[0]).\(one[1]).\(nearID).0~x~0.\(one[4])"])
        #expect(bad.code == "CURSOR_EXPIRED")
        // The store's own token for a one-key cursor reads and writes as before.
        let old = Data(#"{"key":5,"id":"x"}"#.utf8).base64EncodedString()
        let cursor = try #require(PageCursor(token: old))
        #expect(cursor.sortKeys == [5])
        #expect(PageCursor(token: cursor.token) == cursor)
        #expect(
            !String(decoding: Data(base64Encoded: cursor.token)!, as: UTF8.self).contains("rest"))
    }

    /// Stored palettes as nothing promises them: hexes that do not read, weights of 0, more
    /// than six colors, one color written twice, Lab columns that disagree with the hex, an
    /// analysis that is not done. Matching reads the contract palette from the hex only.
    @Test func hostilePalettes() async throws {
        let h = try Harness()
        let ids = try await Self.seed(h.core.store, Array(repeating: nil, count: 9))
        let p = String(format: "#%06X", Self.picked)
        let rows: [(Int, [(String, Double)])] = [
            (0, [("zz", 1), ("", 1), ("#GG0000", 1), ("#1000000", 1), (p.lowercased(), 0.5)]),
            (1, [(p, 0), ("#00FF00", 1)]),  // weight 0: no entry
            (
                2,
                [0x00FF00, 0x0000FF, 0x00FFFF, 0x008000, 0x000080, 0x808000].map {
                    (String(format: "#%06X", $0), 0.16)
                } + [(p, 0.04)]
            ),  // seventh: not in the palette
            (3, [(p, 0.03), (p.lowercased(), 0.03), ("#00FF00", 0.94)]),  // merged: share 60
            (4, [("#000000", 1)]),
            (5, [("#FFFFFF", 1)]),
            (6, [(p, 1)]),  // analysis failed: no palette
            (7, [("zz", 1), ("", 1)]),  // nothing reads: an empty palette
            (8, [(p, 1)]),  // no analysis row: no palette
        ]
        try await h.core.store.pool.write { db in
            for (n, colors) in rows {
                if n != 8 {
                    try db.execute(
                        sql:
                            "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, ?, 0)",
                        arguments: [ids[n], n == 6 ? "failed" : "done"])
                }
                for (idx, (hex, weight)) in colors.enumerated() {
                    // The stored Lab is the picked color's: it must never be read.
                    try db.execute(
                        sql: """
                            INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                            VALUES (?, ?, ?, 52.5, 30.6, 5.6, ?, 0)
                            """, arguments: [ids[n], idx, hex, weight])
                }
            }
        }
        let app = try await h.session()
        for (pick, want) in [
            (Self.picked, [ids[0], ids[3]]), (0, [ids[4]]), (0xFF_FFFF, [ids[5]]),
        ] {
            let reply = try await app.send("items.query", ["filter": ["color": pick]])
            #expect(reply.ok, "\(reply.json)")
            #expect(Self.ids(reply) == want, "\(pick)")
        }
        let colors = try await app.send("library.colors", [:])
        #expect(colors.ok, "\(colors.json)")
        let similar = try await app.send(
            "items.similar", ["id": ids[0], "filter": ["color": 0]])
        #expect(similar.ok || similar.code != nil)
    }

    /// A logo on nothing is found by its own ink. The color it says is that of its tile, by which
    /// nothing is found.
    @Test func aLogoIsFoundByItsInk() async throws {
        let h = try Harness()
        let folder = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../apps/workbench/src/shell/media/clear").standardizedFileURL
        var ids: [String: String] = [:]
        for name in ["logo-white", "logo-black", "logo-blue"] {
            ids[name] = try await h.core.ingest.add(
                file: folder.appending(path: "\(name).png")
            ).itemID.rawValue
        }
        try await h.core.ingest.start()
        #expect(await h.core.ingest.waitUntilIdle())
        // Only what has been read is looked at.
        for id in ids.values {
            try await h.core.store.recordAnalysis(
                ItemID(unchecked: id), AnalysisResult(text: "", textMethod: "test"))
        }
        let app = try await h.session()
        for (pick, want) in [
            (0xFF_FFFF, ["logo-white"]), (0x0B_0B0C, ["logo-black"]), (0x1F_4FFF, ["logo-blue"]),
            (0x80_8080, []),
        ] {
            let reply = try await app.send("items.query", ["filter": ["color": pick]])
            #expect(reply.ok, "\(reply.json)")
            #expect(Self.ids(reply) == want.compactMap { ids[$0] }, "\(want)")
        }
        let white = try #require(ids["logo-white"])
        let got = try await app.send("items.get", ["ids": [white]])
        let item = try #require((got.result["items"] as? [[String: Any]])?.first)
        #expect(item["color"] as? Int == Int(ClearGround.dark.rgb))
        await h.core.ingest.stop()
    }
}
