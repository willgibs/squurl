import SquurlShell
import WebKit

/// What the interface shows follows the real core: a tag renamed while an item that carries it is
/// inspected and while a search finds it by that tag, a search with words in the order of how well
/// they fit, and a save made while the grid's reads fail. Nothing else happens meanwhile, so no
/// later change can hide a missed one.
extension ShellSmoke {
    /// One limit for all of the check's waits together, short so that the run's worst case and its
    /// watchdog need no new room; each ends within a second or two.
    private static let liveDataMilliseconds = 30_000

    static func checkLiveData(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let live = try await evaluate(
            in: host, liveDataChecks, ["ceiling": liveDataMilliseconds])
        func text(_ key: String) -> String { live[key].map { "\($0)" } ?? "?" }
        let late = (live["timedOut"] as? [String] ?? []).joined(separator: ", ")
        let note = late.isEmpty ? "" : "; timed out: \(late)"
        check(
            "a tag renamed while its item is inspected: the Inspector shows the new name",
            live["inspected"] as? String == "wayfinding, then signage", text("inspected") + note)
        check(
            "a tag renamed under a search that found an item by it: the item leaves the grid",
            live["searched"] as? String == "found, then gone", text("searched") + note)
        check(
            "a search for car lists car, then cards, then carved; Newest First is the menu's; a new title moves its item",
            live["fits"] as? String == "car cards carved; cards carved car; carved car cards",
            text("fits") + note)
        check(
            "a save made while the grid's reads fail shows with nothing else happening",
            live["refused"] as? String == "items.get, items.query"
                && live["caughtUp"] as? Bool == true,
            "refused: \(text("refused")), "
                + (live["caughtUp"] as? Bool == true
                    ? "shown after \(text("ms")) ms" : "not shown") + note)
    }

    private static let liveDataChecks = #"""
        const out = { timedOut: [] };
        const end = Date.now() + ceiling;
        // What a fault keeps from ever coming waits a share of the time, so the rest is still told.
        const share = ceiling / 4;
        const until = async (done, name, most = ceiling) => {
          const last = Math.min(end, Date.now() + most);
          while (!done() && Date.now() < last) await new Promise((r) => setTimeout(r, 50));
          if (!done()) out.timedOut.push(name);
          return !!done();
        };
        const bridge = window.squurlBridge;
        const emit = (event, payload) =>
          bridge._deliver(JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
        const menu = (command) => emit("shell.menuCommand", { command });
        let n = 0;
        const rpc = async (command, params) => {
          const r = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: `smoke-live-${++n}`, command, params })));
          if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
          return r.result;
        };
        const rows = () => window.__squurlShell?.grid?.controller?.rows;
        const holds = (id) => (rows()?.indexOf(id) ?? -1) >= 0;

        const id = window.__squurlSmokeIds?.words?.[0];
        const { tag } = await rpc("tags.add", { name: "wayfinding", itemIds: [id] });

        // The Inspector beside the focused view.
        const chips = () => [...document.querySelectorAll(".sq-shell-inspector .sq-shell-chip-text")]
          .map((c) => c.textContent);
        emit("shell.showItem", { id });
        await until(() => document.querySelector(".sq-grid [aria-selected='true']"), "the note selected");
        menu("item.openFocused");
        await until(() => chips().includes("wayfinding"), "the Inspector shows the tag");
        const before = chips().join(" ");
        await rpc("tags.rename", { id: tag.id, name: "signage" });
        await until(() => chips().includes("signage"), "the Inspector shows the new name", share);
        out.inspected = `${before}, then ${chips().join(" ")}`;
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown",
          { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        await until(() => !document.querySelector(".sq-focus-stage"), "the focused view closed");
        menu("selection.none");

        // The toolbar's search, by the tag's name.
        const field = () => [...document.querySelectorAll("input")]
          .find((i) => i.closest("[class*=search]"));
        const type = (words) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set
            .call(field(), words);
          field().dispatchEvent(new Event("input", { bubbles: true }));
        };
        menu("view.search");
        await until(field, "the search field");
        type("signage");
        const found = await until(() => rows()?.count === 1 && holds(id), "found by its tag");
        await rpc("tags.rename", { id: tag.id, name: "posters" });
        const gone = await until(() => !holds(id), "gone from the search", share);
        out.searched = `${found ? "found" : "not found"}, then ${gone ? "gone" : "still there"}`;

        // Words start in Best Match. Saved so that the newest is not what a person means.
        const titled = {};
        for (const title of ["car", "carved", "cards"]) {
          const note = { kind: "note", text: `Smoke ${title}`, title };
          titled[(await rpc("items.add", { inputs: [note] })).outcomes[0].id] = title;
        }
        const listed = () => Array.from({ length: rows()?.count ?? 0 }, (_, i) => titled[rows().idAt(i)])
          .filter(Boolean).join(" ");
        const lists = async (want, name) => {
          await until(() => listed() === want, name, share);
          return listed();
        };
        type("car");
        const fits = [await lists("car cards carved", "the best match first")];
        menu("order.newest");
        fits.push(await lists("cards carved car", "the newest first"));
        menu("order.best_match");
        await lists("car cards carved", "the best match again");
        const carved = Object.keys(titled).find((id) => titled[id] === "carved");
        await rpc("items.update", { id: carved, title: "The car, carved" });
        fits.push(await lists("carved car cards", "the renamed one first"));
        out.fits = fits.join("; ");
        type("");
        field().blur();
        await until(() => holds(id), "the library after the search");

        // The grid's next two reads are lost on their way: that of the save the change names, and
        // that of its pages, which it makes instead. A note's save makes no picture, so its one
        // `changes` event is all that will ever ask for it.
        const client = window.__squurlBoot.client;
        const call = client.call;
        const refused = [];
        client.call = async (command, ...rest) => {
          const isNext = refused.length === 0
            ? command === "items.get" && rest[0].ids.some((id) => !holds(id))
            : refused.length === 1 && command === "items.query" && rest[0]?.limit >= 1000;
          if (isNext) {
            refused.push(command);
            throw new Error("smoke: this read is lost");
          }
          return call.call(client, command, ...rest);
        };
        try {
          const added = await rpc("items.add", { inputs: [{ kind: "note", text: "Kept in step" }] });
          const from = Date.now();
          const id = added.outcomes[0]?.id;
          out.caughtUp = await until(() => holds(id), "the new note in the grid", share);
          out.ms = Date.now() - from;
          out.refused = refused.join(", ");
        } finally {
          client.call = call;
        }
        return JSON.stringify(out);
        """#
}
