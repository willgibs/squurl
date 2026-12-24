import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// `shell.hideWindowButtons`: out of sight while a board is presented, and never for good. The
/// windows here are never shown.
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

    /// Hidden as the page asks, once the fade is over.
    func hide(_ controller: ShellWindowController) async throws {
        controller.hideWindowButtons(true)
        let limit = ContinuousClock.now + .seconds(10)
        while buttons(controller.window).contains(where: { $0.alphaValue > 0 }) {
            try #require(ContinuousClock.now < limit, "they never faded")
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    func isSeen(_ controller: ShellWindowController) -> Bool {
        let all = buttons(controller.window)
        return all.count == 3 && all.allSatisfy { $0.alphaValue == 1 && !$0.isHidden }
    }

    @Test func outOfSightTheyAreStillThere() async throws {
        let controller = makeHost().makeWindow()
        defer { controller.window.close() }
        #expect(isSeen(controller))
        try await hide(controller)
        for button in buttons(controller.window) {
            #expect(!button.isHidden && button.isEnabled)
            let middle = NSPoint(x: button.bounds.midX, y: button.bounds.midY)
            let frame = try #require(controller.window.contentView?.superview)
            let hit = frame.hitTest(
                frame.superview?.convert(middle, from: button) ?? button.convert(middle, to: nil))
            #expect(hit === button, "a press on it is its own")
        }
    }

    @Test func aPageThatIsLoadedAgainBringsThemBack() async throws {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        try await hide(controller)
        host.webView(controller.webView, didCommit: nil)
        #expect(isSeen(controller) && !controller.buttonsHidden)
    }

    @Test func aPageWhoseProcessEndsBringsThemBack() async throws {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        try await hide(controller)
        host.webViewWebContentProcessDidTerminate(controller.webView)
        #expect(isSeen(controller) && !controller.buttonsHidden)
    }

    @Test func aWindowThatClosesHasThemWhenItOpensAgain() async throws {
        let controller = makeHost().makeWindow()
        try await hide(controller)
        controller.window.close()
        #expect(isSeen(controller) && !controller.buttonsHidden)
    }

    /// They come down with the menu bar there, and nobody would see that they do.
    @Test func inFullScreenTheyAreSeenWhateverThePageAsks() async throws {
        let controller = makeHost().makeWindow()
        let window = controller.window
        defer { window.close() }
        try await hide(controller)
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
