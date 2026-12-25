import AppKit
import Testing
import UniformTypeIdentifiers
import WebKit

@testable import SquurlShell

/// The interface drawn larger (`shell.setTextSize`): the page is laid out in its own pixels, and
/// wherever it tells the shell a place or a length, the shell takes it times the zoom.
@MainActor @Suite struct TextSizeTests {
    func host(_ folder: URL?) -> ShellHost {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.windowPlacementFile = folder.map { WindowPlacement.file(in: $0) }
        configuration.windowOffScreen = true
        configuration.ephemeralDataStore = true
        let host = ShellHost(configuration: configuration)
        host.applyAppearance = { _ in }
        return host
    }

    func controller(_ size: TextSize = .standard) -> ShellWindowController {
        ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false, textSize: size)
    }

    /// The page's least size at 150 percent, as far as this screen has it.
    var least: CGSize {
        let room = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame.size
        return CGSize(
            width: max(720, min(1080, room?.width ?? .infinity)),
            height: max(500, min(750, room?.height ?? .infinity)))
    }

    @Test func theFourSizesAreTakenAndKeptAndNoOther() throws {
        let folder = try AppearanceFolder()
        let file = folder.url.appending(path: "text-size.json")
        let host = host(folder.url)
        let controller = host.makeWindow()
        defer { controller.window.close() }
        #expect(controller.webView.pageZoom == 1)
        for percent in [110, 125, 150, 100] {
            #expect(try host.setTextSize(#"{"percent":\#(percent)}"#) == "{}")
            #expect(abs(controller.webView.pageZoom - CGFloat(percent) / 100) < 0.001)
            #expect(TextSizeMemory.load(from: file)?.rawValue == percent)
        }
        _ = try host.setTextSize(#"{"percent":125}"#)
        for payload in [
            #"{"percent":90}"#, #"{"percent":0}"#, #"{"percent":-150}"#, #"{"percent":1.5}"#,
            #"{"percent":"125"}"#, #"{"percent":null}"#, "{}", "",
        ] {
            #expect(throws: BridgeError.self, "\(payload)") { try host.setTextSize(payload) }
        }
        #expect(host.textSize == .larger && TextSizeMemory.load(from: file) == .larger)
    }

    @Test func theRememberedSizeIsThereBeforeThePage() throws {
        let folder = try AppearanceFolder()
        TextSizeMemory.remember(.largest, in: folder.url.appending(path: "text-size.json"))
        let host = host(folder.url)
        let controller = host.makeWindow()
        defer { controller.window.close() }
        #expect(host.textSize == .largest && controller.webView.pageZoom == 1.5)
        #expect(controller.webView.url == nil)
    }

    @Test(arguments: ["", "not json", #"{"percent":175}"#, #"{"percent":"150"}"#])
    func nothingUsableIsTheStandardSize(_ text: String) throws {
        let folder = try AppearanceFolder()
        try Data(text.utf8).write(to: folder.url.appending(path: "text-size.json"))
        let host = host(folder.url)
        let controller = host.makeWindow()
        defer { controller.window.close() }
        #expect(host.textSize == .standard && controller.webView.pageZoom == 1)
    }

    @Test func aPlaceOnThePageIsFoundInTheView() {
        let web = ShellWebView(
            frame: NSRect(x: 0, y: 0, width: 900, height: 600),
            configuration: WKWebViewConfiguration())
        let point = CGPoint(x: 100, y: 40)
        let at = web.viewPoint(fromPage: point)
        #expect(web.isFlipped ? at == point : at == CGPoint(x: 100, y: 560))
        web.pageZoom = 1.5
        let larger = web.viewPoint(fromPage: point)
        #expect(
            web.isFlipped ? larger == CGPoint(x: 150, y: 60) : larger == CGPoint(x: 150, y: 540))
    }

    /// WebKit's own part: the page is told of a window that much smaller.
    @Test func thePageIsLaidOutForASmallerWindow() async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.inactiveSchedulingPolicy = .none
        let web = ShellWebView(
            frame: NSRect(x: 0, y: 0, width: 900, height: 600), configuration: configuration)
        web.pageZoom = 1.5
        web.loadHTMLString("<p id=here>", baseURL: nil)
        let laidOut =
            "return !!document.getElementById('here') && innerWidth === 600 && innerHeight === 400"
        #expect(try await ReducedTransparencyTests.until(laidOut, web))
    }

    /// WebKit counts the zoom in the page's pixel ratio since Safari 26.4, and left it out before. The
    /// page knows these two, and draws for the pixels there are (`screenPixels` in packages/canvas).
    @Test func thePixelRatioIsTheScreensWithTheZoomOrWithoutIt() async throws {
        let web = ShellWebView(
            frame: NSRect(x: 0, y: 0, width: 900, height: 600),
            configuration: WKWebViewConfiguration())
        web.loadHTMLString("<p id=here>", baseURL: nil)
        #expect(
            try await ReducedTransparencyTests.until(
                "return !!document.getElementById('here') && innerWidth === 900", web))
        let before = try await web.evaluateJavaScript("devicePixelRatio") as? Double
        web.pageZoom = 1.5
        #expect(try await ReducedTransparencyTests.until("return innerWidth === 600", web))
        let after = try await web.evaluateJavaScript("devicePixelRatio") as? Double
        let screen = try #require(before)
        #expect(screen == 1 || screen == 2)
        #expect(after == screen || after == screen * 1.5)
    }

    @Test func theWindowsButtonsStayOnThePagesLine() {
        let controller = controller()
        defer { controller.window.close() }
        controller.setWindowButtons(centerY: 32)
        controller.setTextSize(.largest)
        for frame in controller.trafficLightFrames() { #expect(abs(frame.midY - 48) < 0.5) }
        controller.setTextSize(.standard)
        for frame in controller.trafficLightFrames() { #expect(abs(frame.midY - 32) < 0.5) }
    }

    @Test func aWindowTooSmallForThePageGrowsFromItsTopLeft() {
        let controller = controller()
        let window = controller.window
        defer { window.close() }
        // Off every screen, as a check has it: nothing brings it onto one.
        window.setFrame(NSRect(x: -20000, y: -20000, width: 720, height: 500), display: false)
        let was = window.frame
        controller.setTextSize(.largest)
        #expect(window.frame.width >= least.width && window.frame.height >= least.height)
        #expect(window.frame.minX == was.minX && window.frame.maxY == was.maxY)
        #expect(window.contentMinSize.width >= least.width)
        // Smaller again, it may be made smaller, and is left as it is.
        let grown = window.frame
        controller.setTextSize(.standard)
        #expect(window.frame == grown && window.contentMinSize == CGSize(width: 720, height: 500))
    }

    /// A small display set to larger text itself, less its menu bar and Dock: no window is asked to
    /// be larger than it.
    @Test func theSmallestWindowGivesWayToASmallScreen() {
        let least = { ShellWindowController.minimumContentSize(zoom: $0, in: $1) }
        let small = CGSize(width: 1024, height: 556)
        #expect(least(1, small) == CGSize(width: 720, height: 500))
        #expect(least(1.25, small) == CGSize(width: 900, height: 556))
        #expect(least(1.5, small) == CGSize(width: 1024, height: 556))
        #expect(least(1.5, CGSize(width: 1512, height: 900)) == CGSize(width: 1080, height: 750))
        #expect(least(1.5, nil) == CGSize(width: 1080, height: 750))
    }

    @Test func aWindowLargeEnoughStaysAsItIs() {
        let controller = controller()
        defer { controller.window.close() }
        controller.window.setFrame(
            NSRect(x: -20000, y: -20000, width: 1600, height: 1100), display: false)
        let was = controller.window.frame
        controller.setTextSize(.largest)
        #expect(controller.window.frame == was)
    }

    @Test func thePanelGrowsWithItsPage() {
        let panel = AnyAppPanel()
        let page = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        panel.show(page: page)
        panel.setGlassHeight(200)
        #expect(panel.glassHeight == 200)
        panel.setPageZoom(1.5)
        #expect(panel.frame.size == CGSize(width: 1080, height: 660) && page.pageZoom == 1.5)
        #expect(panel.glassHeight == 300 && page.frame.size == panel.frame.size)
        panel.setGlassHeight(1000)
        #expect(panel.glassHeight == 660)
        panel.setPageZoom(1)
        #expect(panel.glassHeight == 440 && panel.frame.size == AnyAppPanel.size)
        let screen = CGRect(x: 0, y: 70, width: 1440, height: 800)
        let place = AnyAppPanel.place(on: screen, size: CGSize(width: 1080, height: 660))
        #expect(screen.contains(place) && place.midX == screen.midX)
    }

    @Test func thePanelIsNoLargerThanItsScreen() {
        let size = AnyAppPanel.size
        let zoom = { TextSize.largest.fittingZoom(for: size, in: $0) }
        #expect(zoom(CGSize(width: 1440, height: 800)) == 1.5)
        #expect(zoom(CGSize(width: 1440, height: 550)) == 1.25)
        #expect(zoom(CGSize(width: 640, height: 400)) == 1)
        #expect(zoom(nil) == 1.5)
        #expect(
            TextSize.standard.fittingZoom(for: size, in: CGSize(width: 3000, height: 2000)) == 1)
    }

    @Test func whatIsDraggedIsAsLargeAsOnThePage() throws {
        let piece = DragPicture.Piece(icon: NSWorkspace.shared.icon(for: .plainText))
        let grab = CGPoint(x: 0.25, y: 0.5)
        let plain = DragPicture.draw([piece], count: 1, grab: grab, dark: false)
        let larger = DragPicture.draw([piece], count: 1, grab: grab, dark: false, zoom: 1.5)
        #expect(larger.image.size.width == plain.image.size.width * 1.5)
        #expect(larger.image.size.height == plain.image.size.height * 1.5)
        #expect(larger.origin == CGPoint(x: plain.origin.x * 1.5, y: plain.origin.y * 1.5))
        let rep = try #require(larger.image.representations.first as? NSBitmapImageRep)
        #expect(rep.pixelsWide == Int(larger.image.size.width * 2))
    }
}
