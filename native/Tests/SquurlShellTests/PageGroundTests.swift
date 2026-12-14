import AppKit
import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// The window's ground under the page is the page's own (`--sq-ground`): tokens.css is the one
/// source, and this suite fails when the Swift values drift from it.
@Suite struct PageGroundTokenTests {
    /// The hex a scheme block gives `--sq-ground`, following one `var(--…)` reference.
    static func ground(after marker: String) throws -> UInt32 {
        let css = try String(
            contentsOf: URL(filePath: #filePath).deletingLastPathComponent()
                .appending(path: "../../../packages/tokens/src/tokens.css"), encoding: .utf8)
        let block = try #require(css.range(of: marker))
        let rest = css[block.upperBound...]
        let line = try #require(rest.range(of: "--sq-ground:"))
        var text = rest[line.upperBound...].prefix(while: { $0 != ";" })
            .trimmingCharacters(in: .whitespaces)
        if text.hasPrefix("var(") {
            let ref = String(text.dropFirst(4).dropLast())
            let def = try #require(css.range(of: "\(ref):"))
            text = css[def.upperBound...].prefix(while: { $0 != ";" })
                .trimmingCharacters(in: .whitespaces)
        }
        #expect(text.hasPrefix("#") && text.count == 7)
        return try #require(UInt32(text.dropFirst(), radix: 16))
    }

    @Test func theWindowGroundMatchesTheTokensGround() throws {
        #expect(try Self.ground(after: #"[data-scheme="light"] {"#) == PageGround.light)
        #expect(try Self.ground(after: #"[data-scheme="dark"] {"#) == PageGround.dark)
        // The page without a chosen scheme follows the system: the same dark ground.
        #expect(try Self.ground(after: ":root:not([data-scheme]) {") == PageGround.dark)
    }

    /// Resolved under a named appearance, never the running app's.
    @MainActor @Test func theGroundFollowsTheAppearance() throws {
        func resolved(_ name: NSAppearance.Name) throws -> UInt32 {
            var hex: UInt32 = 0
            try #require(NSAppearance(named: name)).performAsCurrentDrawingAppearance {
                let c = PageGround.color.usingColorSpace(.sRGB)!
                hex =
                    UInt32((c.redComponent * 255).rounded()) << 16
                    | UInt32((c.greenComponent * 255).rounded()) << 8
                    | UInt32((c.blueComponent * 255).rounded())
            }
            return hex
        }
        #expect(try resolved(.aqua) == PageGround.light)
        #expect(try resolved(.darkAqua) == PageGround.dark)
    }

    /// Without vibrancy the web view draws no background and the window's is the page's ground.
    @MainActor @Test func theWebViewIsClearOverThePageGround() {
        let controller = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false,
            placementFile: nil)
        #expect(controller.window.backgroundColor == PageGround.color)
        #expect(controller.webView.underPageBackgroundColor == PageGround.color)
        #expect((controller.webView.value(forKey: "drawsBackground") as? Bool) == false)
        #expect(controller.window.contentView === controller.webView)
    }
}
