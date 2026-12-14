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
        // Only this block: a block without its own ground never reads the next block's.
        let rest = css[block.upperBound...].prefix(while: { $0 != "}" })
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

    /// A color resolved under a named appearance, never the running app's.
    @MainActor static func resolved(_ color: NSColor, _ name: NSAppearance.Name) throws -> UInt32 {
        var hex: UInt32 = 0
        try #require(NSAppearance(named: name)).performAsCurrentDrawingAppearance {
            let c = color.usingColorSpace(.sRGB)!
            hex =
                UInt32((c.redComponent * 255).rounded()) << 16
                | UInt32((c.greenComponent * 255).rounded()) << 8
                | UInt32((c.blueComponent * 255).rounded())
        }
        return hex
    }

    @MainActor @Test func theGroundFollowsTheAppearance() throws {
        #expect(try Self.resolved(PageGround.color, .aqua) == PageGround.light)
        #expect(try Self.resolved(PageGround.color, .darkAqua) == PageGround.dark)
    }

    /// Without vibrancy the web view draws no background and the window's is the page's ground.
    @MainActor @Test func theWebViewIsClearOverThePageGround() throws {
        let controller = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false,
            placementFile: nil)
        #expect(controller.window.backgroundColor == PageGround.color)
        // WebKit resolves the under-page color once: it is set again at each change of the
        // window's appearance (the window's, never the running app's).
        for (name, hex) in [
            (NSAppearance.Name.darkAqua, PageGround.dark), (.aqua, PageGround.light),
        ] {
            controller.window.appearance = NSAppearance(named: name)
            let under = try #require(controller.webView.underPageBackgroundColor)
            #expect(try Self.resolved(under, .aqua) == hex)
        }
        #expect((controller.webView.value(forKey: "drawsBackground") as? Bool) == false)
        #expect(controller.window.contentView === controller.webView)
    }
}
