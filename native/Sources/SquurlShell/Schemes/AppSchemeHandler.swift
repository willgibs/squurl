import Foundation
import WebKit

/// Serves the bundled interface (`Contents/Resources/ui/`) as `squurl-app://app/`.
///
/// The page origin is `squurl-app://app`, a secure context where ES modules, `fetch` and workers
/// load normally, so the app needs no private file-access preferences. Paths that try to leave
/// the root get 404. Every response carries the Content-Security-Policy.
@MainActor
public final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    public let root: URL
    public var contentSecurityPolicy: String
    private let registry = SchemeTaskRegistry()
    /// Only in the smoke run.
    var times: FirstScreenTimes?

    public init(root: URL, contentSecurityPolicy: String = ContentSecurityPolicy.bundledInterface) {
        self.root = root
        self.contentSecurityPolicy = contentSecurityPolicy
    }

    private var errorHeaders: [String: String] {
        ["Content-Security-Policy": contentSecurityPolicy, "X-Content-Type-Options": "nosniff"]
    }

    public func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let token = registry.begin(task)
        guard let url = task.request.url, let file = AppPath.resolve(url, root: root) else {
            registry.complete(token, status: 404, headers: errorHeaders)
            return
        }
        let index = AppPath.resolve(ShellScheme.indexURL, root: root)
        let clientRoute = AppPath.isClientRoute(url)
        let served = times?.file(file.lastPathComponent)
        Task {
            defer { served?() }
            var target = file
            if await SchemeFileIO.info(file) == nil {
                guard clientRoute, let index, await SchemeFileIO.info(index) != nil else {
                    registry.complete(token, status: 404, headers: errorHeaders)
                    return
                }
                target = index
            }
            do {
                let size = await SchemeFileIO.info(target)?.size ?? 0
                let data = try await SchemeFileIO.read(target, offset: 0, count: size)
                guard registry.isLive(token) else { return }
                let headers = Self.headers(
                    for: target, length: data.count, policy: contentSecurityPolicy)
                registry.respond(token, status: 200, headers: headers)
                registry.send(token, data)
                registry.finish(token)
            } catch {
                registry.complete(token, status: 500)
            }
        }
    }

    /// Headers for a 200 response serving `file`.
    nonisolated static func headers(for file: URL, length: Int, policy: String) -> [String: String]
    {
        [
            "Content-Type": MIMEType.forFile(file),
            "Content-Length": "\(length)",
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
            // On every response, not only HTML: an SVG or XHTML document is a document too, and
            // subresource loads ignore the header.
            "Content-Security-Policy": policy,
        ]
    }

    public func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        registry.stop(task)
    }
}

/// Content-Security-Policy for the bundled interface.
public enum ContentSecurityPolicy {
    /// Scripts come only from the bundle. Styles allow inline because React, Motion and Base UI
    /// set inline styles. Images, video and fetches may also use `squurl-media:`. Nothing is
    /// loaded from the network. Workers come only from the bundle (the build has none yet; a
    /// `blob:` worker would be eval by another name). The dev server (`SQUURL_UI_DEV=1`) is
    /// served by Vite and does not get this header.
    public static let bundledInterface = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' \(ShellScheme.media): data: blob:",
        "media-src 'self' \(ShellScheme.media): blob:",
        "font-src 'self' data:",
        "connect-src 'self' \(ShellScheme.media):",
        "worker-src 'self'",
        "object-src 'none'",
        "frame-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    ].joined(separator: "; ")
}
