import AppKit
import ImageIO
import OSLog
import SquurlCore
import SquurlIngest
import SquurlModels
import UniformTypeIdentifiers
import WebKit

/// Draws boards as pictures (`boards.picture`), as PDFs (`boards.pdf`, Easel+Pages.swift) and as movies
/// (`boards.movie`, Movie/) with the interface's own board code, in a web view of its own that belongs
/// to no window: nothing shows, nothing takes the focus, and it works while the main window is closed
/// and while the displays sleep. One board at a time, a person's before a program's; the web view goes
/// when its board is drawn. One that was given up may finish beside the next, so there are never more
/// than two.
///
/// The page has no bridge. It is handed the board and can reach the interface's own files and the
/// media of the items on that board, nothing else (`apps/mac-ui/src/picture.ts`).
@MainActor
public final class BoardPainter: BoardArtist {
    /// The longest one picture may take, from its turn on: a program stops listening at some time,
    /// and a person sees that it is being made and can close the panel.
    nonisolated public static let limit: Duration = .seconds(30)
    nonisolated public static let personLimit: Duration = .seconds(120)
    /// The longest one page of a PDF may take. The whole of it has no limit but its pages: the person
    /// sees how far it is and can stop it.
    nonisolated static let pageLimit: Duration = .seconds(60)
    /// How many of a program's may wait for their turn. More would mostly wait in vain: a program
    /// stops listening after two minutes (`SocketCoreLink`), and its board is given up then.
    nonisolated static let mostWaiting = 2
    /// The page's address (`apps/mac-ui/src/main.tsx`).
    nonisolated static let fragment = "board-picture"

    private let interfaceRoot: URL
    private let startURL: URL
    private let resolver: any MediaResolver
    var limit: Duration?
    /// Compresses the picture into its file, which takes seconds for a large one: never on the
    /// app's own thread. A slow one in a test.
    var write: @Sendable (CGImage, URL) -> Bool = Easel.write
    /// Gets each board's web view before its page loads. A test puts it on a screen of another kind.
    var prepare: (WKWebView) -> Void = { _ in }
    private var drawing = false
    /// The board that is being drawn.
    private(set) var easel: Easel?
    /// Boards that were given up and still finish: one may, beside the board being drawn. While there
    /// are two no other begins.
    private(set) var leaving: [Easel] = []
    nonisolated static let mostLeaving = 1
    /// How long a board waits for one of two that are leaving; then it is refused, and so is every
    /// other until one of them is done.
    var patience: Duration = .seconds(60)
    private var stuck = false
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
        let most = limit ?? (person ? Self.personLimit : Self.limit)
        return try await atEasel(sheet, file, person: person, most: most) {
            try await $0.paint(sheet, to: file)
        }
    }

    public func drawPages(
        _ sheet: BoardSheet, title: String, to file: URL,
        drawn: @escaping @Sendable (PagesDrawn) -> Void
    ) async throws -> DrawnPages {
        try await atEasel(sheet, file, person: true, most: limit ?? Self.pageLimit) {
            try await $0.printPages(sheet, title: title, to: file, drawn: drawn)
        }
    }

    public func drawMovie(
        _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
    ) async throws -> DrawnMovie {
        let media = BoardMedia(sheet, in: resolver)
        var files: [String: URL] = [:]
        for id in (sheet.loops ?? [:]).keys {
            files[id] = await media.resolve(MediaRef(id: id, variant: "original"))
        }
        return try await atEasel(sheet, file, person: true, most: limit ?? Self.pageLimit) {
            [files] in
            try await $0.film(sheet, playing: files, to: file, drawn: drawn)
        }
    }

    /// Does `work` once it is its turn, and gives it up when it shows no sign of going on for `most`.
    private func atEasel<Drawn: Sendable>(
        _ sheet: BoardSheet, _ file: URL, person: Bool, most: Duration,
        _ work: @MainActor (Easel) async throws -> Drawn
    ) async throws -> Drawn {
        try await takeTurn(person: person)
        // Without a window the app may be put to nap, and this with it. The Mac may still sleep.
        let activity = ProcessInfo.processInfo.beginActivity(
            options: .userInitiatedAllowingIdleSystemSleep, reason: "Drawing a board")
        defer { ProcessInfo.processInfo.endActivity(activity) }
        let easel = Easel(
            interfaceRoot: interfaceRoot, startURL: startURL,
            resolver: BoardMedia(sheet, in: resolver))
        easel.write = write
        prepare(easel.webView)
        self.easel = easel
        var isDrawn = false
        defer { leave(easel, isDrawn ? nil : file) }
        let clock = Task {
            while ContinuousClock.now < easel.wentOn + most {
                try await Task.sleep(until: easel.wentOn + most, clock: .continuous)
            }
            easel.fail(.tookTooLong)
        }
        defer { clock.cancel() }
        let drawn = try await withTaskCancellationHandler {
            try await work(easel)
        } onCancel: {
            Task { @MainActor in easel.fail(.failed("nobody waits for it any more")) }
        }
        isDrawn = true
        return drawn
    }

    // MARK: Turns

    private func takeTurn(person: Bool) async throws {
        if stuck { throw BoardArtistError.busy }
        guard drawing || leaving.count > Self.mostLeaving else {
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

    /// The board's turn is over: it is drawn, or given up. WebKit has no public call that ends a page
    /// at its work, and a web view that is let go of while WebKit owes it an answer takes the app down
    /// when its process ends. So one that was given up is kept until all is answered, however long
    /// that takes, and the next board begins beside it. The end of its process is an answer too. A
    /// file that is still being compressed cannot be stopped either, and goes after. `file` is nil for
    /// a board that was drawn: any other leaves none.
    private func leave(_ easel: Easel, _ file: URL?) {
        self.easel = nil
        drawing = false
        if easel.isBusy {
            leaving.append(easel)
            if leaving.count > Self.mostLeaving { losePatience(with: leaving) }
            Task {
                await easel.rest()
                easel.close()
                if let file { try? FileManager.default.removeItem(at: file) }
                leaving.removeAll { $0 === easel }
                stuck = false
                next()
            }
        } else {
            easel.close()
            if let file { try? FileManager.default.removeItem(at: file) }
        }
        next()
    }

    private func losePatience(with these: [Easel]) {
        Task { [patience] in
            try await Task.sleep(for: patience)
            guard leaving.elementsEqual(these, by: ===) else { return }
            stuck = true
            let line = waiting
            waiting = []
            for each in line { each.turn.resume(throwing: BoardArtistError.busy) }
        }
    }

    private func next() {
        guard !drawing, leaving.count <= Self.mostLeaving, !waiting.isEmpty else { return }
        drawing = true
        waiting.removeFirst().turn.resume()
    }
}

/// The library's media as the page of one board has it: the files of the items on that board. Any
/// other item is answered as one without a file is, so the page cannot even learn that it is there.
struct BoardMedia: MediaResolver {
    private let items: Set<String>
    private let library: any MediaResolver

    init(_ sheet: BoardSheet, in library: any MediaResolver) {
        items = Set(sheet.nodes.compactMap { $0.item?.itemId?.rawValue })
        self.library = library
    }

    func resolve(_ ref: MediaRef) async -> URL? {
        items.contains(ref.id) ? await library.resolve(ref) : nil
    }
    func libraryFolder() async -> URL? { await library.libraryFolder() }

    /// `page.most<px>`: the original no larger than that on its longer side. A web view would unpack
    /// the whole of it first, and keep that: a photograph of 24 million pixels takes 96 MB.
    func page(_ ref: MediaRef) async -> PagePicture {
        guard ref.variant.hasPrefix("page.most"), let most = Int(ref.variant.dropFirst(9)),
            (1...8192).contains(most),
            let file = await resolve(MediaRef(id: ref.id, variant: "original"))
        else { return .missing }
        return await Task.detached(priority: .userInitiated) {
            Self.fitted(file, most).map(PagePicture.drawn) ?? .missing
        }.value
    }

    private static func fitted(_ file: URL, _ most: Int) -> Data? {
        autoreleasepool {
            let how: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: most,
            ]
            guard let (source, _) = MediaProbe.imageSource(file),
                let image = CGImageSourceCreateThumbnailAtIndex(source, 0, how as CFDictionary)
            else { return nil }
            let isWhole = [.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
            let made = NSMutableData()
            guard
                let out = CGImageDestinationCreateWithData(
                    made, (isWhole ? "public.jpeg" : "public.png") as CFString, 1, nil)
            else { return nil }
            CGImageDestinationAddImage(
                out, image, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
            return CGImageDestinationFinalize(out) ? made as Data : nil
        }
    }
}

/// One board's web view, for as long as it is being drawn.
@MainActor
final class Easel: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    var write: @Sendable (CGImage, URL) -> Bool = Easel.write
    /// When the last page of a PDF was done, or all of it began.
    var wentOn = ContinuousClock.now
    /// What is on its way into the file; nil before and after.
    private var writing: Writing?
    private struct Writing {
        var end: @Sendable () async -> Void
        var stop: @Sendable () -> Void
    }
    /// What WebKit was asked and has yet to answer: scripts and snapshots.
    private var owed = 0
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
        writing?.stop()
        for tell in all.values { tell(failure ?? reason) }
    }

    /// Loads the page that draws boards.
    func open() async throws {
        var address = URLComponents(url: startURL, resolvingAgainstBaseURL: false)
        address?.fragment = BoardPainter.fragment
        guard let url = address?.url else { throw BoardArtistError.failed("no address") }
        let _: Bool = try await once { done in
            self.onLoad = { done(.success(true)) }
            self.webView.load(URLRequest(url: url))
        }
    }

    /// What the page answers to `script`, which is JSON.
    func ask(_ script: String, _ arguments: [String: Any]) async throws -> Data {
        let answer: String = try await once { done in
            self.owed += 1
            self.webView.callAsyncJavaScript(
                script, arguments: arguments, in: nil, in: .page
            ) { result in
                self.answered()
                done(
                    result.map { $0 as? String ?? "null" }.mapError {
                        BoardArtistError.failed(thrownByPage($0))
                    })
            }
        }
        return Data(answer.utf8)
    }

    /// `rect` of the page as a PDF: its words as text, its lines as lines.
    func printed(_ rect: CGRect) async throws -> Data {
        let config = WKPDFConfiguration()
        config.rect = rect
        return try await once { done in
            self.owed += 1
            self.webView.createPDF(configuration: config) { result in
                self.answered()
                done(result.mapError { .failed($0.localizedDescription) })
            }
        }
    }

    /// Does what takes long without the page, never on the app's own thread. It is told to stop when
    /// the board is given up, and `rest` waits for it.
    func besides<Made: Sendable>(_ work: @escaping @Sendable () async throws -> Made) async throws
        -> Made
    {
        try await end(of: begin(work))
    }

    /// Begins it, and goes on with the page meanwhile: `end(of:)` waits for it.
    func begin<Made: Sendable>(_ work: @escaping @Sendable () async throws -> Made)
        -> Task<Result<Made, any Error>, Never>
    {
        let task = Task.detached(priority: .userInitiated) { () -> Result<Made, any Error> in
            do { return .success(try await work()) } catch { return .failure(error) }
        }
        writing = Writing(end: { _ = await task.value }, stop: { task.cancel() })
        return Task {
            let made = await task.value
            self.writing = nil
            return made
        }
    }
    func end<Made: Sendable>(of work: Task<Result<Made, any Error>, Never>) async throws -> Made {
        let made: Result<Made, any Error> = try await once { done in
            Task { done(.success(await work.value)) }
        }
        return try made.get()
    }
    /// What was begun is not wanted any more.
    func stopWriting() { writing?.stop() }

    func paint(_ sheet: BoardSheet, to file: URL) async throws -> DrawnBoard {
        try await open()
        let json = String(decoding: try APICoders.encoder().encode(sheet), as: UTF8.self)
        let answer = try await ask(Self.lay, ["board": json, "parts": Self.parts])
        guard let laid = try JSONDecoder().decode(Laid?.self, from: answer) else {
            throw BoardArtistError.failed("there was nothing to draw")
        }
        // Up to whole parts: what lies past the page is cut off with the rest.
        func whole(_ side: Double) -> Double { (side / Self.parts).rounded(.up) * Self.parts }
        let page = NSRect(x: 0, y: 0, width: whole(laid.page.w), height: whole(laid.page.h))
        webView.setFrameSize(page.size)
        // Counted in points, of which the web view thinks each has as many pixels as on the screen.
        let image = try await snapshot(page, width: page.width / Self.parts * laid.steps)
        let drawnAt = laid.steps / Self.parts * laid.ratio
        guard Double(image.width) == page.width * drawnAt,
            Double(image.height) == page.height * drawnAt,
            image.width >= laid.width, image.height >= laid.height
        else { throw BoardArtistError.failed("drawn at \(image.width) by \(image.height)") }
        // The page is a little larger than the picture, so that its last pixels are whole ones.
        let box = CGRect(x: 0, y: 0, width: laid.width, height: laid.height)
        let opaque = sheet.background != .none
        let written = try await besides { [write] in
            guard let cut = image.cropping(to: box) else { return false }
            return write(opaque ? Self.withoutAlpha(cut) : cut, file)
        }
        guard written else { throw BoardArtistError.failed("the file could not be written") }
        return DrawnBoard(width: laid.width, height: laid.height, scale: laid.scale)
    }

    /// What the page shows in `rect`, `width` points wide.
    func snapshot(_ rect: CGRect, width: Double) async throws -> CGImage {
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = false
        config.rect = rect
        config.snapshotWidth = NSNumber(value: width)
        return try await once { done in
            self.owed += 1
            self.webView.takeSnapshot(with: config) { picture, error in
                self.answered()
                if let image = picture?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                    done(.success(image))
                } else {
                    done(.failure(.failed(error?.localizedDescription ?? "no picture")))
                }
            }
        }
    }

    // MARK: Coming to rest

    /// Something of this picture still runs.
    var isBusy: Bool { owed > 0 || writing != nil }

    /// Waits until nothing runs and WebKit has answered everything.
    func rest() async {
        await writing?.end()
        guard owed > 0 else { return }
        await withCheckedContinuation { atRest.append($0) }
    }

    private func answered() {
        owed -= 1
        guard owed == 0 else { return }
        for waiting in atRest { waiting.resume() }
        atRest = []
    }

    /// WebKit cuts a snapshot to whole points and draws at whatever scale that leaves, and AppKit draws
    /// one again, at a size of its own, when it was not asked for in whole points. So a snapshot is
    /// taken at a multiple of one 64th of a page whose sides are multiples of 64, which is whole both
    /// ways. The page itself is drawn smaller by as much as that is too large.
    private static let parts = 64.0

    /// WebKit says that a page has loaded while its module script is still to run.
    static let whenLoaded = """
        if (document.readyState !== "complete")
          await new Promise((loaded) => addEventListener("load", loaded, { once: true }));

        """
    private static let lay =
        whenLoaded + """
            const laid = JSON.parse(await (await window.squurlPicture).lay(board));
            if (!laid) return "null";
            const wanted = (laid.density / laid.ratio) * parts;
            laid.steps = Math.ceil(wanted);
            if (laid.steps !== wanted) {
              document.body.style.transformOrigin = "0 0";
              document.body.style.transform = `scale(${wanted / laid.steps})`;
            }
            return JSON.stringify(laid);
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
        /// How many parts of a point one of the page's px is drawn at.
        var steps: Double
        var width: Int
        var height: Int
        var scale: Double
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

/// What a page threw, which WebKit keeps apart from its own words.
package func thrownByPage(_ error: any Error) -> String {
    let thrown = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
    return thrown ?? error.localizedDescription
}
