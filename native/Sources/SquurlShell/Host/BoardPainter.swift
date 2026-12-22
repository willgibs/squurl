import AppKit
import ImageIO
import OSLog
import SquurlCore
import SquurlModels
import UniformTypeIdentifiers
import WebKit

/// Draws boards as pictures (`boards.picture`) with the interface's own board code, in a web view of
/// its own that belongs to no window: nothing shows, nothing takes the focus, and it works while the
/// main window is closed and while the displays sleep. One board at a time, a person's before a
/// program's; the web view goes when its board is drawn.
///
/// The page has no bridge. It is handed the board and can reach the interface's own files and the
/// library's media, nothing else (`apps/mac-ui/src/picture.ts`).
@MainActor
public final class BoardPainter: BoardArtist {
    /// The longest one picture may take, from its turn on.
    nonisolated public static let limit: Duration = .seconds(30)
    /// How many of a program's may wait for their turn. With the limit it bounds how long the last
    /// one waits, below the time after which its program stops listening (`SocketCoreLink`).
    nonisolated static let mostWaiting = 2
    /// The page's address (`apps/mac-ui/src/main.tsx`).
    nonisolated static let fragment = "board-picture"

    private let interfaceRoot: URL
    private let startURL: URL
    private let resolver: any MediaResolver
    private let limit: Duration
    /// Compresses the picture into its file, which takes seconds for a large one: never on the
    /// app's own thread. A slow one in a test.
    var write: @Sendable (CGImage, URL) -> Bool = Easel.write
    private var drawing = false
    private var waiting: [Waiting] = []

    private struct Waiting {
        var id: UUID
        var person: Bool
        var turn: CheckedContinuation<Void, any Error>
    }

    public init(
        interfaceRoot: URL, startURL: URL = ShellScheme.indexURL, resolver: any MediaResolver,
        limit: Duration = BoardPainter.limit
    ) {
        self.interfaceRoot = interfaceRoot
        self.startURL = startURL
        self.resolver = resolver
        self.limit = limit
    }

    public func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
        try await takeTurn(person: person)
        // Without a window the app may be put to nap, and this with it. The Mac may still sleep.
        let activity = ProcessInfo.processInfo.beginActivity(
            options: .userInitiatedAllowingIdleSystemSleep, reason: "Drawing a board")
        defer { ProcessInfo.processInfo.endActivity(activity) }
        let easel = Easel(interfaceRoot: interfaceRoot, startURL: startURL, resolver: resolver)
        easel.write = write
        defer {
            easel.close()
            leave(easel, file)
        }
        let clock = Task { [limit] in
            try await Task.sleep(for: limit)
            easel.fail(.tookTooLong)
        }
        defer { clock.cancel() }
        return try await withTaskCancellationHandler {
            try await easel.paint(sheet, to: file)
        } onCancel: {
            Task { @MainActor in easel.fail(.failed("nobody waits for it any more")) }
        }
    }

    // MARK: Turns

    private func takeTurn(person: Bool) async throws {
        guard drawing else {
            drawing = true
            return
        }
        guard person || waiting.count(where: { !$0.person }) < Self.mostWaiting else {
            throw BoardArtistError.busy
        }
        let id = UUID()
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { turn in
                let place =
                    person
                    ? waiting.firstIndex { !$0.person } ?? waiting.endIndex : waiting.endIndex
                waiting.insert(Waiting(id: id, person: person, turn: turn), at: place)
            }
        } onCancel: {
            Task { @MainActor in self.leaveLine(id) }
        }
    }

    private func leaveLine(_ id: UUID) {
        guard let place = waiting.firstIndex(where: { $0.id == id }) else { return }
        waiting.remove(at: place).turn.resume(throwing: CancellationError())
    }

    /// Its turn is over once nothing of it runs any more: a picture given up while it was compressed
    /// cannot be stopped there, and its file goes when it is done.
    private func leave(_ easel: Easel, _ file: URL) {
        guard let writing = easel.writing else { return passTurn() }
        Task {
            _ = await writing.value
            try? FileManager.default.removeItem(at: file)
            passTurn()
        }
    }

    /// The next one's turn; `drawing` stays true from one to the next.
    private func passTurn() {
        if waiting.isEmpty { drawing = false } else { waiting.removeFirst().turn.resume() }
    }
}

/// One board's web view, for as long as it is being drawn.
@MainActor
final class Easel: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    var write: @Sendable (CGImage, URL) -> Bool = Easel.write
    /// The picture on its way into its file; nil before and after.
    private(set) var writing: Task<Bool, Never>?
    private let startURL: URL
    /// Set once nothing more is to come: whoever waits is told, and so is whoever asks later.
    private var failure: BoardArtistError?
    private var waiting: [UUID: @MainActor (BoardArtistError) -> Void] = [:]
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
        fail(.failed("it is over"))
        webView.navigationDelegate = nil
        webView.stopLoading()
        webView.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    /// Ends every wait. The first reason is the one that counts.
    func fail(_ reason: BoardArtistError) {
        if failure == nil { failure = reason }
        let all = waiting
        waiting = [:]
        for tell in all.values { tell(failure ?? reason) }
    }

    func paint(_ sheet: BoardSheet, to file: URL) async throws -> DrawnBoard {
        var address = URLComponents(url: startURL, resolvingAgainstBaseURL: false)
        address?.fragment = BoardPainter.fragment
        guard let url = address?.url else { throw BoardArtistError.failed("no address") }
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
                        BoardArtistError.failed(Self.reason($0))
                    })
            }
        }
        guard let laid = try JSONDecoder().decode(Laid?.self, from: Data(answer.utf8)) else {
            throw BoardArtistError.failed("there was nothing to draw")
        }
        webView.setFrameSize(NSSize(width: laid.page.w, height: laid.page.h))
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = false
        config.rect = NSRect(x: 0, y: 0, width: laid.page.w, height: laid.page.h)
        // Counted in points, of which the web view thinks each has as many pixels as on the screen.
        config.snapshotWidth = NSNumber(value: laid.page.w * laid.density / laid.ratio)
        let image: CGImage = try await once { done in
            self.webView.takeSnapshot(with: config) { picture, error in
                if let image = picture?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                    done(.success(image))
                } else {
                    done(.failure(.failed(error?.localizedDescription ?? "no picture")))
                }
            }
        }
        guard image.width >= laid.width, image.height >= laid.height else {
            throw BoardArtistError.failed("drawn at \(image.width) by \(image.height)")
        }
        // The page is a little larger than the picture, so that its last pixels are whole ones.
        let box = CGRect(x: 0, y: 0, width: laid.width, height: laid.height)
        let opaque = sheet.background != .none
        let written: Bool = try await once { done in
            let task = Task.detached(priority: .userInitiated) { [write] in
                guard let cut = image.cropping(to: box) else { return false }
                return write(opaque ? Self.withoutAlpha(cut) : cut, file)
            }
            self.writing = task
            Task { done(.success(await task.value)) }
        }
        writing = nil
        guard written else { throw BoardArtistError.failed("the file could not be written") }
        return DrawnBoard(width: laid.width, height: laid.height, scale: laid.scale)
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
        var density: Double
        var width: Int
        var height: Int
        var scale: Double
    }

    /// What the page threw, which WebKit keeps apart from its own words.
    static func reason(_ error: any Error) -> String {
        let thrown = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
        return thrown ?? error.localizedDescription
    }

    /// The same pixels, said to be opaque: a picture with a ground has nothing to see through.
    nonisolated static func withoutAlpha(_ image: CGImage) -> CGImage {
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

    nonisolated static func write(_ image: CGImage, to file: URL) -> Bool {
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
        _ start: (@escaping @MainActor (Result<T, BoardArtistError>) -> Void) -> Void
    ) async throws -> T {
        if let failure { throw failure }
        let id = UUID()
        return try await withCheckedThrowingContinuation { continuation in
            var open: CheckedContinuation<T, any Error>? = continuation
            let end: @MainActor (Result<T, BoardArtistError>) -> Void = { result in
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
    ) { fail(.failed(error.localizedDescription)) }

    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: any Error
    ) { fail(.failed(error.localizedDescription)) }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail(.failed("the page ended"))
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
