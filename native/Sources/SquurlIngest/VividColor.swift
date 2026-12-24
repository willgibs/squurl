import CoreGraphics
import Foundation
import SquurlStore

/// How strong a color is, and what a person would call it. In whole numbers after the first step, as
/// the order by color reads one (packages/api/README.md, "By color"), so that every core gives the
/// same answer. What a palette is asked for (`SquurlCore.Colors`) and what goes into it
/// (`VividSpot`) go by the one rule.
package struct NamedColor: Equatable, Sendable {
    /// Thousandths of OKLab's chroma.
    package var strong: Int
    /// Whole degrees, 0 to 359; without meaning for a gray.
    package var hue: Int
    /// The largest of red, green and blue: how near the color is to the lightest of its kind.
    package var bright: Int

    /// Where each name begins, in degrees of hue, and the least strength a color of it has. Oranges
    /// and yellows need the most: skin, wood, sand and paper lie there, which nobody would name so.
    /// Pink goes on past 360 to where red begins.
    package static let names: [(from: Int, least: Int)] = [
        (14, 100), (34, 115), (78, 120), (110, 55), (172, 50), (235, 65), (276, 70), (340, 70),
    ]

    package init(_ rgb: Int) {
        let lab = OKLab(rgb)
        strong = Int((lab.chroma * 1000 + 0.5).rounded(.down))
        hue = Int(lab.hue.rounded(.down)) % 360
        bright = max(rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255)
    }

    /// The place of its hue among `names`.
    private var place: Int { Self.names.lastIndex { $0.from <= hue } ?? Self.names.count - 1 }

    /// Which name it has; nil for one too weak to have any.
    package var name: Int? { strong >= Self.names[place].least ? place : nil }

    /// How much it is a color: its strength past what still passes for gray, wood or skin, times its
    /// brightness; 0 without a name.
    package var vivid: Int { name == nil ? 0 : colored }

    /// The same for any color: one too weak to have a name can still be more of one than another.
    var colored: Int { max(0, 2 * strong - Self.names[place].least) * bright / 256 }

    package func apart(_ other: Int) -> Int { min(abs(hue - other), 360 - abs(hue - other)) }
}

/// OKLab (Björn Ottosson), through the extractor's sRGB transfer function.
package struct OKLab: Equatable, Sendable {
    package var l: Double
    package var a: Double
    package var b: Double

    package init(l: Double, a: Double, b: Double) { (self.l, self.a, self.b) = (l, a, b) }

    /// From 0xRRGGBB.
    package init(_ rgb: Int) {
        let linear = AppearanceExtractor.linear
        let (r, g, b) = (linear[(rgb >> 16) & 255], linear[(rgb >> 8) & 255], linear[rgb & 255])
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        self.init(
            l: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
    }

    package var chroma: Double { (a * a + b * b).squareRoot() }

    /// In degrees, 0 up to 360.
    package var hue: Double {
        let degrees = atan2(b, a) * 180 / .pi
        return degrees < 0 ? degrees + 360 : degrees
    }

    /// Back to 0xRRGGBB, each channel clamped to 0...1 in linear light.
    package var rgb: Int {
        let l = pow(self.l + 0.3963377774 * a + 0.2158037573 * b, 3)
        let m = pow(self.l - 0.1055613458 * a - 0.0638541728 * b, 3)
        let s = pow(self.l - 0.0894841775 * a - 1.2914855480 * b, 3)
        let linear = [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
        ]
        return linear.reduce(0) { value, channel in
            let c = min(1, max(0, channel))
            let encoded = c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055
            return value << 8 | Int((encoded * 255).rounded())
        }
    }
}

/// The most vivid color that is really in a picture, however little of it: the orange handle of a
/// black radio. A palette of what covers most (`AppearanceExtractor`) loses it, and it is often what
/// the picture was saved for.
struct VividSpot {
    /// 0xRRGGBB: the spot's mean; of a small one that of its purest part, for most of it is edge,
    /// mixed with what lies beside it.
    var color: Int
    /// The part of the picture it covers.
    var share: Double
    /// `NamedColor.vivid` of the whole spot's mean.
    var vivid: Int

    /// As large as the smallest preview is, so that a line a few pixels wide in the original is there.
    static let sampleEdge = 256
    /// The least part of the picture a color has to cover to be looked at: 0.15 percent, a spot of 9
    /// by 9 pixels in a preview of 256 by 210.
    private static func least(of pixels: Int) -> Int { max(4, (3 * pixels + 1999) / 2000) }
    /// Hues are looked at in steps of so many degrees, each with the two steps on either side.
    private static let step = 10
    /// A pixel belongs to the spot when its hue is this near to it and it is half as vivid or more.
    private static let near = 20

    /// Nil where the picture has no color a person would name, or only specks of one: noise, a dither,
    /// the fringes of glass. Pixels are given as 0xRRGGBB, those that count for nothing as -1.
    static func find(_ pixels: [Int], width: Int) -> VividSpot? {
        guard width > 0 else { return nil }
        let height = pixels.count / width
        var vivid = [Int](repeating: 0, count: pixels.count)
        var hues = [Int](repeating: 0, count: pixels.count)
        // How many pixels of a step of hues are as vivid as each number.
        let steps = 360 / step
        let most = 512
        var counts = [Int](repeating: 0, count: steps * most)
        var total = 0
        for (index, rgb) in pixels.enumerated() where rgb >= 0 {
            total += 1
            let (r, g, b) = (rgb >> 16, rgb >> 8 & 255, rgb & 255)
            // As good as gray: most pixels of most pictures, and not worth the arithmetic.
            guard max(r, g, b) - min(r, g, b) >= 8 else { continue }
            let color = NamedColor(rgb)
            guard color.vivid > 0 else { continue }
            vivid[index] = min(color.vivid, most - 1)
            hues[index] = color.hue
            counts[color.hue / step * most + vivid[index]] += 1
        }
        guard total > 0 else { return nil }
        let least = least(of: total)

        // Of every hue, how vivid the least part of the picture is at its most vivid, and twice and
        // four times as much of it, which counts for more: a green lamp before a few red spines.
        var best = (score: 0.0, vivid: 0, step: 0)
        for middle in 0..<steps {
            var seen = 0
            var weight = 1
            for value in stride(from: most - 1, to: 0, by: -1) {
                for side in -2...2 {
                    seen += counts[(middle + side + steps) % steps * most + value]
                }
                while weight <= 4, seen >= least * weight {
                    let score = Double(value) * cbrt(Double(weight))
                    if score > best.score { best = (score, value, middle) }
                    weight *= 2
                }
                if weight > 4 { break }
            }
        }
        guard best.vivid > 0 else { return nil }

        // Its middle hue, and then all that belongs to it.
        let around = best.step * step + step / 2
        let core = pixels.indices.filter {
            vivid[$0] >= best.vivid && apart(hues[$0], around) <= 5 * step / 2
        }
        guard !core.isEmpty else { return nil }
        let hue = NamedColor(mean(core, pixels).rgb).hue
        let inside = pixels.indices.map {
            vivid[$0] > 0 && 2 * vivid[$0] >= best.vivid && apart(hues[$0], hue) <= near
        }
        let spot = pixels.indices.filter { inside[$0] }
        guard spot.count >= least, holds(spot, inside, width: width, height: height) else {
            return nil
        }
        let kept = max(12, spot.count / 10, spot.count - 2 * least)
        let purest = spot.map { index -> (pure: Int, rgb: Int, index: Int) in
            let rgb = pixels[index]
            return (vivid[index] * max(rgb >> 16, rgb >> 8 & 255, rgb & 255), rgb, index)
        }.sorted { ($0.pure, $0.rgb, $0.index) > ($1.pure, $1.rgb, $1.index) }.prefix(kept)
        return VividSpot(
            color: mean(purest.map(\.index), pixels).rgb, share: Double(spot.count) / Double(total),
            vivid: NamedColor(mean(spot, pixels).rgb).vivid)
    }

    private static func apart(_ a: Int, _ b: Int) -> Int { min(abs(a - b), 360 - abs(a - b)) }

    private static func mean(_ indices: [Int], _ pixels: [Int]) -> OKLab {
        var sum = OKLab(l: 0, a: 0, b: 0)
        for index in indices {
            let color = OKLab(pixels[index])
            sum.l += color.l
            sum.a += color.a
            sum.b += color.b
        }
        let count = Double(indices.count)
        return OKLab(l: sum.l / count, a: sum.a / count, b: sum.b / count)
    }

    /// Whether the spot hangs together: two in five of its pixels have three of their eight neighbors
    /// in it, or, of a thin line, nine in ten have two.
    private static func holds(_ spot: [Int], _ inside: [Bool], width: Int, height: Int) -> Bool {
        var (firm, line) = (0, 0)
        for index in spot {
            let (x, y) = (index % width, index / width)
            var beside = -1
            for v in max(0, y - 1)...min(height - 1, y + 1) {
                for u in max(0, x - 1)...min(width - 1, x + 1) where inside[v * width + u] {
                    beside += 1
                }
            }
            if beside >= 3 { firm += 1 }
            if beside >= 2 { line += 1 }
        }
        return 5 * firm >= 2 * spot.count || 10 * line >= 9 * spot.count
    }

    // MARK: Into the palette

    /// The most colors of a palette that anybody is shown (the contract's).
    static let shown = 6

    /// The palette with this color in it: `colors` as they were where they say it already, or where
    /// it is too faint to be missed.
    func into(_ colors: [PaletteColor]) -> [PaletteColor] {
        var colors = colors
        let own = colors.prefix(Self.shown).map { NamedColor($0.rgb) }
        let new = NamedColor(color)
        // In a picture that is otherwise gray any color is seen.
        guard vivid >= 60 || own.allSatisfy({ $0.strong < 30 }) else { return colors }
        guard
            !own.contains(where: { one in
                // Another as vivid, or the same hue nearly as strong.
                one.vivid * 20 >= vivid * 17
                    || (one.apart(new.hue) <= 25 && one.strong * 20 >= new.strong * 13)
            })
        else { return colors }

        colors = Array(colors.prefix(Self.shown))
        let sum = colors.reduce(0) { $0 + $1.weight }
        guard sum > 0 else { return colors }
        for index in colors.indices { colors[index].weight /= sum }
        // A duller color of its hue, not much larger, is this one mixed with what lies beside it.
        let blends = colors.indices.filter {
            own[$0].strong >= 40 && own[$0].apart(new.hue) <= 25 && colors[$0].weight <= 2.1 * share
        }
        if let blend = blends.max(by: { own[$0].colored < own[$1].colored }) {
            colors[blend] = PaletteColor(rgb: color, weight: colors[blend].weight)
            return colors
        }
        if colors.count == Self.shown {
            let last = colors.indices.suffix(3)
            // The least colored of the three smallest makes room.
            let least = last.min { own[$0].colored < own[$1].colored } ?? last.startIndex
            colors.remove(at: least)
        }
        let left = colors.reduce(0) { $0 + $1.weight }
        for index in colors.indices { colors[index].weight *= (1 - share) / left }
        let place = colors.firstIndex { $0.weight < share } ?? colors.endIndex
        colors.insert(PaletteColor(rgb: color, weight: share), at: place)
        return colors
    }
}

extension PaletteColor {
    fileprivate var rgb: Int { Int(hex.dropFirst(), radix: 16) ?? 0 }

    fileprivate init(rgb: Int, weight: Double) {
        let lab = AppearanceExtractor.lab(r: rgb >> 16 & 255, g: rgb >> 8 & 255, b: rgb & 255)
        self.init(
            hex: String(format: "#%06X", rgb), l: lab.l, a: lab.a, b: lab.b, weight: weight)
    }
}
