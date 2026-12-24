import Foundation
import SquurlModels
import SquurlStore

/// The order `by_color` (contract 1.1.0; packages/api/README.md, "By color"): a picture's place
/// among all, a whole number worked out from its palette alone. Every step after `read` is in whole
/// numbers, and no color lies near an edge of `read`'s rounding, so this and the mock core
/// (packages/core-mock/src/color-order.ts) give one answer.
enum ColorOrder {
    /// Where each family of hues begins, in degrees: pink (which goes on past 360 to the next), red,
    /// orange, yellow, green, teal, blue, violet.
    static let families = [345, 18, 48, 78, 112, 165, 215, 275]
    /// The quiet families after them: browns to creams, then whites to blacks.
    static let warm = 8
    static let plain = 9
    /// Places in one family: lightness 0 to 1000.
    static let places = 1001
    /// The place of an item with no palette: after every picture.
    static let noColor = (plain + 1) * places

    /// Hues this far apart, in degrees, or further do not add to each other.
    static let near = 45
    /// The pull a color needs to stand out, in `pull`'s units times `near`.
    static let standsOut = 67_500_000
    /// On a picture at least this light, a color with less than this share is only a touch of it.
    static let light = 650
    static let touch = 100

    /// A color in the whole numbers the order goes by.
    struct Read: Equatable {
        /// Thousandths of OKLab's L, of its chroma and of its b.
        var light: Int
        var strong: Int
        var yellow: Int
        /// Whole degrees, 0 to 359; without meaning for a gray.
        var hue: Int
    }

    private static func round(_ value: Double) -> Int { Int((value + 0.5).rounded(.down)) }

    static func read(_ color: Int) -> Read {
        let lab = Colors.oklab(color)
        let hue = atan2(lab.b, lab.a) * 180 / .pi
        return Read(
            light: round(lab.l * 1000),
            strong: round((lab.a * lab.a + lab.b * lab.b).squareRoot() * 1000),
            yellow: round(lab.b * 1000), hue: Int((hue < 0 ? hue + 360 : hue).rounded(.down)) % 360)
    }

    /// The strength a color of this hue has while it still passes for gray, wood, skin or paper.
    private static func plainStrength(_ color: Read) -> Int {
        if color.hue < 25 || color.hue >= 110 { return 20 }
        return color.hue >= 50 && color.light > 620 ? 70 : 45
    }

    /// `round(10 × share^0.7)` for every share.
    private static let weights = (0...1000).map { round(10 * pow(Double($0), 0.7)) }

    static func weight(_ share: Int) -> Int { weights[min(max(share, 0), 1000)] }

    /// How much an entry draws the eye: its strength past plain, less when nearly black, by its
    /// share.
    private static func pull(_ color: Read, share: Int) -> Int {
        max(0, color.strong - plainStrength(color)) * min(200, max(0, color.light - 120))
            * weight(share)
    }

    private static func apart(_ a: Int, _ b: Int) -> Int { min(abs(a - b), 360 - abs(a - b)) }

    /// A palette's place, the smallest first; an empty one has `noColor`.
    static func place(_ palette: [API.PaletteEntry]) -> Int {
        var shares = 0
        var light = 0
        var yellow = 0
        var colored: [(hue: Int, share: Int, pull: Int)] = []
        colored.reserveCapacity(palette.count)
        for entry in palette {
            let color = read(entry.color)
            shares += entry.share
            light += color.light * entry.share
            yellow += color.yellow * entry.share
            let pull = pull(color, share: entry.share)
            if pull > 0 { colored.append((color.hue, entry.share, pull)) }
        }
        guard shares > 0 else { return noColor }
        light /= shares
        // Rounded down where it is below 0 too.
        yellow = Int((Double(yellow) / Double(shares)).rounded(.down))

        // The hue with the most pull, its own and that of the hues near it; among equals the first
        // entry's.
        var most = 0
        var hue = 0
        for one in colored {
            let sum = colored.reduce(0) { $0 + $1.pull * max(0, near - apart(one.hue, $1.hue)) }
            if sum > most { (most, hue) = (sum, one.hue) }
        }
        let covers = colored.reduce(0) { $0 + (apart(hue, $1.hue) < near ? $1.share : 0) }

        let family: Int
        if most < standsOut || (light >= Self.light && covers < touch) {
            family = yellow >= 14 ? warm : plain
        } else if hue >= families[0] {
            family = 0
        } else {
            // `families[0]` is above every hue left; below the second begins the first again.
            family = families.lastIndex { $0 <= hue } ?? 0
        }
        // From light to dark in the first family, back in the next, and so on, so that neighbors
        // meet; the browns go to the creams, and the whites to the blacks.
        let falling = family == plain || (family != warm && family.isMultiple(of: 2))
        return family * places + (falling ? 1000 - light : light)
    }

    /// The store's place for a stored palette, made the contract's first (`Palette.entries`).
    static let stored: @Sendable ([StoredColor]) -> Int = { place(Palette.entries($0)) }
}
