import AppKit
import SquurlShell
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
        let chosen = try await evaluate(in: host, chooseShortcut, [:])
        check(
            "a shortcut chosen in Settings is taken", keys.held == .suggestion,
            "\((chosen["keys"] as? [String] ?? []).joined(separator: " "))")

        // What a person types right after the key, the first time before there is a page: as the
        // window gets it from the system, handed to the panel itself.
        var openings: [String] = []
        for text in ["amber", "blue", "cyan"] {
            keys.press()
            try press(text, in: panel)
            try await until { panel.state == .open }
            let took = panel.lastOpening.map { "\($0.took / .milliseconds(1)) ms" } ?? "?"
            openings.append(panel.lastOpening?.cold == true ? "\(took) with its page made" : took)
            var typed = ""
            let end = ContinuousClock.now + .milliseconds(ceilingMilliseconds)
            while typed != text, let page = panel.made?.webView, ContinuousClock.now < end {
                typed =
                    try await evaluate(
                        page,
                        "return JSON.stringify({ typed: document.querySelector('.sq-any-input').value });",
                        [:])["typed"] as? String ?? ""
            }
            check("what is typed right after the key is in the field", typed == text, typed)
            keys.press()
            check("the same key puts it away", panel.state == .away, "\(panel.state)")
        }
        check("the key opens the panel", openings.count == 3, openings.joined(separator: ", "))

        keys.press()
        try await until { panel.state == .open }
        guard let page = panel.made?.webView else { return }
        let found = try await evaluate(page, findInPanel, ["ceiling": ceilingMilliseconds])
        let recent = found["recent"] as? Int ?? 0
        check(
            "the panel shows what was saved last, and a word finds one of them",
            recent > 0 && found["there"] as? Bool == true, "\(recent) recent; \(found)")
        check(
            "the panel's page is refused nothing it asks for by itself, and says no error",
            found["says"] as? String == "", "\(found["says"] ?? "nothing came")")
        PageFaults.shared.mean("items.trash", on: .panel)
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
        try await checkHidden(host, page, check)
        try await checkInSight(from: page, host, check)
        let copies = effects.board.changeCount
        _ = try await evaluate(
            page,
            """
            document.querySelector(".sq-any-input").dispatchEvent(
              new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
            return "{}";
            """, [:])
        try await until { panel.state == .away }
        let foot = try await evaluate(
            page,
            "return JSON.stringify({ says: document.querySelector('.sq-any-what')?.textContent ?? '' });",
            [:])
        let types = effects.board.types?.map(\.rawValue).prefix(3).joined(separator: ", ")
        check(
            "Return copies and the panel goes by itself",
            effects.board.changeCount > copies && panel.state == .away,
            "\(types ?? "nothing"); \(panel.state); its foot says \(foot["says"] ?? "nothing")")
        try await until {
            panel.letGo()
            return panel.made == nil
        }
        check("the panel's page is let go of", panel.made == nil, "")
        shortcut.registrar.release()
    }

    /// A hidden item is not to be had by the panel's page in any way it has: not by a question, not by
    /// its id, not its picture by its address, not a copy.
    private static func checkHidden(
        _ host: ShellHost, _ page: WKWebView, _ check: (String, Bool, String) -> Void
    ) async throws {
        let id =
            try await evaluate(
                page,
                "return JSON.stringify({ id: document.querySelector('.sq-any-tile').id.slice(7) });",
                [:])["id"] as? String ?? ""
        let reach = """
            const ask = (command, params) => window.squurlBridge.request("core.request",
              JSON.stringify({ v: 1, id: "h", command, params })).then(JSON.parse);
            const loads = await fetch(`squurl-media://media/${id}/thumb768`).then((r) => r.ok, () => false);
            const got = (await ask("items.get", { ids: [id] })).result.items.length;
            const all = await ask("items.query", { filter: { scope: "all" }, limit: 10 })
              .then(() => "answered", (e) => e.code);
            const library = (await ask("items.query", { filter: {}, limit: 200 })).result.rows;
            return JSON.stringify({ loads, got, all, listed: library.some((r) => r[0] === id) });
            """
        func hide(_ command: String) async throws {
            _ = try await evaluate(
                in: host,
                """
                return window.squurlBridge.request("core.request",
                  JSON.stringify({ v: 1, id: "h", command, params: { ids: [id] } }));
                """, ["id": id, "command": command])
        }
        // The page hears of a change with a frame and asks again: until then it shows what was.
        func shows(_ there: Bool) async throws -> Bool {
            let found = try await evaluate(
                page,
                """
                const end = performance.now() + ceiling;
                const is = () => document.getElementById(`sq-any-${id}`) !== null;
                while (is() !== there && performance.now() < end) await new Promise((r) => setTimeout(r, 20));
                return JSON.stringify({ is: is() });
                """, ["id": id, "there": there, "ceiling": ceilingMilliseconds])
            return found["is"] as? Bool == there
        }
        // `reach` asks for a scope that is not the panel's, each of the three times.
        for _ in 0..<3 { PageFaults.shared.mean("items.query", on: .panel) }
        let before = try await evaluate(page, reach, ["id": id])
        try await hide("items.hide")
        let left = try await shows(false)
        let after = try await evaluate(page, reach, ["id": id])
        let again = try await evaluate(
            page,
            """
            const loads = await fetch(`squurl-media://media/${id}/thumb768`).then((r) => r.ok, () => false);
            const copied = await window.squurlBridge.request("shell.copyPicture", JSON.stringify({ itemIds: [id] }))
              .then(() => true, () => false);
            return JSON.stringify({ loads, copied });
            """, ["id": id])
        try await hide("items.unhide")
        let back = try await shows(true)
        check(
            "an item hidden meanwhile leaves the panel, and comes back when it is shown again",
            left && back, "left: \(left), back: \(back)")
        // Once more, and without waiting: the page may not have heard of it, and Return, which comes
        // next, is to copy all the same.
        try await hide("items.hide")
        _ = try await evaluate(page, reach, ["id": id])
        try await hide("items.unhide")
        check(
            "the panel's page has no way to a hidden item",
            before["loads"] as? Bool == true && before["got"] as? Int == 1
                && before["listed"] as? Bool == true && after["got"] as? Int == 0
                && after["listed"] as? Bool == false && after["all"] as? String == "forbidden"
                && again["loads"] as? Bool == false && again["copied"] as? Bool == false,
            "before \(before), hidden \(after), \(again)")
    }

    /// The events a keyboard makes, given to the panel alone: the system hears of none.
    private static func press(_ text: String, in panel: AnyAppController) throws {
        guard let window = panel.made?.panel else { return }
        for letter in text {
            for kind in [NSEvent.EventType.keyDown, .keyUp] {
                guard
                    let event = NSEvent.keyEvent(
                        with: kind, location: .zero, modifierFlags: [],
                        timestamp: ProcessInfo.processInfo.systemUptime,
                        windowNumber: window.windowNumber, context: nil,
                        characters: String(letter), charactersIgnoringModifiers: String(letter),
                        isARepeat: false, keyCode: codes[letter] ?? 0)
                else { continue }
                window.sendEvent(event)
            }
        }
    }
    private static let codes: [Character: UInt16] = [
        "a": 0, "m": 46, "b": 11, "e": 14, "r": 15, "l": 37, "u": 32, "c": 8, "y": 16, "n": 45,
    ]

    static let chooseShortcut = """
        const answer = await window.squurlBridge.request("shell.setAnyAppShortcut",
          JSON.stringify({ shortcut: { code: "Space", modifiers: ["control", "shift"] } }));
        return answer;
        """

    static func until(_ done: () -> Bool) async throws {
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
        // An error of the lists stands behind the pictures, and leaves them a panel too low.
        await new Promise((r) => setTimeout(r, 300));
        const says = document.querySelector(".sq-any-message")?.textContent ?? "";
        const id = tiles()[0]?.id;
        const words = document.querySelector(".sq-any-what")?.textContent ?? "";
        const word = words.split(/[^\\p{L}\\p{N}]+/u).find((w) => w.length > 2) ?? words;
        const input = document.querySelector(".sq-any-input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, word);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await until(() => !document.querySelector(".sq-any-name"));
        const there = await until(() => tiles().some((t) => t.id === id));
        return JSON.stringify({ recent, says, word, there: there === true, shown: tiles().length });
        """
}
