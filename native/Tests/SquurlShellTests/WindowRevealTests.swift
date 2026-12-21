import AppKit
import Testing

@testable import SquurlShell

/// The window's first appearance (`WindowReveal`): transparent until the page says it drew, at the
/// limit otherwise, and once. The window is made but never ordered in: nothing reaches the screen.
@MainActor @Suite struct WindowRevealTests {
    func host(offScreen: Bool, limit: Duration = .seconds(60)) -> ShellHost {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.windowOffScreen = offScreen
        configuration.ephemeralDataStore = true
        let host = ShellHost(configuration: configuration)
        host.revealLimitTime = limit
        return host
    }

    @Test func theWindowAppearsWhenThePageHasDrawnAndOnlyOnce() async throws {
        let host = host(offScreen: false)
        let window = host.makeWindow().window
        defer { window.close() }
        window.alphaValue = 0
        var told: [WindowReveal.Shown] = []
        host.onReveal = { told.append($0) }
        host.startRevealLimit()
        #expect(host.revealed == nil)
        host.revealWindow(.drawn("welcome"))
        host.revealWindow(.limit)
        let shown = await host.waitForReveal()
        #expect(shown.reason == .drawn("welcome") && shown.wasHidden)
        #expect(window.alphaValue == 1 && !window.isVisible)
        #expect(told == [shown])
        #expect(shown.line.hasPrefix("window shown: the page drew welcome, "))
    }

    @Test func aPageThatNeverDrawsGetsItsWindowAtTheLimit() async throws {
        let host = host(offScreen: false, limit: .milliseconds(50))
        let window = host.makeWindow().window
        defer { window.close() }
        window.alphaValue = 0
        let started = ContinuousClock.now
        host.startRevealLimit()
        let shown = await host.waitForReveal()
        #expect(shown.reason == .limit && shown.wasHidden && window.alphaValue == 1)
        #expect(ContinuousClock.now - started >= .milliseconds(50))
        host.revealWindow(.drawn("library"))
        #expect(host.revealed == shown)
    }

    @Test func fullScreenAskedForBeforeThePageDrewShowsTheWindowFirst() async throws {
        let host = host(offScreen: false)
        let controller = host.makeWindow()
        let window = controller.window
        defer { window.close() }
        window.alphaValue = 0
        host.startRevealLimit()
        controller.windowWillEnterFullScreen(
            Notification(name: NSWindow.willEnterFullScreenNotification, object: window))
        let shown = await host.waitForReveal()
        #expect(shown.reason == .fullScreen && shown.wasHidden && window.alphaValue == 1)
        #expect(shown.line.hasPrefix("window shown: full screen was asked for, "))
    }

    @Test func offScreenTheWindowIsOnlyTold() async throws {
        let host = host(offScreen: true, limit: .milliseconds(20))
        let window = host.makeWindow().window
        defer { window.close() }
        window.alphaValue = 0.5
        host.startRevealLimit()
        let shown = await host.waitForReveal()
        #expect(shown.reason == .limit && !shown.wasHidden && window.alphaValue == 0.5)
        // The form only: under a full parallel run the main actor can be seconds late.
        #expect(shown.line.hasPrefix("window shown: the limit, ") && shown.line.hasSuffix(" s"))
    }

    @Test func thePageNamesOneOfItsScreens() throws {
        for screen in ["library", "welcome", "error", "collections"] {
            #expect(try WindowReveal.decodeScreen(#"{"screen":"\#(screen)"}"#) == screen)
        }
        for bad in [#"{"screen":"grid"}"#, #"{}"#, #"{"screen":1}"#, "null"] {
            #expect(throws: (any Error).self) { try WindowReveal.decodeScreen(bad) }
        }
    }
}
