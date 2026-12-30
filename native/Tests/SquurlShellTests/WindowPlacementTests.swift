import CoreGraphics
import Darwin
import Foundation
import SquurlTestKit
import Testing
import WebKit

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

    /// The rule for a frame partly off screen: the title bar's strip lies inside one screen's
    /// visible frame top to bottom, and at least 40 points of it across. Otherwise it is moved.
    @Test func theTitleBarMustBeReachable() {
        let screens = [primary]
        func kept(_ frame: CGRect) -> Bool {
            WindowPlacement.restore(frame, screens: screens, primary: primary) == frame
        }
        // 40 points of the title bar across is enough; 39 is not.
        #expect(kept(CGRect(x: -1160, y: 80, width: 1200, height: 780)))
        #expect(!kept(CGRect(x: -1161, y: 80, width: 1200, height: 780)))
        #expect(!kept(CGRect(x: 1473, y: 80, width: 1200, height: 780)))
        // Under the menu bar (the top above the visible frame), the window cannot be grabbed,
        // however much of the rest shows; nor when only its bottom edge is above the Dock.
        #expect(!kept(CGRect(x: 100, y: 200, width: 1200, height: 780)))
        #expect(kept(CGRect(x: 100, y: 164, width: 1200, height: 780)))
        #expect(!kept(CGRect(x: 100, y: -760, width: 1200, height: 780)))
        #expect(kept(CGRect(x: 100, y: -752, width: 1200, height: 780)))
        let moved = WindowPlacement.restore(
            CGRect(x: 100, y: 200, width: 1200, height: 780), screens: screens, primary: primary)
        #expect(primary.contains(moved))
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

    /// The window never narrows past 720 by 500 (round 15): the toolbar is whole from there up.
    @Test func theMinimumIs720By500() {
        #expect(ShellChrome.minimumContentSize == CGSize(width: 720, height: 500))
    }

    /// A frame saved at an older, smaller minimum opens at the minimum, at its own top-left.
    @Test func aSmallSavedFrameGrowsFromItsTopLeft() {
        let minimum = CGSize(width: 720, height: 500)
        let small = CGRect(x: 2000, y: 300, width: 640, height: 420)
        let grown = WindowPlacement.restore(
            small, screens: screens, primary: primary, minimum: minimum)
        #expect(grown == CGRect(x: 2000, y: 220, width: 720, height: 500))
    }

    /// Wide enough but too short: only its height grows, its top edge stays.
    @Test func aShortSavedFrameGrowsOnlyInHeight() {
        let minimum = CGSize(width: 720, height: 500)
        let short = CGRect(x: 100, y: 300, width: 1000, height: 420)
        let grown = WindowPlacement.restore(
            short, screens: screens, primary: primary, minimum: minimum)
        #expect(grown == CGRect(x: 100, y: 220, width: 1000, height: 500))
    }

    /// A small frame whose grown self would leave its screen is refitted onto the main one.
    @Test func aSmallFrameThatCannotGrowInPlaceIsRefitted() {
        let minimum = CGSize(width: 720, height: 500)
        let corner = CGRect(x: 1000, y: 0, width: 640, height: 420)
        let back = WindowPlacement.restore(
            corner, screens: [primary], primary: primary, minimum: minimum)
        #expect(back.size == minimum)
        #expect(primary.contains(back))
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

    /// Whatever is in the file's place, launch never blocks, never reads more than a placement,
    /// and never follows a link: it opens at the default instead.
    @Test func aHostileFileOpensAtTheDefault() throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "wp-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = WindowPlacement.file(in: folder)
        let path = file.path(percentEncoded: false)
        let good = WindowPlacement(
            frame: CGRect(x: 1, y: 2, width: 800, height: 600), zoomed: false)
        let elsewhere = folder.appending(path: "elsewhere.json")
        good.save(to: elsewhere)
        #expect(WindowPlacement.load(from: elsewhere) == good)

        // 100 MB (sparse, so the test is quick): refused by its size, not read.
        #expect(FileManager.default.createFile(atPath: path, contents: nil))
        let handle = try FileHandle(forWritingTo: file)
        try handle.truncate(atOffset: 100 << 20)
        try handle.close()
        #expect(WindowPlacement.load(from: file) == nil)
        // A link to a good file, and to a device.
        for target in [elsewhere.path(percentEncoded: false), "/dev/zero"] {
            try FileManager.default.removeItem(at: file)
            try FileManager.default.createSymbolicLink(atPath: path, withDestinationPath: target)
            #expect(WindowPlacement.load(from: file) == nil)
        }
        // Saving replaces the link itself, never what it points to.
        good.save(to: file)
        #expect(WindowPlacement.load(from: file) == good)
        #expect(
            (try? FileManager.default.destinationOfSymbolicLink(atPath: path)) == nil)
        // A FIFO with no writer: would block a plain read for ever.
        try FileManager.default.removeItem(at: file)
        #expect(mkfifo(path, 0o600) == 0)
        #expect(WindowPlacement.load(from: file) == nil)
        try FileManager.default.removeItem(at: file)

        // Numbers JSON cannot carry (NaN, infinity) do not decode; absurd or negative ones are
        // refused.
        for text in [
            #"{"x":NaN,"y":0,"width":800,"height":600,"zoomed":false}"#,
            #"{"x":1e400,"y":0,"width":800,"height":600,"zoomed":false}"#,
            #"{"x":1e300,"y":0,"width":800,"height":600,"zoomed":false}"#,
            #"{"x":0,"y":0,"width":-800,"height":600,"zoomed":false}"#,
            #"{"x":0,"y":0,"width":800,"height":2e6,"zoomed":false}"#,
            #"{"x":0,"y":0,"width":800}"#,
        ] {
            try Data(text.utf8).write(to: file)
            #expect(WindowPlacement.load(from: file) == nil, "\(text)")
        }
        // A write that cannot happen (the folder is gone) costs nothing.
        good.save(to: folder.appending(path: "gone/window.json"))
    }

    /// Opening reads the file and never writes it: AppKit tells the delegate of the frames the
    /// window passes through before it has its place, and a quit at that moment would leave one of
    /// them behind. A frame refitted to a small screen fills it, which macOS calls zoomed: what was
    /// then saved was the frame from before the zoom, which the window did not have yet, 0 by 0.
    @MainActor
    @Test(arguments: [
        // Larger than any screen, so refitted to this one.
        WindowPlacement(frame: CGRect(x: 0, y: 0, width: 90_000, height: 90_000), zoomed: false),
        WindowPlacement(frame: CGRect(x: 0, y: 0, width: 90_000, height: 90_000), zoomed: true),
        // Off every screen, so moved.
        WindowPlacement(frame: CGRect(x: -90_000, y: 0, width: 800, height: 600), zoomed: false),
        WindowPlacement(frame: CGRect(x: 40, y: 90, width: 800, height: 600), zoomed: false),
        WindowPlacement(frame: CGRect(x: 40, y: 90, width: 800, height: 600), zoomed: true),
    ])
    func openingLeavesTheSavedPlaceAlone(_ saved: WindowPlacement) throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "wp-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = WindowPlacement.file(in: folder)
        saved.save(to: file)
        let controller = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false,
            placementFile: file)
        let written = try String(contentsOf: file, encoding: .utf8)
        #expect(WindowPlacement.load(from: file) == saved, "the file holds \(written)")
        // The quit after it saves a frame that the next launch can open at.
        controller.savePlacement()
        let kept = try #require(WindowPlacement.load(from: file))
        #expect(kept.width >= ShellChrome.minimumContentSize.width)
        #expect(kept.height >= ShellChrome.minimumContentSize.height)
    }

    /// A frame without a size is never written over a good one, and a file that holds one already
    /// opens the window at its default.
    @MainActor @Test func aFrameWithoutASizeIsNeitherWrittenNorUsed() throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "wp-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = WindowPlacement.file(in: folder)
        let good = WindowPlacement(
            frame: CGRect(x: 40, y: 90, width: 800, height: 600), zoomed: false)
        good.save(to: file)
        WindowPlacement(frame: .zero, zoomed: true).save(to: file)
        #expect(WindowPlacement.load(from: file) == good)

        let empty = #"{"height":0,"width":0,"x":0,"y":0,"zoomed":true}"#
        try Data(empty.utf8).write(to: file)
        #expect(WindowPlacement.load(from: file) == nil)
        let opened = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false,
            placementFile: file)
        let first = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false)
        #expect(opened.window.frame == first.window.frame)
    }

    /// The first window is the default size where the screen has room for it, and otherwise the
    /// screen's own, so no edge of it opens out of reach.
    @Test func theFirstWindowFitsItsScreen() {
        let size = ShellChrome.defaultContentSize
        let roomy = CGRect(x: 156, y: 120, width: size.width, height: size.height)
        #expect(WindowPlacement.first(roomy, on: primary) == roomy)
        // The screen of a virtual Mac, and one with room across but not down.
        for screen in [
            CGRect(x: 0, y: 63, width: 1024, height: 674),
            CGRect(x: 1512, y: 0, width: 1366, height: 700),
        ] {
            let centered = CGRect(
                x: screen.midX - size.width / 2, y: screen.midY - size.height / 2,
                width: size.width, height: size.height)
            let fitted = WindowPlacement.first(centered, on: screen)
            #expect(screen.contains(fitted))
            #expect(fitted.width == min(size.width, screen.width))
            #expect(fitted.height == min(size.height, screen.height))
        }
    }

    /// Full screen: the frames the window passes through on the way in and while there are never
    /// saved; a quit in full screen saves the frame and zoomed state from before, so the app comes
    /// back as a window. The window is never shown (AppKit's own transition needs a screen and a
    /// person: by hand), so the delegate calls are made as AppKit makes them.
    @MainActor @Test func aQuitInFullScreenSavesTheFrameFromBefore() throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "wp-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = WindowPlacement.file(in: folder)
        WindowPlacement(frame: CGRect(x: 120, y: 90, width: 1000, height: 700), zoomed: false)
            .save(to: file)
        let controller = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false,
            placementFile: file)
        let window = controller.window
        // The frame the window opened at: the saved one, or that frame brought onto a screen too
        // small for it (a virtual Mac's screen is 1024 by 768).
        let before = window.frame
        let note = Notification(name: NSWindow.willEnterFullScreenNotification, object: window)
        controller.windowWillEnterFullScreen(note)
        window.setFrame(CGRect(x: 0, y: 0, width: 1512, height: 982), display: false)
        controller.windowDidMove(note)
        controller.windowDidResize(note)
        controller.savePlacement()
        #expect(WindowPlacement.load(from: file) == WindowPlacement(frame: before, zoomed: false))
        #expect(!window.isRestorable)
        // Out again: the window is back at its frame, and a move after that is the person's.
        window.setFrame(before, display: false)
        controller.windowDidExitFullScreen(note)
        let moved = before.offsetBy(dx: 30, dy: 0)
        window.setFrame(moved, display: false)
        controller.windowDidMove(note)
        #expect(WindowPlacement.load(from: file) == WindowPlacement(frame: moved, zoomed: false))
    }
}
