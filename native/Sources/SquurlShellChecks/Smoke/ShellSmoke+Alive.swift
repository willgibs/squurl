import SquurlShell
import WebKit

/// What a window that stays open all day holds on to. A picture, a video, a board and Settings are
/// opened and closed again and again, and what is alive in the page is counted in between: elements,
/// canvases, and what plays. Megabytes would say more and prove less, as WebKit keeps and lets go of
/// memory by its own reckoning; an element that is still alive is one that somebody holds.
extension ShellSmoke {
    private static let aliveMilliseconds = 120_000
    /// Between two counts, and before the first: what is made once and kept is there by then.
    private static let aliveRounds = 4

    static func checkAlive(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let seen = try await evaluate(
            in: host, aliveChecks, ["ceiling": aliveMilliseconds, "rounds": aliveRounds])
        let late = seen["timedOut"] as? [String] ?? []
        let note = late.isEmpty ? "" : "; timed out: \(late.joined(separator: ", "))"
        for (key, name) in [
            ("elements", "elements"), ("canvases", "canvases"), ("media", "videos and sounds"),
        ] {
            let counts = (seen[key] as? [Int]) ?? []
            // One view that is kept may come or go between two counts. What is never let go of is
            // there at each one, and more of it.
            let grows = zip(counts, counts.dropFirst()).allSatisfy { $1 - $0 >= aliveRounds / 2 }
            check(
                "things opened and closed many times leave no more \(name) alive each time",
                counts.count == 3 && !grows && late.isEmpty,
                "\(counts.map(String.init).joined(separator: ", ")) after"
                    + " \(aliveRounds), \(2 * aliveRounds) and \(3 * aliveRounds) times" + note)
        }
    }

    private static let aliveChecks =
        boardTools + #"""
            const emit = (event, payload) =>
              bridge._deliver(JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
            const { client } = window.__squurlBoot;
            const named = async (text) => {
              const id = (await client.call("items.query", { filter: { text } })).rows[0]?.[0];
              if (!id) throw new Error(`${text} is not in the library`);
              return id;
            };

            // Every element made from here on, held weakly.
            let made = [];
            const keep = (el) => (made.push(new WeakRef(el)), el);
            const was = { Image: window.Image };
            for (const name of ["createElement", "createElementNS"]) {
              was[name] = Document.prototype[name];
              Document.prototype[name] = function (...a) { return keep(was[name].apply(this, a)); };
            }
            window.Image = new Proxy(was.Image, { construct: (T, a) => keep(new T(...a)) });

            // WebKit looks for what nobody holds once a page has asked for much memory. These are
            // never written to, so they take none.
            const collect = async () => {
              for (let i = 0; i < 40; i++) {
                for (let k = 0; k < 4; k++) new ArrayBuffer(16 << 20);
                await new Promise((r) => setTimeout(r, 5));
              }
            };
            const count = async () => {
              await collect();
              const loose = made.map((r) => r.deref()).filter((el) => el && !el.isConnected);
              made = made.filter((r) => r.deref());
              const of = (names) => document.querySelectorAll(names).length
                + loose.filter((el) => el.matches(names)).length;
              for (const [key, names] of [["elements", "*"], ["canvases", "canvas"], ["media", "video, audio"]])
                (out[key] ??= []).push(of(names));
            };

            const stage = () => document.querySelector(".sq-focus-stage");
            const look = async (title, id, ready) => {
              emit("shell.showItem", { id });
              await until(() => document.querySelector(".sq-grid [aria-selected='true']")
                ?.getAttribute("aria-label")?.includes(title), `${title} selected`);
              menu("item.openFocused");
              await until(() => stage() && ready(), `${title} open`);
              await until(() => {
                if (!stage()) return true;
                (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown",
                  { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
                return false;
              }, `${title} closed`);
              menu("selection.none");
            };

            const [picture, video] = [await named("Smoke red"), await named("Smoke loop")];
            const { board } = await rpc("boards.create", { name: "Smoke alive", itemIds: [picture, video] });
            const opened = () => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
            const cover = () => document.querySelector(`[data-board="${board.id}"]`);
            const settings = () => document.querySelector("[role='dialog'][aria-label='Settings']");
            try {
              for (let k = 1; k <= 3 * rounds && out.timedOut.length === 0; k++) {
                await look("Smoke red", picture, () => drawn(document.querySelector(".sq-morph-image")));
                await look("Smoke loop", video,
                  () => document.querySelector("video.sq-focus-media[data-shown]"));
                menu("mode.boards");
                await until(cover, "the board's cover");
                cover()?.click();
                await until(() => drawn(opened()?.querySelector("img")), "the board open");
                menu("mode.library");
                await until(() => !document.querySelector(".sq-board-page"), "the board closed");
                emit("shell.settings");
                await until(settings, "Settings open");
                settings()?.querySelector("[aria-label='Close Settings']")?.click();
                await until(() => !settings(), "Settings closed");
                if (k % rounds === 0) await count();
              }
            } finally {
              Document.prototype.createElement = was.createElement;
              Document.prototype.createElementNS = was.createElementNS;
              window.Image = was.Image;
              await rpc("boards.trash", { ids: [board.id] });
              await rpc("boards.deleteForever", { ids: [board.id] });
            }
            return JSON.stringify(out);
            """#
}
