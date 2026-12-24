import CoreGraphics
import Foundation
import ImageIO
import SquurlIngest
import UniformTypeIdentifiers
import WebKit

/// Draws SVGs in a web view of no window, as the picture in an otherwise empty page. As a picture an
/// SVG runs no script and reaches nothing beyond itself; the page's own policy says the same, and
/// its scheme has two addresses, the page and the file.
///
/// Every SVG gets a view, and with it a process, of its own. The view stays for the next question
/// about the same file.
@MainActor
final class SVGDrawer: NSObject, WKNavigationDelegate, WKURLSchemeHandler {
    private let family: Family
    private var file = Data()
    private var drawing: Drawing?
    private var loaded: CheckedContinuation<Void, Never>?

    private struct Drawing {
        var view: WKWebView
        /// Its own size, and how many pixels a point of the view has.
        var width: Double
        var height: Double
        var ratio: Double
        /// Its height in widths, which the size in whole pixels has only nearly.
        var shape: Double

        /// An SVG that names neither a size nor a viewBox gets this one from WebKit, and is not drawn
        /// larger in a larger place: there would only be more room beside it. So it is scaled as it
        /// stands. One that does name this size looks the same both ways.
        var isUnsized: Bool { width == 300 && height == 150 }

        /// Its true shape over a box that has its size in whole pixels: laid out in the box itself, a
        /// full ground would end a hair before two of its edges. In whole points, since WebKit leaves
        /// off what is over, and from the same corner, so that what lies on whole pixels stays there.
        func covering(_ box: (Double, Double)) -> (Double, Double) {
            guard !isUnsized, abs(shape * width - height) < 1 || abs(height / shape - width) < 1
            else { return box }
            func points(_ side: Double) -> Double { (side / ratio - 0.01).rounded(.up) * ratio }
            return (points(max(box.0, box.1 / shape)), points(max(box.1, box.0 * shape)))
        }
    }

    private static let scheme = "squurl-drawing"
    private static let world = WKContentWorld.world(name: "squurl")
    /// The view's side when an SVG says how large it is: one that names no size takes this one.
    private static let side = 512.0
    private static let page = Data(
        """
        <!doctype html><style>html,body{margin:0;overflow:hidden;background:transparent}\
        img{display:block;position:absolute}</style><img id="drawing" src="file">
        """.utf8)
    private static let policy =
        "default-src 'none'; img-src \(scheme):; style-src 'unsafe-inline'"

    init(_ family: Family) {
        self.family = family
        super.init()
        let timer = Timer(timeInterval: 0.01, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.sayWhoWorks() }
        }
        RunLoop.main.add(timer, forMode: .common)
    }

    func answer(_ ask: SVGAsk, _ file: Data, _ done: @escaping (Data?) -> Void) {
        Task { @MainActor in done(await answer(ask, file)) }
    }

    private func answer(_ ask: SVGAsk, _ file: Data) async -> Data? {
        if ask == .family {
            var data = Data()
            for process in family.members { data.add(Int(process)) }
            return data
        }
        if drawing == nil || file != self.file { await open(file) }
        guard let drawing else { return nil }
        switch ask {
        case .family: return nil
        case .look(let longEdge):
            let size = Self.fit(drawing, longEdge: Double(longEdge))
            var best: Canvas?
            // An SVG that moves is shown at the moment there is most to see, the latest of several:
            // many begin with nothing and draw themselves.
            for wait in Self.moves(file) ? [0, 0.5, 0.8, 1.2] : [0] {
                if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
                guard let now = await canvas(size, at: (0, 0), size) else { continue }
                if best.map({ now.ink >= $0.ink }) ?? true { best = now }
            }
            // Nothing at all is no picture.
            guard let best, best.ink > 0 else { return nil }
            var data = Data()
            data.add(Int(drawing.width), Int(drawing.height), size.width, size.height)
            return data + best.pixels
        case .page(let shape):
            // Its parts would each show another moment.
            guard !Self.moves(file) else { return nil }
            switch shape {
            case .whole(let width):
                let ratio = drawing.height / drawing.width
                let most = min(
                    Double(width), Double(PageAsk.sideMax) / max(ratio, 1),
                    (Double(PageAsk.pixelsMax) / ratio).squareRoot())
                let size = (
                    width: max(1, Int(most)),
                    height: min(PageAsk.sideMax, max(1, Int(most * ratio)))
                )
                return await canvas(size, at: (0, 0), size)?.png
            case .part(let scale, let x, let y, let width, let height):
                guard scale >= 1, width >= 1, height >= 1, width <= PageAsk.sideMax,
                    height <= PageAsk.sideMax, width * height <= PageAsk.pixelsMax
                else { return nil }
                let by = Double(scale) / 1000
                return await canvas(
                    (drawing.width * by, drawing.height * by), at: (x, y), (width, height))?.png
            }
        }
    }

    // MARK: The view

    private func open(_ file: Data) async {
        close()
        self.file = file
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(self, forURLScheme: Self.scheme)
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        // A web view in no window is put to sleep otherwise, and never answers.
        config.preferences.inactiveSchedulingPolicy = .none
        let view = WKWebView(
            frame: NSRect(x: 0, y: 0, width: Self.side, height: Self.side), configuration: config)
        view.setValue(false, forKey: "drawsBackground")
        view.underPageBackgroundColor = .clear
        // An SVG can be drawn otherwise for Dark. Everybody is shown the same one.
        view.appearance = NSAppearance(named: .aqua)
        view.navigationDelegate = self
        opening = view
        await withCheckedContinuation { loaded in
            self.loaded = loaded
            view.load(URLRequest(url: URL(string: "\(Self.scheme)://drawing/page")!))
        }
        opening = nil
        let said = try? await view.callAsyncJavaScript(
            """
            const drawing = document.getElementById("drawing");
            await drawing.decode();
            const own = [drawing.naturalWidth, drawing.naturalHeight, devicePixelRatio];
            drawing.style.width = "10000px";
            own.push(drawing.getBoundingClientRect().height / 10000);
            drawing.style.width = "";
            return own;
            """, arguments: [:], in: nil, contentWorld: Self.world)
        guard let said = said as? [Double], said.count == 4, said.allSatisfy({ $0 > 0 }) else {
            view.navigationDelegate = nil
            return
        }
        let most = max(said[0], said[1]) / Double(SVGWire.sideMax)
        let own = said.prefix(2).map { max(1, ($0 / max(1, most)).rounded()) }
        drawing = Drawing(
            view: view, width: own[0], height: own[1], ratio: said[2], shape: said[3])
    }

    private var opening: WKWebView?

    private func close() {
        drawing?.view.navigationDelegate = nil
        drawing?.view.stopLoading()
        drawing = nil
        file = Data()
    }

    private func sayWhoWorks() {
        guard Family.canMeasure, let view = opening ?? drawing?.view else { return }
        func number(_ name: String) -> pid_t {
            (view.value(forKey: name) as? NSNumber)?.int32Value ?? 0
        }
        family.are(page: number(Family.page), graphics: number(Family.graphics))
    }

    // MARK: Drawing

    private static func fit(_ drawing: Drawing, longEdge: Double) -> (width: Int, height: Int) {
        let by = longEdge / max(drawing.width, drawing.height)
        return (
            max(1, Int((drawing.width * by).rounded())),
            max(1, Int((drawing.height * by).rounded()))
        )
    }

    private func canvas(
        _ whole: (width: Int, height: Int), at place: (Int, Int), _ size: (width: Int, height: Int)
    ) async -> Canvas? {
        await canvas((Double(whole.width), Double(whole.height)), at: place, size)
    }

    /// The part of `size` pixels at `place` of the SVG, drawn `whole` pixels large.
    private func canvas(
        _ whole: (Double, Double), at place: (Int, Int), _ size: (width: Int, height: Int)
    ) async -> Canvas? {
        guard let drawing else { return nil }
        let (view, ratio) = (drawing.view, drawing.ratio)
        let whole = drawing.covering(whole)
        // Whole points: WebKit draws at another scale otherwise. What is too much is cut off.
        let box = NSSize(
            width: (Double(size.width) / ratio).rounded(.up),
            height: (Double(size.height) / ratio).rounded(.up))
        view.setFrameSize(box)
        _ = try? await view.callAsyncJavaScript(
            """
            const { style } = document.getElementById("drawing");
            for (const side in place) style[side] = `${place[side] / devicePixelRatio}px`;
            if (own) {
              const [w, h] = [place.width / own[0], place.height / own[1]];
              [style.width, style.height] = own.map((side) => `${side}px`);
              style.transformOrigin = "0 0";
              style.transform = `scale(${w / devicePixelRatio}, ${h / devicePixelRatio})`;
            }
            """,
            arguments: [
                "own": drawing.isUnsized ? [drawing.width, drawing.height] : NSNull(),
                "place": [
                    "width": whole.0, "height": whole.1, "left": -Double(place.0),
                    "top": -Double(place.1),
                ],
            ], in: nil, contentWorld: Self.world)
        let config = WKSnapshotConfiguration()
        config.rect = NSRect(origin: .zero, size: box)
        config.snapshotWidth = NSNumber(value: box.width)
        // Not at the next turn of a display: there is none while the displays sleep.
        config.afterScreenUpdates = false
        guard let picture = try? await view.takeSnapshot(configuration: config),
            let image = picture.cgImage(forProposedRect: nil, context: nil, hints: nil),
            image.width >= size.width, image.height >= size.height
        else { return nil }
        return Canvas(image, size)
    }

    /// Whether an SVG has anything that moves by itself, as its text says.
    private static func moves(_ file: Data) -> Bool {
        ["<animate", "<set", "@keyframes"].contains { file.range(of: Data($0.utf8)) != nil }
    }

    // MARK: WebKit's questions

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, ["/page", "/file"].contains(url.path) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let isPage = url.path == "/page"
        let headers = [
            "Content-Type": isPage ? "text/html" : "image/svg+xml",
            "Content-Security-Policy": Self.policy, "X-Content-Type-Options": "nosniff",
        ]
        let head = HTTPURLResponse(
            url: url, statusCode: 200, httpVersion: nil, headerFields: headers)!
        task.didReceive(head)
        task.didReceive(isPage ? Self.page : file)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

    /// The page goes nowhere: only its own first load is let through.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async
        -> WKNavigationActionPolicy
    {
        action.request.url?.absoluteString == "\(Self.scheme)://drawing/page" ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { hasLoaded() }
    func webView(
        _ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error
    ) { hasLoaded() }
    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: any Error
    ) { hasLoaded() }

    private func hasLoaded() {
        loaded?.resume()
        loaded = nil
    }

    /// The SVG brought WebKit's process down.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        _exit(PDFWire.broughtDown)
    }
}

/// Pixels in the library's own color space, four bytes each, the color multiplied by the last.
private struct Canvas {
    let context: CGContext
    let size: (width: Int, height: Int)

    init?(_ image: CGImage, _ size: (width: Int, height: Int)) {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: size.width, height: size.height, bitsPerComponent: 8,
                bytesPerRow: size.width * 4, space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        context.interpolationQuality = .none
        context.draw(
            image,
            in: CGRect(
                x: 0, y: size.height - image.height, width: image.width, height: image.height))
        (self.context, self.size) = (context, size)
    }

    private var bytes: UnsafeRawBufferPointer {
        UnsafeRawBufferPointer(start: context.data, count: size.width * size.height * 4)
    }

    var pixels: Data { Data(bytes) }

    /// How much there is to see: one, and the pixels that are not of the color most have; zero when
    /// there is nothing at all.
    var ink: Int {
        let colors = bytes.bindMemory(to: UInt32.self)
        // Of a large one every so many pixels: a line is seen all the same.
        let step = max(1, colors.count / 100_000)
        var counts: [UInt32: Int] = [:]
        var all = 0
        for at in stride(from: 0, to: colors.count, by: step) {
            // Coarsely, so that a gradient is no crowd of colors.
            counts[colors[at] & 0xE0E0_E0E0, default: 0] += 1
            all += 1
        }
        guard colors.contains(where: { $0 != 0 }) else { return 0 }
        return 1 + all - (counts.values.max() ?? 0)
    }

    var png: Data? {
        let data = NSMutableData()
        guard let image = context.makeImage(),
            let out = CGImageDestinationCreateWithData(
                data, UTType.png.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(out, image, nil)
        return CGImageDestinationFinalize(out) ? data as Data : nil
    }
}
