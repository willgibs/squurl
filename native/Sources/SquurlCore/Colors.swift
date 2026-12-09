import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore

/// Pictures of a color (contract 0.22.0; packages/api/README.md, "Pictures of a color"): the
/// CIEDE2000 distance between two colors' CIELAB, both worked out from the hex by the extractor's
/// own conversion, and the fixed OKLab bins of `library.colors`. The mock core takes the same
/// steps (packages/core-mock/src/color.ts), so both cores give one answer.
enum Colors {
    struct Lab: Equatable {
        var l: Double
        var a: Double
        var b: Double
    }

    /// CIELAB (D65) from 0xRRGGBB, by the extractor's conversion.
    static func lab(_ rgb: Int) -> Lab {
        let v = AppearanceExtractor.lab(r: (rgb >> 16) & 255, g: (rgb >> 8) & 255, b: rgb & 255)
        return Lab(l: v.l, a: v.a, b: v.b)
    }

    /// CIEDE2000 with kL = kC = kH = 1 (Sharma, Wu and Dalal 2005).
    static func ciede2000(_ p: Lab, _ q: Lab) -> Double {
        func rad(_ d: Double) -> Double { d * .pi / 180 }
        func hue(_ b: Double, _ a: Double) -> Double {
            if a == 0 && b == 0 { return 0 }
            let h = atan2(b, a) * 180 / .pi
            return h < 0 ? h + 360 : h
        }
        let p7 = 6_103_515_625.0  // 25^7
        let cBar = (hypot(p.a, p.b) + hypot(q.a, q.b)) / 2
        let g = 0.5 * (1 - sqrt(pow(cBar, 7) / (pow(cBar, 7) + p7)))
        let a1 = (1 + g) * p.a
        let a2 = (1 + g) * q.a
        let c1 = hypot(a1, p.b)
        let c2 = hypot(a2, q.b)
        let h1 = hue(p.b, a1)
        let h2 = hue(q.b, a2)
        let dL = q.l - p.l
        let dC = c2 - c1
        var dh = 0.0
        if c1 * c2 != 0 {
            dh = h2 - h1
            if dh > 180 { dh -= 360 } else if dh < -180 { dh += 360 }
        }
        let dH = 2 * sqrt(c1 * c2) * sin(rad(dh / 2))
        let lBar = (p.l + q.l) / 2
        let cBarP = (c1 + c2) / 2
        var hBar = h1 + h2
        if c1 * c2 != 0 {
            if abs(h1 - h2) <= 180 {
                hBar = (h1 + h2) / 2
            } else if h1 + h2 < 360 {
                hBar = (h1 + h2 + 360) / 2
            } else {
                hBar = (h1 + h2 - 360) / 2
            }
        }
        let t =
            1 - 0.17 * cos(rad(hBar - 30)) + 0.24 * cos(rad(2 * hBar))
            + 0.32 * cos(rad(3 * hBar + 6)) - 0.2 * cos(rad(4 * hBar - 63))
        let dTheta = 30 * exp(-pow((hBar - 275) / 25, 2))
        let rc = 2 * sqrt(pow(cBarP, 7) / (pow(cBarP, 7) + p7))
        let sl = 1 + 0.015 * pow(lBar - 50, 2) / sqrt(20 + pow(lBar - 50, 2))
        let sc = 1 + 0.045 * cBarP
        let sh = 1 + 0.015 * cBarP * t
        let rt = -sin(rad(2 * dTheta)) * rc
        let (x, y, z) = (dL / sl, dC / sc, dH / sh)
        return sqrt(x * x + y * y + z * z + rt * y * z)
    }

    /// The distance a match reads, in tenths: CIEDE2000 rounded to one decimal (half away from
    /// zero, as `Math.round` is for a distance). Nothing reads the unrounded value.
    static func tenths(_ picked: Lab, _ entry: Lab) -> Int {
        Int((ciede2000(picked, entry) * 10).rounded())
    }

    /// Lightnesses further apart than this never match (`match`).
    static let lightnessApart = 26.0

    /// COLOR_MATCH_DISTANCE in tenths: 144.
    static let maxTenths = Int((API.Limits.colorMatchDistance * 10).rounded())

    /// The entry that makes a palette match: the nearest of those with a share of
    /// COLOR_MATCH_MIN_SHARE or more within COLOR_MATCH_DISTANCE; among equally near, the larger
    /// share. Nil when nothing matches.
    static func match(_ palette: [API.PaletteEntry], picked: Lab) -> ColorMatch? {
        var best: ColorMatch?
        for entry in palette where entry.share >= API.Limits.colorMatchMinShare {
            let entryLab = lab(entry.color)
            // A shortcut that never changes an answer: CIEDE2000 is at least |ΔL| / SL (the
            // rotation term takes at most 2·|ΔC/SC|·|ΔH/SH| away), and SL is at most 1.747, so
            // a lightness 26 apart is more than 14.88 apart.
            if abs(entryLab.l - picked.l) > lightnessApart { continue }
            let distance = tenths(picked, entryLab)
            guard distance <= maxTenths else { continue }
            if let kept = best,
                kept.tenths < distance || (kept.tenths == distance && kept.share >= entry.share)
            {
                continue
            }
            best = ColorMatch(tenths: distance, share: entry.share)
        }
        return best
    }

    /// The store's condition for a picked color: each stored palette is made the contract's
    /// (`Palette.entries`) and measured.
    static func condition(_ color: Int) -> ColorCondition {
        let picked = lab(color)
        return ColorCondition(color: color) { match(Palette.entries($0), picked: picked) }
    }

    // MARK: The library's colors

    /// OKLab (Björn Ottosson) from 0xRRGGBB, through the extractor's sRGB transfer function.
    static func oklab(_ rgb: Int) -> Lab {
        let linear = AppearanceExtractor.linear
        let (r, g, b) = (linear[(rgb >> 16) & 255], linear[(rgb >> 8) & 255], linear[rgb & 255])
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return Lab(
            l: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
    }

    /// OKLab back to 0xRRGGBB, each channel clamped to 0...1 in linear light.
    static func rgb(fromOklab p: Lab) -> Int {
        let l = pow(p.l + 0.3963377774 * p.a + 0.2158037573 * p.b, 3)
        let m = pow(p.l - 0.1055613458 * p.a - 0.0638541728 * p.b, 3)
        let s = pow(p.l - 0.0894841775 * p.a - 1.2914855480 * p.b, 3)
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

    /// The fixed bin of a color, 0 to 40: chroma under 0.04 is neutral, in five lightness bands
    /// (0 to 4); the rest is 5 + hue sector (twelve of 30 degrees) × 3 + lightness band (three).
    static func bin(_ color: Lab) -> Int {
        let l = color.l
        if hypot(color.a, color.b) < 0.04 {
            return l < 0.3 ? 0 : l < 0.5 ? 1 : l < 0.7 ? 2 : l < 0.85 ? 3 : 4
        }
        var hue = atan2(color.b, color.a) * 180 / .pi
        if hue < 0 { hue += 360 }
        let band = l < 0.45 ? 0 : l < 0.7 ? 1 : 2
        return 5 + min(11, Int((hue / 30).rounded(.down))) * 3 + band
    }

    /// The library's most common colors: every entry weighs its share in its bin; a bin's color
    /// is its entries' share-weighted mean in OKLab, summed in the palettes' order; `items`
    /// counts the pictures with an entry of COLOR_MATCH_MIN_SHARE or more in it. The heaviest
    /// bins with at least one such picture, at most LIBRARY_COLORS_MAX, equal weights in bin
    /// order.
    static func libraryColors(_ palettes: [[API.PaletteEntry]]) -> [API.LibraryColor] {
        struct Bin {
            var l = 0.0
            var a = 0.0
            var b = 0.0
            var weight = 0
            var items = 0
        }
        var bins = [Bin](repeating: Bin(), count: 41)
        for palette in palettes {
            var counted = Set<Int>()
            for entry in palette {
                let color = oklab(entry.color)
                let index = bin(color)
                let share = Double(entry.share)
                bins[index].l += color.l * share
                bins[index].a += color.a * share
                bins[index].b += color.b * share
                bins[index].weight += entry.share
                if entry.share >= API.Limits.colorMatchMinShare, counted.insert(index).inserted {
                    bins[index].items += 1
                }
            }
        }
        return bins.enumerated().filter { $0.element.items > 0 }
            .sorted {
                $0.element.weight != $1.element.weight
                    ? $0.element.weight > $1.element.weight : $0.offset < $1.offset
            }
            .prefix(API.Limits.libraryColorsMax)
            .map {
                let bin = $0.element
                let weight = Double(bin.weight)
                return API.LibraryColor(
                    color: rgb(
                        fromOklab: Lab(l: bin.l / weight, a: bin.a / weight, b: bin.b / weight)),
                    items: bin.items)
            }
    }
}
