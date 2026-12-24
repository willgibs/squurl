import AppKit
import Testing

@testable import SquurlShell

/// Where the window of a run that times frames is put: on the screen whose rate it wants, by one
/// point of one corner, and on no other, so that nobody sees it.
@Suite struct UnseenWindowTests {
    private let window = CGSize(width: 1440, height: 900)

    private func onlyTouches(_ screen: CGRect, among screens: [CGRect]) -> Bool {
        guard let frame = UnseenWindow.place(window, past: screen, among: screens) else {
            return false
        }
        return frame.size == window
            && screens.allSatisfy {
                let on = $0.intersection(frame)
                return $0 == screen ? on.size == CGSize(width: 1, height: 1) : on.isEmpty
            }
    }

    @Test func oneScreenIsTouchedAtACorner() {
        let screen = CGRect(x: 0, y: 0, width: 1728, height: 1117)
        #expect(onlyTouches(screen, among: [screen]))
    }

    @Test func aScreenAboveOrBesideIsLeftAlone() {
        let own = CGRect(x: 0, y: 0, width: 1728, height: 1117)
        for other in [
            CGRect(x: -401, y: 1117, width: 2560, height: 1440),
            CGRect(x: 1728, y: -200, width: 2560, height: 1440),
            CGRect(x: -2560, y: 0, width: 2560, height: 1440),
            CGRect(x: 0, y: -1440, width: 2560, height: 1440),
        ] {
            #expect(onlyTouches(own, among: [own, other]))
            #expect(onlyTouches(other, among: [own, other]))
        }
    }

    @Test func aScreenWithNoFreeCornerHasNoPlace() {
        let own = CGRect(x: 0, y: 0, width: 1000, height: 1000)
        let around = [
            CGRect(x: 1000, y: -1000, width: 2000, height: 3000),
            CGRect(x: -2000, y: -1000, width: 2000, height: 3000),
        ]
        #expect(UnseenWindow.place(window, past: own, among: [own] + around) == nil)
    }
}

/// macOS moves windows of its own accord, most of all when a screen comes or goes. An unseen one is
/// back before anything else runs, and the run can say so. The windows here are never ordered in.
@MainActor @Suite struct UnseenWindowStaysTests {
    private typealias Screen = UnseenWindow.Screen
    private let own = Screen(
        frame: CGRect(x: 0, y: 0, width: 1728, height: 1117), rate: 120)
    private let above = Screen(frame: CGRect(x: -401, y: 1117, width: 2560, height: 1440))

    @MainActor private final class Screens {
        var now: [Screen]
        init(_ now: [Screen]) { self.now = now }
    }

    /// A window of the app's own kind, and the screens it goes by.
    @MainActor private final class Rig {
        let window = ShellWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
            styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: true)
        let screens: Screens
        private let before = UnseenWindow.moves.count
        /// What was said of this window, and not of one before it at the same address.
        var said: [UnseenWindow.Move] {
            UnseenWindow.moves.dropFirst(before).filter { $0.window == ObjectIdentifier(window) }
        }

        init(_ screens: [Screen], at spot: UnseenWindow.Spot = .outermost) {
            let held = Screens(screens)
            self.screens = held
            window.isReleasedWhenClosed = false
            UnseenWindow.hide(
                window, size: NSSize(width: 1440, height: 900), at: spot,
                screens: { held.now })
        }
    }

    @Test func aWindowMacOSBringsOntoAScreenGoesBackAtOnce() {
        let rig = Rig([own, above], at: .fastest)
        let place = rig.window.frame
        #expect(place == CGRect(x: 1727, y: -899, width: 1440, height: 900))
        // Whole on the screen, in the corner next to its place.
        rig.window.setFrameOrigin(NSPoint(x: 288, y: 0))
        #expect(rig.window.frame == place)
        #expect(rig.said.count == 1)
        #expect(
            rig.said.first?.line
                == "macOS moved the window to (288, 0, 1440 x 900), on a screen; it was put back"
        )
        #expect(rig.window.alphaValue == 0 && rig.window.ignoresMouseEvents)
        // As often as it happens.
        rig.window.setFrameOrigin(NSPoint(x: 0, y: 217))
        #expect(rig.window.frame == place && rig.said.count == 2)
    }

    @Test func aWindowMadeSmallerOnTheWayGetsItsSizeBackToo() {
        let rig = Rig([own])
        let place = rig.window.frame
        rig.window.setFrame(NSRect(x: 0, y: 0, width: 1000, height: 700), display: false)
        #expect(rig.window.frame == place && rig.said.count == 1)
    }

    @Test func aWindowOnNoScreenGoesBackToo() {
        let rig = Rig([own])
        let place = rig.window.frame
        rig.window.setFrameOrigin(NSPoint(x: 5000, y: 5000))
        #expect(rig.window.frame == place)
        #expect(rig.said.map(\.onScreen) == [false])
    }

    @Test func theRunsOwnNewSizeStays() {
        let rig = Rig([own])
        var frame = rig.window.frame
        frame.size.width = 900
        rig.window.setFrame(frame, display: false)
        #expect(rig.window.frame == frame)
        UnseenWindow.hide(rig.window, size: NSSize(width: 720, height: 820))
        #expect(rig.window.frame.size == NSSize(width: 720, height: 820))
        #expect(rig.said.isEmpty)
    }

    /// Without a word from macOS the window would lie in the middle of the two.
    @Test func screensThatChangeGetTheWindowPastThemAgain() {
        for spot in [UnseenWindow.Spot.outermost, .fastest] {
            let rig = Rig([own], at: spot)
            rig.screens.now = [own, above]
            NotificationCenter.default.post(
                name: NSApplication.didChangeScreenParametersNotification, object: nil)
            #expect(UnseenWindow.onScreen(rig.window.frame, among: rig.screens.now) == nil)
            #expect(rig.said.map(\.byScreens) == [true])
            #expect(
                rig.window.frame.origin
                    == UnseenWindow.origin(rig.window.frame.size, at: spot, among: rig.screens.now))
        }
    }

    @Test func withNoScreenAtAllItWaitsForOne() {
        let rig = Rig([own])
        let place = rig.window.frame
        rig.screens.now = []
        rig.window.setFrameOrigin(NSPoint(x: 288, y: 0))
        #expect(rig.said.isEmpty)
        rig.screens.now = [own]
        rig.window.setFrameOrigin(NSPoint(x: 289, y: 0))
        #expect(rig.window.frame == place && rig.said.count == 1)
    }

    /// The screens are others and no word of it came.
    @Test func aWindowOutOfPlaceIsFoundWithinMomentsWithoutAWord() async throws {
        let rig = Rig([own])
        rig.screens.now = [above]
        for _ in 0..<200 where rig.said.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        #expect(rig.window.frame.origin == CGPoint(x: 2158, y: 2556))
    }
}
