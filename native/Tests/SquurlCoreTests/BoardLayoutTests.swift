import Foundation
import SquurlModels
import Testing

@testable import SquurlCore

/// Where the core puts things on a board, against the list both cores hold to
/// (packages/api/conformance/layout-pairs.json): the same numbers, to the bit.
@Suite struct BoardLayoutTests {
    struct Pairs: Decodable {
        var sizes: [[Double]]
        var new: [New]
        var again: [Again]
    }
    struct New: Decodable {
        var name: String
        var layout: String
        var gap: Double
        var frame: [Double]?
        var at: [Double]?
        var bounds: [Double]?
        var held: [Double]?
        var pictures: [[Double]]
        var boxes: [[Double]]
        var frameHeight: Double?
    }
    struct Again: Decodable {
        var name: String
        var layout: String
        var gap: Double
        var order: String
        var frame: [Double]?
        var pictures: [[Double]?]
        var now: [[Double]]
        var reads: [Int]
        var boxes: [[Double]]
        var frameHeight: Double?
    }

    static let pairs: Pairs = {
        let file = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../packages/api/conformance/layout-pairs.json").standardized
        // A list that is missing or changed shape must fail, not pass with nothing in it.
        return try! JSONDecoder().decode(Pairs.self, from: Data(contentsOf: file))
    }()

    static func box(_ four: [Double]) -> BoardLayout.Box {
        BoardLayout.Box(x: four[0], y: four[1], w: four[2], h: four[3])
    }

    @Test func aNewItemTakesTheSameRoomInItsOwnShape() {
        #expect(Self.pairs.sizes.count >= 6)
        for four in Self.pairs.sizes {
            let size = BoardLayout.Thing.new(width: four[0], height: four[1]).size
            #expect([size.w, size.h] == [four[2], four[3]])
        }
        #expect(
            [0.125, -0.125, 2.375, -2.375].map(BoardLayout.hundredth) == [0.13, -0.12, 2.38, -2.37])
    }

    /// Tidying up again must change nothing, whatever a layout made of an extreme shape.
    @Test func aThingNarrowerThanOneKeepsItsShape() {
        let thing = BoardLayout.Thing(
            API.BoardNode(
                id: .generate(), x: 0, y: 0, w: 0.83, h: 49.66, z: 1,
                color: API.BoardNodeColor(color: "#112233")), item: nil)
        #expect(thing.ratio == 0.83 / 49.66)
    }

    @Test(arguments: pairs.new.indices)
    func newThingsArePlacedAsTheListSays(_ index: Int) throws {
        let pair = Self.pairs.new[index]
        let placed = BoardLayout.placeNew(
            try #require(BoardLayout.Name(rawValue: pair.layout)),
            pair.pictures.map { .new(width: $0[0], height: $0[1]) }, gap: pair.gap,
            at: pair.at.map { ($0[0], $0[1]) }, bounds: pair.bounds.map(Self.box),
            frame: pair.frame.map(Self.box), held: pair.held.map(Self.box))
        #expect(placed.boxes == pair.boxes.map(Self.box), "\(pair.name)")
        #expect(placed.frameHeight == pair.frameHeight, "\(pair.name)")
    }

    @Test(arguments: pairs.again.indices)
    func thingsAreArrangedAsTheListSays(_ index: Int) throws {
        let pair = Self.pairs.again[index]
        let layout = try #require(BoardLayout.Name(rawValue: pair.layout))
        let now = pair.now.map(Self.box)
        let order =
            pair.order == "given" ? Array(now.indices) : BoardLayout.readingOrder(layout, now)
        #expect(order == pair.reads, "\(pair.name)")
        let things = order.map { at -> BoardLayout.Thing in
            let ratio = pair.pictures[at].map { $0[0] / $0[1] } ?? now[at].w / now[at].h
            return BoardLayout.Thing(ratio: ratio, area: now[at].w * now[at].h)
        }
        let placed = BoardLayout.placeAgain(
            layout, things, now: order.map { now[$0] }, gap: pair.gap,
            frame: pair.frame.map(Self.box))
        #expect(placed.boxes == order.map { Self.box(pair.boxes[$0]) }, "\(pair.name)")
        #expect(placed.frameHeight == pair.frameHeight, "\(pair.name)")
    }
}
