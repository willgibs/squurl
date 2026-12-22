import AppKit
import Testing

@testable import SquurlShell

/// The window's first appearance (`WindowReveal`): transparent until the page says it drew, at the
/// limit otherwise, and once. The window is made but never ordered in: nothing reaches the screen.
@MainActor @Suite struct WindowRevealTests {
    func host(offScreen: Bool, unseen: Bool = false, limit: Duration = .seconds(60)) -> ShellHost {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.windowOffScreen = offScreen
        configuration.windowUnseen = unseen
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

    /// The smoke run's window: the page's word is heard as in a person's copy, and the window stays
    /// clear, without the mouse and past the screens' edge, also when a menu action asks for it.
    @Test func anUnseenWindowIsToldAndNeverShown() async throws {
        let host = host(offScreen: false, unseen: true)
        let window = host.makeWindow().window
        defer { window.close() }
        let size = window.frame.size
        UnseenWindow.hide(window)
        host.startRevealLimit()
        host.revealWindow(.drawn("welcome"))
        host.showWindow()
        let shown = await host.waitForReveal()
        #expect(shown.reason == .drawn("welcome") && shown.wasHidden)
        #expect(window.alphaValue == 0 && window.ignoresMouseEvents && !window.isVisible)
        // Behind the person's windows and on one Space, until the system says it is covered.
        #expect(
            window.level == .normal && window.collectionBehavior == [.transient, .ignoresCycle])
        #expect(window.frame.size == size)
        // What AppKit asks as it orders the window in: a person's comes onto the screen.
        let far = window.frame
        #expect(window.constrainFrameRect(far, to: NSScreen.main) == far)
        if let screen = NSScreen.main {
            let theirs = self.host(offScreen: false).makeWindow().window
            defer { theirs.close() }
            #expect(theirs.constrainFrameRect(far, to: screen) != far)
        }
    }

    @Test func anUnseenWindowTouchesTheScreensByOnePointWhateverItsSize() {
        let main = CGRect(x: 0, y: 0, width: 1728, height: 1117)
        for others in [
            [], [CGRect(x: -401, y: 1117, width: 2560, height: 1440)],
            [CGRect(x: 1728, y: -300, width: 1920, height: 1080)],
            [CGRect(x: -1920, y: 200, width: 1920, height: 1080)],
            [
                CGRect(x: 1728, y: 0, width: 1080, height: 1920),
                CGRect(x: 0, y: 1117, width: 800, height: 600),
            ],
        ] {
            let screens = [main] + others
            let corner = UnseenWindow.corner(of: screens)
            for size in [CGSize(width: 720, height: 500), CGSize(width: 1680, height: 1000)] {
                let on = screens.map { $0.intersection(CGRect(origin: corner, size: size)) }
                    .filter { !$0.isNull && !$0.isEmpty }
                #expect(on == [CGRect(origin: corner, size: CGSize(width: 1, height: 1))])
            }
        }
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
