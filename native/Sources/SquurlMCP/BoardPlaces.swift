import Foundation
import SquurlModels

/// Where words, colors and moved things go on a board. An agent cannot see a board, so it names a
/// side of a thing (or of everything there) and the place is worked out here from the boxes the
/// core gives. Items need none of this: `boards.addItems` and `boards.arrange` place them.
struct BoardPlaces {
    struct Box: Hashable {
        var x: Double
        var y: Double
        var w: Double
        var h: Double

        var right: Double { x + w }
        var bottom: Double { y + h }

        func overlaps(_ other: Box) -> Bool {
            x < other.right && other.x < right && y < other.bottom && other.y < bottom
        }

        func contains(_ other: Box) -> Bool {
            x <= other.x && y <= other.y && right >= other.right && bottom >= other.bottom
        }

        static func around(_ boxes: some Sequence<Box>) -> Box? {
            var out: Box?
            for box in boxes {
                guard let was = out else {
                    out = box
                    continue
                }
                let (x, y) = (min(was.x, box.x), min(was.y, box.y))
                out = Box(
                    x: x, y: y, w: max(was.right, box.right) - x,
                    h: max(was.bottom, box.bottom) - y)
            }
            return out
        }
    }

    struct Thing {
        var id: String
        var box: Box
        var frame: String?
        var isFrame: Bool
    }

    enum Side: String, CaseIterable { case below, above, right, left }

    /// Where along the anchor something above or below it stands.
    enum Along: String { case left, center, right }

    /// Between one thing and what is put beside it.
    static let gap = 16.0
    /// Between everything on the board and what is put beside it: the core's three gaps.
    static let wideGap = 48.0

    var things: [Thing]

    init(nodes: [JSON]) {
        things = nodes.compactMap { node in
            guard let id = node["id"]?.string, let x = node["x"]?.double,
                let y = node["y"]?.double, let w = node["w"]?.double, let h = node["h"]?.double
            else { return nil }
            // The caption under a picture is a part of it: nothing is put on it.
            let letters = node["item"]?["take"].flatMap(API.BoardTake.init(json:))?.captionLength
            let room = BoardCaption.room(letters ?? 0, width: w)
            return Thing(
                id: id, box: Box(x: x, y: y, w: w, h: h + room), frame: node["frameId"]?.string,
                isFrame: node["frame"] != nil)
        }
    }

    func thing(_ id: String) -> Thing? { things.first { $0.id == id } }

    var bounds: Box? { Box.around(things.map(\.box)) }

    /// The place for something of this size on a side of `anchor` (nil: of everything), and the
    /// frame it then lies in. Never on top of what is there: when a place is taken, it goes on in
    /// the same direction to the next free one. It joins the anchor's frame when it fits inside.
    func place(
        w: Double, h: Double, _ side: Side, of anchor: Thing?, along: Along = .left,
        mayJoinFrame: Bool = true
    ) -> (box: Box, frame: String?) {
        guard let from = anchor?.box ?? bounds else {
            return (Box(x: 0, y: 0, w: w, h: h), nil)
        }
        let gap = anchor == nil ? Self.wideGap : Self.gap
        let home = mayJoinFrame ? anchor?.frame.flatMap(thing) : nil
        var box = Box(x: from.x, y: from.y, w: w, h: h)
        if side == .below || side == .above {
            switch along {
            case .left: break
            case .center: box.x = from.x + (from.w - w) / 2
            case .right: box.x = from.right - w
            }
        }
        func moved(past taken: Box, by gap: Double) {
            switch side {
            case .below: box.y = taken.bottom + gap
            case .above: box.y = taken.y - gap - h
            case .right: box.x = taken.right + gap
            case .left: box.x = taken.x - gap - w
            }
        }
        moved(past: from, by: gap)
        while true {
            let taken = things.filter { thing in
                guard box.overlaps(thing.box) else { return false }
                return thing.id != home?.id || !thing.box.contains(box)
            }
            guard let all = Box.around(taken.map(\.box)) else { break }
            moved(past: all, by: gap)
        }
        return (box, home.flatMap { $0.box.contains(box) ? $0.id : nil })
    }

    /// Notes that something now stands there, so that the next one does not go on top of it.
    mutating func add(_ box: Box, frame: String?) {
        things.append(Thing(id: "", box: box, frame: frame, isFrame: false))
    }
}

/// How much room words take: the sizes the board draws them at (`SIZES` and `NEW_WIDTH` in
/// `packages/canvas/src/text.ts`) and a careful guess at how wide each letter is. The board measures
/// the words again when it draws them, so this only has to be enough that they cover nothing.
enum BoardWords {
    static let sizes: [String: (font: Double, line: Double, width: Double)] = [
        "s": (16, 23, 280), "m": (24, 33, 360), "l": (44, 50, 520), "xl": (96, 100, 720),
    ]

    /// The widest a line may be: under or over a thing its own width, beside everything about 60
    /// letters, and never less than new words get on the board.
    static func room(
        _ size: String, _ side: BoardPlaces.Side, of anchor: BoardPlaces.Box?,
        everything: Bool
    ) -> Double {
        let (font, _, usual) = sizes[size] ?? sizes["m"]!
        guard side == .below || side == .above, let anchor else { return usual }
        return everything ? max(usual, min(anchor.w, font * 30)) : max(anchor.w, 160)
    }

    /// The box for words that wrap at `room`.
    static func box(_ text: String, size: String, mono: Bool, bold: Bool, room: Double) -> (
        w: Double, h: Double
    ) {
        let (font, lineHeight, _) = sizes[size] ?? sizes["m"]!
        let most = room / font
        var lines = 0
        var widest = 0.0
        for paragraph in text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            var line = 0.0
            var word = 0.0
            lines += 1
            func endWord() {
                if line > 0, line + word > most {
                    widest = max(widest, line)
                    lines += 1
                    line = 0
                }
                line += word
                word = 0
            }
            for scalar in paragraph.unicodeScalars {
                let letter = width(scalar, mono: mono) * (bold ? 1.08 : 1)
                if scalar.properties.isWhitespace {
                    endWord()
                    line += letter
                } else if isWide(scalar) {
                    endWord()
                    word = letter
                    endWord()
                } else {
                    // A word longer than a line breaks where the line ends.
                    if word + letter > most { endWord() }
                    word += letter
                }
            }
            endWord()
            widest = max(widest, line)
        }
        return (min((widest * font).rounded(.up) + 2, room), Double(max(lines, 1)) * lineHeight)
    }

    /// Letters that take a square of their own: Chinese, Japanese, Korean and emoji.
    private static func isWide(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x1100...0x115F, 0x2E80...0xA4CF, 0xAC00...0xD7A3, 0xF900...0xFAFF, 0xFE30...0xFE4F,
            0xFF00...0xFF60, 0x1F000...0x3FFFF:
            true
        default: false
        }
    }

    /// In widths of the type size, on the wide side.
    private static func width(_ scalar: Unicode.Scalar, mono: Bool) -> Double {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .enclosingMark, .format, .control: return 0
        default: break
        }
        if isWide(scalar) { return 1.05 }
        if mono { return 0.62 }
        switch scalar {
        case "i", "j", "l", "I", "t", "f", "r", ".", ",", ":", ";", "'", "’", "!", "|", "(", ")":
            return 0.36
        case "m", "w", "M", "W", "@", "%", "—", "…": return 0.96
        case _ where scalar.properties.isWhitespace: return 0.3
        case _ where scalar.properties.isUppercase: return 0.74
        default: return 0.6
        }
    }
}

extension API.BoardTake {
    /// As the core answers it; nil for null. A kind this build does not know is passed over.
    init?(json: JSON) {
        guard json.object != nil else { return nil }
        self.init(
            kinds: (json["kinds"]?.array ?? []).compactMap(\.string)
                .compactMap(API.BoardTakeKind.init(rawValue:)),
            words: json["words"]?.string)
    }
}

extension JSON {
    /// The number, whole or not.
    var double: Double? {
        switch self {
        case .int(let value): Double(value)
        case .double(let value): value
        default: nil
        }
    }
}
