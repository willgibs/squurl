import AppKit
import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// Counts how often the shell asks for a file.
final class CountingResolver: MediaResolver, @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    let file: URL

    init(file: URL) { self.file = file }

    var count: Int { lock.withLock { calls } }

    func resolve(_ ref: MediaRef) async -> URL? {
        lock.withLock { calls += 1 }
        return file
    }
}

@MainActor @Suite struct NativeCommandLimitTests {
    func refs(_ n: Int) -> String {
        let items = (0..<n).map { #"{"id":"i\#($0)","variant":"original"}"# }
        return items.joined(separator: ",")
    }

    /// A page must not make the shell resolve an unbounded list of items.
    @Test func shareRefusesTooManyItemsBeforeResolving() async throws {
        let dir = try TempDir()
        try dir.write("f.bin", Data([1]))
        let resolver = CountingResolver(file: dir.url.appending(path: "f.bin"))
        let native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: resolver, effects: FakeHostEffects())
        let payload = #"{"x":0,"y":0,"items":[\#(refs(NativeCommands.maxItems + 1))]}"#
        await #expect(throws: BridgeError.badRequest("at most \(NativeCommands.maxItems) items")) {
            _ = try await native.share(payload)
        }
        #expect(resolver.count == 0)
    }
}

extension NativeCommandLimitTests {
    /// A reload must not leave the previous page's files in the Quick Look panel.
    @Test func reloadClearsQuickLookItems() {
        let webView = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let native = NativeCommands(
            webView: webView, resolver: NoMediaResolver(), effects: FakeHostEffects())
        webView.quickLookURLs = [URL(filePath: "/tmp/a.jpg"), URL(filePath: "/tmp/b.jpg")]
        webView.quickLookIndex = 1
        native.pageDidReload()
        #expect(webView.quickLookURLs.isEmpty)
        #expect(webView.quickLookIndex == 0)
    }
}
