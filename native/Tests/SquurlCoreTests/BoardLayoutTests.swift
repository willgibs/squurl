import Foundation
import SquurlModels
import Testing

@testable import SquurlCore

/// Where the core puts things on a board, against the list both cores hold to
/// (packages/api/conformance/layout-pairs.json): the same numbers, to the bit.
@Suite struct BoardLayoutTests {
    struct Pairs: Decodable {
        var sizes: [[Double]]
        /// Links with a picture of their page.
        var pages: [[Double]]
        var new: [New]
        var again: [Again]
        var lying: [Lying]
        var carried: [Carried]
        var room: [Room]
        var captions: [Caption]
    }
    struct Caption: Decodable {
        var take: API.BoardTake
        /// As it is kept, null when it says nothing.
        var kept: API.BoardTake?
        var caption: String
        var letters: Int
        /// Under pictures so wide.
        var rooms: [[Double]]
    }
    struct Room: Decodable {
        var name: String
        var frame: [Double]
        var height: Double
        var gap: Double
        var others: [Other]
        var arrows: [Arrow]?
        /// How far each of the others goes down.
        var by: [Double]
        /// The heights each arrow then starts and ends at.
        var ends: [[Double]]?

        /// A box; or several, of which the first is its own.
        struct Other: Decodable {
            var boxes: [BoardLayout.Box]

            init(from decoder: any Decoder) throws {
                let c = try decoder.singleValueContainer()
                if let four = try? c.decode([Double].self) {
                    boxes = [box(four)]
                } else {
                    boxes = try c.decode([[Double]].self).map(box)
                }
            }
        }
        struct Arrow: Decodable {
            var ends: [[Double]]
            var held: Int?

            var line: BoardLayout.Line {
                BoardLayout.Line(
                    from: (ends[0][0], ends[0][1]), to: (ends[1][0], ends[1][1]), held: held)
            }
        }
    }
    struct Lying: Decodable {
        var name: String
        var words: [Double]
        var under: [[Double]]
        /// The place of the thing they go with, or a word.
        var lies: BoardLayout.Lying

        enum CodingKeys: CodingKey { case name, words, under, lies }
        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            words = try c.decode([Double].self, forKey: .words)
            under = try c.decode([[Double]].self, forKey: .under)
            if let index = try? c.decode(Int.self, forKey: .lies) {
                lies = .on(index)
            } else {
                lies = try c.decode(String.self, forKey: .lies) == "across" ? .across : .beside
            }
        }
    }
    struct Carried: Decodable {
        var words: [Double]
        var from: [Double]
        var to: [Double]
        var edge: String?
        var at: [Double]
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
        /// How long the captions under the pictures are, in letters.
        var captions: [Int]?
        var now: [[Double]]
        var stays: [[Double]]?
        var beside: [[Double]]?
        var colors: [[Double]]?
        var strip: [[Double]]?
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
        #expect(Self.pairs.pages.count >= 5)
        for four in Self.pairs.pages {
            let size = BoardLayout.Thing.page(width: four[0], height: four[1]).size
            #expect([size.w, size.h] == [four[2], four[3]], "a page of \(four[0]) by \(four[1])")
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

    @Test func wordsLieAndGoAsTheListSays() {
        #expect(Self.pairs.lying.count >= 8 && Self.pairs.carried.count >= 3)
        for pair in Self.pairs.lying {
            let lies = BoardLayout.lying(Self.box(pair.words), on: pair.under.map(Self.box))
            #expect(lies == pair.lies, "\(pair.name)")
        }
        for pair in Self.pairs.carried {
            let box = BoardLayout.carried(
                Self.box(pair.words), from: Self.box(pair.from), to: Self.box(pair.to),
                edge: pair.edge.flatMap(BoardLayout.Edge.init) ?? .left)
            #expect(box == Self.box(pair.at + pair.words.suffix(2)))
        }
    }

    @Test func captionsAreAsLongAsTheListSays() {
        #expect(Self.pairs.captions.count >= 8)
        for pair in Self.pairs.captions {
            #expect(pair.take.kept == pair.kept)
            let take = pair.kept ?? API.BoardTake(kinds: [])
            #expect(take.caption == pair.caption)
            #expect(take.captionLength == pair.letters)
            for room in pair.rooms {
                #expect(BoardLayout.captionRoom(pair.letters, width: room[0]) == room[1])
            }
        }
    }

    @Test func whatIsBelowAFrameMakesRoomAsTheListSays() {
        #expect(Self.pairs.room.count >= 27)
        for pair in Self.pairs.room {
            let room = BoardLayout.room(
                under: Self.box(pair.frame), grownTo: pair.height, pair.others.map(\.boxes),
                (pair.arrows ?? []).map(\.line), gap: pair.gap)
            #expect(room.by == pair.by, "\(pair.name)")
            #expect(room.ends.map { [$0.from, $0.to] } == pair.ends ?? [], "\(pair.name)")
        }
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
            return BoardLayout.Thing(
                ratio: ratio, area: now[at].w * now[at].h, caption: pair.captions?[at] ?? 0)
        }
        let placed = BoardLayout.placeAgain(
            layout, things, now: order.map { now[$0] }, gap: pair.gap,
            frame: pair.frame.map(Self.box), stays: (pair.stays ?? []).map(Self.box),
            colors: (pair.colors ?? []).map(Self.box), beside: (pair.beside ?? []).map(Self.box))
        #expect(placed.boxes == order.map { Self.box(pair.boxes[$0]) }, "\(pair.name)")
        #expect(placed.strip == (pair.strip ?? []).map(Self.box), "\(pair.name)")
        #expect(placed.frameHeight == pair.frameHeight, "\(pair.name)")
    }
}
