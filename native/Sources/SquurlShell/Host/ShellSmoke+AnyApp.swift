import AppKit
import WebKit

/// Squurl from any app on the real core, with a stand-in for the key and a panel nobody sees: the key
/// opens it, it shows what the library holds, finds by a word, copies, and goes.
extension ShellSmoke {
    static func checkAnyApp(
        _ host: ShellHost, effects: SmokeHostEffects, _ check: (String, Bool, String) -> Void
    ) async throws {
        guard let panel = host.anyApp, let shortcut = host.anyAppShortcut else {
            return check("Squurl from any app is there", false, "the host made none")
        }
        let keys = shortcut.registrar as? NoShortcuts
        check(
            "a check takes no key from the person and has no way to show the panel",
            keys != nil && panel.stage is UnseenStage && SystemShortcuts.ofPersonsCopy() == nil
                && PersonsStage.ofPersonsCopy() == nil,
            "\(type(of: shortcut.registrar)), \(type(of: panel.stage))")
        guard let keys else { return }
        // Chosen as Settings chooses it, by the page.
        let chosen = try await evaluate(
            in: host,
            """
            const answer = await window.squurlBridge.request("shell.setAnyAppShortcut",
              JSON.stringify({ shortcut: { code: "Space", modifiers: ["control", "shift"] } }));
            return answer;
            """, [:])
        check(
            "a shortcut chosen in Settings is taken", keys.held == .suggestion,
            "\((chosen["keys"] as? [String] ?? []).joined(separator: " "))")

        var openings: [String] = []
        for _ in 0..<3 {
            keys.press()
            try await until { panel.state == .open }
            let took = panel.lastOpening.map { "\($0.took / .milliseconds(1)) ms" } ?? "?"
            openings.append(panel.lastOpening?.cold == true ? "\(took) with its page made" : took)
            keys.press()
            check("the same key puts it away", panel.state == .away, "\(panel.state)")
        }
        check("the key opens the panel", openings.count == 3, openings.joined(separator: ", "))

        keys.press()
        try await until { panel.state == .open }
        guard let page = panel.made?.panel.webView else { return }
        let found = try await evaluate(page, findInPanel, ["ceiling": ceilingMilliseconds])
        let recent = found["recent"] as? Int ?? 0
        check(
            "the panel shows what was saved last, and a word finds one of them",
            recent > 0 && found["there"] as? Bool == true, "\(recent) recent; \(found)")
        let refused = try await evaluate(
            page,
            """
            const said = await window.squurlBridge.request("core.request",
              JSON.stringify({ v: 1, id: "x", command: "items.trash", params: { ids: [] } }))
              .then(() => "answered", (e) => e.code);
            return JSON.stringify({ said });
            """, [:])
        check(
            "the panel's page cannot change the library", refused["said"] as? String == "forbidden",
            "\(refused)")
        let copies = effects.board.changeCount
        _ = try await evaluate(
            page,
            """
            document.querySelector(".sq-any-input").dispatchEvent(
              new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
            return "{}";
            """, [:])
        try await until { panel.state == .away }
        check(
            "Return copies and the panel goes by itself", effects.board.changeCount > copies,
            "\(effects.board.types?.map(\.rawValue).prefix(3).joined(separator: ", ") ?? "nothing")"
        )
        try await until {
            panel.letGo()
            return panel.made == nil
        }
        check("the panel's page is let go of", panel.made == nil, "")
        shortcut.registrar.release()
    }

    private static func until(_ done: () -> Bool) async throws {
        let end = ContinuousClock.now + .milliseconds(ceilingMilliseconds)
        while !done(), ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(5)) }
    }

    private static let findInPanel = """
        const end = performance.now() + ceiling;
        const until = async (get) => {
          for (;;) {
            const v = get();
            if (v || performance.now() > end) return v;
            await new Promise((r) => setTimeout(r, 20));
          }
        };
        const tiles = () => [...document.querySelectorAll(".sq-any-tile")];
        await until(() => tiles().length > 0);
        const recent = tiles().length;
        const id = tiles()[0]?.id;
        const words = document.querySelector(".sq-any-what")?.textContent ?? "";
        const word = words.split(/[^\\p{L}\\p{N}]+/u).find((w) => w.length > 2) ?? words;
        const input = document.querySelector(".sq-any-input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, word);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await until(() => !document.querySelector(".sq-any-name"));
        const there = await until(() => tiles().some((t) => t.id === id));
        return JSON.stringify({ recent, word, there: there === true, shown: tiles().length });
        """
}
