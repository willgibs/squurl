import AppKit
import SquurlShell
import WebKit

/// Keep in Sight on the real core, with windows that nobody makes: from a card's menu to the picture's
/// file, five at most, away with its item, and the two rows of the Window menu.
extension ShellSmoke {
    static func checkInSight(
        _ host: ShellHost, _ check: (String, Bool, String) -> Void
    ) async throws {
        guard let sights = host.inSight, let stage = sights.stage as? UnseenSights else {
            return check(
                "a check has no way to put a picture over the person's work", false,
                host.inSight.map { "\(type(of: $0.stage))" } ?? "the host made none")
        }
        check(
            "a check has no way to put a picture over the person's work",
            PersonsSights.ofPersonsCopy() == nil, "\(type(of: sights.stage))")
        func ids() -> [String] { sights.sights.all.map(\.id) }

        // The stage keeps the windows that were closed as well: the panel over other apps had one.
        let before = stage.windows.count
        let chosen = try await evaluate(in: host, pressInMenu, ["ceiling": ceilingMilliseconds])
        try await until { stage.windows.count == before + 1 && ids().count == 1 }
        let first = stage.windows.last
        let edge = Int(first?.sight.frame.width ?? 0)
        let drawn = await first?.picture.drawn(edge: 64)
        check(
            "Keep in Sight in a card's menu shows its picture in a window of its own shape",
            ids().count == 1 && drawn != nil
                && abs(
                    (first?.sight.frame.width ?? 0) / (first?.sight.frame.height ?? 1)
                        - (first?.sight.ratio ?? 0)) < 0.1,
            "\(ids()), \(edge) points wide; \(chosen)")

        // The rest by their ids, as the page hands them over.
        let answers = try await evaluate(in: host, keepMany, ["there": ids()])
        check(
            "five are in sight at most, and a sixth is refused with the number",
            answers["found"] as? Int == 6 && ids().count == 5
                && answers["five"] as? String == #"{"kept":5}"#
                && answers["six"] as? [String: Int] == ["most": 5, "already": 5],
            "\(answers); \(ids().count) in sight")

        guard let gone = ids().first else { return }
        func tell(_ command: String) async throws {
            _ = try await evaluate(
                in: host,
                """
                return window.squurlBridge.request("core.request",
                  JSON.stringify({ v: 1, id: "s", command, params: { ids: [id] } }));
                """, ["id": gone, "command": command])
        }
        try await tell("items.hide")
        try await until { !ids().contains(gone) }
        let left = ids().count
        try await tell("items.unhide")
        check(
            "one that is hidden goes, the others stay, and it does not come back by itself",
            left == 4 && ids().count == 4, "\(left), then \(ids().count)")

        if let id = ids().last { sights.act(.letClicksThrough, on: id) }
        let through = sights.sights.all.contains(where: \.letsClicksThrough)
        let brought = choose("Bring Back Pictures in Sight")
        check(
            "the menu brings back one that lets clicks through",
            through && brought && !sights.sights.all.contains(where: \.letsClicksThrough),
            "\(ids().count) in sight")
        let closed = choose("Close Pictures in Sight")
        check(
            "the menu closes them all, and has nothing to close then",
            closed && ids().isEmpty && stage.windows.allSatisfy(\.isClosed)
                && !choose("Close Pictures in Sight"),
            "\(stage.windows.count) were opened")
    }

    /// Chooses a row of the Window menu as the menu bar does; false when it is dimmed.
    private static func choose(_ title: String) -> Bool {
        guard
            let item = NSApplication.shared.mainMenu?.item(withTitle: "Window")?.submenu?
                .item(withTitle: title),
            let action = item.action,
            (item.target as? NSMenuItemValidation)?.validateMenuItem(item) == true
        else { return false }
        return NSApplication.shared.sendAction(action, to: item.target, from: item)
    }

    /// From the panel over other apps: through a bridge of its own.
    static func checkInSight(
        from page: WKWebView, _ host: ShellHost, _ check: (String, Bool, String) -> Void
    ) async throws {
        let answer = try await evaluate(
            page,
            """
            const tiles = [...document.querySelectorAll(".sq-any-tile")].map((t) => t.id.slice(7));
            for (const id of tiles) {
              const said = await window.squurlBridge.request("shell.keepInSight",
                JSON.stringify({ itemIds: [id] })).catch((e) => e.code);
              if (said === '{"kept":1}') return JSON.stringify({ said, id });
            }
            return JSON.stringify({ said: "none of " + tiles.length });
            """, [:])
        let there = host.inSight?.sights.all.map(\.id) ?? []
        host.inSight?.closeAll()
        check(
            "the panel keeps a picture in sight", there == [answer["id"] as? String ?? "?"],
            "\(answer)")
    }

    private static let pressInMenu = """
        const end = performance.now() + ceiling;
        const until = async (get) => {
          for (;;) {
            const v = get();
            if (v || performance.now() > end) return v;
            await new Promise((r) => setTimeout(r, 20));
          }
        };
        const row = () => [...document.querySelectorAll('[role="menuitem"]')]
          .find((r) => r.textContent.trim() === "Keep in Sight");
        const cards = await until(() => {
          const all = [...document.querySelectorAll(".sq-grid [role='option']")];
          return all.length > 0 && all;
        }) || [];
        let tried = 0;
        for (const card of cards) {
          const box = card.getBoundingClientRect();
          const at = { bubbles: true, cancelable: true, button: 2,
            clientX: box.x + box.width / 2, clientY: box.y + Math.min(box.height / 2, 40) };
          card.dispatchEvent(new MouseEvent("contextmenu", at));
          tried++;
          const menu = await until(() => document.querySelector('[role="menu"]'));
          await new Promise((r) => setTimeout(r, 50));
          const found = row();
          if (found && !found.hasAttribute("data-disabled")) {
            found.click();
            await until(() => !document.querySelector('[role="menu"]'));
            return JSON.stringify({ pressed: true, tried });
          }
          menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          await until(() => !document.querySelector('[role="menu"]'));
        }
        return JSON.stringify({ pressed: false, tried });
        """

    /// Fills up to five with pictures whose files are there, then asks for one more.
    private static let keepMany = """
        const ask = (command, params) => window.squurlBridge.request("core.request",
          JSON.stringify({ v: 1, id: "s", command, params })).then(JSON.parse);
        const keep = (itemIds) => window.squurlBridge.request("shell.keepInSight",
          JSON.stringify({ itemIds }));
        const { rows } = (await ask("items.query",
          { filter: { kinds: ["image", "gif", "video"] }, limit: 60 })).result;
        const good = [...there];
        for (const [id] of rows) {
          if (good.length === 6) break;
          if (good.includes(id)) continue;
          if (await fetch(`squurl-media://media/${id}/thumb768`).then((r) => r.ok, () => false))
            good.push(id);
        }
        const five = await keep(good.slice(0, 5)).catch((e) => e.code);
        const six = await keep(good.slice(5)).then(JSON.parse, (e) => ({ refused: e.code }));
        return JSON.stringify({ found: good.length, five, six });
        """
}
