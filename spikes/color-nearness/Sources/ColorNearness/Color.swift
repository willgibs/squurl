import Foundation

/// A point in a Lab-like space: CIELAB (D65) or OKLab.
struct Lab: Codable, Sendable { var l: Double, a: Double, b: Double }

/// The three distances, and the conversions they need. CIELAB is the extractor's own
/// conversion (SquurlIngest Palette.swift, sRGB to XYZ with the D65 white 0.95047, 1, 1.08883),
/// copied because it is internal. OKLab is Björn Ottosson's (its matrices assume D65 sRGB).
enum ColorMath {
    static let linear: [Double] = (0..<256).map { value in
        let c = Double(value) / 255
        return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    static let white = (x: 0.95047, y: 1.0, z: 1.08883)

    static func lab(_ rgb: Int) -> Lab {
        let (lr, lg, lb) = (linear[rgb >> 16 & 255], linear[rgb >> 8 & 255], linear[rgb & 255])
        let x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / white.x
        let y = (0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb) / white.y
        let z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / white.z
        func f(_ t: Double) -> Double { t > 216.0 / 24389 ? cbrt(t) : (24389.0 / 27 * t + 16) / 116 }
        return Lab(l: 116 * f(y) - 16, a: 500 * (f(x) - f(y)), b: 200 * (f(y) - f(z)))
    }

    static func oklab(_ rgb: Int) -> Lab {
        let (r, g, b) = (linear[rgb >> 16 & 255], linear[rgb >> 8 & 255], linear[rgb & 255])
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return Lab(
            l: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
    }

    /// OKLab back to a clamped sRGB hex (for the popover's swatches).
    static func rgb(oklab p: Lab) -> Int {
        let l = pow(p.l + 0.3963377774 * p.a + 0.2158037573 * p.b, 3)
        let m = pow(p.l - 0.1055613458 * p.a - 0.0638541728 * p.b, 3)
        let s = pow(p.l - 0.0894841775 * p.a - 1.2914855480 * p.b, 3)
        let lin = [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
        ]
        return lin.map { c -> Int in
            let c = min(1, max(0, c))
            let v = c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1 / 2.4) - 0.055
            return Int((v * 255).rounded())
        }.reduce(0) { $0 << 8 | $1 }
    }

    static func cie76(_ p: Lab, _ q: Lab) -> Double {
        ((p.l - q.l) * (p.l - q.l) + (p.a - q.a) * (p.a - q.a) + (p.b - q.b) * (p.b - q.b))
            .squareRoot()
    }

    /// CIEDE2000 with kL = kC = kH = 1 (Sharma, Wu and Dalal 2005).
    static func ciede2000(_ p: Lab, _ q: Lab) -> Double {
        func rad(_ d: Double) -> Double { d * .pi / 180 }
        let p7: Double = 6_103_515_625  // 25^7
        let cBar = (hypot(p.a, p.b) + hypot(q.a, q.b)) / 2
        let g = 0.5 * (1 - (pow(cBar, 7) / (pow(cBar, 7) + p7)).squareRoot())
        let a1 = (1 + g) * p.a
        let a2 = (1 + g) * q.a
        let c1 = hypot(a1, p.b)
        let c2 = hypot(a2, q.b)
        func hue(_ b: Double, _ a: Double) -> Double {
            if a == 0 && b == 0 { return 0 }
            let h = atan2(b, a) * 180 / .pi
            return h < 0 ? h + 360 : h
        }
        let h1 = hue(p.b, a1)
        let h2 = hue(q.b, a2)
        let dL = q.l - p.l
        let dC = c2 - c1
        var dh = 0.0
        if c1 * c2 != 0 {
            dh = h2 - h1
            if dh > 180 { dh -= 360 } else if dh < -180 { dh += 360 }
        }
        let dH = 2 * (c1 * c2).squareRoot() * sin(rad(dh / 2))
        let lBar = (p.l + q.l) / 2
        let cBarP = (c1 + c2) / 2
        var hBar = h1 + h2
        if c1 * c2 != 0 {
            if abs(h1 - h2) <= 180 { hBar = (h1 + h2) / 2 } else if h1 + h2 < 360 {
                hBar = (h1 + h2 + 360) / 2
            } else { hBar = (h1 + h2 - 360) / 2 }
        }
        let t =
            1 - 0.17 * cos(rad(hBar - 30)) + 0.24 * cos(rad(2 * hBar))
            + 0.32 * cos(rad(3 * hBar + 6)) - 0.20 * cos(rad(4 * hBar - 63))
        let dTheta = 30 * exp(-pow((hBar - 275) / 25, 2))
        let rc = 2 * (pow(cBarP, 7) / (pow(cBarP, 7) + p7)).squareRoot()
        let sl = 1 + 0.015 * pow(lBar - 50, 2) / (20 + pow(lBar - 50, 2)).squareRoot()
        let sc = 1 + 0.045 * cBarP
        let sh = 1 + 0.015 * cBarP * t
        let rt = -sin(rad(2 * dTheta)) * rc
        let (x, y, z) = (dL / sl, dC / sc, dH / sh)
        return (x * x + y * y + z * z + rt * y * z).squareRoot()
    }

    static func hex(_ c: Int) -> String { String(format: "#%06X", c) }
    static func parse(_ s: String) -> Int? { Int(s.trimmingCharacters(in: ["#"]), radix: 16) }
}

/// One palette entry as a query sees it: its color, its share in thousandths (the contract's
/// `share`, or the stored `weight` times 1000), and its place in the two spaces.
struct Entry: Sendable {
    var color: Int
    var share: Double
    var lab: Lab
    var ok: Lab
}

enum Rule: String, CaseIterable, Sendable {
    case cie76 = "CIE76"
    case de2000 = "CIEDE2000"
    case oklab = "OKLab"

    func distance(_ pick: (lab: Lab, ok: Lab), _ e: Entry) -> Double {
        switch self {
        case .cie76: ColorMath.cie76(pick.lab, e.lab)
        case .de2000: ColorMath.ciede2000(pick.lab, e.lab)
        case .oklab: ColorMath.cie76(pick.ok, e.ok)  // the same Euclidean formula
        }
    }
}

struct Hit: Sendable { var picture: Int, share: Double, distance: Double, color: Int }

/// Pictures with some entry of at least `minimum` thousandths within `t` of the pick. A
/// picture counts once, by its largest such entry (then its nearest); pictures come largest
/// share first, then nearest, then in the set's order.
func query(_ pictures: [[Entry]], rule: Rule, t: Double, pick: Int, minimum: Double = 50) -> [Hit] {
    let p = (lab: ColorMath.lab(pick), ok: ColorMath.oklab(pick))
    var hits: [Hit] = []
    for (index, entries) in pictures.enumerated() {
        var best: Hit?
        for e in entries where e.share >= minimum {
            let d = rule.distance(p, e)
            guard d <= t else { continue }
            if best == nil || e.share > best!.share || (e.share == best!.share && d < best!.distance) {
                best = Hit(picture: index, share: e.share, distance: d, color: e.color)
            }
        }
        if let best { hits.append(best) }
    }
    return hits.sorted {
        $0.share != $1.share ? $0.share > $1.share
            : $0.distance != $1.distance ? $0.distance < $1.distance : $0.picture < $1.picture
    }
}
