import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// What the page hears of the Mac's display settings: WebKit answers for contrast and motion, the
/// web view for transparency.
@MainActor struct ReducedTransparencyTests {
    static func webView() -> ShellWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.inactiveSchedulingPolicy = .none
        return ShellWebView(
            frame: NSRect(x: 0, y: 0, width: 200, height: 200), configuration: configuration)
    }

    static func ask(_ script: String, of web: WKWebView) async -> Bool? {
        try? await web.callAsyncJavaScript(script, contentWorld: .page) as? Bool
    }

    static func until(_ script: String, _ web: WKWebView) async throws -> Bool {
        for _ in 0..<400 {
            if await ask(script, of: web) == true { return true }
            try await Task.sleep(for: .milliseconds(25))
        }
        return false
    }

    static let solid = "return document.documentElement.hasAttribute('data-solid-glass')"

    @Test func thePageThatShowsIsToldAndTheNextOneToo() async throws {
        let web = Self.webView()
        var reduces = false
        web.reducesTransparency = { reduces }
        web.followReducedTransparency()
        web.loadHTMLString("<p id=first>", baseURL: nil)
        #expect(try await Self.until("return !!document.getElementById('first')", web))
        #expect(await Self.ask(Self.solid, of: web) == false)

        func change(to on: Bool) {
            reduces = on
            NSWorkspace.shared.notificationCenter.post(
                name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,
                object: NSWorkspace.shared)
        }
        change(to: true)
        #expect(try await Self.until(Self.solid, web))
        web.loadHTMLString("<p id=second>", baseURL: nil)
        #expect(try await Self.until("return !!document.getElementById('second')", web))
        #expect(await Self.ask(Self.solid, of: web) == true)

        change(to: false)
        #expect(try await Self.until(Self.solid.replacing("return ", with: "return !"), web))
    }

    /// The interface goes by these two media features alone, so the web view has to know them.
    @Test(arguments: ["prefers-contrast", "prefers-reduced-motion"])
    func webKitAnswersFor(feature: String) async throws {
        let web = Self.webView()
        web.loadHTMLString("<p id=first>", baseURL: nil)
        #expect(try await Self.until("return !!document.getElementById('first')", web))
        // Of a feature that a browser does not know, neither it nor its opposite is true.
        let knows = "return ['', 'not '].some((n) => matchMedia(n + '(\(feature))').matches)"
        #expect(await Self.ask(knows, of: web) == true)
    }
}
