import Foundation
import Testing

@testable import SquurlMCP

/// Where words, colors and moved things go: on the side asked for, and never on top of anything.
@Suite struct BoardPlacesTests {
    typealias Box = BoardPlaces.Box

    static func board(_ boxes: [(String, Box, frame: String?, isFrame: Bool)]) -> BoardPlaces {
        var places = BoardPlaces(nodes: [])
        places.things = boxes.map {
            .init(id: $0.0, box: $0.1, frame: $0.frame, isFrame: $0.isFrame)
        }
        return places
    }

    /// Two rows of three, 16 apart.
    static let rows = board(
        (0..<6).map { n in
            (
                "p\(n)", Box(x: Double(n % 3) * 416, y: Double(n / 3) * 316, w: 400, h: 300), nil,
                false
            )
        })

    @Test func besideEverything() {
        let cases: [(BoardPlaces.Side, Double, Double)] = [
            (.below, 0, 664), (.above, 0, -148), (.right, 1280, 0), (.left, -248, 0),
        ]
        for (side, x, y) in cases {
            let (box, frame) = Self.rows.place(w: 200, h: 100, side, of: nil)
            #expect(box == Box(x: x, y: y, w: 200, h: 100) && frame == nil, "\(side)")
        }
        let (first, _) = Self.board([]).place(w: 200, h: 100, .above, of: nil)
        #expect(first == Box(x: 0, y: 0, w: 200, h: 100))
    }

    @Test func wordsInTheMiddleStandInTheMiddleOfWhatTheyGoWith() {
        // Everything is 1232 wide.
        for (along, x): (BoardPlaces.Along, Double) in [(.left, 0), (.center, 256), (.right, 512)] {
            #expect(Self.rows.place(w: 720, h: 33, .below, of: nil, along: along).box.x == x)
        }
        #expect(Self.rows.place(w: 720, h: 33, .right, of: nil, along: .center).box.y == 0)
    }

    @Test func aTakenPlaceGoesOnTheSameWay() {
        let first = Self.rows.thing("p0")
        // Under the first picture stands the fourth, so words go under that one.
        #expect(Self.rows.place(w: 400, h: 33, .below, of: first).box.y == 632)
        #expect(Self.rows.place(w: 50, h: 50, .right, of: first).box.x == 1248)
        #expect(Self.rows.place(w: 50, h: 50, .above, of: first).box.y == -66)
    }

    @Test func aFrameTakesWhatFitsInIt() {
        let places = Self.board([
            ("f", Box(x: 0, y: 0, w: 500, h: 500), nil, true),
            ("in", Box(x: 20, y: 20, w: 200, h: 200), "f", false),
        ])
        let inside = places.place(w: 200, h: 33, .below, of: places.thing("in"))
        #expect(inside.frame == "f" && inside.box.y == 236)
        // Too high for the room left: outside, and not across the frame's edge.
        let outside = places.place(w: 200, h: 400, .below, of: places.thing("in"))
        #expect(outside.frame == nil && outside.box.y == 516)
        let frame = places.place(
            w: 200, h: 33, .below, of: places.thing("in"), mayJoinFrame: false)
        #expect(frame.frame == nil && frame.box.y == 516)
    }

    @Test func neverOnTopOfAnything() {
        var random = SystemRandomNumberGenerator()
        for _ in 0..<300 {
            var places = Self.board(
                (0..<Int.random(in: 1...40, using: &random)).map { n in
                    (
                        "t\(n)",
                        Box(
                            x: .random(in: -900...900, using: &random),
                            y: .random(in: -900...900, using: &random),
                            w: .random(in: 0...400, using: &random),
                            h: .random(in: 1...400, using: &random)), nil, false
                    )
                })
            for side in BoardPlaces.Side.allCases {
                let anchor = Bool.random() ? places.things.randomElement() : nil
                let (box, _) = places.place(w: 120, h: 60, side, of: anchor)
                #expect(!places.things.contains { $0.box.overlaps(box) }, "\(side) \(places)")
                if let from = anchor?.box ?? places.bounds {
                    switch side {
                    case .below: #expect(box.y >= from.bottom)
                    case .above: #expect(box.bottom <= from.y)
                    case .right: #expect(box.x >= from.right)
                    case .left: #expect(box.right <= from.x)
                    }
                }
                places.add(box, frame: nil)
            }
        }
    }

    @Test func wordsTakeTheLinesTheyNeed() {
        func box(_ text: String, _ size: String = "m", room: Double = 360) -> (w: Double, h: Double)
        {
            BoardWords.box(text, size: size, mono: false, bold: false, room: room)
        }
        #expect(box("Why").h == 33 && box("Why").w < 80)
        #expect(box("one\ntwo\r\nthree\n\nfive").h == 5 * 33)
        #expect(box(String(repeating: "word ", count: 60)).h >= 9 * 33)
        #expect(box(String(repeating: "x", count: 100)).h >= 4 * 33, "a word longer than a line")
        #expect(box(String(repeating: "字", count: 30)).h >= 3 * 33, "breaks between any two")
        #expect(box(String(repeating: "a\u{301}", count: 10)).h == 33)
        #expect(box("").h == 33 && box("   ").h == 33)
        for size in ["s", "m", "l", "xl"] {
            #expect(box("A title", size, room: 2000).h == BoardWords.sizes[size]!.line)
        }
        let long = BoardWords.box(
            String(repeating: "字 a\n", count: 3000), size: "s", mono: true, bold: true, room: 280)
        #expect(long.h == 3001 * 23 && long.w <= 280)
    }
}
