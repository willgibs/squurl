import AppKit
import Foundation
import SquurlModels

/// The icons of the agent apps and browsers Settings knows, as this Mac has them:
/// `squurl-media://icon/<the contract's word for it>`. For the main window alone. Asked for by that word
/// and nothing else, so no page can name a path or look for other apps; an app that is not here has none,
/// and the window shows its letter.
@MainActor
struct AppIcons {
    static let host = "icon"
    /// A side, in pixels: the largest place one has is 44 points.
    static let side = 128

    static let bundles: [String: String] = {
        let agents: [API.AgentAppSetup: String] = [
            .claudeDesktop: "com.anthropic.claudefordesktop",
            .cursor: "com.todesktop.230313mzl4w4u92",
            .vscode: "com.microsoft.VSCode",
        ]
        let browsers: [API.BrowserId: String] = [
            .chrome: "com.google.Chrome",
            .chromeBeta: "com.google.Chrome.beta",
            .chromeCanary: "com.google.Chrome.canary",
            .chromium: "org.chromium.Chromium",
            .edge: "com.microsoft.edgemac",
            .brave: "com.brave.Browser",
            .arc: "company.thebrowser.Browser",
        ]
        var all: [String: String] = [:]
        for (app, id) in agents { all[app.rawValue] = id }
        for (browser, id) in browsers { all[browser.rawValue] = id }
        return all
    }()

    /// Where the app with a bundle id is; nil when it is not on this Mac.
    var place: (String) -> URL? = {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0)
    }

    /// The word an address asks for; nil when it asks for no icon.
    static func word(_ url: URL) -> String? {
        guard url.scheme == ShellScheme.media, url.host() == host else { return nil }
        return String(url.path(percentEncoded: true).dropFirst())
    }

    /// The icon as a PNG; nil for a word that is none of these, or an app that is not here.
    func png(_ word: String) -> Data? {
        guard let bundle = Self.bundles[word], let app = place(bundle) else { return nil }
        let icon = NSWorkspace.shared.icon(forFile: app.path(percentEncoded: false))
        guard
            let picture = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: Self.side, pixelsHigh: Self.side,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
            let context = NSGraphicsContext(bitmapImageRep: picture)
        else { return nil }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        icon.draw(in: NSRect(x: 0, y: 0, width: Self.side, height: Self.side))
        context.flushGraphics()
        return picture.representation(using: .png, properties: [:])
    }
}
