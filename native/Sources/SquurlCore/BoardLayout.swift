import Foundation

/// Where the core puts things on a board (boards.create, boards.addItems, boards.arrange): the
/// steps of packages/api/src/board-layout.ts, held by conformance/layout-pairs.json. Only
/// + - * /, sqrt and floor on doubles, in the same order as there, so both cores get the same bits.
enum BoardLayout {
    enum Name: String { case rows, columns, grid }

    /// A thing to lay out: its shape (width over height) and the area it takes now.
    struct Thing {
        var ratio: Double
        var area: Double

        /// An item as it arrives: its picture's shape, 4 by 3 while unmeasured.
        static func new(width: Double, height: Double) -> Thing {
            Thing(ratio: width > 0 && height > 0 ? width / height : 4.0 / 3.0, area: newItemArea)
        }

        /// The width and height of the thing standing alone.
        var size: (w: Double, h: Double) {
            let w = (area * ratio).squareRoot()
            return (hundredth(w), hundredth(w / ratio))
        }
    }

    struct Box: Equatable {
        var x: Double
        var y: Double
        var w: Double
        var h: Double
    }

    struct Placed {
        var boxes: [Box]
        /// The frame's height once it holds them.
        var frameHeight: Double?
    }

    static let gap: Double = 16
    static let newItemArea: Double = 120_000
    static let ratio: Double = 1.6
    private static let evenness: Double = 12
    private static let least: Double = 8

    static func hundredth(_ v: Double) -> Double { (v * 100 + 0.5).rounded(.down) / 100 }
    private static func off(_ v: Double) -> Double { v + 1 / v - 2 }

    static func boxes(
        _ name: Name, _ things: [Thing], gap: Double, inside: (w: Double, h: Double)? = nil
    )
        -> [Box]
    {
        if things.isEmpty { return [] }
        let within = inside.flatMap { fills(things, gap, $0.w) ? $0 : nil }
        switch name {
        case .grid: return grid(things, gap, within)
        case .rows:
            return rows(things, gap, ratio, within.map { .fill($0.w, near: $0.h) })
        case .columns:
            let turned = things.map { Thing(ratio: 1 / $0.ratio, area: $0.area) }
            return rows(turned, gap, 1 / ratio, within.map { .stack($0.w, near: $0.h) }).map {
                Box(x: $0.y, y: $0.x, w: $0.h, h: $0.w)
            }
        }
    }

    private static func fills(_ things: [Thing], _ gap: Double, _ width: Double) -> Bool {
        var total = 0.0
        var area = 0.0
        for thing in things {
            total += thing.ratio
            area += thing.area
        }
        let row = width - gap * Double(things.count - 1)
        return row <= 0 || (row * row) / total <= area * 2
    }

    private enum Fit {
        case fill(Double, near: Double)
        case stack(Double, near: Double)
    }

    private static func rows(_ things: [Thing], _ gap: Double, _ outline: Double, _ fit: Fit?)
        -> [Box]
    {
        let n = things.count
        var sums = [0.0]
        var area = 0.0
        for thing in things {
            sums.append(sums[sums.count - 1] + thing.ratio)
            area += thing.area
        }
        let total = sums[n]
        var ends = [n]
        var best = Double.infinity
        if let fit {
            for count in 1...n {
                let tried = breaks(sums, count)
                let line = length(sums, tried, gap, fit, area)
                let got: Double
                let near: Double
                switch fit {
                case .fill(_, let n): (got, near) = (stacked(sums, tried, gap, line), n)
                case .stack(_, let n): (got, near) = (line, n)
                }
                let cost = abs(got - near)
                if cost < best { (best, ends) = (cost, tried) }
                if case .fill = fit { if got > near * 2 { break } } else if got < near / 2 { break }
            }
        } else {
            let ideal = Int((total / outline).squareRoot().rounded(.down))
            let (low, high) = (max(1, ideal - 1), min(n, ideal + 2))
            for count in stride(from: low, through: high, by: 1) {
                let tried = breaks(sums, count)
                let cost = score(sums, tried, outline)
                if cost < best { (best, ends) = (cost, tried) }
            }
        }
        let line = length(sums, ends, gap, fit, area)
        var out: [Box] = []
        var top = 0.0
        var from = 0
        for to in ends {
            let start = sums[from]
            let high = (line - gap * Double(to - from - 1)) / (sums[to] - start)
            for i in from..<to {
                let left = (sums[i] - start) * high + gap * Double(i - from)
                let right = (sums[i + 1] - start) * high + gap * Double(i - from)
                out.append(box(left, top, right, top + high))
            }
            top += high + gap
            from = to
        }
        return out
    }

    private static func length(
        _ sums: [Double], _ ends: [Int], _ gap: Double, _ fit: Fit?, _ area: Double
    )
        -> Double
    {
        var (p, q, r, low) = (0.0, 0.0, 0.0, 0.0)
        var from = 0
        for to in ends {
            let sum = sums[to] - sums[from]
            let gaps = gap * Double(to - from - 1)
            p += 1 / sum
            q += gaps / sum
            r += (gaps * gaps) / sum
            low = max(low, gaps + sum * least)
            from = to
        }
        let line: Double
        switch fit {
        case nil:
            line = ((q + max(0, q * q - p * (r - area)).squareRoot()) / p + 0.5).rounded(.down)
        case .fill(let fill, _): line = fill
        case .stack(let stack, _): line = (stack - gap * Double(ends.count - 1) + q) / p
        }
        return max(line, low.rounded(.up))
    }

    private static func stacked(_ sums: [Double], _ ends: [Int], _ gap: Double, _ line: Double)
        -> Double
    {
        var high = gap * Double(ends.count - 1)
        var from = 0
        for to in ends {
            high += (line - gap * Double(to - from - 1)) / (sums[to] - sums[from])
            from = to
        }
        return high
    }

    private static func breaks(_ sums: [Double], _ count: Int) -> [Int] {
        let n = sums.count - 1
        let mean = sums[n] / Double(count)
        var ends: [Int] = []
        var end = 0
        for k in stride(from: 1, to: count, by: 1) {
            end += 1
            while end < n - (count - k),
                abs(sums[end + 1] - mean * Double(k)) < abs(sums[end] - mean * Double(k))
            {
                end += 1
            }
            ends.append(end)
        }
        ends.append(n)
        var moved = true
        var sweep = 0
        while moved, sweep < 50 {
            moved = false
            for k in stride(from: 0, to: count - 1, by: 1) {
                let from = k == 0 ? 0 : ends[k - 1]
                let to = ends[k + 1]
                func cost(_ end: Int) -> Double {
                    off((sums[end] - sums[from]) / mean) + off((sums[to] - sums[end]) / mean)
                }
                let end = ends[k]
                let now = cost(end)
                if end - 1 > from, cost(end - 1) < now {
                    ends[k] = end - 1
                    moved = true
                } else if end + 1 < to, cost(end + 1) < now {
                    ends[k] = end + 1
                    moved = true
                }
            }
            sweep += 1
        }
        return ends
    }

    private static func score(_ sums: [Double], _ ends: [Int], _ outline: Double) -> Double {
        let mean = sums[sums.count - 1] / Double(ends.count)
        var (uneven, high) = (0.0, 0.0)
        var from = 0
        for to in ends {
            let sum = sums[to] - sums[from]
            uneven += off(sum / mean)
            high += 1 / sum
            from = to
        }
        return (evenness * uneven) / Double(ends.count) + off(1 / high / outline)
    }

    private static func grid(_ things: [Thing], _ gap: Double, _ within: (w: Double, h: Double)?)
        -> [Box]
    {
        let n = things.count
        let ratios = things.map(\.ratio)
        let cell = ratios.sorted()[(n - 1) / 2]
        var (area, covered) = (0.0, 0.0)
        for thing in things {
            let w = min(cell, thing.ratio)
            covered += (w * w) / thing.ratio
            area += thing.area
        }
        var high = max(1, ((area / covered).squareRoot() + 0.5).rounded(.down))
        var count = 1
        var best = Double.infinity
        func up(_ a: Int, _ b: Int) -> Int { (a + b - 1) / b }
        if let within {
            for across in 1...n {
                let tried = up(n, across)
                if up(n, tried) != across { continue }
                let wide = (within.w - gap * Double(across - 1)) / Double(across)
                if across > 1, wide < least { break }
                let tall = max(wide, 1) / cell
                let cost = abs(Double(tried) * tall + gap * Double(tried - 1) - within.h)
                if cost < best { (best, count, high) = (cost, tried, tall) }
            }
        } else {
            let ideal = Int((Double(n) * cell / ratio).squareRoot().rounded(.down))
            for tried in stride(from: max(1, ideal - 1), through: min(n, ideal + 2), by: 1) {
                let across = up(n, tried)
                let cost =
                    (2 * Double(across * tried - n)) / Double(across * tried)
                    + off((Double(across) * cell) / Double(tried) / ratio)
                if cost < best { (best, count) = (cost, tried) }
            }
        }
        let wide = cell * high
        let across = up(n, count)
        let fill = wide * Double(across) + gap * Double(across - 1)
        var out: [Box] = []
        let fewest = n / count
        let longer = n - fewest * count
        var i = 0
        for row in 0..<count {
            let cells = fewest + (row < longer ? 1 : 0)
            let share = (fill - gap * Double(cells - 1)) / Double(cells)
            let middle = Double(row) * (high + gap) + high / 2
            for k in 0..<cells {
                let w = min(wide, ratios[i] * high)
                let center = Double(k) * (share + gap) + share / 2
                let h = w / ratios[i]
                out.append(box(center - w / 2, middle - h / 2, center + w / 2, middle + h / 2))
                i += 1
            }
        }
        return out
    }

    private static func box(_ left: Double, _ top: Double, _ right: Double, _ bottom: Double) -> Box
    {
        let (x, y) = (hundredth(left), hundredth(top))
        return Box(x: x, y: y, w: hundredth(right - x), h: hundredth(bottom - y))
    }

    /// The order things are read in where they are now, as indexes.
    static func readingOrder(_ name: Name, _ boxes: [Box]) -> [Int] {
        struct Seen { var i: Int, start: Double, top: Double, high: Double, middle: Double }
        let turned = name == .columns
        var rest = boxes.enumerated().map { i, b in
            turned
                ? Seen(i: i, start: b.y, top: b.x, high: b.w, middle: b.x + b.w / 2)
                : Seen(i: i, start: b.x, top: b.y, high: b.h, middle: b.y + b.h / 2)
        }.sorted { ($0.middle, $0.start, $0.i) < ($1.middle, $1.start, $1.i) }
        var out: [Int] = []
        while let first = rest.first {
            var row: [Seen] = []
            var later: [Seen] = []
            for thing in rest {
                let shared =
                    min(first.top + first.high, thing.top + thing.high) - max(first.top, thing.top)
                if thing.i == first.i || shared * 2 >= min(first.high, thing.high) {
                    row.append(thing)
                } else {
                    later.append(thing)
                }
            }
            row.sort { ($0.start, $0.middle, $0.i) < ($1.start, $1.middle, $1.i) }
            out += row.map(\.i)
            rest = later
        }
        return out
    }

    static func bounds(_ boxes: [Box]) -> Box? {
        guard let first = boxes.first else { return nil }
        var (left, top, right, bottom) = (first.x, first.y, first.x + first.w, first.y + first.h)
        for b in boxes.dropFirst() {
            left = min(left, b.x)
            top = min(top, b.y)
            right = max(right, b.x + b.w)
            bottom = max(bottom, b.y + b.h)
        }
        return Box(x: left, y: top, w: hundredth(right - left), h: hundredth(bottom - top))
    }

    static func arrival(_ bounds: Box?, gap: Double) -> (x: Double, y: Double) {
        guard let bounds else { return (0, 0) }
        return bounds.w < bounds.h * ratio
            ? (hundredth(bounds.x + bounds.w + gap * 3), bounds.y)
            : (bounds.x, hundredth(bounds.y + bounds.h + gap * 3))
    }

    static func placeNew(
        _ name: Name, _ things: [Thing], gap: Double, at: (x: Double, y: Double)?, bounds: Box?,
        frame: Box?, held: Box?
    ) -> Placed {
        guard let frame else {
            return Placed(
                boxes: moved(boxes(name, things, gap: gap), at ?? arrival(bounds, gap: gap)))
        }
        let start = at ?? (frame.x + gap, held.map { $0.y + $0.h + gap } ?? (frame.y + gap))
        var area = 0.0
        for thing in things { area += thing.area }
        let w = max(frame.x + frame.w - gap - start.x, 1)
        return inFrame(
            moved(boxes(name, things, gap: gap, inside: (w, area / w)), start), frame, gap)
    }

    static func placeAgain(_ name: Name, _ things: [Thing], now: [Box], gap: Double, frame: Box?)
        -> Placed
    {
        guard let bounds = bounds(now) else { return Placed(boxes: []) }
        guard let frame else {
            return Placed(boxes: moved(boxes(name, things, gap: gap), (bounds.x, bounds.y)))
        }
        let start = (frame.x + gap, max(bounds.y, frame.y + gap))
        let w = max(frame.w - gap * 2, 1)
        return inFrame(
            moved(boxes(name, things, gap: gap, inside: (w, bounds.h)), start), frame, gap)
    }

    private static func moved(_ boxes: [Box], _ to: (x: Double, y: Double)) -> [Box] {
        boxes.map { Box(x: hundredth(to.x + $0.x), y: hundredth(to.y + $0.y), w: $0.w, h: $0.h) }
    }

    private static func inFrame(_ boxes: [Box], _ frame: Box, _ gap: Double) -> Placed {
        var bottom = 0.0
        for b in boxes { bottom = max(bottom, b.y + b.h - frame.y + gap) }
        return Placed(boxes: boxes, frameHeight: max(frame.h, hundredth(bottom)))
    }
}
