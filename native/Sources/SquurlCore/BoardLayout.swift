import Foundation
import SquurlModels

/// Where the core puts things on a board (boards.create, boards.addItems, boards.arrange): the
/// steps of packages/api/src/board-layout.ts, held by conformance/layout-pairs.json. Only
/// + - * /, sqrt and floor on doubles, in the same order as there, so both cores get the same bits.
enum BoardLayout {
    enum Name: String { case rows, columns, grid }

    /// A thing to lay out: its shape (width over height) and the area it takes now.
    struct Thing {
        var ratio: Double
        var area: Double
        /// How long the caption is that stands under it: the layout keeps room for it.
        var caption = 0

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
    /// How often the room for captions is worked out from the widths that leaves the columns: most
    /// often the second time is as the first. After so many turns none gets less again, so that it
    /// ends.
    private static let captionTurns = 40
    private static let freeTurns = 8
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
            let turned = things.map {
                Thing(ratio: 1 / $0.ratio, area: $0.area, caption: $0.caption)
            }
            return rows(
                turned, gap, 1 / ratio, within.map { .stack($0.w, near: $0.h) }, turned: true
            ).map { Box(x: $0.y, y: $0.x, w: $0.h, h: $0.w) }
        }
    }

    /// The boxes with their captions.
    private static func withCaptions(_ things: [Thing], _ boxes: [Box]) -> [Box] {
        zip(things, boxes).map { thing, box in
            let room = captionRoom(thing.caption, width: box.w)
            return room > 0 ? Box(x: box.x, y: box.y, w: box.w, h: hundredth(box.h + room)) : box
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

    /// Under a row there is room for the longest of its captions. With `turned` the rows are columns
    /// on their side: there a caption is a part of the length, and each stands right after its picture.
    private static func rows(
        _ things: [Thing], _ gap: Double, _ outline: Double, _ fit: Fit?, turned: Bool = false
    ) -> [Box] {
        let n = things.count
        var sums = [0.0]
        var area = 0.0
        for thing in things {
            sums.append(sums[sums.count - 1] + thing.ratio)
            area += thing.area
        }
        let total = sums[n]
        let isSaid = things.contains { $0.caption > 0 }
        // Rows broken at `at`, with the room their captions take from a row's length.
        func laid(_ at: [Int]) -> Rows {
            var out = Rows(
                line: length(sums, at, gap, fit, area), after: [Double](repeating: 0, count: n),
                extra: [Double](repeating: 0, count: at.count))
            guard turned, isSaid else { return out }
            // A narrower column can need another line for a caption, which makes the columns narrower.
            for turn in 0..<captionTurns {
                var next = out.after
                for k in at.indices {
                    let wide = high(sums, at, gap, out, k)
                    for i in start(at, k)..<at[k] {
                        let room = captionRoom(things[i].caption, width: wide)
                        next[i] = turn < freeTurns ? room : max(out.after[i], room)
                    }
                }
                if next == out.after { break }
                out.after = next
                for k in at.indices {
                    var all = 0.0
                    for i in start(at, k)..<at[k] { all += next[i] }
                    out.extra[k] = all
                }
                out.line = length(sums, at, gap, fit, area, out.extra)
            }
            return out
        }
        // How much further the last picture ends than the rows alone say, for the captions.
        func more(_ at: [Int], _ rows: Rows) -> Double {
            if !isSaid { return 0 }
            // A column ends with its caption, and none of the pictures need end there.
            if turned { return -(at.map { rows.after[$0 - 1] }.min() ?? 0) }
            var all = 0.0
            for k in at.indices.dropLast() {
                all += foot(things, sums, at, high(sums, at, gap, rows, k), k)
            }
            return all
        }
        var ends = [n]
        var best = Double.infinity
        if let fit {
            for count in 1...n {
                let tried = breaks(sums, count)
                let rows = laid(tried)
                let further = more(tried, rows)
                let got: Double
                let near: Double
                switch fit {
                case .fill(_, let n):
                    (got, near) = (stacked(sums, tried, gap, rows.line) + further, n)
                case .stack(_, let n): (got, near) = (rows.line + further, n)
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
        let set = laid(ends)
        var out: [Box] = []
        var top = 0.0
        for k in ends.indices {
            let from = start(ends, k)
            let first = sums[from]
            let high = high(sums, ends, gap, set, k)
            var past = 0.0
            for i in from..<ends[k] {
                let left = (sums[i] - first) * high + gap * Double(i - from) + past
                let right = (sums[i + 1] - first) * high + gap * Double(i - from) + past
                out.append(box(left, top, right, top + high))
                past += set.after[i]
            }
            top += high + gap + (turned ? 0 : foot(things, sums, ends, high, k))
        }
        return out
    }

    /// How long rows are, the room after each thing in its row, and all of that in each row.
    private struct Rows {
        var line: Double
        var after: [Double]
        var extra: [Double]
    }

    private static func start(_ ends: [Int], _ k: Int) -> Int { k == 0 ? 0 : ends[k - 1] }

    /// How high row `k` is.
    private static func high(
        _ sums: [Double], _ ends: [Int], _ gap: Double, _ rows: Rows, _ k: Int
    ) -> Double {
        let (from, to) = (start(ends, k), ends[k])
        let room = rows.line - gap * Double(to - from - 1) - rows.extra[k]
        return room / (sums[to] - sums[from])
    }

    /// The room under row `k`, so high: that of the longest of its captions.
    private static func foot(
        _ things: [Thing], _ sums: [Double], _ ends: [Int], _ high: Double, _ k: Int
    ) -> Double {
        var room = 0.0
        for i in start(ends, k)..<ends[k] {
            let wide = (sums[i + 1] - sums[i]) * high
            room = max(room, captionRoom(things[i].caption, width: wide))
        }
        return room
    }

    /// `extra` is room in each row beside its gaps.
    private static func length(
        _ sums: [Double], _ ends: [Int], _ gap: Double, _ fit: Fit?, _ area: Double,
        _ extra: [Double]? = nil
    )
        -> Double
    {
        var (p, q, r, low) = (0.0, 0.0, 0.0, 0.0)
        var from = 0
        for (k, to) in ends.enumerated() {
            let sum = sums[to] - sums[from]
            let gaps = gap * Double(to - from - 1) + (extra?[k] ?? 0)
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
        // The room for the captions of row `row` of `count`, where they have too little in their cells.
        func foot(_ row: Int, _ count: Int, _ wide: Double, _ tall: Double) -> Double {
            let (cells, longer) = (n / count, n % count)
            let from = row * cells + min(row, longer)
            var room = 0.0
            for i in from..<(from + cells + (row < longer ? 1 : 0)) {
                let w = min(wide, ratios[i] * tall)
                room = max(
                    room, captionRoom(things[i].caption, width: w) - (tall - w / ratios[i]) / 2)
            }
            return room
        }
        if let within {
            for across in 1...n {
                let tried = up(n, across)
                if up(n, tried) != across { continue }
                let wide = (within.w - gap * Double(across - 1)) / Double(across)
                if across > 1, wide < least { break }
                let tall = max(wide, 1) / cell
                var feet = 0.0
                for row in 0..<(tried - 1) { feet += foot(row, tried, cell * tall, tall) }
                let cost = abs(Double(tried) * tall + gap * Double(tried - 1) + feet - within.h)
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
        var past = 0.0
        for row in 0..<count {
            let cells = fewest + (row < longer ? 1 : 0)
            let share = (fill - gap * Double(cells - 1)) / Double(cells)
            let middle = Double(row) * (high + gap) + high / 2 + past
            for k in 0..<cells {
                let w = min(wide, ratios[i] * high)
                let center = Double(k) * (share + gap) + share / 2
                let h = w / ratios[i]
                out.append(box(center - w / 2, middle - h / 2, center + w / 2, middle + h / 2))
                i += 1
            }
            past += foot(row, count, wide, high)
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
        BoardReading.order(boxes.map { ($0.x, $0.y, $0.w, $0.h) }, inColumns: name == .columns)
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
            return pictures + strip(colors, under: withCaptions(things, pictures), gap, frame)
        }
        /// What such boxes take with the captions under them.
        func whole(_ boxes: [Box]) -> [Box] {
            withCaptions(things, boxes) + boxes.dropFirst(things.count)
        }
        func done(_ boxes: [Box]) -> Placed {
            Placed(
                boxes: Array(boxes.prefix(things.count)),
                strip: Array(boxes.dropFirst(things.count)),
                frameHeight: frame.flatMap { inFrame(whole(boxes), $0, gap).frameHeight })
        }

        let wide = laid(frame.map { (max($0.w - gap * 2, 1), bounds.h) })
        // Laid out already: it changes nothing. Beside something that stays it may be narrower than
        // it would be, and then ends a gap before it; a grid ends there with its cells, not its
        // pictures.
        let all = now + colors
        let widths = Set(clear.map { hundredth($0.x - gap - corner.x) }).sorted(by: >)
        if !whole(all).contains(where: { covers($0, stays) }) {
            let longest = things.reduce(long.0) { max($0, max($1.ratio, 1 / $1.ratio)) }
            let near = alike * min(longest, long.1) / long.0
            if isAlike(wide, all, near) { return done(all) }
            // In a frame, whether few things fill its width can hang on how they were rounded: rows
            // are whole pixels long, which is worth a few hundredths of the area of a low one.
            let less = things.map {
                Thing(ratio: $0.ratio, area: $0.area * 0.9, caption: $0.caption)
            }
            if let frame, !fills(less, gap, frame.w - gap * 2), isAlike(laid(nil), all, near) {
                return done(all)
            }
            let most = name == .grid ? bounds.w / narrowest : bounds.w + near
            for w in widths where w <= most && w >= bounds.w - near {
                if isAlike(laid((w, bounds.h)), all, near) { return done(all) }
            }
        }
        guard let block = self.bounds(whole(wide)),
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
            if let tried = self.bounds(whole(boxes)), !covers(tried, clear) { return done(boxes) }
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

    /// Things nearer to each other than this stand together.
    private static let together: Double = 48
    /// No arrow is made shorter than this by what it joins coming together, or than it was.
    private static let arrowLeast: Double = 24

    /// An arrow, wherever it is held, as far as making room for a frame goes.
    struct Line {
        /// Where it starts.
        var from: (x: Double, y: Double)
        /// Where its head is.
        var to: (x: Double, y: Double)
        /// The frame that holds it, as its place among the others; -1 for the frame that grows.
        var held: Int?
    }

    /// What makes room for a frame that grows.
    struct Room {
        /// How far each of the others goes straight down: 0 for one that stays.
        var by: [Double]
        /// The heights at which each arrow then starts and ends.
        var ends: [(from: Double, to: Double)]
    }

    /// One of a thing's boxes. For an arrow's end also the frame that grows.
    private struct Part {
        /// The thing, as its place in the list, or one of the two below.
        var of: Int
        var box: Box

        /// The frame that grows, or something in it: it stays.
        static let inFrame = -1
        /// That frame's lower edge, which goes down as the frame grows.
        static let atEdge = -2
    }

    /// Numbers in sets that can be joined.
    private struct Sets {
        private var next: [Int]

        init(_ count: Int) { next = Array(0..<count) }

        /// The set a number is in, as one of its numbers.
        mutating func of(_ i: Int) -> Int {
            var at = i
            while next[at] != at {
                next[at] = next[next[at]]
                at = next[at]
            }
            return at
        }

        mutating func join(_ a: Int, _ b: Int) {
            let set = of(a)
            next[of(b)] = set
        }

        /// Whether two are known to be in one set without a look: often, and never wrongly.
        func isKnown(_ a: Int, _ b: Int) -> Bool { next[a] == next[b] }
    }

    /// What goes straight down when a frame grows down to `height`. `others` is everything on the
    /// board itself but that frame and the arrows, back to front: of each its own box, then those of
    /// what goes where it goes, a frame's title and what reaches out of a frame.
    ///
    /// In the way is what begins below the frame's old lower edge, under its width, and would be
    /// covered or come nearer than a gap (than it was, if that is less). It moves by just what is
    /// needed, and pushes what is further below in the same manner. So nothing comes to lie on
    /// anything it did not lie on. What begins above that edge stays, unless it would be covered all
    /// the same, as it can be where things reach out of a frame; and what lies on the frame that
    /// grows, or under it, stays.
    ///
    /// What else begins below that edge belongs to what it is nearest to, if that is within
    /// `together`: to something that moves, or to something that stays, or to a thing that itself
    /// belongs to one of them; to what moves when they are as near (`belonging`). Things that move
    /// and stand together move by the same, the most that any of them needs.
    ///
    /// Each end of an arrow goes with the nearest thing within `together`, so the arrow stretches
    /// when the two go differently (`stretched`). An end at nothing goes with the other end. With
    /// neither end at anything an arrow goes with the frame that holds it, or is a thing like the
    /// others.
    static func room(
        under frame: Box, grownTo height: Double, _ others: [[Box]], _ lines: [Line], gap: Double
    ) -> Room {
        let grown = max(0, hundredth(height - frame.h))
        let edge = frame.y + frame.h

        // What the arrows are at. One at nothing, on the board itself, is a thing like the others;
        // one with an end at nothing goes where the thing at its other end goes, and pushes as that
        // does.
        var things: [Part] = []
        for (i, boxes) in others.enumerated() {
            for box in boxes { things.append(Part(of: i, box: box)) }
        }
        things.sort { $0.box.y < $1.box.y }
        let tallest = things.reduce(0) { max($0, $1.box.h) }
        let ends = lines.map { line -> (from: Part?, to: Part?) in
            let from = nearest(to: line.from, things, tallest, frame, edge)
            let to = nearest(to: line.to, things, tallest, frame, edge)
            // The frame's lower edge counts for an arrow between the frame and something outside.
            func or(_ at: Part?, _ other: Part?) -> Part? {
                at?.of == Part.atEdge && (other?.of ?? -1) < 0 ? nil : at
            }
            return (or(from, to), or(to, from))
        }
        var all = others.map { $0[0] }
        var carried: [Part] = []
        let alone = zip(lines, ends).map { line, ends -> Int? in
            if ends.from != nil, ends.to != nil { return nil }
            let (a, b) = (line.from, line.to)
            let box = Box(
                x: min(a.x, b.x), y: min(a.y, b.y), w: abs(a.x - b.x), h: abs(a.y - b.y))
            guard let of = (ends.from ?? ends.to)?.of ?? line.held else {
                things.append(Part(of: all.count, box: box))
                all.append(box)
                return all.count - 1
            }
            if of >= 0 { carried.append(Part(of: of, box: box)) }
            return of
        }
        things.sort { $0.box.y < $1.box.y }

        let isUnder = all.map { $0.y >= edge - slight }
        let parts = (things + carried.filter { isUnder[$0.of] }).sorted { $0.box.y < $1.box.y }
        var lies = [Bool](repeating: false, count: all.count)
        for part in things where !isUnder[part.of] && covers(part.box, frame) {
            lies[part.of] = true
        }
        let needed = parts.map { part -> Double in
            !lies[part.of] && part.box.y + part.box.h > edge + slight
                ? pushed(part.box, by: frame, going: grown, gap) : 0
        }

        // What is below and near to nothing that stays goes as a whole. Of the rest each is for
        // itself.
        var whole = Sets(all.count)
        var isBeside = [Bool](repeating: false, count: all.count)
        neighbors(things, &whole) { a, b, whole in
            if isUnder[a], isUnder[b] {
                whole.join(a, b)
            } else if isUnder[a] || isUnder[b] {
                (isBeside[a], isBeside[b]) = (true, true)
            }
        }
        var isHeld = [Bool](repeating: false, count: all.count)
        for i in all.indices where isBeside[i] { isHeld[whole.of(i)] = true }
        let inDoubt = all.indices.map { isHeld[whole.of($0)] }
        let isLoose = zip(isUnder, inDoubt).map { !$0 || $1 }
        let doubtful = things.filter { inDoubt[$0.of] }

        var moves = [Bool](repeating: false, count: all.count)
        for (part, far) in zip(parts, needed) where far > 0 && isLoose[part.of] {
            moves[part.of] = true
        }
        var by: [Double] = []
        var isKnown = false
        while !isKnown {
            if moves.contains(true) { belonging(doubtful, tallest, isUnder, &moves) }
            var sets = Sets(all.count)
            for i in all.indices where !isLoose[i] { sets.join(whole.of(i), i) }
            let moving = things.filter { moves[$0.of] }
            neighbors(moving, &sets) { a, b, sets in sets.join(a, b) }
            by = settle(parts, all.count, &sets, needed, gap)
            // What was met on the way moves too, and what belongs to that.
            isKnown = true
            for i in all.indices where by[i] > 0 && isLoose[i] && !moves[i] {
                moves[i] = true
                isKnown = false
            }
        }

        func far(_ of: Int) -> Double {
            of == Part.atEdge ? grown : of == Part.inFrame ? 0 : by[of]
        }
        return Room(
            by: Array(by.prefix(others.count)),
            ends: lines.indices.map { i -> (from: Double, to: Double) in
                let line = lines[i]
                if let from = ends[i].from, let to = ends[i].to {
                    return stretched(line, from.box, far(from.of), to.box, far(to.of))
                }
                let down = far(alone[i] ?? Part.inFrame)
                return (hundredth(line.from.y + down), hundredth(line.to.y + down))
            })
    }

    /// Calls `each` with every two things that stand together, but for those already in one of the
    /// `sets`. `parts` come the topmost first.
    private static func neighbors(
        _ parts: [Part], _ sets: inout Sets, _ each: (Int, Int, inout Sets) -> Void
    ) {
        for i in parts.indices {
            let (of, box) = (parts[i].of, parts[i].box)
            for k in parts.index(after: i)..<parts.endIndex {
                let other = parts[k]
                if other.box.y >= box.y + box.h + together { break }
                if sets.isKnown(of, other.of) { continue }
                if between(box, other.box) < together { each(of, other.of, &sets) }
            }
        }
    }

    /// How far two boxes are apart: 0 when they touch or one lies on the other.
    private static func between(_ a: Box, _ b: Box) -> Double {
        let x = max(b.x - a.x - a.w, a.x - b.x - b.w, 0)
        let y = max(b.y - a.y - a.h, a.y - b.y - b.h, 0)
        return (x * x + y * y).squareRoot()
    }

    /// Adds to what `moves` the things below that belong to it. What moves and what stays both
    /// spread from thing to thing, over the shortest distances first, to whole pixels; over one
    /// distance what moves goes first. A thing belongs to what reaches it first and passes only that
    /// on, so a piece holds on to a piece that holds on to one that stays, and the order of the
    /// things says nothing.
    private static func belonging(
        _ parts: [Part], _ tallest: Double, _ isUnder: [Bool], _ moves: inout [Bool]
    ) {
        var boxes = [[Box]](repeating: [], count: isUnder.count)
        for part in parts { boxes[part.of].append(part.box) }
        // By twice the distance, and one more for what stays.
        var waiting = [[Int]](repeating: [], count: Int(together) * 2 + 2)
        var first = [Int](repeating: waiting.count, count: isUnder.count)
        func reach(_ of: Int, _ turn: Int) {
            if turn >= first[of] { return }
            first[of] = turn
            waiting[turn].append(of)
        }
        let isAnchor = zip(isUnder, moves).map { !$0 || $1 }
        for of in boxes.indices where !boxes[of].isEmpty && isAnchor[of] {
            reach(of, moves[of] ? 0 : 1)
        }
        var isDone = [Bool](repeating: false, count: isUnder.count)
        for turn in waiting.indices {
            var at = 0
            while at < waiting[turn].count {
                let of = waiting[turn][at]
                at += 1
                if isDone[of] { continue }
                isDone[of] = true
                if turn % 2 == 0 { moves[of] = true }
                for box in boxes[of] {
                    for k in firstPart(of: parts, from: box.y - together - tallest)..<parts.endIndex
                    {
                        let other = parts[k]
                        if other.box.y >= box.y + box.h + together { break }
                        if isAnchor[other.of] || isDone[other.of] { continue }
                        let off = between(box, other.box)
                        if off >= together { continue }
                        reach(
                            other.of, max(turn / 2, Int((off + 0.5).rounded(.down))) * 2 + turn % 2)
                    }
                }
            }
        }
    }

    /// How far each thing goes: by what it needs, what stands in one set by the same. `needed` is
    /// how far the frame pushes each of the parts.
    private static func settle(
        _ parts: [Part], _ count: Int, _ sets: inout Sets, _ needed: [Double], _ gap: Double
    ) -> [Double] {
        let setOf = parts.map { sets.of($0.of) }
        var together = [[Box]](repeating: [], count: count)
        for (part, set) in zip(parts, setOf) { together[set].append(part.box) }
        // How far each set goes, as far as is known; of the ones that wait, the farthest is certain.
        var by = [Double](repeating: 0, count: count)
        var isCertain = [Bool](repeating: false, count: count)
        var waiting: [Int] = []
        func push(_ set: Int, _ far: Double) {
            if isCertain[set] || far <= by[set] { return }
            if by[set] == 0 { waiting.append(set) }
            by[set] = far
        }
        for (set, far) in zip(setOf, needed) { push(set, far) }
        var left = together.count { !$0.isEmpty }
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
            for box in together[set] {
                let bottom = box.y + box.h
                for k in firstPart(of: parts, from: bottom - slight)..<parts.endIndex {
                    let below = parts[k].box
                    if below.y >= bottom + gap + far { break }
                    if !isCertain[setOf[k]] {
                        push(setOf[k], pushed(below, by: box, going: far, gap))
                    }
                }
            }
        }
        return by.indices.map { by[sets.of($0)] }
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
    private static func firstPart(of parts: [Part], from y: Double) -> Int {
        var (low, high) = (0, parts.count)
        while low < high {
            let middle = (low + high) / 2
            if parts[middle].box.y < y { low = middle + 1 } else { high = middle }
        }
        return low
    }

    /// What an end of an arrow is at: the nearest of `parts` within `together`, the topmost of
    /// several, or the frame that grows. No part is higher than `tallest`.
    private static func nearest(
        to end: (x: Double, y: Double), _ parts: [Part], _ tallest: Double, _ frame: Box,
        _ edge: Double
    ) -> Part? {
        let point = Box(x: end.x, y: end.y, w: 0, h: 0)
        var least = between(point, frame)
        var at: Part?
        if least < together {
            at = Part(of: end.y < edge - slight ? Part.inFrame : Part.atEdge, box: frame)
        } else {
            least = together
        }
        for k in firstPart(of: parts, from: end.y - together - tallest)..<parts.endIndex {
            let part = parts[k]
            if part.box.y >= end.y + together { break }
            let off = between(point, part.box)
            if off >= together || off > least { continue }
            if let at, off == least, part.of < at.of { continue }
            least = off
            at = part
        }
        return at
    }

    /// The heights an arrow starts and ends at when the box at its start goes down by `down`, and
    /// the one at its head by `headDown`: each end keeps its place at its box, and where one box
    /// comes past the other the arrow turns over with them. When the boxes only come together, one
    /// above the other as before, the ends can pass each other in the room between, or nearly meet.
    /// Then the arrow fills that room, no longer than it was. It is never shorter than `arrowLeast`,
    /// unless it was.
    private static func stretched(
        _ line: Line, _ at: Box, _ down: Double, _ headAt: Box, _ headDown: Double
    ) -> (from: Double, to: Double) {
        let (start, head) = (hundredth(line.from.y + down), hundredth(line.to.y + headDown))
        if down == headDown { return (start, head) }
        let (wide, was, now) = (line.to.x - line.from.x, line.to.y - line.from.y, head - start)
        let least = min(arrowLeast, (wide * wide + was * was).squareRoot())
        let high = max(0, least * least - wide * wide).squareRoot()
        let (upper, upperBy, lower, lowerBy) =
            was > 0 ? (at, down, headAt, headDown) : (headAt, headDown, at, down)
        let top = upper.y + upper.h + upperBy
        let room = lower.y + lowerBy - top
        let isStacked = was != 0 && lower.y >= upper.y + upper.h - slight && room >= -slight
        let isPassed = isStacked && was * now < 0
        if !isPassed, abs(now) >= high - slight { return (start, head) }
        let long = max(high, isStacked ? min(abs(was), room) : 0) / 2
        let middle = isStacked ? top + room / 2 : (start + head) / 2
        let isDown = isStacked || now == 0 ? was >= 0 : now > 0
        return (
            hundredth(middle + (isDown ? -long : long)), hundredth(middle + (isDown ? long : -long))
        )
    }
}
