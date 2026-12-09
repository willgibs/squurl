import Foundation

/// Two ways to name the library's twelve most common colors from every contract entry,
/// weighted by share. Each swatch counts the pictures with an entry of share >= 50 in it.
enum Popover {
    typealias Swatch = (color: Int, pictures: Int)

    static func swatches(_ pictures: [[Entry]], groups: Int, of key: (Entry) -> Int?) -> [Swatch] {
        var sum = [Lab](repeating: Lab(l: 0, a: 0, b: 0), count: groups), weight = [Double](repeating: 0, count: groups)
        var members = [Set<Int>](repeating: [], count: groups)
        for (p, entries) in pictures.enumerated() {
            for e in entries {
                guard let g = key(e) else { continue }
                sum[g].l += e.ok.l * e.share; sum[g].a += e.ok.a * e.share; sum[g].b += e.ok.b * e.share
                weight[g] += e.share
                if e.share >= 50 { members[g].insert(p) }
            }
        }
        return (0..<groups).filter { weight[$0] > 0 }.sorted { weight[$0] > weight[$1] }.prefix(12).map { g in
            let w = weight[g]
            return (ColorMath.rgb(oklab: Lab(l: sum[g].l / w, a: sum[g].a / w, b: sum[g].b / w)), members[g].count)
        }
    }

    /// Weighted k-means (k = 12) in OKLab, seeded as the extractor seeds its own: the
    /// heaviest point, then each time the point with the most weight times squared distance.
    static func clusters(_ pictures: [[Entry]]) -> [Swatch] {
        let points = pictures.flatMap { $0 }
        func d2(_ p: Lab, _ q: Lab) -> Double { pow(p.l - q.l, 2) + pow(p.a - q.a, 2) + pow(p.b - q.b, 2) }
        var centers = [points.max { $0.share < $1.share }!.ok]
        while centers.count < 12 {
            let next = points.max { a, b in
                a.share * centers.map { d2($0, a.ok) }.min()! < b.share * centers.map { d2($0, b.ok) }.min()!
            }!
            centers.append(next.ok)
        }
        func nearest(_ e: Entry) -> Int { centers.indices.min { d2(centers[$0], e.ok) < d2(centers[$1], e.ok) }! }
        for _ in 0..<50 {
            var sum = [Lab](repeating: Lab(l: 0, a: 0, b: 0), count: 12), w = [Double](repeating: 0, count: 12)
            for e in points {
                let c = nearest(e)
                sum[c].l += e.ok.l * e.share; sum[c].a += e.ok.a * e.share; sum[c].b += e.ok.b * e.share; w[c] += e.share
            }
            let moved = (0..<12).map { w[$0] > 0 ? Lab(l: sum[$0].l / w[$0], a: sum[$0].a / w[$0], b: sum[$0].b / w[$0]) : centers[$0] }
            if zip(moved, centers).allSatisfy({ d2($0, $1) < 1e-12 }) { break }
            centers = moved
        }
        return swatches(pictures, groups: 12, of: nearest)
    }

    /// Fixed bins in OKLab: chroma under 0.04 is neutral, in five lightness bands; the rest in
    /// twelve hue sectors of 30 degrees times three lightness bands. The twelve heaviest win.
    static func bins(_ pictures: [[Entry]]) -> [Swatch] {
        swatches(pictures, groups: 5 + 36) { e in
            let chroma = hypot(e.ok.a, e.ok.b)
            if chroma < 0.04 { return [0.3, 0.5, 0.7, 0.85].firstIndex { e.ok.l < $0 } ?? 4 }
            var hue = atan2(e.ok.b, e.ok.a) * 180 / .pi
            if hue < 0 { hue += 360 }
            let band = [0.45, 0.7].firstIndex { e.ok.l < $0 } ?? 2
            return 5 + min(11, Int(hue / 30)) * 3 + band
        }
    }
}

/// One query over generated libraries: each palette is a real one from the set, drawn at
/// random, with every color moved by up to 8 per channel (a fixed seed).
enum Timing {
    static func run(pictures: [Picture], t: [Rule: Double]) {
        var seed: UInt64 = 0x5EED
        func next() -> UInt64 { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return seed >> 33 }
        var load = [Double](repeating: 0, count: 3)
        for n in [10_000, 100_000] {
            let library: [[Entry]] = (0..<n).map { _ in
                pictures[Int(next() % UInt64(pictures.count))].entries.map { pair in
                    let c = [16, 8, 0].map { min(255, max(0, (pair[0] >> $0 & 255) + Int(next() % 17) - 8)) }.reduce(0) { $0 << 8 | $1 }
                    return Entry(color: c, share: Double(pair[1]), lab: ColorMath.lab(c), ok: ColorMath.oklab(c))
                }
            }
            getloadavg(&load, 3)
            print(String(format: "\n%d palettes, load average %.1f %.1f %.1f", n, load[0], load[1], load[2]))
            for rule in Rule.allCases {
                var times: [Double] = [], found = 0
                for c in picks(pictures) {
                    var best = Double.infinity
                    for _ in 0..<5 {
                        let start = ContinuousClock.now
                        found = query(library, rule: rule, t: t[rule]!, pick: c).count
                        let d = ContinuousClock.now - start
                        best = min(best, Double(d.components.attoseconds) / 1e15 + Double(d.components.seconds) * 1000)
                    }
                    times.append(best)
                    _ = found
                }
                times.sort()
                print(String(format: "%@ T %g: median %.2f ms, slowest %.2f ms (best of 5 per color, 16 colors)", rule.rawValue, t[rule]!, times[8], times[15]))
            }
        }
    }
}
