import AppKit
import SquurlShell

extension ShellSmoke {
    /// Boards and back, as a person comes to the grid: it is made anew then, and its own observer
    /// of its size comes before the page's. The other order alone once hid a frame laid out late.
    static let backFromBoards = #"""
        const go = (mode) => window.squurlBridge._deliver(JSON.stringify(
          [["shell.menuCommand", JSON.stringify({ command: `mode.${mode}` })]]));
        const until = async (done) => {
          for (const end = Date.now() + 5000; !done() && Date.now() < end;) {
            await new Promise((r) => setTimeout(r, 20));
          }
          return done();
        };
        const grid = () => document.querySelector(".sq-shell-grid");
        go("boards");
        const left = await until(() => !grid());
        go("library");
        const back = await until(() => grid()?.querySelector(".sq-grid-card"));
        return JSON.stringify({ back: left && !!back });
        """#

    /// What each frame painted, from here on: whether the sidebar stands beside the page, the grid's
    /// columns and a card's width. The width is the window's as the frame began; the rest is read in
    /// the first task after it, when all that observes a size has had its turn.
    static let resizeProbe = #"""
        const shell = document.querySelector(".sq-shell");
        if (!shell) return JSON.stringify({});
        if (window.__squurlResizeProbe) window.__squurlResizeProbe.live = false;
        const laid = () => ({
          sidebar: !shell.hasAttribute("data-rail-hidden"),
          cols: document.querySelector("[data-columns]")?.dataset.columns ?? null,
          card: document.querySelector(".sq-grid-card")?.offsetWidth ?? null,
        });
        const probe = { start: { w: innerWidth, ...laid() }, frames: [], live: true };
        const after = new MessageChannel();
        let began = { w: 0, at: 0 };
        after.port1.onmessage = () =>
          probe.frames.push({
            w: began.w, ms: Math.round(performance.now() - began.at), ...laid(),
          });
        const tick = () => {
          if (!probe.live) return after.port1.close();
          began = { w: innerWidth, at: performance.now() };
          after.port2.postMessage(0);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        window.__squurlResizeProbe = probe;
        return JSON.stringify(probe.start);
        """#

    /// Waits for the first frame at another width and for the page to rest; then what that first
    /// frame painted, what the page rests on, and the frames between that painted anything else.
    static let resizeResult = #"""
        const probe = window.__squurlResizeProbe;
        const laid = ({ sidebar, cols, card }) => JSON.stringify([sidebar, cols, card]);
        const since = () => probe.frames.filter((f) => f.w !== probe.start.w);
        const rests = () => {
          const last = since().slice(-20);
          return last.length === 20 && last.every((f) => laid(f) === laid(last[0]));
        };
        // With the display asleep no frame comes, and the check fails, not hangs.
        for (const end = Date.now() + 5000; !rests() && Date.now() < end;) {
          await new Promise((r) => setTimeout(r, 10));
        }
        probe.live = false;
        const seen = since();
        const settled = seen.at(-1) ?? null;
        const wrong = seen.filter((f) => laid(f) !== laid(settled));
        return JSON.stringify({ first: seen[0] ?? null, settled, rests: rests(), wrong });
        """#

    /// Resizes that change the grid's columns, as the window's zoom or tiling does it (in one step,
    /// not a live drag): from the first frame the page draws at the new size, everything must
    /// already stand as it settles, never as the old size had it. `widths` are the window's, one
    /// after another; `folds` says that the sidebar goes or comes with each step. An
    /// unseen window lies past every screen, so none is too wide for it. It goes back after.
    static func checkResize(_ host: ShellHost, through widths: [Double], folds: Bool) async
        -> (ok: Bool, detail: String)
    {
        guard let window = host.window, window.isVisible else { return (false, "no window shown") }
        let before = window.frame
        defer { window.setFrame(before, display: true) }
        func words(_ page: [String: Any]?) -> String {
            guard let page else { return "nothing" }
            func text(_ key: String) -> String { page[key].map { "\($0)" } ?? "?" }
            let sidebar = page["sidebar"] as? Bool == true ? "beside" : "without"
            return "\(text("cols")) columns of \(text("card")) pt \(sidebar) the sidebar"
        }
        func same(_ a: [String: Any]?, _ b: [String: Any]?, _ key: String) -> Bool {
            (a?[key] as? NSObject) == (b?[key] as? NSObject)
        }
        do {
            let trip = try await evaluate(in: host, backFromBoards, [:])
            guard trip["back"] as? Bool == true else { return (false, "no grid after Boards") }
            var steps: [String] = []
            for (at, width) in widths.enumerated() {
                let start = try await evaluate(in: host, resizeProbe, [:])
                guard start["cols"] is String, let old = start["w"] as? Double else {
                    return (false, "no grid to measure")
                }
                var frame = before
                frame.size.width = width
                // How long AppKit's resize held the main thread: about nothing when WebKit sends
                // the new size to the page without waiting for its frame (then the window can show
                // one frame of the page's old layers at the new size).
                let clock = ContinuousClock.now
                window.setFrame(frame, display: true)
                let took = (ContinuousClock.now - clock).components
                let held = took.seconds * 1000 + took.attoseconds / 1_000_000_000_000_000
                // The first width is only where the steps begin.
                if at == 0, old == width { continue }
                let after = try await evaluate(in: host, resizeResult, [:])
                if at == 0 { continue }
                let first = after["first"] as? [String: Any]
                let settled = after["settled"] as? [String: Any]
                let wrong = after["wrong"] as? [[String: Any]] ?? []
                steps.append(
                    "\(Int(old)) pt, \(words(start)), to \(settled?["w"] ?? "?") pt: "
                        + "first frame \(words(first)), settled \(words(settled)); the page's work "
                        + "in that frame \(first?["ms"] ?? "?") ms; the resize held the window "
                        + "\(held) ms")
                func fails(_ why: String) -> (ok: Bool, detail: String) {
                    (false, steps.joined(separator: "; ") + " (\(why))")
                }
                guard settled?["w"] as? Double == width else { return fails("not that wide") }
                guard after["rests"] as? Bool == true else { return fails("does not rest") }
                guard !same(start, settled, "cols") else { return fails("no change") }
                guard same(start, settled, "sidebar") != folds else {
                    return fails("the sidebar \(folds ? "stays" : "changes")")
                }
                if let one = wrong.first {
                    return fails("\(wrong.count) frames otherwise, such as \(words(one))")
                }
            }
            return (true, steps.joined(separator: "; "))
        } catch {
            return (false, "\(error)")
        }
    }
}
