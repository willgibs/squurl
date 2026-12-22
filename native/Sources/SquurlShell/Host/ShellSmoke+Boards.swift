import WebKit

/// A board on the real core, from the page: its cover's pictures come through squurl-media, a
/// gesture is one change the core keeps, and Undo and Redo go through the core's history. The mock
/// core answers all of this in the page's own tests; the bridge, the event and the pictures' sizes
/// are only here.
extension ShellSmoke {
    /// One limit for all of the check's waits together, as `checkLiveData` has.
    private static let boardMilliseconds = 30_000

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
    }

    private static let boardChecks = #"""
        const out = { timedOut: [] };
        const end = Date.now() + ceiling;
        const until = async (done, name) => {
          const last = Math.min(end, Date.now() + ceiling / 4);
          let is = await done();
          while (!is && Date.now() < last) {
            await new Promise((r) => setTimeout(r, 50));
            is = await done();
          }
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

        menu("mode.library");
        await until(() => !document.querySelector(".sq-board-page"), "the board closed");
        await rpc("boards.trash", { ids: [board.id] });
        await rpc("boards.deleteForever", { ids: [board.id] });
        await rpc("items.trash", { ids: [item] });
        await rpc("items.deleteForever", { ids: [item] });
        return JSON.stringify(out);
        """#
}
