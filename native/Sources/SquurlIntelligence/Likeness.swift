import Accelerate

/// The order `by_likeness` (packages/api/README.md, "By likeness"): a walk through all pictures on
/// which those that look alike lie near each other.
///
/// It is laid along a Hilbert curve, which goes through a square without a jump: what follows on the
/// walk lies beside in the square, and on every side of a picture lie its likes. So a client needs
/// nothing but the order, and one picture more moves every other by a step along the curve at most.
///
/// It is found from coarse to fine. Each picture is compared with what lies round its place, first
/// in a wide circle and then in ever smaller ones, and two pictures change places where both
/// together are then nearer to their neighbors. Nothing is left to chance: the same pictures in the
/// same order give the same walk.
public enum Likeness {
    /// What is compared of the pictures, one after another: of each its part in the directions in
    /// which they differ most, and a 1 that counts it.
    public struct Looks: Sendable {
        static let width = 32
        static let directions = width - 1
        var values: [Float] = []

        public init() {}
        public var count: Int { values.count / Self.width }
    }

    /// How often every picture is offered another place, in one circle: the least and the most.
    private static let least = 16
    private static let most = 400
    /// The first circle's radius in shares of the square, and how much smaller each next one is.
    private static let widest: Float = 0.2
    private static let shrinks: Float = 0.82
    /// Parts of so many pictures are not halved any more: the circles order them.
    private static let part = 8

    // MARK: The walk

    /// The walk through all of `looks`, as their numbers.
    public static func walk(_ looks: Looks) -> [Int] {
        settled(looks, from: spread(looks))
    }

    /// The walk with the pictures of `looks` that are not on it yet, each beside the one most like it.
    public static func walk(_ looks: Looks, from known: [Int]) -> [Int] {
        guard !known.isEmpty else { return walk(looks) }
        let isKnown = Set(known)
        let new = (0..<looks.count).filter { !isKnown.contains($0) }
        let (wide, count) = (Looks.width, known.count)
        // One row for each direction, one column for each picture on the walk.
        var lies = [Float](repeating: 0, count: count * wide)
        var lengths = [Float](repeating: 0, count: count)
        for (place, i) in known.enumerated() {
            for k in 0..<Looks.directions {
                let value = looks.values[i * wide + k]
                lies[k * count + place] = value
                lengths[place] += value * value
            }
        }
        /// The new ones that go in before each place.
        var before: [Int: [Int]] = [:]
        var dots = [Float](repeating: 0, count: count)
        for i in new {
            let look = Array(looks.values[i * wide..<(i + 1) * wide])
            vDSP_mmul(look, 1, lies, 1, &dots, 1, 1, vDSP_Length(count), vDSP_Length(wide))
            func far(_ place: Int) -> Float { lengths[place] - 2 * dots[place] }
            var nearest = 0
            for place in 1..<max(1, count) where far(place) < far(nearest) { nearest = place }
            // On the side where the next one is more like it too.
            let isBefore =
                nearest > 0 && (nearest == count - 1 || far(nearest - 1) < far(nearest + 1))
            before[isBefore ? nearest : nearest + 1, default: []].append(i)
        }
        var walk: [Int] = []
        walk.reserveCapacity(looks.count)
        for (place, i) in known.enumerated() {
            walk += before[place] ?? []
            walk.append(i)
        }
        return walk + (before[count] ?? [])
    }

    /// The walk straightened once many have been put in: from where all of them are, so that each
    /// stays in its part of the square.
    public static func straightened(_ looks: Looks, _ walk: [Int]) -> [Int] {
        settled(looks, from: walk)
    }

    // MARK: The curve

    /// The cell a Hilbert curve through a square of `side` by `side` cells reaches with its `step`.
    /// It goes from the top left to the top right.
    static func cell(_ step: Int, side: Int) -> (x: Int, y: Int) {
        var (x, y, rest, size) = (0, 0, step, 1)
        while size < side {
            let right = 1 & (rest / 2)
            let down = 1 & (rest ^ right)
            if down == 0 {
                if right == 1 { (x, y) = (size - 1 - x, size - 1 - y) }
                (x, y) = (y, x)
            }
            x += size * right
            y += size * down
            rest /= 4
            size *= 2
        }
        return (x, y)
    }

    /// The places of `count` pictures along the curve, each a cell of a square of `side` cells.
    private struct Square {
        let side: Int
        var x: [Int32] = []
        var y: [Int32] = []
        /// The picture at, or on the curve nearest to, each cell.
        var at: [Int32]

        init(count: Int) {
            var side = 1
            while side * side < count { side *= 2 }
            self.side = side
            let all = side * side
            at = [Int32](repeating: 0, count: all)
            for step in 0..<all {
                let (x, y) = Likeness.cell(step, side: side)
                at[y * side + x] = Int32(step * count / all)
            }
            for i in 0..<count {
                let (x, y) = Likeness.cell((2 * i + 1) * all / (2 * count), side: side)
                self.x.append(Int32(x))
                self.y.append(Int32(y))
            }
        }
    }

    // MARK: From coarse to fine

    private static func settled(_ looks: Looks, from first: [Int]) -> [Int] {
        let count = looks.count
        guard count > 2 else { return first }
        let wide = Looks.width
        let square = Square(count: count)
        let side = square.side
        var order = first
        var lies = [Float](repeating: 0, count: count * wide)
        for (place, i) in first.enumerated() {
            lies.replaceSubrange(
                place * wide..<(place + 1) * wide, with: looks.values[i * wide..<(i + 1) * wide])
        }
        var random = SplitMix(state: 1)
        // The last circle holds the neighbors of a picture and no more.
        let room = (Float(side * side) / Float(count)).squareRoot()
        var radius = max(room, widest * Float(side))
        // A few are looked at more often, which costs nothing.
        let sweeps = min(most, max(least, 100_000 / count))
        var round = Round(side: side)
        order.withUnsafeMutableBufferPointer { order in
            lies.withUnsafeMutableBufferPointer { all in
                guard let lies = all.baseAddress else { return }
                while true {
                    round.radius = max(1, Int(radius.rounded()))
                    for sweep in 0..<sweeps {
                        round.look(lies, square.x, square.y)
                        // Now and then farther: what lies in a wrong part finds the right one.
                        let reach = sweep % 6 == 5 ? side - 1 : max(2, round.radius * 3 / 2)
                        for i in 0..<count {
                            let a = (x: Int(square.x[i]), y: Int(square.y[i]))
                            let to = (x: a.x + random.next(reach), y: a.y + random.next(reach))
                            guard to.x >= 0, to.y >= 0, to.x < side, to.y < side else { continue }
                            let k = Int(square.at[to.y * side + to.x])
                            guard k != i else { continue }
                            let b = (x: Int(square.x[k]), y: Int(square.y[k]))
                            guard round.gain(lies + i * wide, at: a, lies + k * wide, at: b) > 0
                            else { continue }
                            vDSP_vswap(lies + i * wide, 1, lies + k * wide, 1, vDSP_Length(wide))
                            order.swapAt(i, k)
                        }
                    }
                    if radius <= room { break }
                    radius = max(room, radius * shrinks)
                }
            }
        }
        return order
    }

    /// What lies round each cell, within one radius: a sum in which the near ones count more, by a
    /// tent that falls to nothing at twice the radius each way.
    private struct Round {
        let side: Int
        var radius = 1
        private var sums: [Float]
        private var before: [Float]
        private var line: [Float]

        init(side: Int) {
            self.side = side
            sums = [Float](repeating: 0, count: side * side * Looks.width)
            before = sums
            line = [Float](repeating: 0, count: side * Looks.width)
        }

        mutating func look(_ lies: UnsafePointer<Float>, _ x: [Int32], _ y: [Int32]) {
            let (side, radius, wide) = (side, radius, Looks.width)
            let row = side * wide
            sums.withUnsafeMutableBufferPointer { sums in
                before.withUnsafeMutableBufferPointer { before in
                    line.withUnsafeMutableBufferPointer { line in
                        guard var to = sums.baseAddress, var from = before.baseAddress,
                            let line = line.baseAddress
                        else { return }
                        to.update(repeating: 0, count: side * row)
                        for i in x.indices {
                            (to + (Int(y[i]) * side + Int(x[i])) * wide)
                                .update(from: lies + i * wide, count: wide)
                        }
                        // Twice each way: a mean of means falls off toward its edge.
                        for _ in 0..<2 {
                            swap(&to, &from)
                            for y in 0..<side {
                                Self.run(
                                    from + y * row, to + y * row, line, count: side, each: wide,
                                    radius)
                            }
                        }
                        for _ in 0..<2 {
                            swap(&to, &from)
                            Self.run(from, to, line, count: side, each: row, radius)
                        }
                    }
                }
            }
        }

        /// For each of `count` groups of `each` numbers the sum of those within the radius.
        private static func run(
            _ from: UnsafePointer<Float>, _ to: UnsafeMutablePointer<Float>,
            _ sum: UnsafeMutablePointer<Float>, count: Int, each: Int, _ radius: Int
        ) {
            let n = vDSP_Length(each)
            sum.update(repeating: 0, count: each)
            for k in 0..<min(radius, count) { vDSP_vadd(sum, 1, from + k * each, 1, sum, 1, n) }
            for k in 0..<count {
                if k + radius < count {
                    vDSP_vadd(sum, 1, from + (k + radius) * each, 1, sum, 1, n)
                }
                if k > radius { vDSP_vsub(from + (k - radius - 1) * each, 1, sum, 1, sum, 1, n) }
                (to + k * each).update(from: sum, count: each)
            }
        }

        /// How much nearer two pictures are to what lies round them once they change places: above 0
        /// where it is worth it.
        @inline(__always)
        func gain(
            _ one: UnsafePointer<Float>, at a: (x: Int, y: Int),
            _ other: UnsafePointer<Float>, at b: (x: Int, y: Int)
        ) -> Float {
            // Neither is its own neighbor, and to each other they are what they were.
            let ownA = shared(a.x, a.x) * shared(a.y, a.y)
            let ownB = shared(b.x, b.x) * shared(b.y, b.y)
            let both = shared(a.x, b.x) * shared(a.y, b.y)
            return sums.withUnsafeBufferPointer { sums in
                let here = (a.y * side + a.x) * Looks.width
                let there = (b.y * side + b.x) * Looks.width
                var near = SIMD8<Float>.zero
                var long = SIMD8<Float>.zero
                for k in stride(from: 0, to: Looks.width, by: 8) {
                    let p = UnsafeRawPointer(one + k).loadUnaligned(as: SIMD8<Float>.self)
                    let q = UnsafeRawPointer(other + k).loadUnaligned(as: SIMD8<Float>.self)
                    let s = UnsafeRawPointer(sums.baseAddress! + here + k)
                        .loadUnaligned(as: SIMD8<Float>.self)
                    let t = UnsafeRawPointer(sums.baseAddress! + there + k)
                        .loadUnaligned(as: SIMD8<Float>.self)
                    let round = t - s + p * (ownA - both) - q * (ownB - both)
                    near += (p - q) * round
                    long += p * p - q * q
                }
                let count = Looks.width - 1
                let weights = sums[there + count] - ownB - sums[here + count] + ownA
                return 2 * near.sum() - long.sum() * weights
            }
        }

        /// How much of one place another counts in one direction: the cells within the radius of both.
        @inline(__always)
        private func shared(_ a: Int, _ b: Int) -> Float {
            Float(max(0, min(side - 1, min(a, b) + radius) - max(0, max(a, b) - radius) + 1))
        }
    }

    // MARK: The first order

    /// Halved again and again along the direction in which the pictures differ most.
    static func spread(_ looks: Looks) -> [Int] {
        let (count, wide) = (looks.count, Looks.width)
        let n = vDSP_Length(Looks.directions)
        var order = Array(0..<count)
        var parts = [(from: 0, to: count, along: [Float](repeating: 0, count: wide))]
        looks.values.withUnsafeBufferPointer { values in
            guard let values = values.baseAddress else { return }
            while let (from, to, along) = parts.popLast() {
                guard to - from > part else { continue }
                var rows = [Float](repeating: 0, count: (to - from) * wide)
                var mean = [Float](repeating: 0, count: wide)
                for i in order[from..<to] { vDSP_vadd(mean, 1, values + i * wide, 1, &mean, 1, n) }
                var share = 1 / Float(to - from)
                vDSP_vsmul(mean, 1, &share, &mean, 1, n)
                rows.withUnsafeMutableBufferPointer { rows in
                    for (k, i) in order[from..<to].enumerated() {
                        vDSP_vsub(mean, 1, values + i * wide, 1, rows.baseAddress! + k * wide, 1, n)
                    }
                }
                var axis = along
                if along.allSatisfy({ $0 == 0 }) { axis = [Float](repeating: 1, count: wide) }
                axis[Looks.directions] = 0
                var worth = [Float](repeating: 0, count: to - from)
                let (tall, across) = (vDSP_Length(to - from), vDSP_Length(wide))
                for _ in 0..<8 {
                    vDSP_mmul(rows, 1, axis, 1, &worth, 1, tall, 1, across)
                    var next = [Float](repeating: 0, count: wide)
                    vDSP_mmul(worth, 1, rows, 1, &next, 1, 1, across, tall)
                    var square: Float = 0
                    vDSP_svesq(next, 1, &square, across)
                    guard square > 1e-20 else { break }
                    var by = 1 / square.squareRoot()
                    vDSP_vsmul(next, 1, &by, &axis, 1, across)
                }
                // Toward the same end as the whole it is a part of, so that parts meet.
                var same: Float = 0
                vDSP_dotpr(axis, 1, along, 1, &same, across)
                if same < 0 { axis = axis.map { -$0 } }
                vDSP_mmul(rows, 1, axis, 1, &worth, 1, tall, 1, across)
                let own = Array(order[from..<to])
                let ranks = own.indices.sorted {
                    worth[$0] == worth[$1] ? own[$0] < own[$1] : worth[$0] < worth[$1]
                }
                for (k, rank) in ranks.enumerated() { order[from + k] = own[rank] }
                let middle = (from + to + 1) / 2
                parts.append((from, middle, axis))
                parts.append((middle, to, axis))
            }
        }
        return order
    }

    // MARK: What is compared

    /// The directions in which some pictures differ most. Of a great many, `most` tell them as well
    /// as all do.
    public struct Directions: Sendable {
        public static let most = 2048
        let width: Int
        private var axes: [Float]
        private var middle: [Float]

        /// `vectors`: rows of `width` numbers.
        public init(_ vectors: [Float], width: Int) {
            let (count, kept) = (vectors.count / width, Looks.directions)
            self.width = width
            middle = [Float](repeating: 0, count: kept)
            axes = []
            guard count > 0 else { return }
            var mean = [Float](repeating: 0, count: width)
            var some = [Float](repeating: 0, count: count * width)
            vectors.withUnsafeBufferPointer { vectors in
                guard let vectors = vectors.baseAddress else { return }
                for k in 0..<width { vDSP_meanv(vectors + k, width, &mean[k], vDSP_Length(count)) }
                some.withUnsafeMutableBufferPointer { some in
                    guard let some = some.baseAddress else { return }
                    for i in stride(from: 0, to: count * width, by: width) {
                        vDSP_vsub(mean, 1, vectors + i, 1, some + i, 1, vDSP_Length(width))
                    }
                }
            }
            let (tall, across, few) = (
                vDSP_Length(count), vDSP_Length(width), vDSP_Length(kept)
            )
            var turned = [Float](repeating: 0, count: count * width)
            vDSP_mtrans(some, 1, &turned, 1, across, tall)
            var random = SplitMix(state: 7)
            // The directions as columns. Each time they are asked they turn further to where the
            // pictures differ most.
            axes = (0..<width * kept).map { _ in Float(random.next() >> 40) / Float(1 << 24) - 0.5 }
            var seen = [Float](repeating: 0, count: count * kept)
            for _ in 0..<8 {
                Self.upright(&axes, rows: width, columns: kept)
                vDSP_mmul(some, 1, axes, 1, &seen, 1, tall, few, across)
                vDSP_mmul(turned, 1, seen, 1, &axes, 1, across, few, tall)
            }
            Self.upright(&axes, rows: width, columns: kept)
            vDSP_mmul(mean, 1, axes, 1, &middle, 1, 1, few, across)
        }

        /// Adds what is compared of more pictures, `vectors` being rows as wide as those before.
        public func add(_ vectors: [Float], to looks: inout Looks) {
            let (count, kept) = (vectors.count / width, Looks.directions)
            guard count > 0, !axes.isEmpty else { return }
            var out = [Float](repeating: 0, count: count * kept)
            vDSP_mmul(
                vectors, 1, axes, 1, &out, 1, vDSP_Length(count), vDSP_Length(kept),
                vDSP_Length(width))
            for i in 0..<count {
                for k in 0..<kept { looks.values.append(out[i * kept + k] - middle[k]) }
                looks.values.append(1)
            }
        }

        /// Makes the columns stand at right angles, each one long.
        private static func upright(_ matrix: inout [Float], rows: Int, columns: Int) {
            matrix.withUnsafeMutableBufferPointer { m in
                guard let base = m.baseAddress else { return }
                let (stride, n) = (columns, vDSP_Length(rows))
                for c in 0..<columns {
                    for before in 0..<c {
                        var dot: Float = 0
                        vDSP_dotpr(base + c, stride, base + before, stride, &dot, n)
                        var less = -dot
                        vDSP_vsma(
                            base + before, stride, &less, base + c, stride, base + c, stride, n)
                    }
                    var square: Float = 0
                    vDSP_svesq(base + c, stride, &square, n)
                    var by = square > 1e-20 ? 1 / square.squareRoot() : 0
                    vDSP_vsmul(base + c, stride, &by, base + c, stride, n)
                }
            }
        }
    }
}

/// Numbers that look random and are the same each time.
private struct SplitMix {
    var state: UInt64

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }

    /// A whole number from `-reach` to `reach`.
    mutating func next(_ reach: Int) -> Int {
        Int(next() % UInt64(2 * reach + 1)) - reach
    }
}
