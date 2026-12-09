import CoreGraphics
import Foundation

// Spike CO0. Commands (see docs/spikes/color-nearness.md):
//   palettes <sample-library> <palettes.json>      ingest's palette for each curated picture
//   check <sample-library> <palettes.json>         five pictures through the real core
//   survey <palettes.json>                         results per rule over a range of T
//   match <palettes.json> <CIE76 T…>                 the same breadth in the other two rules
//   report <sample-library> <palettes.json> <out> <T x9> <four,colors> <rule>   sheets and tables
//   timing <palettes.json> <T x3>                   one query over 10,000 and 100,000 palettes
//   selftest                                       CIEDE2000 against Sharma's published pairs

let args = CommandLine.arguments
func url(_ i: Int) -> URL { URL(fileURLWithPath: args[i]) }
func load(_ u: URL) -> [Picture] { try! JSONDecoder().decode([Picture].self, from: Data(contentsOf: u)) }
func row(_ cells: [Any]) -> String { "| " + cells.map { "\($0)" }.joined(separator: " | ") + " |" }
func head(_ cells: [String]) -> String { row(cells) + "\n" + row(cells.map { _ in "---" }) }

let named = [
    0xE5352B, 0xF28C28, 0xF2C94C, 0x3FA34D, 0x2A9D8F, 0x2F6FDE, 0x7B4BC4, 0xE86FA7, 0x8B5E3C, 0x111111,
    0xF5F5F5, 0x808080,
]

/// The set's four most common entries: every contract entry, its share summed by exact hex.
func mostCommon(_ pictures: [Picture], _ n: Int = 4) -> [(color: Int, total: Int, pictures: Int)] {
    var total: [Int: Int] = [:], count: [Int: Int] = [:]
    for p in pictures { for e in p.entries { total[e[0], default: 0] += e[1]; count[e[0], default: 0] += 1 } }
    return total.sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }.prefix(n)
        .map { ($0.key, $0.value, count[$0.key]!) }
}
func picks(_ pictures: [Picture]) -> [Int] { named + mostCommon(pictures).map(\.color) }

switch args.count > 1 ? args[1] : "" {
case "palettes":
    let pictures = try Sample.palettes(url(2))
    try JSONEncoder().encode(pictures).write(to: url(3))
    print("\(pictures.count) pictures, \(pictures.filter { $0.entries.isEmpty }.count) with no palette")

case "check":
    let pictures = load(url(3))
    let chosen = [0, 60, 120, 180, 240].map { pictures[$0] }
    let got = try await corePalettes(chosen.map { url(2).appending(path: $0.file) })
    for (p, core) in zip(chosen, got) {
        let same = p.entries == core
        print("\(p.file): \(same ? "equal" : "DIFFERENT") (\(core.count) entries)")
        if !same { print("  spike \(p.entries)\n  core  \(core)") }
    }

case "survey":
    let pictures = load(url(2))
    let set = pictures.map(\.byShare)
    print(head(["color", "share", "pictures"]))
    for m in mostCommon(pictures, 8) { print(row([ColorMath.hex(m.color), m.total, m.pictures])) }
    let grid: [Rule: [Double]] = [
        .cie76: [5, 7.5, 10, 12.5, 15, 20, 25, 30, 40], .de2000: [3, 5, 7.5, 10, 12.5, 15, 20, 25, 30],
        .oklab: [0.03, 0.05, 0.07, 0.09, 0.11, 0.13, 0.16, 0.2, 0.25],
    ]
    for rule in Rule.allCases {
        print("\n\(rule.rawValue)\n" + head(["color"] + grid[rule]!.map { "\($0)" }))
        var sums = [Int](repeating: 0, count: grid[rule]!.count)
        for c in picks(pictures) {
            let n = grid[rule]!.map { query(set, rule: rule, t: $0, pick: c).count }
            for i in n.indices { sums[i] += n[i] }
            print(row([ColorMath.hex(c)] + n))
        }
        print(row(["all"] + sums))
    }

case "match":
    // For each CIE76 T, the T of the other two rules that finds as many (picture, color) pairs
    // over the sixteen colors: the same breadth, so their sheets compare like for like.
    let pictures = load(url(2))
    let set = pictures.map(\.byShare)
    func total(_ r: Rule, _ t: Double) -> Int { picks(pictures).reduce(0) { $0 + query(set, rule: r, t: t, pick: $1).count } }
    for t76 in args[3...].map({ Double($0)! }) {
        let want = total(.cie76, t76)
        let other = [Rule.de2000, .oklab].map { r -> String in
            var (lo, hi) = (0.0, r == .oklab ? 1.0 : 100.0)
            for _ in 0..<40 { let mid = (lo + hi) / 2; if total(r, mid) < want { lo = mid } else { hi = mid } }
            return "\(r.rawValue) \(String(format: "%.4f", hi)) (\(total(r, hi)))"
        }
        print("CIE76 \(t76) (\(want)): " + other.joined(separator: ", "))
    }

case "report":
    let (sample, pictures, out) = (url(2), load(url(3)), url(4))
    let t = (5..<14).map { Double(args[$0])! }
    let ts: [Rule: [Double]] = [.cie76: Array(t[0..<3]), .de2000: Array(t[3..<6]), .oklab: Array(t[6..<9])]
    let four = args[14].split(separator: ",").map { ColorMath.parse(String($0))! }
    let readingRule = Rule(rawValue: args[15])!
    let images = pictures.map { Sample.image(sample.appending(path: $0.file), maxPixel: 224) }
    let share = pictures.map(\.byShare), weight = pictures.map(\.byWeight)
    let all = picks(pictures)
    func fmt(_ x: Double) -> String { x < 1 ? String(format: "%.3f", x) : String(format: "%g", x) }
    func hits(_ r: Rule, _ i: Int, _ c: Int, _ set: [[Entry]]? = nil) -> [Hit] { query(set ?? share, rule: r, t: ts[r]![i], pick: c) }

    print("## Results per rule and T (contract share)\n")
    print(head(["color"] + Rule.allCases.flatMap { r in ts[r]!.map { "\(r.rawValue) \(fmt($0))" } }))
    for c in all {
        let counts: [Int] = Rule.allCases.flatMap { r in (0..<3).map { hits(r, $0, c).count } }
        print(row([ColorMath.hex(c)] + counts))
    }
    print("\n## Colors with 24 or more results, and pictures found by nothing\n")
    print(head(["rule", "colors with >= 24 (tight, middle, wide)", "pictures no color finds (middle, wide)"]))
    var foundBy: [[Set<Int>]] = []  // [T][rule]
    for i in 0..<3 {
        foundBy.append(Rule.allCases.map { r in Set(all.flatMap { hits(r, i, $0).map(\.picture) }) })
    }
    for (k, r) in Rule.allCases.enumerated() {
        let counts = (0..<3).map { i in all.filter { hits(r, i, $0).count >= 24 }.count }
        print(row([r.rawValue, counts.map(String.init).joined(separator: ", "), "\(pictures.count - foundBy[1][k].count), \(pictures.count - foundBy[2][k].count)"]))
    }
    for i in [1, 2] {
        let none = pictures.indices.filter { p in foundBy[i].allSatisfy { !$0.contains(p) } }
        print("\nNo rule finds at \(i == 1 ? "middle" : "wide") T: \(none.count) pictures" + none.map { " " + pictures[$0].file }.joined())
        let hue = Set(Rule.allCases.flatMap { r in named.prefix(8).flatMap { hits(r, i, $0).map(\.picture) } })
        print("With the eight hues alone (#E5352B to #E86FA7): \(pictures.count - hue.count) pictures found by no rule")
    }
    print("\n## Share against stored weight, middle T (whole result / first 24)\n")
    print(head(["color"] + Rule.allCases.map { "\($0.rawValue) n (share), enter, leave; first 24 enter, leave" }))
    for c in all {
        print(row([ColorMath.hex(c)] + Rule.allCases.map { r in
            let (a, b) = (hits(r, 1, c), hits(r, 1, c, weight))
            let (sa, sb) = (Set(a.map(\.picture)), Set(b.map(\.picture)))
            let (fa, fb) = (Set(a.prefix(24).map(\.picture)), Set(b.prefix(24).map(\.picture)))
            return "\(a.count), +\(sb.subtracting(sa).count), -\(sa.subtracting(sb).count); +\(fb.subtracting(fa).count), -\(fa.subtracting(fb).count)"
        }))
    }
    // Lab of an entry read back from its hex instead of the stored cluster Lab (what a core
    // holding only the contract's RGB24 would compute).
    let fromHex = pictures.map { $0.byShare.map { e in Entry(color: e.color, share: e.share, lab: ColorMath.lab(e.color), ok: e.ok) } }
    var changed = 0, total = 0, moved = 0
    for r in [Rule.cie76, .de2000] { for i in 0..<3 { for c in all {
        let (a, b) = (hits(r, i, c).map(\.picture), hits(r, i, c, fromHex).map(\.picture))
        total += 1; if Set(a) != Set(b) { changed += 1 }; moved += Set(a).symmetricDifference(b).count
    } } }
    print("\nLab from the hex instead of the stored row: \(changed) of \(total) CIE76/CIEDE2000 result sets differ, \(moved) pictures in or out in all.")

    for c in all {
        writeSheet(out.appending(path: "color-\(ColorMath.hex(c).dropFirst()).png"),
            title: "\(ColorMath.hex(c)): the three rules at their middle T (share >= 50, largest share first, then nearest)",
            blocks: Rule.allCases.map { r in
                let h = hits(r, 1, c)
                return Block(pick: c, lines: [r.rawValue, "T = \(fmt(ts[r]![1]))", "\(h.count) pictures"], hits: h)
            }, images: images)
    }
    for r in Rule.allCases {
        writeSheet(out.appending(path: "rule-\(r.rawValue).png"), title: "\(r.rawValue): tight, middle and wide T for four colors",
            blocks: four.flatMap { c in (0..<3).map { i in
                let h = hits(r, i, c)
                return Block(pick: c, lines: [["tight", "middle", "wide"][i], "T = \(fmt(ts[r]![i]))", "\(h.count) pictures"], hits: h)
            } }, images: images)
    }
    writeSheet(out.appending(path: "reading-share-vs-weight.png"),
        title: "\(readingRule.rawValue) at middle T: the contract's share against the stored weight",
        blocks: four.flatMap { c in [("share", share), ("weight", weight)].map { name, set in
            let h = hits(readingRule, 1, c, set)
            return Block(pick: c, lines: ["read by \(name)", "T = \(fmt(ts[readingRule]![1]))", "\(h.count) pictures"], hits: h)
        } }, images: images)

    let (clusters, bins) = (Popover.clusters(share), Popover.bins(share))
    writeSwatches(out.appending(path: "library-colors-clusters.png"), title: "Colors in your library: 12 clusters in OKLab", swatches: clusters)
    writeSwatches(out.appending(path: "library-colors-bins.png"), title: "Colors in your library: the 12 heaviest fixed bins", swatches: bins)
    for (name, list) in [("clusters", clusters), ("bins", bins)] {
        print("\nLibrary colors by \(name): " + list.map { "\(ColorMath.hex($0.color)) (\($0.pictures))" }.joined(separator: ", "))
    }

case "timing":
    Timing.run(pictures: load(url(2)), t: [.cie76: Double(args[3])!, .de2000: Double(args[4])!, .oklab: Double(args[5])!])

case "selftest":
    // Sharma, Wu and Dalal (2005), table 1, pairs 1, 7, 10, 11, 13, 15, 17, 19, 25, 27 and 34
    // (10 to 15 straddle the hue discontinuities).
    for (p, q, want) in [
        (Lab(l: 50, a: 2.6772, b: -79.7751), Lab(l: 50, a: 0, b: -82.7485), 2.0425),
        (Lab(l: 50, a: 0, b: 0), Lab(l: 50, a: -1, b: 2), 2.3669),
        (Lab(l: 50, a: 2.49, b: -0.001), Lab(l: 50, a: -2.49, b: 0.001), 7.1792),
        (Lab(l: 50, a: 2.49, b: -0.001), Lab(l: 50, a: -2.49, b: 0.0011), 7.2195),
        (Lab(l: 50, a: -0.001, b: 2.49), Lab(l: 50, a: 0.0009, b: -2.49), 4.8045),
        (Lab(l: 50, a: -0.001, b: 2.49), Lab(l: 50, a: 0.0011, b: -2.49), 4.7461),
        (Lab(l: 50, a: 2.5, b: 0), Lab(l: 73, a: 25, b: -18), 27.1492),
        (Lab(l: 50, a: 2.5, b: 0), Lab(l: 56, a: -27, b: -3), 31.9030),
        (Lab(l: 60.2574, a: -34.0099, b: 36.2677), Lab(l: 60.4626, a: -34.1751, b: 39.4387), 1.2644),
        (Lab(l: 61.2901, a: 3.7196, b: -5.3901), Lab(l: 61.4292, a: 2.2480, b: -4.9620), 1.8731),
        (Lab(l: 90.8027, a: -2.0831, b: 1.4410), Lab(l: 91.1528, a: -1.6435, b: 0.0447), 1.4441),
    ] {
        let got = ColorMath.ciede2000(p, q)
        print(String(format: "%.4f want %.4f %@", got, want, abs(got - want) < 0.0001 ? "ok" : "WRONG"))
    }

default:
    print("usage: color-nearness palettes|check|survey|report|timing|selftest …")
    exit(64)
}
