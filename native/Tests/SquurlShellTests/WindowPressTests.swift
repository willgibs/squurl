import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// Presses given to the web view as AppKit gives them, in a window that is never shown: which of
/// them move the window, and what the page hears of the others. The page is the test's own, with
/// the app's script in it.
@MainActor @Suite(.serialized) struct WindowPressTests {
    /// A window that can say it is in full screen, and counts what a press on it does.
    final class Window: NSWindow {
        var saysFullScreen = false
        var done: [String] = []
        override var styleMask: NSWindow.StyleMask {
            get { saysFullScreen ? super.styleMask.union(.fullScreen) : super.styleMask }
            set { super.styleMask = newValue }
        }
        override func performDrag(with event: NSEvent) { done.append("drag") }
        override func performZoom(_ sender: Any?) { done.append("double-click") }
        override func performMiniaturize(_ sender: Any?) { done.append("double-click") }
    }

    /// A strip along the whole top, as the library has under a board; over it a page with a button
    /// at the window's top left, a strip of its own beside it, and a ground that is bare from 400 on.
    static let page = """
        <!doctype html><meta charset="utf-8"><style>
        * { margin: 0 } .strip { position: absolute; top: 0; height: 64px }
        section, #ground { position: absolute; inset: 0 }
        button { position: absolute; left: 100px; top: 12px; width: 80px; height: 40px }
        </style>
        <div id="under"><span class="strip" data-drag-region style="left:0;width:800px"></span></div>
        <section hidden><div id="ground"></div>
        <span class="strip" data-drag-region style="left:200px;width:100px"></span>
        <button>Back</button></section>
        <script>
        window.heard = [];
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"])
          document.addEventListener(type, (e) => heard.push(`${type} ${e.target.id || e.target.localName}`));
        ground.addEventListener("squurl-window-press", (e) => { if (e.detail.x >= 400) e.preventDefault(); });
        </script>
        """

    let window: Window
    let web: ShellWebView
    let bridge: ShellBridge

    init() async throws {
        window = Window(
            contentRect: NSRect(x: 0, y: 0, width: 800, height: 600), styleMask: [.titled],
            backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        let configuration = WKWebViewConfiguration()
        configuration.preferences.inactiveSchedulingPolicy = .none
        configuration.websiteDataStore = .nonPersistent()
        bridge = ShellBridge(commandHandler: { _, _ in "1" }, isAllowedOrigin: { _ in true })
        bridge.install(in: configuration)
        web = ShellWebView(
            frame: NSRect(x: 0, y: 0, width: 800, height: 600), configuration: configuration)
        window.contentView = web
        web.buttonHeld = { true }
        bridge.register("shell.moveWindow") { [weak web] _ in
            web?.moveWindow()
            return "null"
        }
        web.loadHTMLString(Self.page, baseURL: nil)
        for _ in 0..<400 where !(await heard("Array.isArray(window.heard)") as? Bool ?? false) {
            try await Task.sleep(for: .milliseconds(25))
        }
    }

    @discardableResult func heard(_ script: String) async -> Any? {
        try? await web.callAsyncJavaScript("return \(script)", contentWorld: .page)
    }

    /// The button goes down at a place of the page and, unless the window took it, up again.
    func press(_ x: CGFloat, _ y: CGFloat, clicks: Int = 1, up: Bool = true) async throws {
        func event(_ type: NSEvent.EventType) async throws -> NSEvent {
            // WebKit reads the Mac's real button at each event: the person's own press has to be over.
            for _ in 0..<1_000 where NSEvent.pressedMouseButtons != 0 {
                try await Task.sleep(for: .milliseconds(20))
            }
            return try #require(
                NSEvent.mouseEvent(
                    with: type, location: NSPoint(x: x, y: 600 - y), modifierFlags: [],
                    timestamp: ProcessInfo.processInfo.systemUptime,
                    windowNumber: window.windowNumber, context: nil, eventNumber: 0,
                    clickCount: clicks, pressure: type == .leftMouseDown ? 1 : 0))
        }
        web.mouseDown(with: try await event(.leftMouseDown))
        try await settled()
        if up {
            web.mouseUp(with: try await event(.leftMouseUp))
            try await settled()
        }
    }

    /// Presses go to the page and its answer comes back in their order: once a script asked after
    /// them has answered, twice for the way back, both have arrived.
    func settled() async throws {
        for _ in 0..<4 {
            await heard("new Promise((r) => setTimeout(r, 25))")
        }
    }

    func told() async -> [String] {
        let all = await heard("window.heard.splice(0)") as? [String] ?? []
        return all
    }

    @Test func anEmptyStripMovesTheWindowAndThePageHearsNothing() async throws {
        // While the window is dragged the system has the mouse: the button never comes up here.
        try await press(500, 20, up: false)
        #expect(window.done == ["drag"])
        #expect(await told().isEmpty)
        // The next press is a press again: the page knows that the button came up.
        try await press(500, 300)
        #expect(await told().contains("click html"))
        #expect(window.done == ["drag"])
    }

    /// The library's strip lies under the open page, which has a button there.
    @Test func whatLiesOnTopOfAStripHasThePress() async throws {
        await heard("document.querySelector('section').hidden = false")
        try await press(140, 30)
        #expect(window.done.isEmpty)
        #expect(await told().contains("click button"))
        // Its own strip beside the button is on top there.
        try await press(250, 30)
        #expect(window.done == ["drag"])
        #expect(await told().isEmpty)
    }

    /// A board says for itself where it is bare; elsewhere in the same row the press is its own.
    @Test func whatDrawsItsOwnGroundIsAsked() async throws {
        await heard("document.querySelector('section').hidden = false")
        try await press(350, 30)
        #expect(window.done.isEmpty)
        #expect(await told().contains("pointerdown ground"))
        try await press(500, 30)
        #expect(window.done == ["drag"])
        #expect(await told().isEmpty)
    }

    @Test func aDoubleClickIsTheWindowsAndNotThePages() async throws {
        try await press(500, 20)
        try await press(500, 20, clicks: 2)
        #expect(window.done.first == "drag" && window.done.count <= 2)
        if TitleBarDoubleClickAction(
            defaultsValue: UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick"))
            != .none
        {
            #expect(window.done == ["drag", "double-click"])
        }
        #expect(await told().isEmpty)
    }

    /// A file dragged out of the window ends with the button up somewhere else. The page hears of
    /// that, as no click on what was dragged, and the next click is one.
    @Test func thePressAfterAFileWasDraggedOutIsAClick() async throws {
        await heard("document.querySelector('section').hidden = false")
        var ended: NSDragOperation?
        web.dragEnded = { ended = $0 }
        try await press(140, 30, up: false)
        web.endedDrag(.copy)
        try await settled()
        #expect(ended == .copy)
        let after = await told()
        #expect(
            after.contains { $0.hasPrefix("mouseup") }
                && after.contains { $0.hasPrefix("pointerup") })
        #expect(!after.contains { $0.hasPrefix("click") })
        try await press(140, 30)
        #expect(
            await told()
                == ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].map {
                    "\($0) button"
                })
    }

    /// Escape ends a drag while the button is still held: the page hears of its end once it is let go.
    @Test func aDragGivenUpWithTheButtonHeldEndsAsItIsLetGo() async throws {
        await heard("document.querySelector('section').hidden = false")
        var held = true
        web.realButtonHeld = { held }
        try await press(140, 30, up: false)
        web.endedDrag([])
        try await settled()
        #expect(await told() == ["pointerdown button", "mousedown button"])
        held = false
        // The shell looks at the button every 20 ms, which a busy Mac makes many more.
        var after: [String] = []
        for _ in 0..<400 where !after.contains(where: { $0.hasPrefix("pointerup") }) {
            try await Task.sleep(for: .milliseconds(25))
            after += await told()
        }
        try await settled()
        after += await told()
        #expect(after.contains { $0.hasPrefix("pointerup") })
        #expect(!after.contains { $0.hasPrefix("click") })
        // And once only: a press that began meanwhile is not ended by it.
        try await press(140, 30)
        #expect(await told().filter { $0.hasPrefix("pointerup") }.count == 1)
    }

    /// The button was let go before the page answered: there is nothing left to follow it.
    @Test func aPressThatIsOverMovesNothing() async throws {
        web.buttonHeld = { false }
        try await press(500, 20)
        #expect(window.done.isEmpty)
    }

    /// The page's header can be reached in full screen, so a press on its empty parts must not
    /// move the window or zoom it out of there.
    @Test func aPressOnTheHeaderDoesNothingToAFullScreenWindow() async throws {
        window.saysFullScreen = true
        try await press(500, 20)
        try await press(500, 20, clicks: 2)
        #expect(window.done.isEmpty)
        window.saysFullScreen = false
        try await press(500, 20)
        #expect(window.done == ["drag"])
    }
}
