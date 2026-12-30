import AppKit
import SquurlShell
import WebKit

/// The interface drawn larger, as a person asks for it: by the menu's Larger Text, step by step.
extension ShellSmoke {
    /// Runs `work` with the text at `percent`, and leaves it at 100 whatever happens.
    static func atTextSize(
        _ percent: Int, _ host: ShellHost, _ check: (String, Bool, String) -> Void,
        _ work: @MainActor () async throws -> Void
    ) async throws {
        guard let web = host.webView, let window = host.window else {
            return check("the text size is set", false, "no window")
        }
        let before = window.frame
        let whole = web.bounds.width
        let was = try await evaluate(in: host, stepTextSize, ["command": "", "wide": whole])
        // A window this large stays as it is (its least is 1080 by 750 then).
        let wide = whole / CGFloat(percent) * 100
        let now = try await evaluate(
            in: host, stepTextSize, ["command": "text.larger", "wide": wide])
        let inner = now["inner"] as? Double ?? 0
        check(
            "at \(percent) percent the page is laid out for a window that much smaller",
            abs(inner - wide) < 1.5 && abs(web.pageZoom - CGFloat(percent) / 100) < 0.001,
            "\(Int(inner)) of its pixels in \(Int(web.bounds.width)) points, zoom \(web.pageZoom)")
        check(
            "the page hears of the same screen at every text size",
            now["screen"] as? Double != nil && now["screen"] as? Double == was["screen"] as? Double,
            "\(was["screen"] ?? "?") and \(now["screen"] ?? "?")")
        let refused = try await evaluate(in: host, noTextSize, [:])
        check(
            "a text size that is none of the four is refused",
            refused["said"] as? String == "bad_request",
            "\(refused["said"] ?? "?")")
        var failure: (any Error)?
        do { try await work() } catch { failure = error }
        _ = try await evaluate(
            in: host, stepTextSize, ["command": "text.smaller", "wide": web.bounds.width])
        window.setFrame(before, display: true)
        check("and at 100 percent it is as it was", web.pageZoom == 1, "zoom \(web.pageZoom)")
        if let failure { throw failure }
    }

    /// The panel over other apps comes as much larger, its page laid out as ever.
    static func checkLargePanel(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        guard let panel = host.anyApp,
            let keys = host.anyAppShortcut?.registrar as? NoShortcuts
        else { return check("the panel over other apps is drawn larger", false, "no panel") }
        _ = try await evaluate(in: host, chooseShortcut, [:])
        defer { host.anyAppShortcut?.registrar.release() }
        try await atTextSize(150, host, check) {
            keys.press()
            try await until { panel.state == .open }
            guard let made = panel.made else {
                return check("the panel over other apps is drawn larger", false, "it did not come")
            }
            let zoom = made.webView.pageZoom
            let laid = try await evaluate(
                made.webView, "return JSON.stringify({ inner: innerWidth });", [:])
            let size = made.panel.frame.size
            check(
                "the panel over other apps is drawn larger, as far as the screen has room",
                zoom > 1 && zoom <= 1.5 && abs(size.width - 720 * zoom) < 1
                    && abs((laid["inner"] as? Double ?? 0) - 720) < 1.5,
                "\(Int(size.width)) by \(Int(size.height)) points, zoom \(zoom),"
                    + " \(laid["inner"] ?? "?") of the page's pixels")
            keys.press()
            try await until {
                panel.letGo()
                return panel.made == nil
            }
        }
    }

    /// What has a size of its own keeps it at every text size: a file at 100%, one of its pixels to a
    /// point of the screen, and the picture of a board that Copy, Save and a drag hand over.
    static func checkOwnSizes(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        guard let web = host.webView else { return check("own sizes", false, "no window") }
        var seen: [(wide: Double, tall: Double, board: String, everything: Int)] = []
        func look() async throws {
            let now = try await evaluate(in: host, ownSizes, ["ceiling": ownSizeMilliseconds])
            let (w, h) = (now["w"] as? Double ?? 0, now["h"] as? Double ?? 0)
            let late = now["timedOut"] as? [String] ?? []
            seen.append(
                (
                    w * web.pageZoom, h * web.pageZoom, "\(now["board"] ?? "none")\(late)",
                    now["everything"] as? Int ?? 0
                ))
        }
        try await look()
        try await atTextSize(150, host, check) { try await look() }
        check(
            "a file at 100% is as many points as it has pixels, at every text size",
            seen.allSatisfy { abs($0.wide - 240) < 1.5 && abs($0.tall - 120) < 1.5 },
            seen.map { "\($0.wide) by \($0.tall)" }.joined(separator: ", then "))
        check(
            "a board’s picture, as Copy hands it over, is as large at every text size",
            seen[0].board == seen[1].board && seen[0].board.hasSuffix("[]")
                && seen[0].board.contains(" by "),
            seen.map(\.board).joined(separator: ", then "))
        check(
            "the picture of everything is as wide at every text size",
            seen.allSatisfy { $0.everything == 4096 },
            seen.map { "\($0.everything)" }.joined(separator: ", then "))
    }

    private static let ownSizeMilliseconds = 40_000

    private static let ownSizes =
        boardTools + flies + #"""
            const canvas = Object.assign(document.createElement("canvas"), { width: 240, height: 120 });
            const g = canvas.getContext("2d");
            g.fillStyle = "#1f6f5c";
            g.fillRect(0, 0, 240, 120);
            const { outcomes } = await rpc("items.add", { inputs: [{ kind: "data", mime: "image/png",
              base64: canvas.toDataURL("image/png").split(",")[1], fileName: "Smoke own size.png" }] });
            const id = outcomes[0]?.id;
            const tell = (event, payload) => bridge._deliver(JSON.stringify([[event, JSON.stringify(payload)]]));
            const press = (key, more) => (document.activeElement ?? document.body).dispatchEvent(
              new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
            const chosen = () => document.querySelector('.sq-grid [aria-selected="true"]')
              ?.getAttribute("aria-label")?.includes("Smoke own size");
            tell("shell.showItem", { id });
            await until(chosen, "the save is chosen");
            menu("item.openFocused");
            const image = () => document.querySelector(".sq-morph[data-open] .sq-morph-image");
            let [was, same] = ["", 0];
            const rests = () => {
              const r = flies() ? undefined : image()?.getBoundingClientRect();
              const at = r && r.width > 0 ? `${r.x} ${r.y} ${r.width}` : "";
              same = at && at === was ? same + 1 : 0;
              was = at;
              return same >= 6;
            };
            await until(rests, "it is open");
            press("1", { metaKey: true });
            same = 0;
            await until(rests, "it is at 100%");
            const r = image()?.getBoundingClientRect();
            Object.assign(out, { w: r?.width ?? 0, h: r?.height ?? 0 });
            const closed = () => !document.querySelector(".sq-morph[data-open], .sq-focus-stage");
            await until(() => closed() || (press("Escape"), false), "it is closed");

            const all = () => document.querySelector(".sq-shell-grid-area")?.dataset.wall === "everything";
            menu("everything.see");
            await until(all, "everything");
            // The button comes once the wall's own code is loaded and its pictures are drawn.
            const keep = () => document.querySelector(
              "button[aria-label='Keep as Picture']:not(:disabled, [aria-disabled='true'])");
            if (await until(keep, "the button Keep as Picture")) keep()?.click();
            const kept = () => document.querySelector(".sq-wall-keep img")?.naturalWidth ?? 0;
            await until(() => kept() > 0, "the picture of everything");
            out.everything = kept();
            await until(() => !all() || (press("Escape"), false), "everything is closed");

            const { board } = await rpc("boards.create", { name: "Smoke own size", itemIds: [id] });
            const made = JSON.parse(await bridge.request("shell.readyBoardPicture", JSON.stringify(
              { id: board.id, scale: 2, background: "light", name: "Smoke", version: String(Date.now()) })));
            out.board = `${made?.width} by ${made?.height}`;
            await bridge.request("shell.readyBoardPicture", "null");
            await rpc("boards.trash", { ids: [board.id] });
            await rpc("boards.deleteForever", { ids: [board.id] });
            await rpc("items.trash", { ids: [id] });
            await rpc("items.deleteForever", { ids: [id] });
            return JSON.stringify(out);
            """#

    /// Gives the menu's command until the page is so wide. One given while the step before is still
    /// being answered is taken for the same, as a double click is: then it is given again.
    private static let stepTextSize = """
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const end = Date.now() + 20000;
        while (command && Math.abs(innerWidth - wide) >= 1.5 && Date.now() < end) {
          const was = innerWidth;
          window.squurlBridge._deliver(
            JSON.stringify([["shell.menuCommand", JSON.stringify({ command })]]));
          for (let i = 0; i < 25 && innerWidth === was; i++) await pause(20);
        }
        return JSON.stringify({ inner: innerWidth, screen: screen.availWidth });
        """

    private static let noTextSize = """
        const said = await window.squurlBridge.request("shell.setTextSize",
          JSON.stringify({ percent: 175 })).catch((e) => e.code ?? String(e));
        return JSON.stringify({ said });
        """
}
