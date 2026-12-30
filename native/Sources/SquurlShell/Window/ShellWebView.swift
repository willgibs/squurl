import AppKit
import Quartz
import WebKit

/// WKWebView whose page can hand a press to the window, the mouse events native drags start from,
/// the Quick Look panel controller and the file-drag source.
@MainActor
public final class ShellWebView: WKWebView {
    private(set) var lastMouseDown: NSEvent?
    private(set) var lastMouseDragged: NSEvent?

    /// The page's ground under the page (no vibrancy). WebKit resolves a dynamic color once, when it
    /// is set, so it is set again, resolved, at every change of appearance.
    var groundsUnderPage = false {
        didSet { applyGroundUnderPage() }
    }

    public override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyGroundUnderPage()
    }

    private func applyGroundUnderPage() {
        guard groundsUnderPage else { return }
        underPageBackgroundColor = PageGround.resolved(for: effectiveAppearance)
    }

    // MARK: Reduce Transparency

    /// Whether the Mac reduces transparency; a test says it itself.
    var reducesTransparency = { NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency }
    private var toldSolid = false
    private var displayOptions: (any NSObjectProtocol)?

    /// Keeps the page told that its glass is to be solid, by an attribute of its root
    /// (packages/tokens, tokens.css): WebKit answers `prefers-contrast` and
    /// `prefers-reduced-motion`, but does not know `prefers-reduced-transparency`.
    func followReducedTransparency() {
        tellTransparency()
        displayOptions = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.tellTransparency() }
        }
    }

    private func tellTransparency() {
        let solid = reducesTransparency()
        guard solid != toldSolid else { return }
        toldSolid = solid
        tell("document.documentElement.toggleAttribute('data-solid-glass', \(solid))")
    }

    // MARK: Dates

    private var toldDates: String?
    private var region: (any NSObjectProtocol)?

    /// Keeps the page told how the person writes a date, by an attribute of its root
    /// (packages/api, date-locale.ts): WebKit gives a page the Mac's language, and nothing of the
    /// date format, the clock or the first day of the week chosen beside it.
    func followRegion() {
        tellDates(of: .current)
        region = NotificationCenter.default.addObserver(
            forName: NSLocale.currentLocaleDidChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.tellDates(of: .current) }
        }
    }

    func tellDates(of locale: Locale) {
        let dates = Self.dates(of: locale)
        guard dates != toldDates else { return }
        toldDates = dates
        tell("document.documentElement.dataset.dates = '\(dates)'")
    }

    /// The English that writes a date in the locale's order, by its clock and week.
    static func dates(of locale: Locale) -> String {
        let form = DateFormatter()
        form.locale = locale
        form.dateStyle = .short
        let english =
            switch form.dateFormat.first(where: { "yMd".contains($0) }) {
            case "d": "en-GB"
            case "y": "en-CA"
            default: "en-US"
            }
        let clock =
            switch locale.hourCycle {
            case .zeroToEleven, .oneToTwelve: "h12"
            default: "h23"
            }
        return "\(english)-u-ca-gregory-fw-\(locale.firstDayOfWeek.rawValue)-hc-\(clock)-nu-latn"
    }

    /// Runs it in every page from here on, before its first frame, and in the one that shows.
    private func tell(_ script: String) {
        configuration.userContentController.addUserScript(
            WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        evaluateJavaScript(script, completionHandler: nil)
    }

    /// View coordinates for a page point, which is in the page's own pixels (`TextSize`).
    package func viewPoint(fromPage point: CGPoint) -> CGPoint {
        let at = CGPoint(x: point.x * pageZoom, y: point.y * pageZoom)
        return isFlipped ? at : CGPoint(x: at.x, y: bounds.height - at.y)
    }

    public override func mouseDown(with event: NSEvent) {
        // The last one ends before the next begins.
        if endsLater != nil { comeUp() }
        lastMouseDown = event
        lastMouseDragged = nil
        super.mouseDown(with: event)
    }

    /// A place no page reaches.
    private static let beside = CGPoint(x: -10, y: -10)

    /// Whether the mouse button is still down. A scripted run says so itself.
    package var buttonHeld: () -> Bool = { NSEvent.pressedMouseButtons & 1 == 1 }

    /// The page has found that the press it was just given is on the bare top of the window
    /// (BridgeScript.swift): it moves the window, and a double click does what a title bar's does.
    /// The page answers a moment after the press; one it answers much later is not acted on.
    func moveWindow() {
        guard let window, let press = lastMouseDown,
            ProcessInfo.processInfo.systemUptime - press.timestamp < 2
        else { return }
        // Full screen has no window to move, and a zoom there would leave it.
        if window.styleMask.contains(.fullScreen) { return }
        if press.clickCount == 2 {
            let value = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")
            switch TitleBarDoubleClickAction(defaultsValue: value) {
            case .zoom: window.performZoom(nil)
            case .minimize: window.performMiniaturize(nil)
            case .none: break
            }
        } else if buttonHeld() {
            window.performDrag(with: press)
            endPress()
        }
    }

    /// Tells the page that the button came up. While the system has the mouse, for a window or a
    /// file being dragged, the page never hears of it, and would spend the next press on that. It
    /// comes up beside the page, so that it is no click on what was pressed.
    ///
    /// Escape gives a drag up while the button is still held. WebKit asks the Mac for the button at
    /// each event, and one that comes up while it is held ends no press: the page would hear neither
    /// `pointerup` nor the next `pointerdown`. So it comes up once the hand lets go.
    private func endPress() {
        guard realButtonHeld() else { return comeUp() }
        endsLater?.cancel()
        endsLater = Task { [weak self] in
            while self?.realButtonHeld() == true {
                try? await Task.sleep(for: .milliseconds(20))
                if Task.isCancelled { return }
            }
            self?.comeUp()
        }
    }

    private var endsLater: Task<Void, Never>?
    /// What WebKit reads. A test says it itself.
    var realButtonHeld: () -> Bool = { NSEvent.pressedMouseButtons & 1 == 1 }

    public override func mouseUp(with event: NSEvent) {
        endsLater?.cancel()
        endsLater = nil
        super.mouseUp(with: event)
    }

    private func comeUp() {
        guard let press = lastMouseDown,
            let up = NSEvent.mouseEvent(
                with: .leftMouseUp, location: convert(viewPoint(fromPage: Self.beside), to: nil),
                modifierFlags: press.modifierFlags, timestamp: press.timestamp,
                windowNumber: press.windowNumber, context: nil, eventNumber: press.eventNumber,
                clickCount: press.clickCount, pressure: 0)
        else { return }
        mouseUp(with: up)
    }

    public override func mouseDragged(with event: NSEvent) {
        lastMouseDragged = event
        super.mouseDragged(with: event)
    }

    // MARK: Quick Look (the panel finds its controller through the responder chain)

    var quickLookURLs: [URL] = []
    var quickLookIndex = 0

    // These come from an NSObject category with no actor annotation; AppKit calls them on the
    // main thread.
    public override nonisolated func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool {
        MainActor.assumeIsolated { !quickLookURLs.isEmpty }
    }

    public override nonisolated func beginPreviewPanelControl(_ panel: QLPreviewPanel!) {
        MainActor.assumeIsolated {
            panel.dataSource = self
            panel.currentPreviewItemIndex = quickLookIndex
        }
    }

    public override nonisolated func endPreviewPanelControl(_ panel: QLPreviewPanel!) {
        MainActor.assumeIsolated { panel.dataSource = nil }
    }

    // MARK: File drag-out

    var dragEnded: ((NSDragOperation) -> Void)?

    /// Begins the system's drag of these, which has the mouse until it ends (`endedDrag`). A stand-in
    /// in a scripted run: a session begun from a window that nobody sees would never end.
    package lazy var beginDrag: @MainActor ([NSDraggingItem], NSEvent) -> Void = {
        [unowned self] items, event in
        let session = beginDraggingSession(with: items, event: event, source: self)
        session.animatesToStartingPositionsOnCancelOrFail = true
        // Each item keeps the frame it was given: the first carries the whole stack's picture.
        session.draggingFormation = .none
    }

    /// How a drag that began here goes on, for a window that gets out of its way (AnyAppController).
    enum DragStep {
        case began
        /// Where the pointer is on the screen.
        case moved(NSPoint)
        case ended(NSDragOperation)
    }
    var dragStep: (@MainActor (DragStep) -> Void)?

    /// The files were let go, wherever that was.
    package func endedDrag(_ operation: NSDragOperation) {
        endPress()
        let done = dragEnded
        dragEnded = nil
        done?(operation)
        dragStep?(.ended(operation))
    }

    // MARK: File drop-in

    /// Called with the drag pasteboard of each drop on the window before WebKit hands the drop
    /// to the page (`FileIntake.received`); the page asks for what it carried with `shell.takeDrop`.
    package var dropped: ((NSPasteboard) -> Void)?

    public override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        dropped?(sender.draggingPasteboard)
        return super.performDragOperation(sender)
    }
}

extension ShellWebView: @preconcurrency QLPreviewPanelDataSource {
    public func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { quickLookURLs.count }

    public func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! {
        quickLookURLs.indices.contains(index) ? quickLookURLs[index] as NSURL : nil
    }
}

extension ShellWebView: NSDraggingSource {
    public func draggingSession(
        _ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext
    ) -> NSDragOperation {
        context == .outsideApplication ? .copy : [.copy, .generic]
    }

    public func draggingSession(_ session: NSDraggingSession, willBeginAt screenPoint: NSPoint) {
        dragStep?(.began)
    }

    public func draggingSession(_ session: NSDraggingSession, movedTo screenPoint: NSPoint) {
        dragStep?(.moved(screenPoint))
    }

    public func draggingSession(
        _ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation
    ) {
        endedDrag(operation)
    }
}
