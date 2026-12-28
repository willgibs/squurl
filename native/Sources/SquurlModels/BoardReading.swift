/// The order things on a board are read in: what shares half its height with the topmost thing is one
/// row, read from left to right, and then what is left. In columns the same, turned.
public enum BoardReading {
    public typealias Box = (x: Double, y: Double, w: Double, h: Double)

    /// As indexes of `boxes`, from where they are now (`readingOrder` in
    /// packages/api/src/board-layout.ts, held equal by conformance/layout-pairs.json).
    public static func order(_ boxes: [Box], inColumns turned: Bool = false) -> [Int] {
        struct Seen { var i: Int, start: Double, top: Double, high: Double, middle: Double }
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
}
