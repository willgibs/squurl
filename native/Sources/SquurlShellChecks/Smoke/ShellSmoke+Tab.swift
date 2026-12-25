import AppKit
import SquurlShell
import WebKit

/// Tab as the Mac hands it to the window, over the real page: every control it holds has its turn,
/// in the window and in Settings over it. No browser test shows this. WebKit leaves links, and
/// buttons with no `tabindex`, out of the Tab order on a Mac whose "Keyboard navigation" is off, and
/// Playwright's reaches them with Option-Tab instead. On a Mac where it is on, this passes whatever
/// the app asks of WebKit; GitHub's have it off, as every Mac comes.
extension ShellSmoke {
    /// How long Settings may take to come and to go.
    private static let settingsMilliseconds = 10_000

    static func checkTab(_ host: ShellHost, _ check: (String, Bool, String) -> Void) async throws {
        guard let window = host.window, let page = host.webView else {
            return check("Tab reaches every control", false, "no window")
        }
        window.makeFirstResponder(page)
        let mac =
            "the Mac's keyboard navigation is "
            + (NSApplication.shared.isFullKeyboardAccessEnabled
                ? "on, so this shows nothing" : "off")
        for (place, scope) in [
            ("the window", ".sq-shell"), ("Settings", "[role='dialog'][aria-label='Settings']"),
        ] {
            if place == "Settings" { host.bridge.emit("shell.settings") }
            let marked = try await evaluate(
                page, markControls, ["scope": scope, "ceiling": settingsMilliseconds])
            let names = marked["names"] as? [String] ?? []
            var reached: Set<Int> = []
            // One round, and a few more for where the focus began and for the window's own turn.
            for _ in 0..<(names.count + 4) where reached.count < names.count {
                try pressTab(in: window)
                let at = try await evaluate(page, focusMoved, [:])
                if let i = at["at"] as? Int { reached.insert(i) }
            }
            let missed = names.indices.filter { !reached.contains($0) }.map { names[$0] }
            check(
                "Tab reaches every control of \(place)", names.count > 5 && missed.isEmpty,
                "\(reached.count) of \(names.count), \(mac)"
                    + (missed.isEmpty ? "" : "; never: " + missed.joined(separator: ", ")))
        }
        _ = try await evaluate(page, leaveSettings, ["ceiling": settingsMilliseconds])
    }

    /// Given to the window alone: the system hears of no key.
    private static func pressTab(in window: NSWindow) throws {
        for kind in [NSEvent.EventType.keyDown, .keyUp] {
            let event = NSEvent.keyEvent(
                with: kind, location: .zero, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, characters: "\t", charactersIgnoringModifiers: "\t",
                isARepeat: false, keyCode: 48)
            if let event { window.sendEvent(event) }
        }
    }

    /// Numbers every control that Tab has to reach. A group that goes on by arrows is one of them.
    private static let markControls = #"""
        const until = async (get) => {
          for (const end = Date.now() + ceiling; !get() && Date.now() < end;)
            await new Promise((r) => setTimeout(r, 20));
          return get();
        };
        const root = await until(() => document.querySelector(scope));
        const names = [];
        for (const el of document.querySelectorAll("[data-smoke-tab]")) delete el.dataset.smokeTab;
        for (const el of root?.querySelectorAll("a[href], button, input, textarea, select, [tabindex]") ?? []) {
          if (el.tabIndex < 0 || el.disabled || el.closest("[inert], [aria-hidden='true']")) continue;
          if (!el.checkVisibility({ visibilityProperty: true })) continue;
          el.dataset.smokeTab = names.length;
          names.push((el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40));
        }
        window.__squurlSmokeTab = document.activeElement;
        return JSON.stringify({ names });
        """#

    /// The number of what has the focus, once it has moved on; the page's own turn has none.
    private static let focusMoved = #"""
        const end = performance.now() + 1000;
        while (document.activeElement === window.__squurlSmokeTab && performance.now() < end)
          await new Promise((r) => setTimeout(r, 5));
        const el = window.__squurlSmokeTab = document.activeElement;
        const at = el?.dataset?.smokeTab;
        return JSON.stringify({ at: at === undefined ? null : Number(at) });
        """#

    private static let leaveSettings = #"""
        const open = () => document.querySelector("[role='dialog'][aria-label='Settings']");
        open()?.querySelector("[aria-label='Close Settings']")?.click();
        for (const end = Date.now() + ceiling; open() && Date.now() < end;)
          await new Promise((r) => setTimeout(r, 20));
        return "{}";
        """#
}
