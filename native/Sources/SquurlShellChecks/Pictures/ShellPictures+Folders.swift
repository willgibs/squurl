import AppKit
import SquurlShell
import WebKit

/// Whole folders coming in, on the real core and from a real folder (`seed.json`'s `folder`, which
/// pictures.sh makes, or the one SQUURL_PICTURES_FOLDER names; it is only read). The picker is
/// answered here, so no panel of the system opens; all else is what a person's press does.
extension ShellPictures {
    /// The states of a folder on its way, into an empty library, those of an Eagle library, and at the
    /// end the empty library again. Two more only when they are asked for by name: `folders-film-light` (or `-dark`), every
    /// picture the window can give while it comes in, each named by its time, and `folders-feel`,
    /// what the window's frames, answers and cards did meanwhile, in figures.
    static func folders(_ walk: inout Walk, host: ShellHost, seed: String) async throws {
        let asked = walk.only != nil
        let films = appearances.filter { asked && walk.wants("folders-film-\($0.name)") }
        let feel = asked && walk.wants("folders-feel")
        let eagle = walk.wants(eagleStates)
        guard walk.wants(folderStates) || eagle || !films.isEmpty || feel else { return }
        let named = try? JSONSerialization.jsonObject(with: Data(seed.utf8)) as? [String: Any]
        /// Answers the picker with what the seed has under `name`.
        func give(_ name: String) throws {
            guard let given = named?[name] as? String else {
                throw Unready(message: "the seed names no \(name)")
            }
            let answer = try JSONSerialization.data(
                withJSONObject: ["paths": [given], "folders": [given], "release": NSNull()])
            let picked = String(decoding: answer, as: UTF8.self)
            host.bridge.register("shell.chooseFolders") { _ in picked }
        }
        begin("the tools for folders")
        _ = try await walk.page(folderTools)

        if eagle {
            try give("eagle")
            await walk.everywhere(eagleStates)
            begin("the library empty again")
            _ = try await walk.page("await window.__folders.clear(); return '{}';")
        }
        try give("folder")
        await walk.everywhere(folderStates)
        for (look, appearance) in films {
            begin("folders-film-\(look)")
            NSApplication.shared.appearance = NSAppearance(named: appearance)
            walk.window.appearance = NSAppearance(named: appearance)
            try await film(&walk, look)
        }
        if feel {
            begin("folders-feel")
            let end = ContinuousClock.now + .seconds(900)
            // On a busy Mac the previews wait for everything else: no time counts without this.
            let load = String(format: "%.0f", ShellBench.load())
            let said = try await walk.page(folderFeel, until: end)
            let json = try JSONSerialization.data(withJSONObject: said, options: .sortedKeys)
            print("pictures: folders-feel at load \(load) \(String(decoding: json, as: UTF8.self))")
        }
        begin("the library empty again")
        _ = try await walk.page("await window.__folders.clear(); return '{}';")
    }

    /// Pictures of the window as fast as it gives them, from the press of Bring In until a while
    /// after the end. The page's clock names them, so they are at the speed a person sees.
    private static func film(_ walk: inout Walk, _ look: String) async throws {
        UnseenWindow.hide(walk.window, size: NSSize(width: 1200, height: 800))
        _ = try await walk.page(
            "await window.__folders.ask(); await window.__pics.settle(); return '{}';")
        _ = try await walk.page("window.__folders.go(); return '{}';")
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = true
        var shots: [(Int, NSImage)] = []
        while shots.count < filmMost {
            let at = try await walk.page("return JSON.stringify(window.__folders.at());")
            guard let ms = at["ms"] as? Int, ms < filmMilliseconds else { break }
            shots.append((ms, try await walk.webView.takeSnapshot(configuration: config)))
        }
        for (ms, image) in shots {
            let name = String(format: "folders-film-%05d-%@-default", ms, look)
            let file = walk.folder.appending(path: "\(name).png")
            try ContactSheets.png(of: image, size: walk.webView.bounds.size, ground: walk.window)
                .write(to: file)
            walk.taken.append((name, file))
        }
        _ = try await walk.page("await window.__folders.ended(); return '{}';")
    }
    private static let filmMost = 600
    private static let filmMilliseconds = 8000

    private static func folder(_ code: String) -> String {
        "return JSON.stringify(await (async (P, F) => { \(code) })(window.__pics, window.__folders));"
    }

    /// Each goes on from the one before it, and makes that for itself when it is asked for alone.
    static let folderStates: KeyValuePairs<String, String> = [
        "folders-asked": folder("await F.ask(); return P.done(!!F.panel(), 'no panel');"),
        // Drawn while they come in, so it does not wait for the page to be at rest.
        "folders-coming": folder(
            """
            // From the beginning, also when they came in for the picture before.
            await F.ask();
            await F.until(0.4);
            const bare = F.bare();
            return { ok: F.says(/^Bringing in/), reason: "it had come in before it was drawn",
              ...(bare.length ? { note: `${bare.length} cards in view had no picture yet` } : {}) };
            """),
        "folders-in": folder(
            """
            await F.ended();
            await P.until(() => F.bare().length === 0, 30000);
            return P.done(F.says(/in your library\\./), "the line does not say that they are in");
            """),
        // One of them was given a name since: an undo would take that with it.
        "folders-stay": folder(
            """
            await F.ended();
            await F.rename("Teal chair");
            // The line goes by itself after a while, and the undo is still a person's to ask for.
            P.cmd("history.undo");
            await P.until(() => F.says(/changed since/), 20000);
            return P.done(F.says(/“Teal chair” was changed since/), "the line does not say why");
            """),
        "folders-out": folder(
            """
            await F.ended();
            await F.unname();
            await F.takeBack();
            return P.done(F.says(/library again/), "the line does not say that they are gone");
            """),
    ]

    /// An Eagle library that the Mac shows as a file: what the panel says of it, and its one row in
    /// Activity, by its name.
    static let eagleStates: KeyValuePairs<String, String> = [
        "eagle-asked": folder(
            """
            await F.ask();
            const box = document.querySelector(".sq-move-check");
            return P.done(!!box && !box.checked, "the panel has no box for the stars");
            """),
        "eagle-activity": folder(
            """
            await F.ended();
            const settings = await (async () => { \(settings("activity")) })();
            const rows = P.all(".sq-activity-row").map((row) => row.textContent);
            return rows.some((row) => /the Eagle library “Work”, \\d+ items/.test(row))
              ? JSON.parse(settings) : P.done(false, `Activity says ${rows.join(" | ")}`);
            """),
    ]

    /// `window.__folders`: the picker's answer brought in as a person does it, how far it is, and the
    /// library empty again.
    private static let folderTools = #"""
        const P = window.__pics;
        const grid = () => P.grid();
        const move = async () => (await P.rpc("moves.list", {})).moves[0];
        const line = () => document.querySelector(".sq-move-line[data-open] .sq-move-title");
        const says = (what) => what.test(line()?.textContent ?? "");
        const panel = () => P.all(".sq-move-panel")[0];
        const press = (within, name) =>
          P.press([...document.querySelectorAll(`${within} button`)].find((b) => b.textContent.trim() === name));
        let from = 0;
        let named = null;
        const comes = (is) => is?.state === "moving" || (is?.state === "ended" && is.end === "done");
        const ask = async () => {
          if (panel()) return;
          await clear();
          P.cmd("library.bringIn");
          if (!(await P.until(panel, 60000))) throw new Error("no panel asked about the folder");
        };
        const go = () => { from = performance.now(); press(".sq-move-panel", "Bring In"); };
        const until = async (part) => {
          let is = await move();
          if (!comes(is)) {
            await ask();
            go();
          }
          for (const end = Date.now() + 600000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
            is = await move();
            if (is?.state === "ended" || is?.progress.done >= part * is?.progress.total) return is;
          }
          throw new Error("it did not come in");
        };
        const ended = async () => {
          await until(2);
          await P.until(() => line() && !says(/^Bringing in/), 5000);
        };
        const rename = async (title) => {
          if (named) return;
          const { batchId } = await move();
          const { rows } = await P.rpc("items.query", { filter: { batchId }, sort: "newest", limit: 3 });
          named = (await P.rpc("items.update", { id: rows[1][0], title })).activityId;
        };
        const unname = async () => {
          if (named) await P.rpc("history.undo", { target: { kind: "activity", id: named } });
          named = null;
        };
        const takeBack = async () => {
          const is = await move();
          if (is && is.end !== "taken_back" && is.progress.done > 0)
            await P.rpc("history.undo", { target: { kind: "batch", id: is.batchId } });
          await P.until(() => says(/library again/), 10000);
        };
        const clear = async () => {
          const is = await move();
          if (!is) return;
          await unname();
          if (is.state === "moving" || is.state === "ended") await takeBack();
          await P.rpc("moves.stop", { id: (await move())?.id ?? is.id }).catch(() => {});
          await P.until(() => !line() && !panel(), 10000);
          await P.settle(4000);
        };
        // The cards in view that show no picture.
        const bare = () => {
          const c = grid();
          return (c?.visible ?? []).filter((i) => {
            const r = c.viewportRect(i);
            if (!r || r.y + r.h <= 0 || r.y >= c.viewportH) return false;
            const img = c.elementAt(i)?.querySelector("img");
            return !(img?.complete && img.naturalWidth > 0);
          });
        };
        window.__folders = { ask, go, until, ended, rename, unname, takeBack, clear, says, panel, press, bare,
          move, line, at: () => ({ ms: Math.round(performance.now() - from) }) };
        return "{}";
        """#

    /// Figures of one folder coming in: the frames, how long the window takes to answer a press on a
    /// card, which cards in view moved once they stood there, when the last of them had its picture,
    /// and what the page asked of the core.
    private static let folderFeel = #"""
        const [P, F] = [window.__pics, window.__folders];
        const round = (v) => Math.round(v * 10) / 10;
        const spread = (list) => {
          const s = [...list].sort((a, b) => a - b);
          const at = (p) => round(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0);
          return { n: s.length, median: at(0.5), p95: at(0.95), p99: at(0.99), most: at(1) };
        };
        const client = window.__squurlBoot.client;
        const call = client.call;
        const calls = {};
        client.call = async (command, ...rest) => {
          const began = performance.now();
          try { return await call(command, ...rest); } finally {
            const one = (calls[command] ??= { n: 0, ms: 0, most: 0 });
            const ms = performance.now() - began;
            one.n++; one.ms = round(one.ms + ms); one.most = round(Math.max(one.most, ms));
          }
        };
        const frames = [];
        const slow = [];
        const answers = [];
        const shifts = [];
        let live = true;
        let last = 0;
        let from = 0;
        let bareSince = null;
        const bareFor = [];
        const stood = new Map();
        const look = (now) => {
          const c = P.grid();
          if (!c || c.scroller?.dataset.wave !== undefined || c.animating) return;
          const seen = new Set();
          for (const i of c.visible) {
            const r = c.viewportRect(i);
            if (!r || r.y + r.h <= 0 || r.y >= c.viewportH) continue;
            const id = c.rows.idAt(i);
            seen.add(id);
            const was = stood.get(id);
            if (was && Math.abs(was.x - r.x) + Math.abs(was.y - r.y) + Math.abs(was.h - r.h) > 1 && shifts.length < 60)
              shifts.push([round(now - from), id, round(r.x - was.x), round(r.y - was.y), round(r.h - was.h)]);
            stood.set(id, { x: r.x, y: r.y, h: r.h });
          }
          for (const id of stood.keys()) if (!seen.has(id)) stood.delete(id);
          const bare = F.bare().length;
          if (bare > 0) bareSince ??= now;
          else if (bareSince !== null) { bareFor.push([round(bareSince - from), round(now - bareSince)]); bareSince = null; }
        };
        const tick = (now) => {
          if (last) {
            frames.push(now - last);
            if (now - last > 50) slow.push([round(last - from), round(now - last)]);
          }
          last = now;
          if (!document.querySelector(".sq-shell-start")) mark("startGone");
          look(now);
          if (live) requestAnimationFrame(tick);
        };
        // A press on a card at set times, however busy the page is then, until a frame shows it.
        const pressing = async () => {
          for (let due = performance.now() + 300; live; due += 300) {
            await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
            const c = P.grid();
            const i = c?.visible.find((n) => (c.viewportRect(n)?.y ?? -1) >= 0);
            const card = i === undefined ? null : c.elementAt(i);
            if (!card) continue;
            const was = card.getAttribute("aria-selected");
            if (was === "true") P.cmd("selection.none"); else P.press(card);
            await new Promise((r) => requestAnimationFrame(() => {
              const { port1, port2 } = new MessageChannel();
              port1.onmessage = r;
              port2.postMessage(0);
            }));
            answers.push(performance.now() - due);
            due = Math.max(due, performance.now() - 300);
          }
        };
        const resting = async (ms) => {
          frames.length = 0; answers.length = 0; slow.length = 0; last = 0; live = true;
          requestAnimationFrame(tick);
          const presses = pressing();
          await new Promise((r) => setTimeout(r, ms));
          live = false;
          await presses;
          return { frames: spread(frames), answers: spread(answers) };
        };
        const out = {};
        // When the previews of the first screen, and of all, were there; and when the start went.
        const previews = new Set();
        const when = {};
        const mark = (name) => { when[name] ??= round((performance.now() - from) / 1000); };
        const unheard = window.squurlBridge.subscribe("core.event", (payload) => {
          const e = JSON.parse(payload);
          if (e.event !== "media.ready" || !e.variants.includes("thumbnail")) return;
          for (const id of e.itemIds) previews.add(id);
          mark("first");
          if (previews.size >= 24) mark("24");
          if (previews.size >= 100) mark("100");
        });
        const taken = (part) => {
          out[part] = { frames: spread(frames), late: frames.filter((f) => f > 34).length,
            answers: spread(answers), slow: slow.sort((a, b) => b[1] - a[1]).slice(0, 12), shifts: shifts.splice(0),
            bareFor: bareFor.splice(0).slice(0, 20), calls: structuredClone(calls) };
          for (const key of Object.keys(calls)) delete calls[key];
          frames.length = 0; answers.length = 0; slow.length = 0;
        };
        await F.ask();
        from = performance.now();
        F.go();
        requestAnimationFrame(tick);
        const presses = pressing();
        const is = await F.until(2);
        out.move = { ...is.progress, seconds: round((performance.now() - from) / 1000), found: is.found };
        await P.until(() => !F.says(/^Bringing in/), 20000);
        taken("coming");
        await new Promise((r) => setTimeout(r, 10000));
        taken("after");
        out.previews = when;
        // The person scrolls through it.
        const scroller = P.grid().scroller;
        for (let n = 0; n < 240; n++) {
          scroller.scrollTop += 40;
          await new Promise((r) => requestAnimationFrame(r));
        }
        taken("scrolling");
        scroller.scrollTop = 0;
        const back = performance.now();
        P.cmd("history.undo");
        await P.until(() => F.says(/library again/), 120000);
        out.back = round((performance.now() - back) / 1000);
        taken("going");
        live = false;
        unheard();
        await presses;
        client.call = call;
        out.rest = await resting(3000);
        return JSON.stringify(out);
        """#
}
