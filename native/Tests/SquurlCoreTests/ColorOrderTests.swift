import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The order `by_color` (packages/api/README.md, "By color") in the Swift core.
@Suite struct ColorOrderTests {
    @Test func theSharedListsPlaces() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "packages/api/conformance/color-order.json")
        let list = try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let palettes = try #require(list["palettes"] as? [[Any]])
        #expect(palettes.count >= 100)
        for entry in palettes {
            let colors = try #require(entry[0] as? [[Int]])
            let place = try #require(entry[1] as? Int)
            let palette = colors.map { API.PaletteEntry(color: $0[0], share: $0[1]) }
            #expect(ColorOrder.place(palette) == place, "\(colors)")
        }
    }

    /// `Palette.entries` written plainly: the shares in thousandths by the largest remainders, of
    /// at most six colors, none of them twice.
    private static func plain(_ colors: [StoredColor]) -> [API.PaletteEntry] {
        var weights: [(color: Int, weight: Double)] = []
        for color in colors {
            if let index = weights.firstIndex(where: { $0.color == color.color }) {
                weights[index].weight += color.weight
            } else {
                weights.append((color.color, color.weight))
            }
        }
        let kept = weights.enumerated().sorted {
            $0.element.weight != $1.element.weight
                ? $0.element.weight > $1.element.weight : $0.offset < $1.offset
        }.prefix(6).map(\.element)
        let total = kept.reduce(0) { $0 + $1.weight }
        guard total > 0 else { return [] }
        let exact = kept.map { $0.weight / total * 1000 }
        var shares = exact.map { Int($0.rounded(.down)) }
        let order = exact.indices.sorted {
            let (a, b) = (exact[$0] - Double(shares[$0]), exact[$1] - Double(shares[$1]))
            return a != b ? a > b : $0 < $1
        }
        for index in order.prefix(1000 - shares.reduce(0, +)) { shares[index] += 1 }
        let entries = zip(kept, shares).filter { $0.1 > 0 }.map {
            API.PaletteEntry(color: $0.0.color, share: $0.1)
        }
        return entries.enumerated().sorted {
            $0.element.share != $1.element.share
                ? $0.element.share > $1.element.share : $0.offset < $1.offset
        }.map(\.element)
    }

    @Test func aPalettesSharesAreWhatAPlainReadingSays() {
        let hexes = [
            "#FF0000", "#00ff00", "0000FF", "#101010", "#FEDCBA", "#808080", "#123456", "#654321",
        ]
        for _ in 0..<20_000 {
            let colors = (0..<Int.random(in: 0...8)).compactMap { _ -> StoredColor? in
                // Few colors and round weights, so that many are equal, and some next to nothing.
                let weights = [0.5, 0.25, 0.125, 1.0 / 3, 0.0001, 0.07, Double.random(in: 0...1)]
                return StoredColor(hex: hexes.randomElement()!, weight: weights.randomElement()!)
            }
            let palette = Palette.entries(colors)
            #expect(palette == Self.plain(colors), "\(colors)")
            #expect(palette.isEmpty || palette.reduce(0) { $0 + $1.share } == 1000)
        }
    }

    /// Pictures and what has none, page by page, and beside a color, which only filters.
    @Test func theOrderAndItsPages() async throws {
        let h = try Harness()
        let (red, orange, blue, gray) = (0xB3202A, 0xD06A28, 0x2348B0, 0x8A8A8A)
        let ids = try await ColorTests.seed(
            h.core.store,
            [
                [(gray, 1)],  // 0
                [(blue, 1)],  // 1
                nil,  // 2: not read yet
                [(0x141414, 0.9), (orange, 0.1)],  // 3: orange, though black covers most
                [(gray, 1)],  // 4: as 0, and newer
                [(red, 1)],  // 5
                nil,  // 6: as 2, and newer
            ])
        let wanted = [5, 3, 1, 4, 0, 6, 2].map { ids[$0] }
        let app = try await h.session()
        for limit in 1...8 {
            var found: [String] = []
            var params: [String: Any] = ["sort": "by_color", "limit": limit]
            while true {
                let page = try await app.send("items.query", params)
                #expect(page.ok, "\(page.json)")
                #expect(page.result["total"] as? Int == ids.count)
                found += ColorTests.ids(page)
                guard let cursor = page.result["cursor"] as? String else { break }
                params = ["cursor": cursor, "limit": limit]
            }
            #expect(found == wanted, "\(limit) at a time")
        }
        let filtered = try await app.send(
            "items.query", ["filter": ["color": gray], "sort": "by_color"])
        #expect(ColorTests.ids(filtered) == [ids[4], ids[0]])
        // Never the order when none is asked for.
        let plain = try await app.send("items.query", [:])
        #expect(ColorTests.ids(plain) == ids.reversed())
    }
}
