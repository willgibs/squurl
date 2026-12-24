import Foundation
import SquurlCore
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlMCP

/// Pictures of a color and the library's colors (lane CN3), against a real `Core` on a
/// temporary library. Palettes and vectors are written through the store's own system writes,
/// so nothing depends on what reading a picture would find.
@Suite struct ColorToolsTests {
    static let blue = 0x1F6FEB
    static let nearBlue = 0x2470E0
    static let orange = 0xFF8800

    /// A two-component vector at `degrees` in the stored form `ImageVector.bytes` writes: format
    /// 1, the method's length and bytes, the dimension (UInt16 LE), the scale (Float32 LE), then
    /// one signed byte per component.
    static func vector(_ degrees: Double) -> Data {
        let components = [cos(degrees * .pi / 180), sin(degrees * .pi / 180)].map {
            Int8(clamping: Int(($0 * 127).rounded()))
        }
        let length = components.reduce(0.0) { $0 + Double($1) * Double($1) }.squareRoot()
        var data = Data([1, 2]) + Data("m1".utf8)
        withUnsafeBytes(of: UInt16(2).littleEndian) { data.append(contentsOf: $0) }
        withUnsafeBytes(of: Float(1 / length).bitPattern.littleEndian) {
            data.append(contentsOf: $0)
        }
        components.withUnsafeBytes { data.append(contentsOf: $0) }
        return data
    }

    /// Adds one picture per entry (each of its own size, so none is a duplicate), oldest first, each read as one color and one vector.
    static func seed(_ fixture: CoreFixture, _ h: Harness, _ pictures: [(String, Int, Double)])
        async throws -> [String]
    {
        var ids: [String] = []
        for (title, color, degrees) in pictures {
            let added = await h.call(
                "add_items",
                [
                    "inputs": [
                        [
                            "kind": "image", "mime": "image/png", "title": .string(title),
                            "base64": .string(
                                makeImage(width: 64 + ids.count).base64EncodedString()),
                        ]
                    ]
                ])
            let id = try #require(added.structured["outcomes"]?.array?.first?["id"]?.string)
            let item = try #require(ItemID(id))
            let hex = String(format: "#%06X", color)
            try await fixture.core.store.recordAppearance(
                item, placeholder: UInt32(color),
                palette: [PaletteColor(hex: hex, l: 0, a: 0, b: 0, weight: 1)])
            try await fixture.core.store.recordAnalysis(
                item,
                AnalysisResult(
                    text: "", textMethod: "t", vector: vector(degrees), vectorMethod: "m1",
                    vectorDimensions: 2))
            ids.append(id)
            try await Task.sleep(for: .milliseconds(5))
        }
        return ids
    }

    static func ids(_ result: ToolResult) -> [String] {
        result.structured["items"]?.array?.compactMap { $0["id"]?.string } ?? []
    }

    @Test func picturesOfAColorNearestFirst() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness()
        let ids = try await Self.seed(
            fixture, h,
            [
                ("Blue poster", Self.blue, 0), ("Bluish poster", Self.nearBlue, 90),
                ("Orange poster", Self.orange, 10), ("Blue card", Self.blue, 180),
            ])
        let color = JSON.int(Self.blue)

        // A color with no sort: nearest first (the exact ones, then the near one), not newest.
        let plain = await h.call("search_items", ["color": color])
        #expect(!plain.isError, "\(plain.json.serialized())")
        #expect(plain.schemaIssues.isEmpty, "\(plain.schemaIssues)")
        #expect(Set(Self.ids(plain).prefix(2)) == [ids[0], ids[3]])
        #expect(Self.ids(plain).last == ids[1])
        #expect(plain.structured["total"] == 3)

        // Words and a color: still nearest first.
        let worded = await h.call("search_items", ["text": "poster", "color": color])
        #expect(Self.ids(worded) == [ids[0], ids[1]])
        let newest = await h.call(
            "search_items", ["text": "poster", "color": color, "sort": "newest"])
        #expect(Self.ids(newest) == [ids[1], ids[0]])

        // The nearest-color order without a color is the core's INVALID.
        let alone = await h.call("search_items", ["sort": "nearest_color"])
        #expect(alone.isError)
        #expect(alone.errorCode == "INVALID")

        // find_similar: a color narrows the pictures compared.
        let similar = await h.call("find_similar", ["id": .string(ids[0])])
        #expect(Self.ids(similar) == [ids[2], ids[1], ids[3]], "\(similar.json.serialized())")
        let blueOnly = await h.call("find_similar", ["id": .string(ids[0]), "color": color])
        #expect(Self.ids(blueOnly) == [ids[1], ids[3]], "\(blueOnly.json.serialized())")
    }

    @Test func theLibrarysColors() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness()
        let empty = await h.call("library_colors")
        #expect(!empty.isError, "\(empty.json.serialized())")
        #expect(empty.schemaIssues.isEmpty, "\(empty.schemaIssues)")
        #expect(empty.structured == ["colors": []])
        #expect(empty.summary == "The library has no colors yet.")

        _ = try await Self.seed(
            fixture, h,
            [
                ("Blue", Self.blue, 0), ("Blue again", Self.blue, 0),
                ("Orange", Self.orange, 0),
            ])
        let result = await h.call("library_colors")
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        let colors = try #require(result.structured["colors"]?.array)
        #expect(colors.count == 2)
        #expect(colors.map { $0["items"] } == [2, 1])
        #expect(Set(colors.compactMap { $0.object.map { Set($0.keys) } }) == [["color", "items"]])
        let lines = colors.map {
            String(format: "#%06x", $0["color"]?.int ?? -1) + ": "
                + ($0["items"] == 1 ? "1 picture" : "\($0["items"]?.int ?? 0) pictures")
        }
        #expect(result.summary == lines.joined(separator: "\n"))
        #expect(result.summary.hasSuffix(": 1 picture"))
        #expect(result.summary == "#1f6feb: 2 pictures\n#ff8800: 1 picture")
    }

    /// The sentences an agent reads are the contract's, word for word (they are doc comments in
    /// packages/api, so no generated file carries them).
    @Test func theSentencesAreTheContracts() throws {
        let condition =
            "Only items whose picture has this color: one of its main colors, covering at least a twentieth of the picture, is close to it, or its one vivid color, however small, goes by the same name. How close is fixed and cannot be set."
        for name in ["search_items", "find_similar"] {
            let tool = try #require(Catalog.toolsByName[name])
            #expect(tool.inputSchema["properties"]?["color"]?["description"] == .string(condition))
        }
        let tool = try #require(Catalog.toolsByName["library_colors"])
        #expect(tool.title == "Library colors")
        #expect(
            tool.description
                == "The library’s main colors, at most 12, ordered by how much of its pictures each fills. Each comes with the number of pictures that have it. With conditions, as search_items takes them, the colors of the items they find, such as one collection’s palette."
        )
        #expect(
            tool.inputSchema["properties"]?.object?.keys.sorted()
                == ReadTools.conditions.keys.sorted())
        #expect(
            tool.outputSchema["properties"]?["colors"]?["items"]?["properties"]?["items"]?[
                "description"]
                == "Pictures with a main color of this kind. A query by this color may find a few more or fewer."
        )
        let names = Catalog.tools.map(\.name)
        #expect(names.firstIndex(of: "library_colors") == names.firstIndex(of: "library_info")! + 1)
    }
}
