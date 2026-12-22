import AppKit
import ImageIO
import OSLog
import SquurlCore
import SquurlModels
import UniformTypeIdentifiers
import WebKit

/// Draws boards as pictures (`boards.picture`) with the interface's own board code, in a web view of
/// its own that belongs to no window: nothing shows, nothing takes the focus, and it works while the
/// main window is closed. One board at a time; the web view and its process go when it is drawn.
///
/// The page has no bridge. It is handed the board and can reach the interface's own files and the
/// library's media, nothing else (`apps/mac-ui/src/picture.ts`).
@MainActor
public final class BoardPainter: BoardArtist {
    /// What went wrong, in words for a person or an agent.
    public enum Failure: Error, Equatable {
        case tookTooLong
        /// The page did not load, ended, or could not lay the board out.
        case page(String)
        case nothingToDraw
        case notWritten
    }

    /// The longest one picture may take, from its turn on.
    nonisolated public static let limit: Duration = .seconds(30)
    /// The page's address (`apps/mac-ui/src/main.tsx`).
    nonisolated static let fragment = "board-picture"

    let interfaceRoot: URL
    let startURL: URL
    let resolver: any MediaResolver
    let limit: Duration
    private static let log = Logger(subsystem: "com.squurl.app", category: "board-picture")
    /// The end of the line: each picture waits for the one before it.
    private var last: Task<Void, Never>?

    public init(
        interfaceRoot: URL, startURL: URL = ShellScheme.indexURL, resolver: any MediaResolver,
        limit: Duration = BoardPainter.limit
    ) {
        self.interfaceRoot = interfaceRoot
        self.startURL = startURL
        self.resolver = resolver
        self.limit = limit
    }

    public func draw(_ sheet: BoardSheet, to file: URL) async throws -> DrawnBoard {
        let before = last
        let turn = Task { @MainActor in
            await before?.value
            return try await self.paint(sheet, to: file)
        }
        last = Task { _ = try? await turn.value }
        return try await withTaskCancellationHandler {
            try await turn.value
        } onCancel: {
            turn.cancel()
        }
    }

    private func paint(_ sheet: BoardSheet, to file: URL) async throws -> DrawnBoard {
        try Task.checkCancellation()
        let easel = Easel(
            interfaceRoot: interfaceRoot, startURL: startURL, resolver: resolver)
        defer { easel.close() }
        let clock = Task { [limit] in
            try await Task.sleep(for: limit)
            easel.fail(.tookTooLong)
        }
        defer { clock.cancel() }
        return try await withTaskCancellationHandler {
            try await easel.paint(sheet, to: file)
        } onCancel: {
            Task { @MainActor in easel.fail(.tookTooLong) }
        }
    }
}

/// One board's web view, for as long as it is being drawn.
@MainActor
final class Easel: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    private let startURL: URL
    /// Set once nothing more is to come: whoever waits is told, and so is whoever asks later.
    private var failure: BoardPainter.Failure?
    private var waiting: [UUID: @MainActor (BoardPainter.Failure) -> Void] = [:]
    private var loaded: CheckedContinuation<Void, any Error>?

    init(interfaceRoot: URL, startURL: URL, resolver: any MediaResolver) {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(
            AppSchemeHandler(root: interfaceRoot), forURLScheme: ShellScheme.app)
        config.setURLSchemeHandler(
            MediaSchemeHandler(resolver: resolver), forURLScheme: ShellScheme.media)
        config.websiteDataStore = .nonPersistent()
        // A web view in no window is put to sleep otherwise, and never answers.
        config.preferences.inactiveSchedulingPolicy = .none
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WKWebView(
            frame: NSRect(x: 0, y: 0, width: 800, height: 600), configuration: config)
        // Nothing behind the page: a picture without a background has none.
        webView.setValue(false, forKey: "drawsBackground")
        webView.underPageBackgroundColor = .clear
        self.startURL = startURL
        super.init()
        webView.navigationDelegate = self
    }

    func close() {
        fail(.tookTooLong)
        webView.navigationDelegate = nil
        webView.stopLoading()
        webView.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    /// Ends every wait. The first reason is the one that counts.
    func fail(_ reason: BoardPainter.Failure) {
        if failure == nil { failure = reason }
        let all = waiting
        waiting = [:]
        for tell in all.values { tell(failure ?? reason) }
    }

    func paint(_ sheet: BoardSheet, to file: URL) async throws -> DrawnBoard {
        var address = URLComponents(url: startURL, resolvingAgainstBaseURL: false)
        address?.fragment = BoardPainter.fragment
        guard let url = address?.url else { throw BoardPainter.Failure.page("no address") }
        let _: Bool = try await once { done in
            self.onLoad = { done(.success(true)) }
            self.webView.load(URLRequest(url: url))
        }
        let json = String(decoding: try APICoders.encoder().encode(sheet), as: UTF8.self)
        let answer: String = try await once { done in
            self.webView.callAsyncJavaScript(
                Self.lay, arguments: ["board": json], in: nil, in: .page
            ) { result in
                done(
                    result.map { $0 as? String ?? "null" }.mapError {
                        BoardPainter.Failure.page(Self.reason($0))
                    })
            }
        }
        guard let laid = try JSONDecoder().decode(Laid?.self, from: Data(answer.utf8)) else {
            throw BoardPainter.Failure.nothingToDraw
        }
        webView.setFrameSize(NSSize(width: laid.page.w, height: laid.page.h))
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = false
        config.rect = NSRect(x: 0, y: 0, width: laid.page.w, height: laid.page.h)
        // Counted in points, of which the web view thinks each has as many pixels as on the screen.
        config.snapshotWidth = NSNumber(value: Double(laid.width) / laid.ratio)
        let image: CGImage = try await once { done in
            self.webView.takeSnapshot(with: config) { picture, error in
                if let image = picture?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                    done(.success(image))
                } else {
                    done(.failure(.page(error?.localizedDescription ?? "no picture")))
                }
            }
        }
        let opaque = sheet.background != .none
        guard Self.write(opaque ? Self.withoutAlpha(image) : image, to: file) else {
            throw BoardPainter.Failure.notWritten
        }
        return DrawnBoard(width: image.width, height: image.height, scale: laid.scale)
    }

    /// WebKit says that a page has loaded while its module script is still to run.
    private static let lay = """
        if (document.readyState !== "complete")
          await new Promise((loaded) => addEventListener("load", loaded, { once: true }));
        return await (await window.squurlPicture).lay(board);
        """

    private struct Laid: Decodable {
        struct Page: Decodable {
            var w: Double
            var h: Double
        }
        var page: Page
        /// The page's `devicePixelRatio`.
        var ratio: Double
        var width: Int
        var height: Int
        var scale: Double
        var failed: [String]
    }

    /// What the page threw, which WebKit keeps apart from its own words.
    static func reason(_ error: any Error) -> String {
        let thrown = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
        return thrown ?? error.localizedDescription
    }

    /// The same pixels, said to be opaque: a picture with a ground has nothing to see through.
    static func withoutAlpha(_ image: CGImage) -> CGImage {
        guard let space = image.colorSpace, let data = image.dataProvider else { return image }
        let alpha: CGImageAlphaInfo
        switch image.alphaInfo {
        case .premultipliedFirst, .first: alpha = .noneSkipFirst
        case .premultipliedLast, .last: alpha = .noneSkipLast
        default: return image
        }
        let info = image.bitmapInfo.subtracting(.alphaInfoMask).union(
            CGBitmapInfo(rawValue: alpha.rawValue))
        return CGImage(
            width: image.width, height: image.height, bitsPerComponent: image.bitsPerComponent,
            bitsPerPixel: image.bitsPerPixel, bytesPerRow: image.bytesPerRow, space: space,
            bitmapInfo: info, provider: data, decode: nil, shouldInterpolate: false,
            intent: .defaultIntent) ?? image
    }

    static func write(_ image: CGImage, to file: URL) -> Bool {
        guard
            let out = CGImageDestinationCreateWithURL(
                file as CFURL, UTType.png.identifier as CFString, 1, nil)
        else { return false }
        CGImageDestinationAddImage(out, image, nil)
        return CGImageDestinationFinalize(out)
    }

    /// Waits for `start` to call back, and no longer than until `fail`. A web view whose process has
    /// ended may never call back.
    private func once<T: Sendable>(
        _ start: (@escaping @MainActor (Result<T, BoardPainter.Failure>) -> Void) -> Void
    ) async throws -> T {
        if let failure { throw failure }
        let id = UUID()
        return try await withCheckedThrowingContinuation { continuation in
            var open: CheckedContinuation<T, any Error>? = continuation
            let end: @MainActor (Result<T, BoardPainter.Failure>) -> Void = { result in
                self.waiting[id] = nil
                open?.resume(with: result.mapError { $0 as any Error })
                open = nil
            }
            waiting[id] = { end(.failure($0)) }
            start(end)
        }
    }

    // MARK: Loading

    private var onLoad: (() -> Void)?

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onLoad?()
        onLoad = nil
    }

    func webView(
        _ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error
    ) { fail(.page(error.localizedDescription)) }

    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: any Error
    ) { fail(.page(error.localizedDescription)) }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail(.page("the page ended"))
    }

    /// The page goes nowhere: only its own first load is let through.
    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? false,
            url.scheme == startURL.scheme, url.host() == startURL.host(),
            url.port == startURL.port
        else { return .cancel }
        return .allow
    }
}
