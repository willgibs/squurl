import AppKit

/// One picture kept in sight.
package struct Sight: Equatable, Sendable {
    package let id: String
    /// What VoiceOver calls it.
    package let name: String
    /// Its width by its height.
    package let ratio: CGFloat
    package internal(set) var frame: CGRect
    /// How wide it is meant to be, between two whole points too: a slow pinch adds up.
    var wide: CGFloat
    /// How much of it is left, in percent.
    package internal(set) var left = 100
    /// Clicks go through it to the app underneath.
    package internal(set) var letsClicksThrough = false
}

/// What a person does to one of them.
package enum SightAct: Equatable, Sendable {
    /// The next step down, and from the last one back to the whole picture.
    case dim
    case letClicksThrough, takeClicks
    case close
    /// Its window stands here now.
    case moved(CGPoint)
    /// Let go of: none stays where nobody could take hold of it.
    case settled
    /// The displays are others now: one that stood on a display that went is wholly on one that is there.
    case displaced
    case nudged(CGVector)
    /// `still` stays where it is on the screen, from 0,0 at the picture's bottom left to 1,1.
    case sized(to: CGFloat, still: CGPoint)
    case scaled(by: CGFloat, still: CGPoint)

    /// What a key does while a picture has the keyboard; nil for one that does nothing here.
    package static func by(_ key: String, _ modifiers: NSEvent.ModifierFlags) -> SightAct? {
        let held = modifiers.intersection([.command, .control, .option, .shift])
        if held == .command, key == "w" { return .close }
        guard held.isDisjoint(with: [.command, .control, .option]) else { return nil }
        let step: CGFloat = held == .shift ? 10 : 1
        let middle = CGPoint(x: 0.5, y: 0.5)
        switch key {
        case "\u{1B}": return .close
        case "d": return .dim
        case "l": return .letClicksThrough
        case "+", "=": return .scaled(by: 1.1, still: middle)
        case "-", "_": return .scaled(by: 1 / 1.1, still: middle)
        case "\u{F700}": return .nudged(CGVector(dx: 0, dy: step))
        case "\u{F701}": return .nudged(CGVector(dx: 0, dy: -step))
        case "\u{F702}": return .nudged(CGVector(dx: -step, dy: 0))
        case "\u{F703}": return .nudged(CGVector(dx: step, dy: 0))
        default: return nil
        }
    }
}

/// All that are in sight, in the order they came.
package struct Sights: Equatable, Sendable {
    package private(set) var all: [Sight] = []

    /// The whole picture, and three steps down.
    static let steps = [100, 75, 50, 25]

    package subscript(id: String) -> Sight? { all.first { $0.id == id } }

    /// Opens one of this size in pixels, beside the others.
    mutating func open(
        _ id: String, name: String, picture: CGSize, pointer: CGPoint, in room: CGRect
    ) -> Sight {
        let size = SightLayout.opening(picture, in: room)
        let frame = SightLayout.place(
            size, others: all.map(\.frame), pointer: pointer, in: room)
        let sight = Sight(
            id: id, name: name, ratio: SightLayout.shape(picture), frame: frame, wide: frame.width)
        all.append(sight)
        return sight
    }

    mutating func remove(_ id: String) { all.removeAll { $0.id == id } }

    /// Does `act` to the one named, and says how it is after it; nil once it is gone.
    mutating func apply(_ act: SightAct, to id: String, rooms: [CGRect]) -> Sight? {
        guard let at = all.firstIndex(where: { $0.id == id }) else { return nil }
        var sight = all[at]
        switch act {
        case .close:
            all.remove(at: at)
            return nil
        case .dim:
            let step = Self.steps.firstIndex(of: sight.left) ?? 0
            sight.left = Self.steps[(step + 1) % Self.steps.count]
        case .letClicksThrough: sight.letsClicksThrough = true
        case .takeClicks: sight.letsClicksThrough = false
        case .moved(let origin): sight.frame.origin = origin
        case .settled: sight.frame = SightLayout.broughtBack(sight.frame, rooms: rooms)
        case .displaced:
            guard SightLayout.broughtBack(sight.frame, rooms: rooms) != sight.frame,
                let room = SightLayout.room(of: sight.frame, among: rooms)
            else { break }
            sight.frame = SightLayout.inside(sight.frame, room)
        case .nudged(let by):
            sight.frame = SightLayout.broughtBack(
                sight.frame.offsetBy(dx: by.dx, dy: by.dy), rooms: rooms)
        case .sized(let wide, let still): Self.size(&sight, wide, still, rooms)
        case .scaled(let by, let still): Self.size(&sight, sight.wide * by, still, rooms)
        }
        all[at] = sight
        return sight
    }

    /// Every one whole, taking clicks, and with all of it on a screen that it fits on.
    mutating func bringBack(rooms: [CGRect]) {
        for at in all.indices {
            all[at].left = 100
            all[at].letsClicksThrough = false
            guard let room = SightLayout.room(of: all[at].frame, among: rooms) else { continue }
            all[at].frame = SightLayout.inside(all[at].frame, room)
        }
    }

    private static func size(
        _ sight: inout Sight, _ wide: CGFloat, _ still: CGPoint, _ rooms: [CGRect]
    ) {
        guard wide.isFinite, let room = SightLayout.room(of: sight.frame, among: rooms) else {
            return
        }
        let widths = SightLayout.widths(sight.ratio, in: room)
        sight.wide = min(max(wide, widths.lowerBound), widths.upperBound)
        sight.frame = SightLayout.resized(
            sight.frame, to: sight.wide, ratio: sight.ratio, still: still)
    }
}
