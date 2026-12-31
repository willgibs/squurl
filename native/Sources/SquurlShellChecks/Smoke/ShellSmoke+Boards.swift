import SquurlShell
import WebKit

/// A board on the real core, from the page: its cover's pictures come through squurl-media, a
/// gesture is one change the core keeps, and Undo and Redo go through the core's history. The mock
/// core answers all of this in the page's own tests; the bridge, the event and the pictures' sizes
/// are only here.
extension ShellSmoke {
    /// One limit for all of the check's waits together, as `checkLiveData` has.
    static let boardMilliseconds = 30_000

    static func checkBoards(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let board = try await evaluate(in: host, boardChecks, ["ceiling": boardMilliseconds])
        func text(_ key: String) -> String { board[key].map { "\($0)" } ?? "?" }
        let late = (board["timedOut"] as? [String] ?? []).joined(separator: ", ")
        let note = late.isEmpty ? "" : "; timed out: \(late)"
        check(
            "a board made elsewhere shows on the Boards page, its picture drawn on its cover",
            board["cover"] as? Bool == true, "cover \(text("cover"))" + note)
        check(
            "an open board draws its picture larger, by the size boards ask for",
            board["drawn"] as? String == "thumb1536", "drawn from \(text("drawn"))" + note)
        check(
            "a gesture on a board is one change in the core; Undo takes it back and Redo does it again",
            board["steps"] as? String == "moved, back, moved", text("steps") + note)
        check(
            "a picture’s own colors go under it from the bar, Tidy Up brings a stray one back, and"
                + " each is one Undo",
            board["made"] as? String == "colors, tidied, astray, gone", text("made") + note)
        check(
            "words typed on a board a letter at a time stand on one line",
            board["words"] as? String == "Living room, 1 line", text("words") + note)
        try await checkBoardInk(host, check)
        try await checkBoardDrop(host, check)
    }

    /// Words on a picture that is black on one side and white on the other. One color is recorded for
    /// all of it, so both can be right only when the page has read the picture itself, which comes
    /// from another scheme than the page.
    private static func checkBoardInk(
        _ host: ShellHost, _ check: (String, Bool, String) -> Void
    ) async throws {
        let ink = try await evaluate(in: host, boardInk, ["ceiling": boardMilliseconds])
        let late = ink["timedOut"] as? [String] ?? []
        func text(_ key: String) -> String { ink[key].map { "\($0)" } ?? "?" }
        check(
            "words on a picture take the ink that reads on the part under them, on the board and its cover",
            ink["board"] as? String == "light, dark" && ink["cover"] as? String == "light, dark",
            "board \(text("board")); cover \(text("cover"))"
                + (late.isEmpty ? "" : "; timed out: \(late.joined(separator: ", "))"))
    }

    /// A file dropped on an open board, twice. The shell takes it from a pasteboard of its own with
    /// a unique name, as it would from the one of a drag; the page's events are the page's own. No
    /// pointer moves and the person's clipboard is not read.
    private static func checkBoardDrop(
        _ host: ShellHost, _ check: (String, Bool, String) -> Void
    ) async throws {
        let id = UUID().uuidString
        let file = FileManager.default.temporaryDirectory
            .appending(path: "squurl-smoke-\(id).png", directoryHint: .notDirectory)
        let pasteboard = NSPasteboard(name: .init("com.squurl.smoke.drop.\(id)"))
        defer {
            try? FileManager.default.removeItem(at: file)
            pasteboard.releaseGlobally()
        }
        let picture = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: 600, pixelsHigh: 300, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0)
        try picture?.representation(using: .png, properties: [:])?.write(to: file)
        var given: [String: Any] = [
            "ceiling": boardMilliseconds, "name": file.lastPathComponent,
        ]
        given["board"] = try await evaluate(in: host, boardForDrop, given)["board"] ?? ""
        var drops: [[String: Any]] = []
        for _ in 0..<2 {
            pasteboard.clearContents()
            pasteboard.writeObjects([file as NSURL])
            (host.webView as? ShellWebView)?.dropped?(pasteboard)
            drops.append(try await evaluate(in: host, boardDrop, given))
        }
        _ = try await evaluate(in: host, boardAfterDrop, given)
        func text(_ i: Int) -> String {
            let late = drops[i]["timedOut"] as? [String] ?? []
            return drops[i].filter { $0.key != "timedOut" }
                .map { "\($0.key) \($0.value)" }.sorted().joined(separator: ", ")
                + (late.isEmpty ? "" : "; timed out: \(late.joined(separator: ", "))")
        }
        check(
            "a file dropped on an open board is saved by its path and stands there in its own shape",
            drops[0]["nodes"] as? Int == 1 && drops[0]["items"] as? Int == 1
                && drops[0]["shape"] as? String == "2.00", text(0))
        check(
            "the same file dropped again is placed and not saved twice",
            drops[1]["nodes"] as? Int == 2 && drops[1]["items"] as? Int == 1
                && drops[1]["kept"] as? Int == 0, text(1))
    }

    private static let boardInk =
        boardTools + #"""
            const canvas = Object.assign(document.createElement("canvas"), { width: 1200, height: 600 });
            const g = canvas.getContext("2d");
            g.fillRect(0, 0, 1200, 600);
            g.fillStyle = "#ffffff";
            g.fillRect(600, 0, 600, 600);
            const { outcomes } = await rpc("items.add", { inputs: [{ kind: "data", mime: "image/png",
              base64: canvas.toDataURL("image/png").split(",")[1], fileName: "Smoke ink.png" }] });
            const item = outcomes[0]?.id;
            const { board } = await rpc("boards.create", { name: "Smoke ink", itemIds: [item] });
            const [under] = (await rpc("boards.get", { id: board.id })).nodes;
            const box = { x: under.x, y: under.y, w: 1200, h: 600 };
            const words = (text, x) => ({ op: "add", node: { x: box.x + x, y: box.y + 200, w: 300, h: 50,
              text: { text, size: "l", face: "sans", bold: true, muted: false, align: "left" } } });
            await rpc("boards.applyOps", { id: board.id, ops: [
              { op: "set", id: under.id, set: box }, words("On black", 100), words("On white", 700)] });
            const inks = (root) => ["On black", "On white"].map((text) => {
              const el = [...(root?.querySelectorAll(".sq-node__words") ?? [])]
                .find((e) => e.textContent === text);
              const [r] = el ? getComputedStyle(el).color.match(/\d+/g).map(Number) : [];
              return r === undefined ? "none" : r > 200 ? "light" : r < 60 ? "dark" : `rgb ${r}`;
            }).join(", ");
            menu("mode.boards");
            const cover = () => document.querySelector(`[data-board-cover="${board.id}"]`);
            await until(() => inks(cover()) === "light, dark", "the ink on the cover");
            out.cover = inks(cover());
            document.querySelector(`[data-board="${board.id}"]`)?.click();
            const open = () => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
            await until(() => inks(open()) === "light, dark", "the ink on the board");
            out.board = inks(open());
            menu("mode.library");
            await until(() => !document.querySelector(".sq-board-page"), "the board closed");
            await rpc("boards.trash", { ids: [board.id] });
            await rpc("boards.deleteForever", { ids: [board.id] });
            await rpc("items.trash", { ids: [item] });
            await rpc("items.deleteForever", { ids: [item] });
            return JSON.stringify(out);
            """#

    static let boardForDrop =
        boardTools + #"""
            const { board } = await rpc("boards.create", { name: "Smoke drop" });
            menu("mode.boards");
            const card = () => document.querySelector(`[data-board="${board.id}"]`);
            await until(card, "the board's cover");
            card()?.click();
            await until(() => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board"), "the board open");
            out.board = board.id;
            return JSON.stringify(out);
            """#

    private static let boardDrop =
        boardTools + #"""
            const nodes = async () => (await rpc("boards.get", { id: board })).nodes;
            const before = (await nodes()).length;
            const canvas = Object.assign(document.createElement("canvas"), { width: 600, height: 300 });
            canvas.getContext("2d").fillRect(0, 0, 600, 300);
            const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
            const data = new DataTransfer();
            data.items.add(new File([blob], name, { type: "image/png" }));
            const el = document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
            const at = { clientX: 300 + before * 60, clientY: 300 + before * 60 };
            for (const type of ["dragenter", "dragover", "drop"]) el?.dispatchEvent(
              new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }));
            await until(async () => (await nodes()).length > before, "the thing on the board");
            const now = await nodes();
            const last = now.find((n) => n.item) ?? { w: 0, h: 1 };
            out.nodes = now.length;
            out.items = new Set(now.map((n) => n.item?.itemId)).size;
            out.shape = (last.w / last.h).toFixed(2);
            out.kept = document.querySelectorAll(".sq-node[data-kept]").length;
            return JSON.stringify(out);
            """#

    static let boardAfterDrop =
        boardTools + #"""
            const items = [...new Set((await rpc("boards.get", { id: board })).nodes
              .flatMap((n) => n.item?.itemId ?? []))];
            menu("mode.library");
            await until(() => !document.querySelector(".sq-board-page"), "the board closed");
            await rpc("boards.trash", { ids: [board] });
            await rpc("boards.deleteForever", { ids: [board] });
            if (items.length > 0) {
              await rpc("items.trash", { ids: items });
              await rpc("items.deleteForever", { ids: items });
            }
            return JSON.stringify(out);
            """#

    /// What each script about boards begins with: waits under one limit, menu commands, the core.
    static let boardTools = #"""
        const out = { timedOut: [] };
        let end = Date.now() + ceiling;
        // `most`: so long for what waits on Vision, which a busy Mac keeps waiting. It is not taken
        // from the others' time.
        const until = async (done, name, most = 0) => {
          const began = Date.now();
          const last = most ? began + most : Math.min(end, began + ceiling / 4);
          let is = await done();
          while (!is && Date.now() < last) {
            await new Promise((r) => setTimeout(r, 50));
            is = await done();
          }
          if (most) end += Date.now() - began;
          if (!is) out.timedOut.push(name);
          return !!is;
        };
        const bridge = window.squurlBridge;
        const menu = (command) => bridge._deliver(
          JSON.stringify([["shell.menuCommand", JSON.stringify({ command })]]));
        let n = 0;
        const rpc = async (command, params) => {
          const r = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: `smoke-boards-${++n}`, command, params })));
          if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
          return r.result;
        };
        const drawn = (img) => !!img && img.complete && img.naturalWidth > 0;

        """#

    private static let boardChecks =
        boardTools + #"""
            menu("mode.boards");
            await until(() => document.querySelector(".sq-boards-none, .sq-boards-list"), "the Boards page");
            // A place never asks for more than its picture has, so this one has plenty.
            const canvas = Object.assign(document.createElement("canvas"), { width: 2400, height: 1600 });
            const ink = canvas.getContext("2d");
            ["#1b3c6e", "#407396", "#d7d3c0", "#c8562f"].forEach((color, i) => {
              ink.fillStyle = color;
              ink.fillRect(i * 600, 0, 600, 1600);
            });
            const { outcomes } = await rpc("items.add", { inputs: [{ kind: "data", mime: "image/png",
              base64: canvas.toDataURL("image/png").split(",")[1], fileName: "Smoke board.png" }] });
            const item = outcomes[0]?.id;
            // Made past the page's own controls: only the core's event tells the page of it.
            const { board } = await rpc("boards.create", { name: "Smoke", itemIds: [item] });
            // Large enough to be seen past the grid's sizes on any screen, once it fits the window.
            const [node] = (await rpc("boards.get", { id: board.id })).nodes;
            await rpc("boards.applyOps",
              { id: board.id, ops: [{ op: "set", id: node.id, set: { w: 1600, h: 1066.67 } }] });
            const cover = `[data-board-cover="${board.id}"]`;
            out.cover = await until(() => drawn(document.querySelector(`${cover} img`)), "the cover's picture");

            document.querySelector(`[data-board="${board.id}"]`)?.click();
            const open = () => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
            await until(open, "the board open");
            // The card's picture first, then the one for a board.
            const large = () => [...(open()?.querySelectorAll("img") ?? [])]
              .find((i) => drawn(i) && /\/thumb1536/.test(i.currentSrc || i.src));
            await until(large, "the board's own picture");
            const shown = [...(open()?.querySelectorAll("img") ?? [])].at(-1);
            out.drawn = (large() ?? shown)?.src.split("?")[0].split("/").at(-1);

            const x = async () => (await rpc("boards.get", { id: board.id })).nodes[0].x;
            const was = await x();
            menu("selection.all");
            const key = (k) => open()?.dispatchEvent(
              new KeyboardEvent("keydown", { key: k, code: k, bubbles: true, cancelable: true }));
            key("ArrowRight");
            const steps = [];
            steps.push(await until(async () => (await x()) !== was, "the move in the core") ? "moved" : "not moved");
            const moved = await x();
            menu("history.undo");
            steps.push(await until(async () => (await x()) === was, "the undo") ? "back" : "not back");
            menu("history.redo");
            steps.push(moved !== was && await until(async () => (await x()) === moved, "the redo") ? "moved" : "not done again");
            out.steps = steps.join(", ");

            // The bar has the picture's colors once its analysis has read them.
            const made = [];
            const things = async () => (await rpc("boards.get", { id: board.id })).nodes;
            const colors = () => [...document.querySelectorAll(".sq-board-bar button")]
              .find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === "Colors");
            if (!await until(() => colors() && !colors().disabled, "the picture's colors", 60_000)) {
              const { items } = await rpc("items.get", { ids: [item] });
              const bar = [...document.querySelectorAll(".sq-board-bar button")].map((b) =>
                `${(b.getAttribute("aria-label") ?? b.textContent).trim()}${b.disabled ? " (off)" : ""}`);
              out.timedOut.push(`the bar had ${bar.join(", ") || "nothing"}, and the core ${
                items[0]?.palette?.length ?? 0} colors`);
            }
            colors()?.click();
            const taken = async () => (await things()).filter((n) => n.color);
            made.push(await until(async () => (await taken()).length > 2, "the colors on the board") ? "colors" : "none");
            // Taken far away past the page, so that only Tidy Up can bring it back.
            const [stray] = await taken();
            const strayX = async () => (await things()).find((n) => n.id === stray?.id)?.x;
            const put = (x) => rpc("boards.applyOps", { id: board.id, ops: [{ op: "set", id: stray.id, set: { x } }] });
            if (stray) await put(4000);
            const press = (k, more) => open()?.dispatchEvent(
              new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
            press("Escape");
            press("t", { code: "KeyT", ctrlKey: true });
            made.push(await until(async () => (await strayX()) < 2000, "Tidy Up") ? "tidied" : "not tidied");
            menu("history.undo");
            made.push(await until(async () => (await strayX()) === 4000, "the undo of Tidy Up") ? "astray" : "not back");
            if (stray) await put(stray.x);
            menu("history.undo");
            made.push(await until(async () => (await taken()).length === 0, "the undo of the colors") ? "gone" : "not gone");
            out.made = made.join(", ");

            // Letters put in as keys put them, each measured in its own `input`: only the app's own
            // web view is known to measure them wrong (`Typing.#natural`).
            const bare = () => {
              const r = open().getBoundingClientRect();
              for (let y = r.bottom - 20; y > r.top; y -= 40) for (let x = r.left + 20; x < r.right; x += 40)
                if (document.elementFromPoint(x, y)?.matches(".sq-board, .sq-board__ground")) return { clientX: x, clientY: y };
              return null;
            };
            const editor = () => open()?.querySelector(".sq-node__words[data-editing]");
            // Both clicks come before it, as from a hand: a board takes no double click that began elsewhere.
            const at = { ...bare(), bubbles: true, cancelable: true };
            for (const [type, detail] of [["click", 1], ["click", 2], ["dblclick", 2]])
              open().dispatchEvent(new MouseEvent(type, { ...at, detail }));
            if (await until(editor, "the place for words")) {
              const el = editor();
              for (const letter of "Living room") document.execCommand("insertText", false, letter);
              const lines = Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
              out.words = `${el.textContent}, ${lines} line${lines === 1 ? "" : "s"}`;
              el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
              await until(async () => (await things()).some((n) => n.text?.text === "Living room"), "the words in the core");
            }

            menu("mode.library");
            await until(() => !document.querySelector(".sq-board-page"), "the board closed");
            await rpc("boards.trash", { ids: [board.id] });
            await rpc("boards.deleteForever", { ids: [board.id] });
            await rpc("items.trash", { ids: [item] });
            await rpc("items.deleteForever", { ids: [item] });
            return JSON.stringify(out);
            """#
}
