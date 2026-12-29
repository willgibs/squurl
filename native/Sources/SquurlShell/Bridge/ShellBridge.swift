import AppKit
import OSLog
import WebKit

/// The page bridge.
///
/// - Page to native: `window.squurlBridge.request(command, payload)` posts to one
///   `WKScriptMessageHandlerWithReply`. Commands under `shell.` are answered by the shell itself;
///   everything else goes to the injected `BridgeCommandHandler` (the core). Payloads and
///   replies are JSON strings: large replies are about three times cheaper that way than as
///   object graphs, and the core can encode them off the main thread.
/// - Native to page: `emit(_:payload:)` queues an event; queued events are delivered together
///   once per display frame.
@MainActor
public final class ShellBridge: NSObject, WKScriptMessageHandlerWithReply {
    public typealias LocalCommand = @MainActor (_ payload: String) async throws -> String

    private let commandHandler: BridgeCommandHandler
    private var localCommands: [String: LocalCommand] = [:]
    private let isAllowedOrigin: @MainActor (WKSecurityOrigin) -> Bool
    private let log = Logger(subsystem: "com.squurl.app", category: "bridge")

    private weak var webView: WKWebView?
    private var queue = BridgeEventQueue()
    private var displayLink: CADisplayLink?
    private var flushInFlight = false

    /// Requests the page may have unanswered at once. Beyond this a request is refused with
    /// `busy` straight away rather than queued, so a runaway page cannot pile up work.
    public static let maxInFlight = 256
    private var inFlight = 0
    /// Only in the smoke run.
    var times: FirstScreenTimes?
    /// Told how each request was answered: the reply, or the error's JSON. Only the checks ask
    /// (`ShellHost.onPage`); nil in a person's copy.
    package var onAnswer:
        (@MainActor (_ request: BridgeRequest, _ reply: String?, _ error: String?) -> Void)?

    public init(
        commandHandler: @escaping BridgeCommandHandler,
        isAllowedOrigin: @escaping @MainActor (WKSecurityOrigin) -> Bool
    ) {
        self.commandHandler = commandHandler
        self.isAllowedOrigin = isAllowedOrigin
    }

    /// Adds the message handler and the page script to `configuration`, and remembers the view
    /// that events are delivered to.
    func install(in configuration: WKWebViewConfiguration) {
        let controller = configuration.userContentController
        controller.addScriptMessageHandler(
            self, contentWorld: .page, name: BridgeScript.messageHandlerName)
        controller.addUserScript(
            WKUserScript(
                source: BridgeScript.source, injectionTime: .atDocumentStart,
                forMainFrameOnly: true, in: .page))
    }

    func attach(to webView: WKWebView) {
        self.webView = webView
    }

    /// The shell-local command names registered so far, sorted (for tests).
    var registeredCommands: [String] { localCommands.keys.sorted() }

    /// Registers a shell-local command. Names must start with `shell.`.
    public func register(_ command: String, _ body: @escaping LocalCommand) {
        precondition(command.hasPrefix("shell.") && BridgeRequest.isValidName(command))
        localCommands[command] = body
    }

    // MARK: Page to native

    /// Not the `async` form of this method: that starts each message's task off the main actor, and
    /// two sent at once could reach it in either order, so of two quick choices the older was kept.
    public func userContentController(
        _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame, isAllowedOrigin(message.frameInfo.securityOrigin)
        else {
            log.error("refused a bridge message from a frame outside the interface")
            if let onAnswer, let request = try? BridgeRequest.decode(message.body) {
                onAnswer(request, nil, BridgeError.forbidden.json)
            }
            replyHandler(nil, BridgeError.forbidden.json)
            return
        }
        take(message.body, reply: replyHandler)
    }

    /// Answers one message body, begun after those that came before it: its task starts on the main
    /// actor, whose queue is first in, first out. So shell commands that wait for nothing act in the
    /// order the page asked; one that waits, and the core's, end in their own time.
    func take(_ body: Any, reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        Task {
            let (value, error) = await handle(body)
            reply(value, error)
        }
    }

    /// Decodes and answers one message body from an allowed frame: a reply or an error JSON.
    func handle(_ body: Any) async -> (Any?, String?) {
        guard inFlight < Self.maxInFlight else {
            return (nil, BridgeError.busy("more than \(Self.maxInFlight) requests in flight").json)
        }
        inFlight += 1
        defer { inFlight -= 1 }
        do {
            let request = try BridgeRequest.decode(body)
            let answered = times?.request(request.command, request.payload)
            defer { answered?() }
            do {
                let reply = try await answer(request)
                onAnswer?(request, reply, nil)
                return (reply, nil)
            } catch {
                onAnswer?(request, nil, BridgeError.from(error).json)
                throw error
            }
        } catch {
            return (nil, BridgeError.from(error).json)
        }
    }

    /// Routes one request. Separate from the WebKit callback so the smoke check can use it.
    func answer(_ request: BridgeRequest) async throws -> String {
        if request.command.hasPrefix("shell.") {
            guard let local = localCommands[request.command] else {
                throw BridgeError.unknownCommand(request.command)
            }
            return try await local(request.payload)
        }
        return try await commandHandler(request.command, request.payload)
    }

    // MARK: Native to page

    /// Queues an event for the page. Events emitted within one frame arrive together, in order.
    /// While the window cannot be seen no frame comes and events wait (`BridgeEventQueue`).
    public func emit(_ event: String, payload: String = "null") {
        precondition(BridgeRequest.isValidName(event), "event names are dotted, like items.changed")
        queue.append(event, payload: payload)
        startFrames()
    }

    /// Core events were lost upstream: the next batch starts with one `core.reconnected`.
    public func markEventsMissed() {
        queue.markMissed()
        startFrames()
    }

    /// How many events may wait before the core's are replaced by one `core.reconnected`.
    /// Lowered only by the smoke run.
    public var eventLimit: Int {
        get { queue.limit }
        set { queue.limit = max(1, newValue) }
    }

    /// Drops undelivered events, for example when the page navigates.
    func reset() {
        queue = BridgeEventQueue(limit: queue.limit)
    }

    /// The page has a batch it has not answered yet.
    var isDelivering: Bool { flushInFlight }

    /// Sends one batch and calls `done` once the page has taken it. Nil: the web view's page.
    typealias Deliver =
        @MainActor (_ batch: String, _ done: @escaping @MainActor () -> Void) -> Void
    /// A seam for tests: where batches go, and what asks for frames (nil: the web view's display
    /// link). A test that sets `requestFrames` calls `deliverNextBatch()` as its frames.
    var deliver: Deliver?
    /// Whether the core's events gave way to the notice since the last batch (tests).
    package var hasMissedEvents: Bool { queue.missed }
    var requestFrames: (@MainActor () -> Void)?

    private func startFrames() {
        if let requestFrames {
            requestFrames()
            return
        }
        guard let webView else { return }
        if displayLink == nil {
            let link = webView.displayLink(target: self, selector: #selector(frame(_:)))
            link.add(to: .main, forMode: .common)
            displayLink = link
        }
        displayLink?.isPaused = false
    }

    @objc private func frame(_ link: CADisplayLink) {
        if !deliverNextBatch() { link.isPaused = true }
    }

    /// One frame's work: sends what waits, as one batch. False when there was nothing to send.
    @discardableResult
    func deliverNextBatch() -> Bool {
        // One batch in flight at a time keeps order and stops a slow page from piling up calls.
        guard !flushInFlight else { return true }
        let deliver = self.deliver ?? webViewDelivery
        guard let deliver, let batch = queue.drain() else { return false }
        flushInFlight = true
        deliver(batch) { [weak self] in self?.flushInFlight = false }
        return true
    }

    private var webViewDelivery: Deliver? {
        guard let webView else { return nil }
        return { [log] batch, done in
            webView.callAsyncJavaScript(
                "return window.squurlBridge ? window.squurlBridge._deliver(batch) : -1",
                arguments: ["batch": batch], in: nil, in: .page
            ) { result in
                done()
                if case .failure(let error) = result {
                    log.error(
                        "event delivery failed: \(LogLine.clean(error), privacy: .public)")
                }
            }
        }
    }

    // MARK: Leaving

    /// Asks the page to leave and calls `done` with the changes that are not saved after `limit`:
    /// commands, never words. Nil: the page could not be asked.
    typealias Leave =
        @MainActor (_ limit: Duration, _ done: @escaping @MainActor ([String]?) -> Void) -> Void
    /// A seam for tests: who is asked. Nil: the web view's page.
    var leave: Leave?

    /// Has the page send what somebody is typing just now (a field is saved when it is left), and
    /// returns once every change it asked for is answered, or after `limit`. Call it while the
    /// library is still open. What is not saved then goes to the log, and false is returned.
    @discardableResult
    public func leaveFields(within limit: Duration = .seconds(2)) async -> Bool {
        guard let leave = self.leave ?? webViewLeaving else { return true }
        let unsaved = await withCheckedContinuation { waiting in
            let answer = FirstAnswer(waiting)
            // A page that hangs answers nothing at all.
            let late = Task {
                try? await Task.sleep(for: limit)
                answer.give(nil)
            }
            // Its own limit is a little shorter, so that it can still say what was left.
            leave(limit * 0.9) {
                late.cancel()
                answer.give($0)
            }
        }
        guard let unsaved else {
            log.error("the page did not leave in time: what was being typed may not be saved")
            return false
        }
        guard !unsaved.isEmpty else { return true }
        let commands = unsaved.joined(separator: ", ")
        log.error(
            "not saved as the library closed: \(LogLine.clean(commands), privacy: .public)")
        return false
    }

    private var webViewLeaving: Leave? {
        guard let webView else { return nil }
        return { limit, done in
            webView.callAsyncJavaScript(
                "return window.squurlLeave ? await window.squurlLeave(limit) : []",
                arguments: ["limit": limit / .milliseconds(1)], in: nil, in: .page
            ) { result in
                done((try? result.get()) as? [String])
            }
        }
    }

    /// Resumes with the first of several answers.
    @MainActor private final class FirstAnswer {
        private var waiting: CheckedContinuation<[String]?, Never>?
        init(_ waiting: CheckedContinuation<[String]?, Never>) { self.waiting = waiting }
        func give(_ answer: [String]?) {
            waiting?.resume(returning: answer)
            waiting = nil
        }
    }

    /// Stops the display link; call before the web view goes away.
    func invalidate() {
        displayLink?.invalidate()
        displayLink = nil
    }
}
