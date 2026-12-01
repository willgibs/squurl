import CoreGraphics
import Foundation
import Testing

@testable import SquurlShell

/// The window's frame rule and its file: pure, on temporary folders.
@Suite struct WindowPlacementTests {
    /// A main screen with the menu bar, and a second screen to its right.
    let primary = CGRect(x: 0, y: 0, width: 1512, height: 944)
    let second = CGRect(x: 1512, y: -200, width: 2560, height: 1415)
    var screens: [CGRect] { [primary, second] }

    @Test func aFrameOnAScreenIsKept() {
        let onMain = CGRect(x: 100, y: 80, width: 1200, height: 780)
        #expect(WindowPlacement.restore(onMain, screens: screens, primary: primary) == onMain)
        let onSecond = CGRect(x: 2000, y: 100, width: 1800, height: 1100)
        #expect(WindowPlacement.restore(onSecond, screens: screens, primary: primary) == onSecond)
        // Partly off a screen, but enough of it on to grab: the person's choice.
        let hanging = CGRect(x: -1000, y: 80, width: 1200, height: 780)
        #expect(WindowPlacement.restore(hanging, screens: screens, primary: primary) == hanging)
    }

    /// A frame off every connected screen (a display since unplugged) comes back to the main one.
    @Test func aFrameOffEveryScreenComesToTheMainOne() {
        let gone = CGRect(x: -3000, y: 500, width: 1200, height: 780)
        let back = WindowPlacement.restore(gone, screens: screens, primary: primary)
        #expect(back.size == gone.size)
        #expect(primary.contains(back))
        // A sliver on a screen is not enough to grab.
        let sliver = CGRect(x: -1190, y: 80, width: 1200, height: 780)
        #expect(
            primary.contains(WindowPlacement.restore(sliver, screens: screens, primary: primary)))
    }

    /// Larger than the screen it is on: fitted to the main screen.
    @Test func aFrameLargerThanItsScreenIsFitted() {
        let large = CGRect(x: 0, y: 0, width: 2400, height: 1300)
        let fitted = WindowPlacement.restore(large, screens: screens, primary: primary)
        #expect(fitted == primary)
        let tall = CGRect(x: 200, y: 0, width: 800, height: 1000)
        let fit = WindowPlacement.restore(tall, screens: screens, primary: primary)
        #expect(fit.size == CGSize(width: 800, height: 944))
        #expect(primary.contains(fit))
    }

    /// Never smaller than the window's minimum, even when the saved frame is.
    @Test func neverBelowTheMinimum() {
        let gone = CGRect(x: -5000, y: 0, width: 100, height: 100)
        let back = WindowPlacement.restore(
            gone, screens: screens, primary: primary, minimum: CGSize(width: 640, height: 452))
        #expect(back.size == CGSize(width: 640, height: 452))
    }

    /// No saved frame, or a damaged one: nothing to restore, so the window opens at its default.
    @Test func noSavedFrameOpensAtTheDefault() throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "wp-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = WindowPlacement.file(in: folder)
        #expect(WindowPlacement.load(from: file) == nil)
        try Data("{\"x\":1,\"y\":2,\"width\":0,\"height\":5,\"zoomed\":false}".utf8).write(to: file)
        #expect(WindowPlacement.load(from: file) == nil)
        try Data("not json".utf8).write(to: file)
        #expect(WindowPlacement.load(from: file) == nil)

        let saved = WindowPlacement(
            frame: CGRect(x: 10, y: 20, width: 1000, height: 700), zoomed: true)
        saved.save(to: file)
        #expect(WindowPlacement.load(from: file) == saved)
    }
}
