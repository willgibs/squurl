import AppKit
import SquurlShell
import WebKit

/// The interface at another text size (`SQUURL_PICTURES_TEXT`), and the two things a picture of the
/// window alone leaves out: what is under the pointer in a drag, and the panel over other apps.
extension ShellPictures {
    /// Step by step from the menu, as a person goes there.
    static let largerText = """
        const P = window.__pics;
        const size = () => Math.round(100 * Number(
          getComputedStyle(document.querySelector(".sq-shell")).getPropertyValue("--sq-text-zoom")));
        for (const end = Date.now() + 20000; size() < Number(percent) && Date.now() < end;) {
          const was = size();
          P.cmd("text.larger");
          await P.until(() => size() !== was, 2000);
        }
        return JSON.stringify(size() === Number(percent) ? {} : { error: `the text is at ${size()} percent` });
        """

    /// Three cards taken by the pointer and moved a little, in the window's default size.
    static func held(_ walk: inout Walk) async {
        guard let web = walk.webView as? ShellWebView else { return }
        for (look, appearance) in appearances {
            let name = "held-\(look)-default"
            guard walk.wants(name) else { continue }
            NSApplication.shared.appearance = NSAppearance(named: appearance)
            walk.window.appearance = NSAppearance(named: appearance)
            let size = widths[1].size
            UnseenWindow.hide(
                walk.window,
                size: walk.window.frameRect(forContentRect: NSRect(origin: .zero, size: size)).size)
            let (held, begins) = (web.buttonHeld, web.beginDrag)
            defer { (web.buttonHeld, web.beginDrag) = (held, begins) }
            web.buttonHeld = { true }
            web.beginDrag = { _, _ in }
            do {
                _ = try await walk.page("await window.__pics.home(); return '{}';")
                let at = try await walk.page(threeCards)
                guard let x = at["x"] as? Double, let y = at["y"] as? Double else {
                    walk.missing.append("\(name): no cards to take")
                    continue
                }
                web.mouseDown(with: try await ShellSmoke.mouse(.leftMouseDown, x, y, in: web))
                for by in stride(from: 4.0, through: 60, by: 8) {
                    web.mouseDragged(
                        with: try await ShellSmoke.mouse(.leftMouseDragged, x + by, y + by, in: web)
                    )
                    try await Task.sleep(for: .milliseconds(20))
                }
                _ = try await walk.page("await window.__pics.settle(600); return '{}';")
                await walk.keep(name, of: web)
                web.mouseUp(with: try await ShellSmoke.mouse(.leftMouseUp, x, y, in: web))
            } catch { walk.missing.append("\(name): \(error)") }
        }
    }

    private static let threeCards = """
        const P = window.__pics;
        // For a second after the pointer a click is taken for the pointer's own (PRESS_QUIET_MS).
        await new Promise((r) => setTimeout(r, 1100));
        const cards = P.all(".sq-grid [role=option]");
        if (cards.length < 3) return "{}";
        for (const [i, card] of cards.slice(0, 3).entries())
          card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: i > 0 }));
        await P.settle(600);
        const r = cards[1].getBoundingClientRect();
        return JSON.stringify({ x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 60) });
        """

    /// The panel over other apps with what was saved last, on the window's own ground: its glass is the
    /// Mac's and is not in a picture of the page.
    static func overOtherApps(_ walk: inout Walk, host: ShellHost) async {
        guard let panel = host.anyApp, let keys = host.anyAppShortcut?.registrar as? NoShortcuts,
            appearances.contains(where: { walk.wants("any-app-\($0.name)-default") })
        else { return }
        do {
            _ = try await walk.page(
                """
                await window.squurlBridge.request("shell.setAnyAppShortcut",
                  JSON.stringify({ shortcut: { code: "Space", modifiers: ["control", "shift"] } }));
                return "{}";
                """)
            keys.press()
            try await ShellSmoke.until { panel.state == .open }
            guard let made = panel.made else { throw Unready(message: "the panel did not come") }
            for (look, appearance) in appearances {
                NSApplication.shared.appearance = NSAppearance(named: appearance)
                walk.window.appearance = NSAppearance(named: appearance)
                made.panel.appearance = NSAppearance(named: appearance)
                try await ShellSmoke.settledTiles(made.webView)
                await walk.keep("any-app-\(look)-default", of: made.webView)
            }
            keys.press()
        } catch { walk.missing.append("any-app: \(error)") }
    }
}

extension ShellSmoke {
    /// Waits until the panel's pictures are drawn.
    static func settledTiles(_ web: WKWebView) async throws {
        _ = try await evaluate(
            web,
            """
            const drawn = () => {
              const tiles = [...document.querySelectorAll(".sq-any-tile img")];
              return tiles.length > 0 && tiles.every((i) => i.complete);
            };
            for (const end = Date.now() + 10000; !drawn() && Date.now() < end;)
              await new Promise((r) => setTimeout(r, 50));
            await new Promise((r) => setTimeout(r, 300));
            return "{}";
            """, [:])
    }
}
