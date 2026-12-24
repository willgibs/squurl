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

    /// The grid area's width and the grid's columns at the end of each frame the area changes
    /// size in: an observer made after the page's own runs after theirs in the same frame, so it
    /// reads what that frame paints.
    static let resizeProbe = #"""
        const area = document.querySelector(".sq-shell-grid-area");
        const columns = () => document.querySelector("[data-columns]")?.dataset.columns ?? null;
        if (!area) return JSON.stringify({});
        const probe = { start: area.clientWidth, seen: [], frameAt: performance.now(), live: true };
        // When each frame's work began, so the resize frame's own work can be told (rAF runs
        // first in a frame, resize observers last).
        const tick = () => {
          probe.frameAt = performance.now();
          if (probe.live) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        probe.ro = new ResizeObserver(() =>
          probe.seen.push({
            w: area.clientWidth,
            cols: columns(),
            ms: Math.round(performance.now() - probe.frameAt),
          }),
        );
        probe.ro.observe(area);
        window.__squurlResizeProbe = probe;
        return JSON.stringify({ w: area.clientWidth, cols: columns() });
        """#

    /// Waits for the first frame at another width, then three more; what that first frame drew
    /// and what the grid settled on.
    static let resizeResult = #"""
        const probe = window.__squurlResizeProbe;
        const moved = () => probe.seen.find((e) => e.w !== probe.start);
        const end = Date.now() + 5000;
        while (!moved() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
        // A frame, or 1 s: with the display asleep no frame comes, and the check fails, not hangs.
        const frame = () => new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 1000); });
        await frame(); await frame(); await frame();
        probe.ro.disconnect();
        probe.live = false;
        const settled = document.querySelector("[data-columns]")?.dataset.columns ?? null;
        return JSON.stringify({ first: moved() ?? null, settled });
        """#

    /// A resize that changes the grid's columns, as the window's zoom or tiling does it (in one
    /// step, not a live drag): the first frame the page draws at the new size must already have
    /// the columns it settles on, never the old size's (lane FR1). The window goes back after.
    static func checkResize(_ host: ShellHost) async -> (ok: Bool, detail: String) {
        guard let window = host.window, window.isVisible else { return (false, "no window shown") }
        let before = window.frame
        defer { window.setFrame(before, display: true) }
        do {
            let trip = try await evaluate(in: host, backFromBoards, [:])
            guard trip["back"] as? Bool == true else { return (false, "no grid after Boards") }
            let start = try await evaluate(in: host, resizeProbe, [:])
            guard let cols = start["cols"] as? String, let width = start["w"] as? Double else {
                return (false, "no grid to measure")
            }
            var frame = before
            frame.size.width = max(window.minSize.width, (before.width * 0.6).rounded())
            // How long AppKit's resize held the main thread: about nothing when WebKit sends the
            // new size to the page without waiting for its frame (then the window can show one
            // frame of the page's old layers at the new size, the fault seen in round 4).
            let clock = ContinuousClock.now
            window.setFrame(frame, display: true)
            let took = (ContinuousClock.now - clock).components
            let held = took.seconds * 1000 + took.attoseconds / 1_000_000_000_000_000
            let after = try await evaluate(in: host, resizeResult, [:])
            let first = after["first"] as? [String: Any]
            let drawn = first?["cols"] as? String
            let settled = after["settled"] as? String
            let detail =
                "\(Int(width)) pt, \(cols) columns, to \(first?["w"] ?? "?") pt: "
                + "first frame \(drawn ?? "?"), settled \(settled ?? "?"); the page's work in "
                + "that frame \(first?["ms"] ?? "?") ms; the resize held the window \(held) ms"
            guard first != nil, settled != cols else { return (false, detail + " (no change)") }
            return (drawn == settled, detail)
        } catch {
            return (false, "\(error)")
        }
    }
}
