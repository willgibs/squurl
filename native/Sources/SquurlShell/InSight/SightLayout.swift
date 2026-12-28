import CoreGraphics

/// Where a picture that is kept in sight stands and how large it is, as plain values. Rectangles are the
/// screen's, whose y runs up; `room` is a screen without its menu bar and Dock.
enum SightLayout {
    /// How many can be in sight at once.
    static let most = 5
    /// From the screen's edge, and between two of them.
    static let margin: CGFloat = 20
    static let gap: CGFloat = 14

    // MARK: Size

    /// The size it opens at: about a fourteenth of the screen whatever its shape, no larger than the
    /// picture is, and never so small that it could not be found.
    static func opening(_ picture: CGSize, in room: CGRect) -> CGSize {
        let ratio = shape(picture)
        let wide = min(
            (room.width * room.height / 14 * ratio).squareRoot(), room.width * 0.36,
            room.height * 0.6 * ratio, max(picture.width, 1))
        let widths = widths(ratio, in: room)
        return size(min(max(wide, widths.lowerBound), widths.upperBound), ratio)
    }

    /// The widths it can be given: still to be seen and taken hold of, and at most as many points as the
    /// screen has. So the page of a site, eight times as tall as wide, can go past the screen's edge
    /// until its words are read, and no picture costs more memory than a screenful.
    static func widths(_ ratio: CGFloat, in room: CGRect) -> ClosedRange<CGFloat> {
        let least = max(ratio >= 1 ? 72 : 72 * ratio, ratio >= 1 ? 12 * ratio : 12)
        return least...max(least, (room.width * room.height * ratio).squareRoot())
    }

    static func shape(_ picture: CGSize) -> CGFloat {
        guard picture.width > 0, picture.height > 0 else { return 1 }
        return min(max(picture.width / picture.height, 1.0 / 40), 40)
    }

    static func size(_ wide: CGFloat, _ ratio: CGFloat) -> CGSize {
        CGSize(width: wide.rounded(), height: (wide.rounded() / ratio).rounded())
    }

    /// The corner a point is at, near enough to size the picture by it: 0 or 1 across and up.
    static func corner(at point: CGPoint, of size: CGSize) -> CGPoint? {
        let reach = min(16, min(size.width, size.height) / 3)
        let across: CGFloat? =
            point.x <= reach ? 0 : point.x >= size.width - reach ? 1 : nil
        let up: CGFloat? = point.y <= reach ? 0 : point.y >= size.height - reach ? 1 : nil
        guard let across, let up else { return nil }
        return CGPoint(x: across, y: up)
    }

    /// The width under a drag of `corner` that began at `frame` and has moved by `moved`: the picture
    /// follows the pointer by whichever way it went farther.
    static func dragged(_ frame: CGRect, corner: CGPoint, by moved: CGVector, ratio: CGFloat)
        -> CGFloat
    {
        let across = moved.dx * (corner.x == 1 ? 1 : -1)
        let up = moved.dy * (corner.y == 1 ? 1 : -1) * ratio
        return frame.width + (abs(across) > abs(up) ? across : up)
    }

    /// Of the screens' rooms the one that holds most of `frame`, or is nearest to it.
    static func room(of frame: CGRect, among rooms: [CGRect]) -> CGRect? {
        func held(_ room: CGRect) -> CGFloat {
            let seen = room.intersection(frame)
            return seen.isNull ? 0 : seen.width * seen.height
        }
        return rooms.max { a, b in
            let (x, y) = (held(a), held(b))
            return x == y ? distance(frame, to: a) > distance(frame, to: b) : x < y
        }
    }

    /// `frame` at another width in the picture's shape, with the point `still` of it (from 0,0 at the
    /// bottom left to 1,1) where it was on the screen: the opposite corner under a drag, the pointer under
    /// a pinch.
    static func resized(_ frame: CGRect, to wide: CGFloat, ratio: CGFloat, still: CGPoint)
        -> CGRect
    {
        let size = size(wide, ratio)
        return CGRect(
            x: frame.minX + still.x * (frame.width - size.width),
            y: frame.minY + still.y * (frame.height - size.height),
            width: size.width, height: size.height)
    }

    /// The small radius of a saved picture (`--sq-radius-card`), less where that would round a tiny one
    /// away.
    static func radius(_ size: CGSize) -> CGFloat {
        min(10, (min(size.width, size.height) * 0.14).rounded())
    }

    // MARK: Place

    /// Where a new one opens: in the corner farthest from the pointer, or as near to it as there is room
    /// beside `others`, and on none of them. Smaller where it finds no room at its size.
    static func place(_ size: CGSize, others: [CGRect], pointer: CGPoint, in room: CGRect) -> CGRect
    {
        let inner = room.insetBy(dx: margin, dy: margin)
        let corner = CGPoint(
            x: pointer.x < room.midX ? inner.maxX : inner.minX,
            y: pointer.y < room.midY ? inner.maxY : inner.minY)
        var tried = size
        while true {
            if let found = free(tried, others: others, near: corner, in: inner) { return found }
            let smaller = CGSize(width: tried.width * 0.85, height: tried.height * 0.85)
            guard max(smaller.width, smaller.height) >= 72 else { break }
            tried = smaller
        }
        // The others leave no room for even a small one: over them, whole, in the corner.
        return at(corner, size, in: inner)
    }

    private static func free(
        _ size: CGSize, others: [CGRect], near corner: CGPoint, in inner: CGRect
    ) -> CGRect? {
        guard size.width <= inner.width, size.height <= inner.height else { return nil }
        let first = at(corner, size, in: inner)
        var lefts = [first.minX]
        var bottoms = [first.minY]
        for other in others {
            lefts += [other.minX - gap - size.width, other.maxX + gap, other.minX]
            lefts.append(other.maxX - size.width)
            bottoms += [other.minY - gap - size.height, other.maxY + gap, other.minY]
            bottoms.append(other.maxY - size.height)
        }
        return lefts.flatMap { x in
            bottoms.map { CGRect(x: x, y: $0, width: size.width, height: size.height) }
        }
        .filter { spot in
            inner.insetBy(dx: -0.5, dy: -0.5).contains(spot)
                && !others.contains { $0.insetBy(dx: 1 - gap, dy: 1 - gap).intersects(spot) }
        }
        .min { far($0, from: first) < far($1, from: first) }
        .map {
            CGRect(
                x: $0.minX.rounded(), y: $0.minY.rounded(), width: $0.width.rounded(),
                height: $0.height.rounded())
        }
    }

    private static func at(_ corner: CGPoint, _ size: CGSize, in inner: CGRect) -> CGRect {
        CGRect(
            x: corner.x == inner.minX ? inner.minX : inner.maxX - size.width,
            y: corner.y == inner.minY ? inner.minY : inner.maxY - size.height,
            width: size.width, height: size.height)
    }

    private static func far(_ a: CGRect, from b: CGRect) -> CGFloat {
        // Along an edge rather than across the screen: a row or a column reads as one group.
        let (dx, dy) = (abs(a.minX - b.minX), abs(a.minY - b.minY))
        return max(dx, dy) + 3 * min(dx, dy)
    }

    /// Back on a screen, when so little of it is left on one that nobody could take hold of it.
    static func broughtBack(_ frame: CGRect, rooms: [CGRect], least: CGFloat = 36) -> CGRect {
        let grip = CGSize(width: min(least, frame.width), height: min(least, frame.height))
        func isHeld(_ room: CGRect) -> Bool {
            let seen = room.intersection(frame)
            return seen.width >= grip.width && seen.height >= grip.height
        }
        guard !rooms.contains(where: isHeld),
            let room = rooms.min(by: { distance(frame, to: $0) < distance(frame, to: $1) })
        else { return frame }
        var back = frame
        back.origin.x = min(
            max(frame.minX, room.minX + grip.width - frame.width), room.maxX - grip.width)
        back.origin.y = min(
            max(frame.minY, room.minY + grip.height - frame.height), room.maxY - grip.height)
        return back
    }

    /// Wholly in `room` where it fits, else with its top left there.
    static func inside(_ frame: CGRect, _ room: CGRect) -> CGRect {
        var inside = frame
        inside.origin.x = max(min(frame.minX, room.maxX - frame.width), room.minX)
        inside.origin.y = min(max(frame.minY, room.minY), room.maxY - frame.height)
        return inside
    }

    private static func distance(_ frame: CGRect, to room: CGRect) -> CGFloat {
        let x = max(room.minX - frame.maxX, frame.minX - room.maxX, 0)
        let y = max(room.minY - frame.maxY, frame.minY - room.maxY, 0)
        return hypot(x, y)
    }

    // MARK: Its controls

    /// Close, Dim and Let Clicks Through, side by side.
    static let button: CGFloat = 26
    static let controls = CGSize(width: 3 * button + 4, height: button + 4)
    static let inset: CGFloat = 8

    /// Where the controls stand: in the top right corner of what can be seen of the picture, and above or
    /// below one that they would cover.
    static func controls(of frame: CGRect, in room: CGRect) -> CGRect {
        let seen = frame.intersection(room)
        if seen.width >= controls.width + 2 * inset, seen.height >= 2 * controls.height + inset {
            return CGRect(
                origin: CGPoint(
                    x: seen.maxX - inset - controls.width, y: seen.maxY - inset - controls.height),
                size: controls)
        }
        let over = frame.maxY + 6
        let isAbove = over + controls.height <= room.maxY
        let x = min(
            max(frame.maxX - controls.width, room.minX + 4), room.maxX - 4 - controls.width)
        return CGRect(
            origin: CGPoint(x: x.rounded(), y: isAbove ? over : frame.minY - 6 - controls.height),
            size: controls)
    }

    /// The handle that stays while clicks go through: where Let Clicks Through was pressed, so that
    /// pressing the same place again takes it back.
    static func handle(of frame: CGRect, in room: CGRect) -> CGRect {
        let all = controls(of: frame, in: room)
        return CGRect(
            x: all.maxX - all.height, y: all.minY, width: all.height, height: all.height)
    }
}
