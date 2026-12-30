import AppKit
import SquurlShell
import WebKit

/// What is open is dragged into another app, with the real web view given the mouse's events as AppKit
/// gives them: WebKit does more with those than the page hears of. No drag of the system's begins, a
/// stand-in has its place, and the Mac's own pointer is never touched.
extension ShellSmoke {
    /// Has the place of the system's drag, and keeps the names of what it was given and where its
    /// picture is.
    @MainActor private final class StandIn {
        var took: [String]?
        var picture = NSRect.zero
    }

    /// For one of them, from the search for it to its closing.
    private static let dragMilliseconds = 30_000

    static func checkDragOut(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let plain = try await dragOut(
            [
                ("Smoke red", "a picture", ".sq-morph-image"),
                ("Smoke loop", "a video", "video.sq-focus-media[data-shown]"),
                ("Book", "a PDF's page", ".sq-pdf[data-up]"),
            ], from: host, check)
        // The interface drawn larger: the page tells its places in its own pixels, and the pointer's
        // come in the window's.
        try await atTextSize(150, host, check) {
            let larger = try await dragOut(
                [("Smoke red", "a picture at 150 percent", ".sq-morph-image")], from: host, check)
            check(
                "what is dragged is as much larger as the page", abs(larger - plain * 1.5) < 2,
                "\(Int(plain)) points wide, then \(Int(larger))")
        }
    }

    /// Drags each of them out in turn, and says how wide the picture under the pointer was for the
    /// first.
    private static func dragOut(
        _ things: [(title: String, what: String, there: String)], from host: ShellHost,
        _ check: (String, Bool, String) -> Void
    ) async throws -> CGFloat {
        guard let web = host.webView as? ShellWebView, web.window != nil else {
            check("what is open is dragged into another app", false, "no window")
            return 0
        }
        var wide: CGFloat = 0
        let (held, begins) = (web.buttonHeld, web.beginDrag)
        defer { (web.buttonHeld, web.beginDrag) = (held, begins) }
        web.buttonHeld = { true }
        for (title, what, there) in things {
            let open = try await evaluate(
                in: host, dragOpens,
                ["ceiling": dragMilliseconds, "title": title, "there": there])
            guard let x = open["x"] as? Double, let y = open["y"] as? Double,
                let beside = open["beside"] as? Double
            else {
                check("\(what) is dragged into another app", false, "\(open["why"] ?? "not open")")
                continue
            }
            let system = StandIn()
            web.beginDrag = { items, _ in
                system.picture = items.first?.draggingFrame ?? .zero
                system.took = items.map { ($0.item as? URL)?.lastPathComponent ?? "no file" }
            }
            web.mouseDown(with: try await mouse(.leftMouseDown, x, y, in: web))
            // Out by the left edge, and on until the system has it, as a hand goes on.
            let last = ContinuousClock.now + .milliseconds(dragMilliseconds)
            var at = x
            while system.took == nil, ContinuousClock.now < last {
                at -= at > -60 ? 40 : 1
                web.mouseDragged(with: try await mouse(.leftMouseDragged, at, y, in: web))
                try await Task.sleep(for: .milliseconds(20))
            }
            // It came up in the other app: all the window hears is that the drag has ended.
            let taken = system.took
            if taken != nil { web.endedDrag(.copy) }
            if wide == 0 { wide = system.picture.width }
            let after = try await evaluate(in: host, dragIsOver, ["there": there])
            check(
                "\(what) dragged into another app is as it was, and nothing is chosen as text",
                taken?.count == 1 && taken != ["no file"] && after["as"] as? String == "as it was",
                "took \(taken?.joined(separator: ", ") ?? "nothing"); \(after["as"] ?? "?")"
                    + (taken == nil ? "; \(after["heard"] ?? "?")" : ""))
            web.mouseDown(with: try await mouse(.leftMouseDown, beside, y, in: web))
            web.mouseUp(with: try await mouse(.leftMouseUp, beside, y, in: web))
            let closed = try await evaluate(in: host, dragCloses, ["ceiling": dragMilliseconds])
            check(
                "the first click beside \(what) then closes it", closed["closed"] as? Bool == true,
                "\(closed["how"] ?? "?")")
        }
        return wide
    }

    /// A mouse event at a place of the page, to be given to it at once. WebKit asks the Mac for the real
    /// button at each event, so this waits while the person at it holds theirs: a press of the script's
    /// that ended meanwhile would not end for the page, nor its next one begin.
    static func mouse(
        _ type: NSEvent.EventType, _ x: Double, _ y: Double, in web: ShellWebView
    ) async throws -> NSEvent {
        let last = ContinuousClock.now + .seconds(20)
        while NSEvent.pressedMouseButtons != 0, ContinuousClock.now < last {
            try await Task.sleep(for: .milliseconds(20))
        }
        let place = web.viewPoint(fromPage: CGPoint(x: x, y: y))
        guard
            let event = NSEvent.mouseEvent(
                with: type, location: web.convert(place, to: nil), modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: web.window?.windowNumber ?? 0, context: nil, eventNumber: 0,
                clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)
        else { throw CocoaError(.featureUnsupported) }
        return event
    }

    /// Whether what is open is still on its way somewhere. Its place alone does not say so: while a busy
    /// Mac draws no frame, it seems to stand where it is.
    static let flies = #"""
        const flies = () => !!document.querySelector(".sq-morph[data-open]")
          ?.getAnimations({ subtree: true }).some((a) => a.playState !== "finished"
            && a.effect?.getComputedTiming().endTime !== Infinity);

        """#

    private static let dragUntil = #"""
        const until = async (done) => {
          const end = Date.now() + ceiling;
          while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
          return !!done();
        };
        const opened = () => document.querySelector(".sq-morph[data-open]");
        const press = (key) => (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

        """#

    /// Opens a save and says where to take hold of it and where beside it to click. From here on the
    /// page keeps what it hears of the button, for a check that fails to say.
    private static let dragOpens =
        dragUntil + flies + #"""
            if (!window.__dragHeard) {
              const heard = [];
              for (const type of ["pointerdown", "mousedown", "pointerup", "pointercancel", "mouseup",
                "click", "dblclick", "dragstart", "dragend", "blur"])
                window.addEventListener(type, (e) => heard.push(
                  "clientX" in e ? `${type} ${Math.round(e.clientX)},${Math.round(e.clientY)}` : type), true);
              window.__dragHeard = (anew) => {
                if (anew) heard.length = 0;
                const m = opened();
                return `heard ${heard.join(", ") || "nothing"}; the page is ${document.visibilityState}, `
                  + (m ? `open with ${m.getAttributeNames().join(" ")}` : "nothing is open");
              };
            }
            window.__dragHeard(true);
            const emit = (event, payload) => window.squurlBridge._deliver(
              JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
            const core = window.__squurlBoot.client;
            const { rows } = await core.call("items.query", { filter: { text: title } });
            const id = rows[0]?.[0];
            if (!id) return JSON.stringify({ why: `${title} is not in the library` });
            emit("shell.showItem", { id });
            if (!await until(() => document.querySelector('.sq-grid [aria-selected="true"]')
              ?.getAttribute("aria-label")?.includes(title)))
              return JSON.stringify({ why: `${title} was not selected` });
            emit("shell.menuCommand", { command: "item.openFocused" });
            // Come to rest: its flight is over, and the same place for ten looks.
            let [was, same] = ["", 0];
            const box = () => (document.querySelector(".sq-pdf-page[data-shown]")
              ?? document.querySelector(there))?.getBoundingClientRect();
            const rests = () => {
              const r = opened() && document.querySelector(there) && !flies() ? box() : undefined;
              const at = r && r.width > 0 ? `${r.x} ${r.y} ${r.width} ${r.height}` : "";
              same = at && at === was ? same + 1 : 0;
              was = at;
              return same >= 10;
            };
            if (!await until(rests)) return JSON.stringify({ why: `${title} did not open` });
            const r = box();
            return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, beside: r.x - 8 });
            """#

    /// How it stands once the drag has ended. What the page heard of the end has arrived by then.
    private static let dragIsOver = #"""
        for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 40));
        const wrong = [];
        if (document.querySelector("[data-carried]")) wrong.push("still taken along");
        if (document.querySelector(".sq-drag-picture")) wrong.push("its picture still travels");
        const el = document.querySelector(there);
        if (!el) wrong.push("gone");
        else if (getComputedStyle(el).opacity !== "1") wrong.push(`faded to ${getComputedStyle(el).opacity}`);
        const s = getSelection();
        if (s && !s.isCollapsed) {
          const name = (n) => n instanceof Element ? n.className || n.localName : n?.nodeName;
          wrong.push(`chosen as text from ${name(s.anchorNode)} to ${name(s.focusNode)}`);
        }
        return JSON.stringify({ as: wrong.join(", ") || "as it was", heard: window.__dragHeard() });
        """#

    private static let dragCloses =
        dragUntil + #"""
            const closed = await until(() => !opened() && !document.querySelector(".sq-focus-stage"));
            const r = document.querySelector(".sq-morph-image")?.getBoundingClientRect();
            const how = closed ? "closed" : `still open; ${window.__dragHeard()}; `
              + `the picture from ${r?.left},${r?.top} to ${r?.right},${r?.bottom}`;
            // Left open, it would be in the way of the checks that follow.
            if (!closed) await until(() => (press("Escape"), !document.querySelector(".sq-focus-stage")));
            return JSON.stringify({ closed, how });
            """#
}
