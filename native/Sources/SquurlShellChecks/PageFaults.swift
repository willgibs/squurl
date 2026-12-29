import Foundation
import SquurlShell
import WebKit

/// What went wrong in the app's pages while a run went through them, and nobody asked for: a request
/// that was refused, an error nobody caught, a word to the console. A page can look whole over any of
/// them, and a refusal can be all that is wrong: the panel over other apps drew "The library could not
/// be opened" over its pictures, for one question that its session does not answer.
@MainActor
final class PageFaults {
    /// Who asked. A collection file that is looked around in has the window's page and a core of its own.
    enum Page: String {
        case window = "the window"
        case panel = "the panel over other apps"
        case openedFile = "an opened collection file"
        case inSight = "Keep in Sight"
    }

    struct Fault: Equatable, CustomStringConvertible {
        var page: Page
        /// The command, or "" for what the page itself said.
        var command: String
        /// The answer's code, or the page's words.
        var said: String
        /// What the run was doing as it came.
        var during: String

        var description: String {
            (command.isEmpty
                ? "\(page.rawValue): \(said)" : "\(page.rawValue) asked \(command): \(said)")
                + " (while \(during))"
        }
    }

    /// The answers that say no page may ask this, or that there is no such thing to ask.
    nonisolated static let refusals: Set<String> = [
        "forbidden", "unknown_command", "UNKNOWN_COMMAND", "SCOPE_DENIED", "ACCESS_DENIED",
    ]

    /// This run's.
    static let shared = PageFaults()

    /// WebKit's words for sizes that settled a frame late: the page is right, one frame after it could
    /// have been. It depends on the machine's pace, so a run names the boxes and does not fail.
    nonisolated static let lateSizes = "ResizeObserver loop"

    private(set) var found: [Fault] = []
    private(set) var late: [Fault] = []
    private var meant: [(page: Page, what: String)] = []
    private var doing: @MainActor () -> String = { "it ran" }
    private var ears: [Ear] = []

    /// Hears every page of `host`; called before it starts.
    func watch(_ host: ShellHost, doing: @escaping @MainActor () -> String) {
        self.doing = doing
        host.onPage = { [weak self, weak host] bridge, configuration in
            guard let self, let host else { return }
            let page: Page = bridge === host.bridge ? .window : .panel
            bridge.onAnswer = { [weak self] in self?.answered(page, $0, reply: $1, error: $2) }
            let ear = Ear { [weak self] in self?.heard(page, $0) }
            ears.append(ear)
            configuration.userContentController.add(ear, contentWorld: .page, name: Ear.name)
            configuration.userContentController.addUserScript(
                WKUserScript(
                    source: Ear.script, injectionTime: .atDocumentStart, forMainFrameOnly: true,
                    in: .page))
        }
    }

    /// Keep in Sight has no page: it asks the core by itself. Called once the host has started.
    func watch(_ sights: SightController?) {
        sights?.onAnswer = { [weak self] in self?.inSightAnswered($0, $1) }
    }

    /// The next refusal of `command` on `page` is what a check asked for. For words of the page itself:
    /// a part of them.
    func mean(_ what: String, on page: Page = .window) { meant.append((page, what)) }

    /// What a run has to answer for at its end: what was found, and what a check meant to see and did
    /// not, or the check would no longer look at anything.
    var report: [String] {
        found.map(\.description)
            + meant.map { "\($0.page.rawValue): \($0.what) was meant to be refused, and was not" }
    }

    func answered(_ page: Page, _ request: BridgeRequest, reply: String?, error: String?) {
        if let error { return refused(page, request.command, request.payload, Self.code(error)) }
        // The core's own commands are in an envelope, and so is its answer.
        guard let reply, reply.contains(#""error""#),
            [CoreConnection.requestCommand, CoreConnection.openedRequestCommand]
                .contains(request.command)
        else { return }
        refused(page, request.command, request.payload, Self.envelopeCode(reply))
    }

    /// What the page itself said.
    func heard(_ page: Page, _ words: String) { note(page, "", words) }

    private func inSightAnswered(_ request: String, _ answer: Data) {
        refused(
            .inSight, CoreConnection.requestCommand, request,
            Self.envelopeCode(String(decoding: answer, as: UTF8.self)))
    }

    private func refused(_ page: Page, _ command: String, _ payload: String, _ code: String?) {
        guard let code, Self.refusals.contains(code) else { return }
        let isOpened = command == CoreConnection.openedRequestCommand
        note(isOpened ? .openedFile : page, Self.name(command, payload), code)
    }

    private func note(_ page: Page, _ command: String, _ said: String) {
        if let at = meant.firstIndex(where: {
            $0.page == page && (command.isEmpty ? said.contains($0.what) : $0.what == command)
        }) {
            meant.remove(at: at)
            return
        }
        let fault = Fault(page: page, command: command, said: said, during: doing())
        if command.isEmpty, said.contains(Self.lateSizes) {
            late.append(fault)
        } else {
            found.append(fault)
        }
    }

    // MARK: Read

    private struct Coded: Decodable { var code: String }
    private struct Answer: Decodable { var error: Coded? }
    private struct Asked: Decodable { var command: String }
    private struct Opened: Decodable { var request: String }

    private static func read<T: Decodable>(_ type: T.Type, _ text: String) -> T? {
        try? JSONDecoder().decode(type, from: Data(text.utf8))
    }
    private static func code(_ error: String) -> String? { read(Coded.self, error)?.code }
    private static func envelopeCode(_ answer: String) -> String? {
        read(Answer.self, answer)?.error?.code
    }

    /// The core's command where the bridge's only carries one.
    static func name(_ command: String, _ payload: String) -> String {
        switch command {
        case CoreConnection.requestCommand: read(Asked.self, payload)?.command ?? command
        case CoreConnection.openedRequestCommand:
            read(Opened.self, payload).flatMap { read(Asked.self, $0.request) }?.command ?? command
        default: command
        }
    }

    // MARK: What the page says

    /// Hears what a page said that no person would see.
    private final class Ear: NSObject, WKScriptMessageHandler {
        static let name = "squurlChecks"
        static let script = """
            (() => {
              const tell = (what, words) => {
                try {
                  window.webkit.messageHandlers.squurlChecks.postMessage(`${what}: ${words}`.slice(0, 900));
                } catch {}
              };
              const said = (it) => it instanceof Error ? `${it.name}: ${it.message} ${it.stack ?? ""}`
                : typeof it === "object" ? (() => { try { return JSON.stringify(it); } catch { return String(it); } })()
                : String(it);
              // The browser says that sizes were left for the next frame, and not whose: so each observer
              // keeps what its boxes were told last.
              const watching = new Set();
              const words = ([w, h]) => `${w} by ${h}`;
              const size = (el) => {
                const s = getComputedStyle(el);
                const sum = (...all) => all.reduce((n, it) => n + (parseFloat(it) || 0), 0);
                const inner = s.boxSizing === "border-box";
                return [
                  sum(s.width) - (inner ? sum(s.paddingLeft, s.paddingRight, s.borderLeftWidth, s.borderRightWidth) : 0),
                  sum(s.height) - (inner ? sum(s.paddingTop, s.paddingBottom, s.borderTopWidth, s.borderBottomWidth) : 0),
                ].map((n) => Math.round(Math.max(0, n) * 100) / 100);
              };
              const named = (el) => el.tagName.toLowerCase() + [...el.classList].map((it) => `.${it}`).join("");
              const Own = window.ResizeObserver;
              window.ResizeObserver = class extends Own {
                constructor(told) {
                  const boxes = new Map();
                  super((entries, me) => {
                    for (const { target, contentRect: { width, height } } of entries)
                      if (boxes.has(target)) boxes.set(target, [width, height].map((n) => Math.round(n * 100) / 100));
                    told.call(me, entries, me);
                  });
                  this.boxes = boxes;
                }
                observe(el, how) {
                  if (!this.boxes.has(el)) this.boxes.set(el, null);
                  watching.add(this);
                  super.observe(el, how);
                }
                unobserve(el) { this.boxes.delete(el); super.unobserve(el); }
                disconnect() { this.boxes.clear(); watching.delete(this); super.disconnect(); }
              };
              const left = () => {
                const all = new Set();
                for (const { boxes } of watching)
                  for (const [el, told] of boxes) {
                    const now = el.isConnected ? size(el) : [0, 0];
                    const was = told ?? [0, 0];
                    if (Math.abs(now[0] - was[0]) < 0.1 && Math.abs(now[1] - was[1]) < 0.1) continue;
                    all.add(`${named(el)} ${el.isConnected ? `is ${words(now)}` : "has left the page"}, ${told ? `told ${words(told)}` : "not told yet"}`);
                  }
                return [...all].join("; ") || "none that differ by now";
              };
              window.addEventListener("error", (e) => {
                if (!e.message) return;
                const late = e.message.includes("ResizeObserver loop") ? ` Left: ${left()}` : "";
                tell("an error", said(e.error ?? e.message) + late);
              });
              window.addEventListener("unhandledrejection", (e) => tell("a rejection nobody took", said(e.reason)));
              const was = console.error;
              console.error = (...words) => {
                tell("console.error", words.map(said).join(" "));
                was.apply(console, words);
              };
            })();
            """
        private let heard: @MainActor (String) -> Void
        init(_ heard: @escaping @MainActor (String) -> Void) { self.heard = heard }
        func userContentController(
            _ controller: WKUserContentController, didReceive message: WKScriptMessage
        ) { heard("\(message.body)") }
    }
}
