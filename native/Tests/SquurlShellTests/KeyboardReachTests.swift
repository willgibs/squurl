import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// Which controls Tab reaches, given to the web view as AppKit gives it, in a window that is never
/// shown. WebKit goes by the Mac's "Keyboard navigation", which is off on every new Mac: Tab then
/// leaves out links, buttons and boxes that have no `tabindex`. No browser test shows it, as
/// Playwright's WebKit is given Option-Tab, which reaches them all.
@MainActor @Suite(.serialized) struct KeyboardReachTests {
    /// One of each kind, and a button that is out of the order on purpose.
    static let page = """
        <!doctype html><meta charset="utf-8">
        <button id="button">a</button><button id="button-tabindex" tabindex="0">b</button>
        <a id="link" href="#x">c</a><input id="field"><input type="checkbox" id="box">
        <input type="radio" id="radio"><select id="select"><option>1</select>
        <div id="slider" tabindex="0">d</div><button id="parked" tabindex="-1">e</button>
        <button id="last">f</button>
        """
    static let all = [
        "button", "button-tabindex", "link", "field", "box", "radio", "select", "slider", "last",
    ]

    /// What has the focus after each of `presses` of Tab, from the top of the page.
    static func stops(
        _ configuration: WKWebViewConfiguration, presses: Int, back: Bool = false,
        control: Bool = false
    ) async throws -> [String] {
        configuration.preferences.inactiveSchedulingPolicy = .none
        let size = NSRect(x: 0, y: 0, width: 800, height: 600)
        let window = NSWindow(
            contentRect: size, styleMask: [.titled], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        let web = ShellWebView(frame: size, configuration: configuration)
        window.contentView = web
        web.loadHTMLString(page, baseURL: nil)
        func ask(_ script: String) async -> Any? {
            try? await web.callAsyncJavaScript(script, contentWorld: .page)
        }
        for _ in 0..<400
        where await ask("return document.readyState + !!window.last") as? String != "completetrue" {
            try await Task.sleep(for: .milliseconds(25))
        }
        // As the interface does: Control Tab goes to the last control, with Shift to the slider.
        _ = await ask(
            """
            addEventListener("keydown", (e) => {
              if (e.key !== "Tab" || !e.ctrlKey) return;
              e.preventDefault();
              document.getElementById(e.shiftKey ? "slider" : "last").focus();
            }, { capture: true });
            """)
        window.makeFirstResponder(web)
        var modifiers: NSEvent.ModifierFlags = back ? [.shift] : []
        if control { modifiers.insert(.control) }
        let key = back ? "\u{19}" : "\t"
        var stops: [String] = []
        for _ in 0..<presses {
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                window.sendEvent(
                    try #require(
                        NSEvent.keyEvent(
                            with: type, location: .zero, modifierFlags: modifiers,
                            timestamp: ProcessInfo.processInfo.systemUptime,
                            windowNumber: window.windowNumber, context: nil, characters: key,
                            charactersIgnoringModifiers: key, isARepeat: false, keyCode: 48)))
            }
            let now = await ask(
                """
                const was = window.was ?? document.body, end = performance.now() + 2000;
                while (document.activeElement === was && performance.now() < end)
                  await new Promise((r) => setTimeout(r, 5));
                window.was = document.activeElement;
                return window.was.id || window.was.localName;
                """)
            stops.append(now as? String ?? "no answer")
        }
        return stops
    }

    /// The configuration of the window and of the panel over other apps, which is one.
    static func shells() -> WKWebViewConfiguration {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.ephemeralDataStore = true
        let host = ShellHost(configuration: configuration)
        return host.makeWebConfiguration(for: host.bridge, media: NoMediaResolver())
    }

    @Test func tabReachesEveryControl() async throws {
        #expect(try await Self.stops(Self.shells(), presses: Self.all.count) == Self.all)
    }

    @Test func shiftTabReachesThemInTheOtherOrder() async throws {
        let back = try await Self.stops(Self.shells(), presses: Self.all.count, back: true)
        #expect(back == Self.all.reversed())
    }

    /// The way out of a board, which keeps Tab: AppKit must leave it to the page.
    @Test(arguments: [(false, "last"), (true, "slider")])
    func controlTabIsThePages(back: Bool, to: String) async throws {
        let stops = try await Self.stops(Self.shells(), presses: 1, back: back, control: true)
        #expect(stops == [to])
    }

    /// What the first two are held against: without the shell's word for it, WebKit leaves them out.
    @Test(.enabled(if: !NSApplication.shared.isFullKeyboardAccessEnabled))
    func withoutItWebKitLeavesButtonsAndLinksOut() async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let stops = try await Self.stops(configuration, presses: 4)
        #expect(stops == ["button-tabindex", "field", "select", "slider"])
    }
}
