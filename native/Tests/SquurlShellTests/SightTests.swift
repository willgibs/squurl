import AppKit
import Foundation
import Testing

@testable import SquurlShell

/// Where a picture in sight stands, how large it is and what is done to it, as plain values.
@Suite struct SightLayoutTests {
    /// A 14-inch screen and its Dock.
    let room = CGRect(x: 0, y: 70, width: 1512, height: 875)

    @Test(arguments: [
        CGSize(width: 1500, height: 1800), CGSize(width: 2400, height: 800),
        CGSize(width: 665, height: 2400), CGSize(width: 1290, height: 11_000),
        CGSize(width: 12_000, height: 9000), CGSize(width: 16, height: 16),
        CGSize(width: 1, height: 4000), CGSize(width: 0, height: 0),
    ])
    func opensAtAModestSizeInItsOwnShape(_ picture: CGSize) {
        let size = SightLayout.opening(picture, in: room)
        #expect(size.width <= room.width * 0.4 && size.height <= room.height * 0.62)
        #expect(max(size.width, size.height) >= 72)
        // To the nearest point.
        let ratio = SightLayout.shape(picture)
        #expect(abs(size.width - size.height * ratio) <= max(1, ratio))
    }

    @Test func aSmallPictureIsNotBlownUp() {
        #expect(
            SightLayout.opening(CGSize(width: 120, height: 90), in: room)
                == CGSize(width: 120, height: 90))
    }

    @Test func opensInTheCornerFarthestFromThePointer() {
        let size = CGSize(width: 300, height: 200)
        func corner(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            SightLayout.place(size, others: [], pointer: CGPoint(x: x, y: y), in: room).origin
        }
        #expect(corner(100, 100) == CGPoint(x: 1192, y: 725))
        #expect(corner(1400, 900) == CGPoint(x: 20, y: 90))
        #expect(corner(1400, 100) == CGPoint(x: 20, y: 725))
        #expect(corner(100, 900) == CGPoint(x: 1192, y: 90))
    }

    @Test func fiveStandBesideEachOther() {
        var sights = Sights()
        let shapes: [(CGFloat, CGFloat)] = [
            (1500, 1800), (1206, 2622), (2400, 800), (1290, 11_000), (1800, 1350),
        ]
        for (i, (w, h)) in shapes.enumerated() {
            _ = sights.open(
                "itm_\(i)", name: "\(i)", picture: CGSize(width: w, height: h),
                pointer: CGPoint(x: 300, y: 300), in: room)
        }
        let frames = sights.all.map(\.frame)
        for (i, one) in frames.enumerated() {
            #expect(room.contains(one))
            for other in frames[(i + 1)...] {
                #expect(!one.insetBy(dx: -8, dy: -8).intersects(other), "\(one) \(other)")
            }
        }
    }

    @Test func getsSmallerWhereThereIsLittleRoomAndStaysWholeWhereThereIsNone() {
        let size = CGSize(width: 400, height: 300)
        // One grown over most of the screen leaves a strip.
        let large = CGRect(x: 0, y: 70, width: 1250, height: 875)
        let beside = SightLayout.place(size, others: [large], pointer: .zero, in: room)
        #expect(beside.width < 400 && !beside.intersects(large) && room.contains(beside))
        let all = SightLayout.place(size, others: [room], pointer: .zero, in: room)
        #expect(all.size == size && room.contains(all))
    }

    @Test func isSizedFromTheOppositeCornerInItsShape() {
        let frame = CGRect(x: 500, y: 400, width: 300, height: 200)
        for corner in [
            CGPoint(x: 0, y: 0), CGPoint(x: 1, y: 0), CGPoint(x: 0, y: 1), CGPoint(x: 1, y: 1),
        ] {
            let out = CGVector(dx: corner.x == 1 ? 60 : -60, dy: corner.y == 1 ? 10 : -10)
            let wide = SightLayout.dragged(frame, corner: corner, by: out, ratio: 1.5)
            #expect(wide == 360)
            let still = CGPoint(x: 1 - corner.x, y: 1 - corner.y)
            let after = SightLayout.resized(frame, to: wide, ratio: 1.5, still: still)
            #expect(after.size == CGSize(width: 360, height: 240))
            #expect((corner.x == 1 ? after.minX : after.maxX) == (corner.x == 1 ? 500 : 800))
            #expect((corner.y == 1 ? after.minY : after.maxY) == (corner.y == 1 ? 400 : 600))
        }
        #expect(
            SightLayout.corner(at: CGPoint(x: 3, y: 195), of: frame.size) == CGPoint(x: 0, y: 1))
        #expect(SightLayout.corner(at: CGPoint(x: 150, y: 3), of: frame.size) == nil)
    }

    @Test func aTallPageCanGrowPastTheScreenButNotForever() {
        let ratio = SightLayout.shape(CGSize(width: 1290, height: 11_000))
        let widest = SightLayout.widths(ratio, in: room).upperBound
        #expect(widest > 380)
        #expect(widest * widest / ratio <= room.width * room.height * 1.001)
    }

    @Test func noneIsLostPastTheScreensEdge() {
        let gone = CGRect(x: 3000, y: -900, width: 300, height: 200)
        let back = SightLayout.broughtBack(gone, rooms: [room])
        #expect(room.intersection(back).size == CGSize(width: 36, height: 36))
        // Half over the edge is where somebody put it.
        let half = CGRect(x: -150, y: 300, width: 300, height: 200)
        #expect(SightLayout.broughtBack(half, rooms: [room]) == half)
        // On the second display it is as well off.
        let second = CGRect(x: 1512, y: 0, width: 1920, height: 1055)
        let there = CGRect(x: 2000, y: 200, width: 300, height: 200)
        #expect(SightLayout.broughtBack(there, rooms: [room, second]) == there)
        #expect(SightLayout.room(of: there, among: [room, second]) == second)
    }

    @Test func itsControlsCanAlwaysBeReachedAndNeverCoverATinyPicture() {
        let usual = CGRect(x: 900, y: 500, width: 300, height: 300)
        let controls = SightLayout.controls(of: usual, in: room)
        #expect(usual.contains(controls) && controls.maxX == usual.maxX - 8)
        for tiny in [
            CGRect(x: 700, y: 400, width: 48, height: 48),
            CGRect(x: 700, y: 400, width: 24, height: 600),
            CGRect(x: 700, y: 900, width: 72, height: 45),
            CGRect(x: 0, y: 400, width: 40, height: 40),
        ] {
            let controls = SightLayout.controls(of: tiny, in: room)
            #expect(!controls.intersects(tiny) && room.contains(controls), "\(tiny)")
        }
        // The tall page's top is above the screen.
        let page = CGRect(x: 300, y: -1500, width: 380, height: 3240)
        #expect(room.contains(SightLayout.controls(of: page, in: room)))
    }

    /// Pressing the same place again takes the clicks back.
    @Test func theHandleStandsWhereItWasPressed() {
        let frame = CGRect(x: 900, y: 500, width: 300, height: 300)
        let all = SightLayout.controls(of: frame, in: room)
        let handle = SightLayout.handle(of: frame, in: room)
        let last = CGPoint(x: all.maxX - 2 - SightLayout.button / 2, y: all.midY)
        #expect(handle.midX == last.x && handle.midY == last.y)
    }
}

@Suite struct SightActTests {
    let rooms = [CGRect(x: 0, y: 0, width: 1512, height: 900)]

    func one() -> Sights {
        var sights = Sights()
        _ = sights.open(
            "itm_a", name: "Chair", picture: CGSize(width: 1500, height: 1000),
            pointer: CGPoint(x: 10, y: 10), in: rooms[0])
        return sights
    }

    @Test func dimsInStepsAndComesBack() {
        var sights = one()
        let seen = (0..<5).map { _ in sights.apply(.dim, to: "itm_a", rooms: rooms)?.left }
        #expect(seen == [75, 50, 25, 100, 75])
    }

    @Test func aSlowPinchAddsUp() throws {
        var sights = one()
        let before = try #require(sights["itm_a"]).frame.width
        for _ in 0..<100 {
            _ = sights.apply(
                .scaled(by: 1.001, still: CGPoint(x: 0, y: 1)), to: "itm_a", rooms: rooms)
        }
        #expect(abs(try #require(sights["itm_a"]).frame.width - before * 1.105) < 2)
    }

    @Test func broughtBackAllAreWholeOnTheScreenAndTakeClicks() throws {
        var sights = one()
        for act in [
            SightAct.dim, .dim, .dim, .letClicksThrough, .moved(CGPoint(x: -300, y: 4000)),
        ] { _ = sights.apply(act, to: "itm_a", rooms: rooms) }
        sights.bringBack(rooms: rooms)
        let sight = try #require(sights["itm_a"])
        #expect(sight.left == 100 && !sight.letsClicksThrough && rooms[0].contains(sight.frame))
    }

    @Test func aDisplayThatGoesLeavesItWhollyOnTheOther() throws {
        var sights = one()
        let second = CGRect(x: 1512, y: 0, width: 1920, height: 1055)
        _ = sights.apply(
            .moved(CGPoint(x: 2900, y: 700)), to: "itm_a", rooms: rooms + [second])
        let there = sights
        _ = sights.apply(.displaced, to: "itm_a", rooms: rooms + [second])
        #expect(sights == there)
        let back = sights.apply(.displaced, to: "itm_a", rooms: rooms)
        #expect(rooms[0].contains(try #require(back).frame))
    }

    @Test func aNumberThatIsNoneChangesNothing() {
        var sights = one()
        let before = sights
        for wide in [CGFloat.nan, .infinity] {
            _ = sights.apply(.sized(to: wide, still: .zero), to: "itm_a", rooms: rooms)
        }
        #expect(sights == before)
        #expect(sights.apply(.dim, to: "itm_b", rooms: rooms) == nil)
    }

    @Test func itsKeys() {
        #expect(SightAct.by("\u{1B}", []) == .close && SightAct.by("w", .command) == .close)
        #expect(SightAct.by("d", []) == .dim && SightAct.by("l", []) == .letClicksThrough)
        #expect(SightAct.by("\u{F700}", .shift) == .nudged(CGVector(dx: 0, dy: 10)))
        // The arrow keys come with flags of their own.
        #expect(
            SightAct.by("\u{F702}", [.numericPad, .function]) == .nudged(CGVector(dx: -1, dy: 0)))
        #expect(SightAct.by("q", .command) == nil && SightAct.by("d", .command) == nil)
        #expect(SightAct.by("x", []) == nil)
    }
}

/// The views themselves, in no window.
@MainActor @Suite struct SightViewTests {
    func event(_ type: NSEvent.EventType, _ x: CGFloat, _ y: CGFloat) throws -> NSEvent {
        try #require(
            NSEvent.mouseEvent(
                with: type, location: NSPoint(x: x, y: y), modifierFlags: [], timestamp: 0,
                windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
    }

    @Test func aPressADragAndACornerAreToldApart() throws {
        let view = SightPictureView(frame: NSRect(x: 0, y: 0, width: 300, height: 200))
        var acts: [SightAct] = []
        var (pressed, carried) = (0, 0)
        var at = CGPoint.zero
        view.act = { acts.append($0) }
        view.pressed = { pressed += 1 }
        view.carry = { _ in carried += 1 }
        view.pointer = { at }

        view.mouseDown(with: try event(.leftMouseDown, 150, 100))
        view.mouseUp(with: try event(.leftMouseUp, 150, 100))
        #expect(pressed == 1 && carried == 0)

        view.mouseDown(with: try event(.leftMouseDown, 150, 100))
        at = CGPoint(x: 1, y: 0)
        view.mouseDragged(with: try event(.leftMouseDragged, 151, 100))
        #expect(carried == 0)
        at = CGPoint(x: 9, y: 0)
        view.mouseDragged(with: try event(.leftMouseDragged, 159, 100))
        view.mouseDragged(with: try event(.leftMouseDragged, 169, 100))
        view.mouseUp(with: try event(.leftMouseUp, 169, 100))
        #expect(carried == 1 && pressed == 1 && acts.isEmpty)

        at = .zero
        view.mouseDown(with: try event(.leftMouseDown, 298, 2))
        at = CGPoint(x: 30, y: 0)
        view.mouseDragged(with: try event(.leftMouseDragged, 328, 2))
        view.mouseUp(with: try event(.leftMouseUp, 328, 2))
        #expect(acts == [.sized(to: 330, still: CGPoint(x: 0, y: 1)), .settled] && pressed == 1)
    }

    @Test func awayFromThePersonIsLarger() throws {
        #expect(try #require(SightPictureView.scale(10, isPrecise: true)) > 1)
        #expect(SightPictureView.scale(-1, isPrecise: false) == 1 / 1.1)
        #expect(SightPictureView.scale(0, isPrecise: true) == nil)
    }

    @Test func theControlsDoWhatTheySayAndTheHandleTakesTheClicksBack() {
        let view = SightControlsView(frame: NSRect(origin: .zero, size: SightLayout.controls))
        var acts: [SightAct] = []
        view.act = { acts.append($0) }
        var sights = Sights()
        let sight = sights.open(
            "itm_a", name: "Chair", picture: CGSize(width: 1500, height: 1000), pointer: .zero,
            in: CGRect(x: 0, y: 0, width: 1512, height: 900))
        view.show(.all, of: sight)
        view.layoutSubtreeIfNeeded()
        #expect(
            view.buttons.map { $0.accessibilityLabel() } == ["Close", "Dim", "Let Clicks Through"])
        for button in view.buttons { button.performClick(nil) }
        view.show(.handle, of: sight)
        #expect(view.buttons.map { $0.accessibilityLabel() } == ["Take Clicks Again: Chair"])
        #expect(view.close.isHidden && view.dim.isHidden)
        for button in view.buttons { button.performClick(nil) }
        #expect(acts == [.close, .dim, .letClicksThrough, .takeClicks])
    }
}
