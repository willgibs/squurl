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
    /// The longest one picture may take, from its turn on: a program stops listening at some time,
    /// and a person sees that it is being made and can close the panel.
    nonisolated public static let limit: Duration = .seconds(30)
    nonisolated public static let personLimit: Duration = .seconds(120)
    /// How many of a program's may wait for their turn. With the limit it bounds how long the last
    /// one waits, below the time after which its program stops listening (`SocketCoreLink`).
    nonisolated static let mostWaiting = 2
    /// The page's address (`apps/mac-ui/src/main.tsx`).
    nonisolated static let fragment = "board-picture"

    private let interfaceRoot: URL
    private let startURL: URL
    private let resolver: any MediaResolver
    private let limit: Duration?
    /// Compresses the picture into its file, which takes seconds for a large one: never on the
    /// app's own thread. A slow one in a test.
    var write: @Sendable (CGImage, URL) -> Bool = Easel.write
    private var drawing = false
    /// The board that is being drawn, or that is given up and not at rest yet.
    private(set) var easel: Easel?
    private var waiting: [Waiting] = []

    private struct Waiting {
        var id: UUID
        var person: Bool
        var turn: CheckedContinuation<Void, any Error>
    }

    public init(
        interfaceRoot: URL, startURL: URL = ShellScheme.indexURL, resolver: any MediaResolver,
        limit: Duration? = nil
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
        self.easel = easel
        defer { leave(easel, file) }
        let most = limit ?? (person ? Self.personLimit : Self.limit)
        let clock = Task {
            try await Task.sleep(for: most)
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

    /// Its turn is over once nothing of it runs any more. A picture that is given up cannot be
    /// stopped while a part of it is painted or while it is compressed: its web view is kept that
    /// long, since WebKit ends the app when a page's process ends that has a snapshot to answer and
    /// no view, and its file goes after that.
    private func leave(_ easel: Easel, _ file: URL) {
        guard easel.isBusy else {
            easel.close()
            self.easel = nil
            return passTurn()
        }
        Task {
            await easel.rest()
            easel.close()
            self.easel = nil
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
    private var writing: Task<Bool, Never>?
    /// WebKit has yet to answer for a snapshot.
    private var snapping = false
    private var atRest: [CheckedContinuation<Void, Never>] = []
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
        let bands = Self.bands(of: laid, things: sheet.nodes.count)
        let paper = Paper(width: laid.width, height: laid.height)
        for band in bands {
            let image = try await snapshot(band, of: laid)
            guard image.width >= laid.width,
                await paper.lay(image, from: Int(band.lowerBound * laid.density))
            else { throw BoardArtistError.failed("drawn at \(image.width) by \(image.height)") }
        }
        let opaque = sheet.background != .none
        let written: Bool = try await once { done in
            let task = Task.detached(priority: .userInitiated) { [write] in
                guard let whole = await paper.picture() else { return false }
                return write(opaque ? Self.withoutAlpha(whole) : whole, file)
            }
            self.writing = task
            Task { done(.success(await task.value)) }
        }
        writing = nil
        guard written else { throw BoardArtistError.failed("the file could not be written") }
        return DrawnBoard(width: laid.width, height: laid.height, scale: laid.scale)
    }

    /// The parts of the page that are painted one after the other, in its own px. A snapshot cannot be
    /// stopped, and thousands of words take WebKit ten seconds in one: in parts, a picture that is
    /// given up ends soon. Only where a part ends on a whole pixel.
    private static func bands(of laid: Laid, things: Int) -> [Range<Double>] {
        let most = laid.density.rounded() == laid.density ? min(16, things / 300 + 1) : 1
        let high = max(64, (laid.page.h / Double(most)).rounded(.up))
        return stride(from: 0, to: laid.page.h, by: high).map {
            $0..<min($0 + high, laid.page.h)
        }
    }

    private func snapshot(_ band: Range<Double>, of laid: Laid) async throws -> CGImage {
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = false
        config.rect = NSRect(
            x: 0, y: band.lowerBound, width: laid.page.w,
            height: band.upperBound - band.lowerBound)
        // Counted in points, of which the web view thinks each has as many pixels as on the screen.
        config.snapshotWidth = NSNumber(value: laid.page.w * laid.density / laid.ratio)
        return try await once { done in
            self.snapping = true
            self.webView.takeSnapshot(with: config) { picture, error in
                self.snapping = false
                self.tellRest()
                if let image = picture?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                    done(.success(image))
                } else {
                    done(.failure(.failed(error?.localizedDescription ?? "no picture")))
                }
            }
        }
    }

    // MARK: Coming to rest

    /// Something of this picture still runs that cannot be stopped.
    var isBusy: Bool { snapping || writing != nil }

    /// Waits until nothing does; for a page that never answers, no longer than `restLimit`.
    func rest() async {
        _ = await writing?.value
        guard snapping else { return }
        let clock = Task {
            try await Task.sleep(for: Self.restLimit)
            tellRest()
        }
        await withCheckedContinuation { atRest.append($0) }
        clock.cancel()
    }
    private static let restLimit: Duration = .seconds(120)

    private func tellRest() {
        for waiting in atRest { waiting.resume() }
        atRest = []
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
        if CGImageDestinationFinalize(out) { return true }
        // It writes into a hidden file beside this one, and leaves it there when the disk is full.
        let folder = file.deletingLastPathComponent()
        let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path)
        for name in names ?? [] where name.contains(file.lastPathComponent) {
            try? FileManager.default.removeItem(at: folder.appending(path: name))
        }
        return false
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

/// The picture as its parts come in, off the app's own thread.
private actor Paper {
    private let width: Int
    private let height: Int
    private var context: CGContext?

    init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }

    /// Lays a part of the page where it belongs, from the `top`th row of pixels on. The page is a
    /// little larger than the picture, so that its last pixels are whole ones: what is over is cut.
    func lay(_ part: CGImage, from top: Int) -> Bool {
        if context == nil {
            context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: part.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue
                    | CGBitmapInfo.byteOrder32Little.rawValue)
            context?.interpolationQuality = .none
            context?.setBlendMode(.copy)
        }
        guard let context else { return false }
        context.draw(
            part,
            in: CGRect(
                x: 0, y: height - top - part.height, width: part.width, height: part.height))
        return true
    }

    func picture() -> CGImage? {
        defer { context = nil }
        return context?.makeImage()
    }
}
