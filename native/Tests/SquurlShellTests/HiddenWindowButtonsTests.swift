import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// `shell.hideWindowButtons`: out of sight while a board is presented, and never for good. The
/// windows here are never shown, and their buttons go without the fade they have in the app: what is
/// held here is what is true once it is over.
@MainActor @Suite struct HiddenWindowButtonsTests {
    func makeHost() -> ShellHost {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.ephemeralDataStore = true
        return ShellHost(configuration: configuration)
    }

    func buttons(_ window: NSWindow) -> [NSButton] {
        [.closeButton, .miniaturizeButton, .zoomButton].compactMap {
            window.standardWindowButton($0)
        }
    }

    /// Hidden as the page asks.
    func hide(_ controller: ShellWindowController) throws {
        controller.buttonsFade = 0
        controller.hideWindowButtons(true)
        try #require(buttons(controller.window).allSatisfy { $0.alphaValue <= 0.01 })
    }

    func isSeen(_ controller: ShellWindowController) -> Bool {
        let all = buttons(controller.window)
        return all.count == 3 && all.allSatisfy { $0.alphaValue == 1 && !$0.isHidden }
    }

    /// What a press at the middle of each button meets, and whether the button takes it.
    func pressed(_ window: NSWindow) throws -> [String] {
        let frame = try #require(window.contentView?.superview)
        return buttons(window).map { button in
            let middle = NSPoint(x: button.bounds.midX, y: button.bounds.midY)
            let hit = frame.hitTest(button.convert(middle, to: frame.superview))
            return "\(hit === button) \(button.isEnabled) \(button.isHidden)"
        }
    }

    @Test func outOfSightTheyArePressedAsBefore() throws {
        let controller = makeHost().makeWindow()
        defer { controller.window.close() }
        #expect(isSeen(controller))
        let before = try pressed(controller.window)
        #expect(before.count == 3 && before.allSatisfy { $0.hasPrefix("true") })
        try hide(controller)
        #expect(try pressed(controller.window) == before)
    }

    @Test func aPageThatIsLoadedAgainBringsThemBack() throws {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        try hide(controller)
        host.webView(controller.webView, didCommit: nil)
        #expect(isSeen(controller) && !controller.buttonsHidden)
    }

    @Test func aPageWhoseProcessEndsBringsThemBack() throws {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        try hide(controller)
        host.webViewWebContentProcessDidTerminate(controller.webView)
        #expect(isSeen(controller) && !controller.buttonsHidden)
    }

    @Test func aWindowThatClosesHasThemWhenItOpensAgain() throws {
        let controller = makeHost().makeWindow()
        try hide(controller)
        controller.window.close()
        #expect(isSeen(controller) && !controller.buttonsHidden)
    }

    /// What `view.get` goes by: a window nobody has closed is open, in sight or not.
    @Test func aWindowIsOpenUntilItIsClosed() throws {
        let host = makeHost()
        #expect(!host.isWindowOpen)
        let controller = host.makeWindow()
        #expect(controller.isOpen)
        controller.window.close()
        #expect(!controller.isOpen)
    }

    /// They come down with the menu bar there, and nobody would see that they do.
    @Test func inFullScreenTheyAreSeenWhateverThePageAsks() throws {
        let controller = makeHost().makeWindow()
        let window = controller.window
        defer { window.close() }
        try hide(controller)
        window.delegate?.windowWillEnterFullScreen?(
            Notification(name: NSWindow.willEnterFullScreenNotification, object: window))
        #expect(isSeen(controller))
        window.delegate?.windowDidExitFullScreen?(
            Notification(name: NSWindow.didExitFullScreenNotification, object: window))
        #expect(!isSeen(controller), "still presented: as the page asked last")
        controller.showWindowButtons()
        #expect(isSeen(controller))
    }
}
