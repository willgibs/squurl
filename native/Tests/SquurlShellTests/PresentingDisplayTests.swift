import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// The display stays on while a board is presented and no longer, and never for a check. Nothing here
/// asks macOS for anything: what would ask it is a stand-in that notes what it was asked.
@MainActor @Suite struct PresentingDisplayTests {
    final class Notes: DisplayHolder {
        var asked: [String] = []
        func hold() { asked.append("hold") }
        func letGo() { asked.append("let go") }
    }
    let notes = Notes()

    /// A host whose window, never ordered in, is taken to be on the screen while `shown` says so.
    func makeHost(_ change: (inout ShellConfiguration) -> Void = { _ in }) -> ShellHost {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.ephemeralDataStore = true
        configuration.displayHolder = notes
        change(&configuration)
        let host = ShellHost(configuration: configuration)
        host.isWindowShown = { _ in true }
        host.registerShellCommands()
        return host
    }

    func present(_ on: Bool, in host: ShellHost) async {
        let reply = await host.bridge.handle([
            "v": 1, "cmd": "shell.presentingBoard", "payload": #"{"on":\#(on)}"#,
        ])
        #expect(reply.0 as? String == "null")
    }

    func post(_ name: Notification.Name, _ object: Any?) {
        NotificationCenter.default.post(name: name, object: object)
    }

    @Test func fromTheStartOfAShowToItsEnd() async {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        #expect(notes.asked.isEmpty)
        await present(true, in: host)
        await present(true, in: host)
        #expect(notes.asked == ["hold"])
        await present(false, in: host)
        await present(false, in: host)
        #expect(notes.asked == ["hold", "let go"])
    }

    @Test(arguments: ["loaded again", "ended", "quit"])
    func aPageThatIsGonePresentsNothing(_ how: String) async {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        await present(true, in: host)
        switch how {
        case "loaded again": host.webView(controller.webView, didCommit: nil)
        case "ended": host.webViewWebContentProcessDidTerminate(controller.webView)
        default: host.tearDown()
        }
        #expect(notes.asked == ["hold", "let go"])
        // And nothing that happens to the window brings it back.
        post(NSWindow.didBecomeKeyNotification, controller.window)
        #expect(notes.asked == ["hold", "let go"])
    }

    /// The window is kept when it closes, and the show with it: opened again, it is shown again.
    @Test func aWindowThatClosesLetsGoAndHoldsWhenItIsBack() async {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        await present(true, in: host)
        controller.window.close()
        #expect(notes.asked == ["hold", "let go"])
        post(NSWindow.didBecomeKeyNotification, controller.window)
        #expect(notes.asked == ["hold", "let go", "hold"])
    }

    @Test(arguments: [
        (NSWindow.didMiniaturizeNotification, NSWindow.didDeminiaturizeNotification),
        (NSApplication.didHideNotification, NSApplication.didUnhideNotification),
    ])
    func notWhileTheWindowIsMinimizedOrSquurlHidden(
        _ names: (away: Notification.Name, back: Notification.Name)
    ) async {
        let host = makeHost()
        let controller = host.makeWindow()
        defer { controller.window.close() }
        let object: Any =
            names.away == NSApplication.didHideNotification
            ? NSApplication.shared : controller.window
        await present(true, in: host)
        host.isWindowShown = { _ in false }
        post(names.away, object)
        #expect(notes.asked == ["hold", "let go"])
        // Begun again meanwhile: still nobody sees it.
        await present(false, in: host)
        await present(true, in: host)
        #expect(notes.asked == ["hold", "let go"])
        host.isWindowShown = { _ in true }
        post(names.back, object)
        #expect(notes.asked == ["hold", "let go", "hold"])
    }

    @Test func aWindowThatIsNotOnTheScreenIsNotShown() {
        let host = ShellHost(configuration: makeHost().configuration)
        let controller = host.makeWindow()
        defer { controller.window.close() }
        #expect(!host.isWindowShown(controller.window))
    }

    /// No check may keep the display of the Mac it runs on from sleeping. A configuration has nothing
    /// to do it with unless the app a person started gives it one, and what is given to a copy whose
    /// window is kept out of sight, as every check's is, is never asked.
    @Test func aCopyThatRunsACheckNeverHoldsTheDisplay() async {
        let plain = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory,
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: true)
        #expect(plain.displayHolder == nil)
        for hide in [
            { $0.windowOffScreen = true }, { $0.windowUnseen = true },
        ] as [(inout ShellConfiguration) -> Void] {
            let host = makeHost(hide)
            let controller = host.makeWindow()
            defer { controller.window.close() }
            await present(true, in: host)
            host.tearDown()
        }
        #expect(notes.asked.isEmpty)
    }
}
