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

        /// A link that carries a picture of its page, as it arrives: the picture over a foot,
        /// whose height follows the root of the card's area (`newPage` in board-layout.ts).
        static func page(width: Double, height: Double) -> Thing {
            let tall = min(pageTall, max(pageLow, height / width))
            let x =
                ((pageFoot * pageFoot + 4 * tall).squareRoot() - pageFoot) / (2 * tall)
            return Thing(ratio: x * x, area: newItemArea)
        }

        /// The width and height of the thing standing alone.
        var size: (w: Double, h: Double) {
            let w = (area * ratio).squareRoot()
            return (side(w), side(w / ratio))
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
        /// Where the colors go that stand in a strip under the pictures (boards.arrange).
        var strip: [Box] = []
        /// The frame's height once it holds them.
        var frameHeight: Double?
    }

    static let gap: Double = 16
    static let newItemArea: Double = 120_000
    /// The low and the tall limit of a page's picture, height over width.
    static let pageLow = 0.36
    static let pageTall = 1.25
    /// The height of a page's foot, for one whose card has an area of 1.
    static let pageFoot = 0.144
    static let ratio: Double = 1.6
    private static let evenness: Double = 12
    private static let least: Double = 8
    /// A gain smaller than this is none. Equal shapes make exact ties, and a thing without a picture
    /// takes its shape from its rounded box: without this a second time could break a tie the other
    /// way.
    private static let gain: Double = 0.002
    /// The room above a frame in which its title is written.
    static let titleRoom: Double = 34
    /// The least part of its width a layout is narrowed to, to keep off what stays.
    private static let narrowest: Double = 0.6
    /// A block this many gaps below the top edge of its frame, or fewer, begins at the edge.
    private static let nearTop: Double = 3
    /// Two edges this near are one: each is rounded to a hundredth.
    private static let slight: Double = 0.02
    /// Two layouts whose edges are all this near are one: a hundredth more width adds up over rows.
    private static let alike: Double = 0.5
    /// Beside a shape longer than the first, that hundredth is worth more, by as much as it is
    /// longer.
    private static let long: (Double, Double) = (25, 200)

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
                if cost < best - gain { (best, ends) = (cost, tried) }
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
        // Shapes added up can come out a hair over the whole number they make.
        return max(line, (low - slight).rounded(.up))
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
                    - gain * mean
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
                if end - 1 > from, cost(end - 1) < now - gain {
                    ends[k] = end - 1
                    moved = true
                } else if end + 1 < to, cost(end + 1) < now - gain {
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
        return Box(x: x, y: y, w: side(right - x), h: side(bottom - y))
    }

    /// A side to a hundredth, and never under 1: a picture as thin as a thread can still be seen.
    private static func side(_ v: Double) -> Double { max(hundredth(v), 1) }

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

    /// `stays` are the boxes of what is not laid out and must not be covered. If the layout would
    /// cover one, it is narrower and ends a gap before what is beside it; if `narrowest` is not
    /// narrow enough, it moves as a whole to the nearest clear place, a gap from everything (in a
    /// frame straight down, for the frame can grow).
    ///
    /// `colors` are the boxes of the colors tidied together with pictures, in the order they are
    /// read. A palette is small on purpose: they keep their size and stand in a strip under the
    /// pictures, from the left edge, wrapped where the pictures end. The strip is part of what must
    /// cover nothing.
    ///
    /// `beside` are words in front of what is laid out that only touch it (`lying`): not covered
    /// either. But they do not count against things that stand laid out already, since words can
    /// come to reach past what carries them, and a second time must change nothing.
    static func placeAgain(
        _ name: Name, _ things: [Thing], now: [Box], gap: Double, frame: Box?, stays: [Box] = [],
        colors: [Box] = [], beside: [Box] = []
    ) -> Placed {
        guard let bounds = bounds(now) else { return Placed(boxes: []) }
        let clear = stays + beside
        let corner: (x: Double, y: Double) =
            if let frame { (frame.x + gap, top(in: frame, bounds.y, gap, clear)) } else {
                (bounds.x, bounds.y)
            }
        // The pictures' boxes, then the colors'.
        func laid(_ inside: (w: Double, h: Double)?) -> [Box] {
            // The first cells of a grid can have room around their pictures. The picture furthest
            // up and, but for a frame's equal cells, the one furthest left are where such a one was
            // before.
            let boxes = boxes(name, things, gap: gap, inside: inside)
            guard let own = self.bounds(boxes) else { return boxes }
            let pictures = moved(
                boxes, (corner.x - (frame == nil ? own.x : 0), corner.y - own.y))
            return pictures + strip(colors, under: pictures, gap, frame)
        }
        func done(_ boxes: [Box]) -> Placed {
            Placed(
                boxes: Array(boxes.prefix(things.count)),
                strip: Array(boxes.dropFirst(things.count)),
                frameHeight: frame.flatMap { inFrame(boxes, $0, gap).frameHeight })
        }

        let wide = laid(frame.map { (max($0.w - gap * 2, 1), bounds.h) })
        // Laid out already: it changes nothing. Beside something that stays it may be narrower than
        // it would be, and then ends a gap before it; a grid ends there with its cells, not its
        // pictures.
        let all = now + colors
        let widths = Set(clear.map { hundredth($0.x - gap - corner.x) }).sorted(by: >)
        if !all.contains(where: { covers($0, stays) }) {
            let longest = things.reduce(long.0) { max($0, max($1.ratio, 1 / $1.ratio)) }
            let near = alike * min(longest, long.1) / long.0
            if isAlike(wide, all, near) { return done(all) }
            // In a frame, whether few things fill its width can hang on how they were rounded: rows
            // are whole pixels long, which is worth a few hundredths of the area of a low one.
            let less = things.map { Thing(ratio: $0.ratio, area: $0.area * 0.9) }
            if let frame, !fills(less, gap, frame.w - gap * 2), isAlike(laid(nil), all, near) {
                return done(all)
            }
            let most = name == .grid ? bounds.w / narrowest : bounds.w + near
            for w in widths where w <= most && w >= bounds.w - near {
                if isAlike(laid((w, bounds.h)), all, near) { return done(all) }
            }
        }
        guard let block = self.bounds(wide),
            let most = self.bounds(Array(wide.prefix(things.count)))?.w
        else { return done(wide) }
        if !covers(block, clear) { return done(wide) }

        // The height that keeps the area the pictures take, with the gaps between them.
        guard let free = self.bounds(boxes(name, things, gap: gap)) else { return done(wide) }
        for w in widths where w < most {
            if w < most * narrowest { break }
            let h = (free.w * free.h) / w
            // Not clear at half its height: not worth laying out.
            if covers(Box(x: corner.x, y: corner.y, w: w, h: h / 2), clear) { continue }
            let boxes = laid((w, h))
            // Too narrow for the smallest a picture may be, with the gaps: it does not end where it
            // should.
            if let pictures = self.bounds(Array(boxes.prefix(things.count))),
                pictures.w > w + slight
            {
                continue
            }
            if let tried = self.bounds(boxes), !covers(tried, clear) { return done(boxes) }
        }
        let to = clearCorner(block, clear, gap, down: frame != nil)
        return done(moved(wide, (to.x - block.x, to.y - block.y)))
    }

    /// The colors in rows under the pictures, as large as they are. One wider than the pictures has
    /// a row of its own; in a frame none is wider than the frame's inside.
    private static func strip(_ colors: [Box], under pictures: [Box], _ gap: Double, _ frame: Box?)
        -> [Box]
    {
        guard let above = bounds(pictures) else { return colors }
        let left = frame.map { $0.x + gap } ?? above.x
        let right = above.x + above.w
        let most = frame.map { max($0.w - gap * 2, 1) } ?? .infinity
        var out: [Box] = []
        var x = left
        var y = above.y + above.h + gap
        var high = 0.0
        for color in colors {
            let w = min(color.w, most)
            let h = w < color.w ? side((color.h * w) / color.w) : color.h
            if x > left, x + w > right + slight {
                x = left
                y += high + gap
                high = 0
            }
            out.append(Box(x: hundredth(x), y: hundredth(y), w: w, h: h))
            x += w + gap
            high = max(high, h)
        }
        return out
    }

    /// How words lie on the things under them (`lying`).
    enum Lying: Equatable {
        /// Half of their box or more is on this one: they are its caption and go with it.
        case on(Int)
        /// The things together have half, as under a title over a collage: they stay, in front.
        case across
        /// The things have less: they are to be kept clear of.
        case beside
    }

    /// How words lie on the things under them, `under`, the topmost last.
    static func lying(_ words: Box, on under: [Box]) -> Lying {
        let half = (words.w * words.h) / 2
        if let top = under.lastIndex(where: { shared(words, [$0]) >= half }) { return .on(top) }
        return shared(words, under) >= half ? .across : .beside
    }

    /// How much of a box the others have together, what several have counted once.
    private static func shared(_ box: Box, _ others: [Box]) -> Double {
        let parts = others.compactMap { other -> Wall? in
            let part = Wall(
                left: max(other.x, box.x), right: min(other.x + other.w, box.x + box.w),
                top: max(other.y, box.y), bottom: min(other.y + other.h, box.y + box.h))
            return part.left < part.right && part.top < part.bottom ? part : nil
        }.sorted { $0.top < $1.top }
        let edges = Set(parts.flatMap { [$0.left, $0.right] }).sorted()
        var area = 0.0
        // Upright strips between neighboring edges: in each a part is there from side to side or
        // not.
        for (left, right) in zip(edges, edges.dropFirst()) {
            var high = 0.0
            var end = box.y
            for p in parts where p.left <= left && p.right >= right && p.bottom > end {
                high += p.bottom - max(p.top, end)
                end = p.bottom
            }
            area += high * (right - left)
        }
        return area
    }

    /// The edge of their box that words are set along.
    enum Edge: String { case left, center, right }

    /// Words that go with a thing: their middle keeps its place on it, and their size stays. Words
    /// that were wholly on it are kept on it where they fit. A box too wide for it keeps the edge
    /// its words are set along (centered words their middle) as far inside as it was, and one too
    /// tall its top; but no further than leaves half of the box on it. On a thing that stays as it
    /// is, so do they.
    static func carried(_ words: Box, from: Box, to: Box, edge: Edge = .left) -> Box {
        if from == to { return words }
        let (w, h) = (words.w, words.h)
        let isWhole =
            words.x >= from.x - slight && words.y >= from.y - slight
            && words.x + w <= from.x + from.w + slight
            && words.y + h <= from.y + from.h + slight
        let byEdge = w > to.w && edge != .center
        var x = to.x + ((words.x + w / 2 - from.x) * to.w) / from.w - w / 2
        var y = to.y + ((words.y + h / 2 - from.y) * to.h) / from.h - h / 2
        if isWhole, w <= to.w { x = max(to.x, min(x, to.x + to.w - w)) }
        if isWhole, h <= to.h { y = max(to.y, min(y, to.y + to.h - h)) }
        if h > to.h {
            let across = byEdge ? to.w : min(x + w, to.x + to.w) - max(x, to.x)
            y = to.y + inset(words.y - from.y, to.h, h, across / w)
        }
        if byEdge {
            let down = (min(y + h, to.y + to.h) - max(y, to.y)) / h
            x =
                edge == .left
                ? to.x + inset(words.x - from.x, to.w, w, down)
                : to.x + to.w - w - inset(from.x + from.w - words.x - w, to.w, w, down)
        }
        return Box(x: hundredth(x), y: hundredth(y), w: w, h: h)
    }

    /// How far inside a side `room` long an edge of words `long` stays that was `was` inside: with
    /// `other`, the share of them on the thing the other way, half of their box is still on it.
    private static func inset(_ was: Double, _ room: Double, _ long: Double, _ other: Double)
        -> Double
    {
        let most = other > 0 ? room - long / (2 * other) - slight : 0
        return max(0, min(was, most))
    }

    /// Whether a box lies on any of the others.
    static func covers(_ b: Box, _ others: [Box]) -> Bool { others.contains { covers(b, $0) } }

    /// Whether two boxes lie on each other.
    static func covers(_ a: Box, _ b: Box) -> Bool {
        a.x + a.w > b.x + slight && b.x + b.w > a.x + slight && a.y + a.h > b.y + slight
            && b.y + b.h > a.y + slight
    }

    /// Where a block that began at `y` begins in a frame: never less than a gap below its top edge,
    /// and exactly that when it began near it with nothing above, so that the top is as wide as the
    /// sides.
    private static func top(in frame: Box, _ y: Double, _ gap: Double, _ clear: [Box]) -> Double {
        let least = frame.y + gap
        let above = Box(x: frame.x, y: frame.y, w: frame.w, h: y - frame.y)
        return above.h <= gap * nearTop && !covers(above, clear) ? least : max(y, least)
    }

    /// Whether every place and long side is as near as `near`, and every short side as `alike`.
    private static func isAlike(_ a: [Box], _ b: [Box], _ near: Double) -> Bool {
        zip(a, b).allSatisfy {
            abs($0.x - $1.x) <= near && abs($0.y - $1.y) <= near
                && abs(max($0.w, $0.h) - max($1.w, $1.h)) <= near
                && abs(min($0.w, $0.h) - min($1.w, $1.h)) <= alike
        }
    }

    /// A box by its edges.
    private struct Wall {
        var left: Double
        var right: Double
        var top: Double
        var bottom: Double
    }

    /// The place nearest to where a block is at which it is `gap` away from everything that stays,
    /// as its top left corner. A place as near as can be touches what keeps it from being nearer, so
    /// only the upright lines that do are looked at, the nearest first. With `down`, straight down.
    private static func clearCorner(_ block: Box, _ stays: [Box], _ gap: Double, down: Bool)
        -> (x: Double, y: Double)
    {
        let walls = stays.map {
            Wall(
                left: $0.x - gap - block.w, right: $0.x + $0.w + gap, top: $0.y - gap - block.h,
                bottom: $0.y + $0.h + gap)
        }.sorted { $0.top < $1.top }
        let lines = (down ? [] : walls.flatMap { [$0.left, $0.right] }).sorted {
            let (a, b) = (abs($0 - block.x), abs($1 - block.x))
            return a != b ? a < b : $0 < $1
        }
        var best = (x: block.x, y: block.y)
        var least = Double.infinity
        for x in [block.x] + lines {
            let across = (x - block.x) * (x - block.x)
            if across >= least { break }
            let y = clear(of: walls, on: x, near: block.y, down: down)
            let far = across + (y - block.y) * (y - block.y)
            if far < least {
                least = far
                best = (x, y)
            }
        }
        return best
    }

    /// The height nearest to `y` that is free on the line `x`. `walls` come the topmost first.
    private static func clear(of walls: [Wall], on x: Double, near y: Double, down: Bool) -> Double
    {
        // Walls that overlap are one: from `top` to `bottom`.
        var top = y
        var bottom = y
        for wall in walls where x > wall.left && x < wall.right {
            if wall.top < bottom, top < bottom {
                bottom = max(bottom, wall.bottom)
                continue
            }
            if top < y, y < bottom { break }
            (top, bottom) = (wall.top, wall.bottom)
        }
        if y <= top || y >= bottom { return y }
        return !down && y - top < bottom - y ? top : bottom
    }

    private static func moved(_ boxes: [Box], _ to: (x: Double, y: Double)) -> [Box] {
        boxes.map { Box(x: hundredth(to.x + $0.x), y: hundredth(to.y + $0.y), w: $0.w, h: $0.h) }
    }

    private static func inFrame(_ boxes: [Box], _ frame: Box, _ gap: Double) -> Placed {
        var bottom = 0.0
        for b in boxes { bottom = max(bottom, b.y + b.h - frame.y + gap) }
        return Placed(boxes: boxes, frameHeight: max(frame.h, hundredth(bottom)))
    }

    // MARK: Room for a frame that grows

    /// Things nearer to each other than this stand together, and make room together.
    private static let together: Double = 48

    /// A thing on the board itself, as far as making room for a frame goes.
    struct Standing {
        /// Its own box; then what goes where it goes: a frame's title, what reaches out of a frame.
        var boxes: [Box]
        /// Of an arrow: where it starts, then where its head is.
        var ends: [(x: Double, y: Double)] = []
    }

    /// One of a thing's boxes.
    private struct Part {
        /// The thing, as its place in the list.
        var of: Int
        var box: Box
        /// The number of what stands together with it.
        var set: Int
    }

    /// Things that stand together: each names another it stands with, and the last of them itself.
    private struct Sets {
        var next: [Int]

        mutating func of(_ i: Int) -> Int {
            var at = i
            while next[at] != at {
                next[at] = next[next[at]]
                at = next[at]
            }
            return at
        }
    }

    /// How far each of `others` goes straight down when a frame grows down to `height`: 0 for one
    /// that stays. `others` is everything on the board itself but the frame, back to front.
    ///
    /// Of what begins below the frame's old lower edge, what is under the frame's width and would be
    /// covered, or come nearer than a gap (than it was, if that is less), moves by just what is
    /// needed. What stands together there moves together, by the most that any of it needs, and
    /// pushes what is further below in the same manner. So nothing comes to lie on anything it did
    /// not lie on. What begins above that edge stays, unless it would be covered all the same, as it
    /// can be where things reach out of a frame; and what lies on the frame that grows, or under it,
    /// stays.
    ///
    /// An end of an arrow is at the nearest thing within `together`. An arrow goes with what its
    /// ends are at, by as much as what its head is at when the two differ. With an end at something
    /// that stays it stays. With neither end at anything it is a thing like the others.
    static func room(under frame: Box, grownTo height: Double, _ others: [Standing], gap: Double)
        -> [Double]
    {
        let grown = hundredth(height - frame.h)
        let edge = frame.y + frame.h
        let isUnder = others.map { $0.boxes[0].y >= edge - slight }
        let gives = zip(others, isUnder).map { $1 || !covers(frame, $0.boxes) }
        func needed(_ b: Box, _ of: Int) -> Double {
            gives[of] && b.y + b.h > edge + slight
                ? pushed(b, by: frame, going: grown, gap) : 0
        }
        var by = [Double](repeating: 0, count: others.count)
        guard grown > 0,
            others.indices.contains(where: { i in others[i].boxes.contains { needed($0, i) > 0 } })
        else { return by }

        var parts: [Part] = []
        func add(_ i: Int) {
            for box in others[i].boxes { parts.append(Part(of: i, box: box, set: i)) }
        }
        for i in others.indices where others[i].ends.isEmpty { add(i) }
        parts.sort { $0.box.y < $1.box.y }
        let tallest = parts.reduce(0) { max($0, $1.box.h) }
        // What each arrow's ends are at, where they are at anything; -1 for the frame.
        let ends: [[Int]] = others.map { other in
            other.ends.compactMap { end in
                nearest(to: end, parts, tallest, frame: end.y < edge - slight ? frame : nil)
            }
        }
        for i in others.indices where !others[i].ends.isEmpty && ends[i].isEmpty { add(i) }
        parts.sort { $0.box.y < $1.box.y }

        var sets = Sets(next: Array(others.indices))
        for i in parts.indices where isUnder[parts[i].of] {
            let (one, box) = (parts[i].of, parts[i].box)
            for k in parts.index(after: i)..<parts.endIndex {
                let b = parts[k].box
                if b.y >= box.y + box.h + together { break }
                if sets.next[one] == sets.next[parts[k].of] { continue }
                if b.x < box.x + box.w + together, box.x < b.x + b.w + together,
                    isUnder[parts[k].of]
                {
                    sets.next[sets.of(parts[k].of)] = sets.of(one)
                }
            }
        }
        for i in others.indices {
            guard let one = ends[i].first, let two = ends[i].last, one >= 0, two >= 0,
                isUnder[one], isUnder[two], sets.of(one) == sets.of(two)
            else { continue }
            sets.next[i] = sets.of(one)
            add(i)
        }
        parts.sort { $0.box.y < $1.box.y }

        var boxes: [Int: [Box]] = [:]
        for i in parts.indices {
            parts[i].set = sets.of(parts[i].of)
            boxes[parts[i].set, default: []].append(parts[i].box)
        }
        // How far each set goes, as far as is known; of the ones that wait, the farthest is certain.
        var isCertain = [Bool](repeating: false, count: others.count)
        var waiting: [Int] = []
        func push(_ set: Int, _ far: Double) {
            if isCertain[set] || far <= by[set] { return }
            if by[set] == 0 { waiting.append(set) }
            by[set] = far
        }
        for part in parts { push(part.set, needed(part.box, part.of)) }
        var left = boxes.count
        while !waiting.isEmpty {
            var at = 0
            for i in waiting.indices where by[waiting[i]] > by[waiting[at]] { at = i }
            let set = waiting[at]
            let far = by[set]
            waiting.swapAt(at, waiting.count - 1)
            waiting.removeLast()
            isCertain[set] = true
            left -= 1
            if left == 0 { break }
            for box in boxes[set] ?? [] {
                let bottom = box.y + box.h
                for k in first(of: parts, from: bottom - slight)..<parts.endIndex {
                    let below = parts[k]
                    if below.box.y >= bottom + gap + far { break }
                    if !isCertain[below.set] {
                        push(below.set, pushed(below.box, by: box, going: far, gap))
                    }
                }
            }
        }
        func far(_ i: Int) -> Double { i < 0 ? 0 : by[sets.of(i)] }
        return others.indices.map { i in
            far(ends[i].first ?? i) > 0 ? far(ends[i].last ?? i) : 0
        }
    }

    /// How far a box has to go down once the one above it went down by `far`; nothing when 0 or
    /// less.
    private static func pushed(_ below: Box, by above: Box, going far: Double, _ gap: Double)
        -> Double
    {
        let isBeside =
            below.x + below.w <= above.x + slight || above.x + above.w <= below.x + slight
        return isBeside ? 0 : hundredth(far - max(0, below.y - above.y - above.h - gap))
    }

    /// The first of the parts, the topmost first, that begins at `y` or below.
    private static func first(of parts: [Part], from y: Double) -> Int {
        var (low, high) = (0, parts.count)
        while low < high {
            let middle = (low + high) / 2
            if parts[middle].box.y < y { low = middle + 1 } else { high = middle }
        }
        return low
    }

    /// What the end of an arrow is at: the nearest thing within `together`, the topmost of several,
    /// as its place in the list; -1 when that is the `frame`. No part is higher than `tallest`.
    private static func nearest(
        to end: (x: Double, y: Double), _ parts: [Part], _ tallest: Double, frame: Box?
    ) -> Int? {
        var least = together
        var at: Int?
        func look(_ b: Box, _ of: Int) {
            let off = max(b.x - end.x, end.x - b.x - b.w, b.y - end.y, end.y - b.y - b.h, 0)
            if off >= together || off > least || (off == least && of < at ?? -1) { return }
            least = off
            at = of
        }
        if let frame { look(frame, -1) }
        for k in first(of: parts, from: end.y - together - tallest)..<parts.endIndex {
            if parts[k].box.y >= end.y + together { break }
            look(parts[k].box, parts[k].of)
        }
        return at
    }
}
