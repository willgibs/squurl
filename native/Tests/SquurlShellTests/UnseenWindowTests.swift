import CoreGraphics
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
