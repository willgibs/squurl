import AppKit
import SquurlShell
import WebKit

/// The app's half of `just bench-boards` (native/App/scripts/bench-boards.sh): how large boards feel
/// in the real app on the real core. Started with `--bench-boards <board,board…>` and the bench's own
/// library; a board is `<kind>-<things>`, such as `mix-500`. Its window is ordered in, so frames
/// are drawn and timed, and never seen (`UnseenWindow`). It judges nothing: each measure is one line,
/// `boards<TAB>board<TAB>round<TAB>load<TAB>JSON`.
@MainActor enum ShellBoardsBench {
    struct Options: Sendable {
        /// The boards measured, in this order, each round.
        var boards: [String] = []
        var rounds = 3
        /// Times each board drawn as a picture, and nothing else.
        var pictures = false
        /// Reads the memory before, on and after each board, and nothing else. Whoever started the
        /// app reads it from outside: WebKit's process ids have no public name.
        var memory: URL?
    }

    /// Said when the memory is to be read; the run goes on once `<folder>/<key>` is there.
    static let readMemory = "boards: read the memory now"
    static let size = NSSize(width: 1440, height: 900)

    static func run(host: ShellHost, options: Options) async {
        func say(_ line: String) {
            print(line)
            fflush(stdout)
        }
        guard await host.waitForLoad(), let window = host.window else {
            return say("boards: FAIL the interface did not load")
        }
        let screen = UnseenWindow.orderInOnFastest(window, size: size)
        say("boards\tfact\tscreen\t\(screen)")
        do {
            _ = try await ShellSmoke.evaluate(in: host, tools, [:])
            let made = try await call(host, "seed", ["boards": options.boards])
            say("boards\tfact\tseed\t\(made)")
            let still = try await call(host, "still", [:])
            say("boards\tstill\t0\t\(load())\t\(still)")
            if let folder = options.memory {
                for board in options.boards {
                    for round in 1...options.rounds {
                        for (step, name) in [
                            ("rest", "before"), ("enter", "open"), ("rest", "left"),
                        ] {
                            _ = try await call(host, step, ["board": board])
                            // Memory is given back in its own time.
                            try await Task.sleep(for: .seconds(name == "open" ? 2 : 6))
                            let key = "\(board).\(round).\(name)"
                            say("\(readMemory)\t\(key)")
                            await wait(for: folder.appending(path: key))
                        }
                    }
                }
            } else {
                for round in 1...options.rounds {
                    for board in options.boards {
                        do {
                            let figures = try await call(
                                host, options.pictures ? "picture" : "measure", ["board": board])
                            say("boards\t\(board)\t\(round)\t\(load())\t\(figures)")
                        } catch {
                            // The other boards still have something to say.
                            say("boards: FAIL \(thrownByPage(error))")
                            _ = try await call(host, "rest", [:])
                        }
                    }
                }
            }
        } catch {
            say("boards: FAIL \(thrownByPage(error))")
        }
        // Put back at once or not: screens that change spoil the times of its frames.
        for move in UnseenWindow.moves { say("boards: FAIL \(move.line)") }
        if let why = UnseenWindow.noticed() { say("boards: FAIL a person could notice it: \(why)") }
    }

    private static func load() -> String { String(format: "%.1f", ShellBench.load()) }

    private static func call(
        _ host: ShellHost, _ name: String, _ arguments: [String: Any]
    ) async throws -> String {
        let answer = try await ShellSmoke.evaluate(
            in: host, "return JSON.stringify(await window.__boards.\(name)(given) ?? {});",
            ["given": arguments])
        let data = try JSONSerialization.data(withJSONObject: answer, options: .sortedKeys)
        return String(decoding: data, as: UTF8.self)
    }

    private static func wait(for file: URL) async {
        for _ in 0..<300 where !FileManager.default.fileExists(atPath: file.path) {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    /// What the page does. Every input is an event dispatched to the board as a hand's would come,
    /// one a frame; a frame's time is the distance between two animation frames, and an answer's runs
    /// from the event to the end of the frame that shows it.
    private static let tools = #"""
        const bridge = window.squurlBridge;
        let calls = 0;
        const rpc = async (command, params) => {
          const r = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: `bench-${++calls}`, command, params })));
          if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
          return r.result;
        };
        const menu = (command) => bridge._deliver(
          JSON.stringify([["shell.menuCommand", JSON.stringify({ command })]]));
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        /** The end of the next frame: a message sent in it is delivered once it has been drawn. */
        const drawn = () => new Promise((r) => requestAnimationFrame(() => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => r(performance.now());
          port2.postMessage(0);
        }));
        const until = async (is, name, ms = 60000) => {
          for (const end = performance.now() + ms; !is();) {
            if (performance.now() > end) throw new Error(`never came: ${name}`);
            await frame();
          }
        };
        const round = (v, by = 10) => Math.round(v * by) / by;

        /** Runs `step` in every frame for so long. Frames a second, the longest frame, and how many
            took longer than a frame and a half of this screen. */
        let interval = 1000 / 60;
        const frames = async (ms, step) => {
          const took = [];
          let last = await frame();
          const first = last;
          while (last - first < ms) {
            step?.(last - first);
            const now = await frame();
            took.push(now - last);
            last = now;
          }
          const sorted = [...took].sort((a, b) => a - b);
          return {
            fps: round((1000 * took.length) / (last - first)),
            longest: round(sorted.at(-1)),
            late: round((100 * took.filter((t) => t > interval * 1.5).length) / took.length),
          };
        };

        // ---------------------------------------------------------------- the boards

        const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        const nodeID = () => "nod_0" + Array.from(crypto.getRandomValues(new Uint8Array(25)),
          (b) => LETTERS[b % 32]).join("");
        const [CELL_W, CELL_H] = [280, 240];
        const WORDS = ("a warmer red for the spring poster somewhere between brick and vermilion the " +
          "woodblock prints have it try those before the swatch book").split(" ");
        const words = (i, n) => Array.from({ length: n }, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length])
          .join(" ") + ` ${i}`;
        const KINDS = {
          photos: () => "photo",
          notes: (i) => (i % 2 ? "note" : "link"),
          texts: () => "text",
          pages: () => "page",
          // As a full board of a person's might be: pictures first, words and marks among them.
          mix: (i) => (i % 100 === 0 ? "frame" : i % 25 === 7 ? "arrow" : i % 7 === 3 ? "text"
            : i % 11 === 5 ? "note" : i % 13 === 6 ? "link" : i % 17 === 8 ? "color"
            : i % 19 === 4 ? "page" : "photo"),
        };
        const parse = (name) => { const [kind, n] = name.split("-"); return { kind, n: Number(n) }; };

        const source = {};
        const addAll = async (inputs) => {
          const ids = [];
          for (let i = 0; i < inputs.length; i += 100) {
            const { outcomes } = await rpc("items.add", { inputs: inputs.slice(i, i + 100) });
            ids.push(...outcomes.map((o) => o.id));
          }
          return ids;
        };
        const sources = {
          // The oldest first: those are the large ones.
          photo: async () =>
            (await rpc("items.query", { filter: { kinds: ["image"] }, limit: 5000 })).rows
              .map(([id, w, h]) => ({ id, r: w / h })).reverse(),
          note: async (n) => (await addAll(Array.from({ length: n }, (_, i) =>
            ({ kind: "note", text: words(i, 6 + (i % 5) * 12) })))).map((id) => ({ id, r: 1.4 })),
          link: async (n) => (await addAll(Array.from({ length: n }, (_, i) =>
            ({ kind: "url", url: `https://example.com/bench/${i}`, title: words(i, 5) }))))
            .map((id) => ({ id, r: 1.6 })),
          async page() {
            const g = Object.assign(document.createElement("canvas"), { width: 1200, height: 750 }).getContext("2d");
            const inputs = Array.from({ length: 300 }, (_, i) => {
              g.fillStyle = `hsl(${(i * 47) % 360} 40% ${i % 3 ? 92 : 18}%)`;
              g.fillRect(0, 0, 1200, 750);
              for (let k = 0; k < 24; k++) {
                g.fillStyle = `hsl(${(i * 31 + k * 15) % 360} 60% ${30 + k}%)`;
                g.fillRect(60 + (k % 6) * 180, 80 + Math.floor(k / 6) * 150, 40 + ((i + k) % 7) * 18, 90);
              }
              return { kind: "url", url: `https://example.org/bench/${i}`, title: words(i, 4),
                picture: { base64: g.canvas.toDataURL("image/jpeg", 0.8).split(",")[1] } };
            });
            return (await addAll(inputs)).map((id) => ({ id, r: 1.35 }));
          },
        };
        const things = async (kind, i) => {
          source[kind] ??= await sources[kind](1000);
          const all = source[kind];
          if (all.length === 0) throw new Error(`no ${kind} in the library`);
          return all[i % all.length];
        };

        const make = async (name) => {
          const { kind, n } = parse(name);
          const across = Math.ceil(Math.sqrt((n * 1.6 * CELL_H) / CELL_W));
          const nodes = [];
          let held = null;
          for (let i = 0; i < n; i++) {
            const [cx, cy] = [(i % across) * CELL_W, Math.floor(i / across) * CELL_H];
            const what = KINDS[kind](i);
            const node = { id: nodeID(), x: cx, y: cy, w: 220, h: 160 };
            if (what === "text") {
              const long = 3 + (i % 4) * 4;
              Object.assign(node, { h: 28 * Math.ceil(long / 4), text: { text: words(i, long),
                size: ["s", "m", "l"][i % 3], face: ["sans", "serif", "mono"][i % 3] } });
            } else if (what === "color") node.color = { color: `#${((i * 7919) % 0xffffff).toString(16).padStart(6, "0")}` };
            else if (what === "arrow") Object.assign(node, { h: 80, arrow: { start: "top_left", bend: 0.2 } });
            else if (what === "frame") {
              // Round the next things in its row, which it holds.
              const count = Math.min(5, across - (i % across), n - i);
              Object.assign(node, { x: cx - 12, y: cy - 12, w: count * CELL_W - 24, h: CELL_H - 8,
                frame: { title: words(i, 2) } });
              held = { id: node.id, last: i + count - 1 };
            } else {
              const { id, r } = await things(what, i);
              const [w, h] = r > 240 / 200 ? [240, 240 / r] : [200 * r, 200];
              Object.assign(node, { w: Math.max(40, Math.round(w)), h: Math.max(40, Math.round(h)), item: { itemId: id } });
              if (what === "note" || what === "link") Object.assign(node, { w: 230, h: 165 });
            }
            if (held && i <= held.last && what !== "frame") node.frameId = held.id;
            nodes.push(node);
          }
          const { board } = await rpc("boards.create", { name });
          for (let i = 0; i < n; i += 1000)
            await rpc("boards.applyOps", { id: board.id, ops: nodes.slice(i, i + 1000).map((node) => ({ op: "add", node })) });
          return board.id;
        };

        const ids = {};
        const all = async () => {
          for (const b of (await rpc("boards.list", {})).boards) ids[b.name] = b.id;
        };
        const seed = async ({ boards }) => {
          const t0 = performance.now();
          await all();
          let made = 0;
          for (const name of boards) if (!ids[name]) { ids[name] = await make(name); made++; }
          // Said again until it is heard: the page may be up before it listens.
          while (!document.querySelector(".sq-boards-list")) {
            menu("mode.boards");
            await sleep(500);
          }
          await until(() => boards.every((b) => cover(b)), "the covers");
          return { made, seconds: round((performance.now() - t0) / 1000) };
        };

        // ---------------------------------------------------------------- the page

        const cover = (name) => document.querySelector(`[data-board="${ids[name]}"]`);
        const page = () => document.querySelector(".sq-board-page:not([data-leaving])");
        const root = () => page()?.querySelector(".sq-board");
        const at = () => new DOMMatrixReadOnly(root().querySelector(".sq-board__world").style.transform);
        const unloaded = (el) => [...el.querySelectorAll(".sq-node img")].some((i) => !(i.complete && i.naturalWidth > 0));
        const done = (el) => !("mounting" in el.dataset) && !("moving" in el.dataset) && !unloaded(el);

        const rest = async () => {
          if (document.querySelector(".sq-board-page")) await leave();
          await sleep(300);
          return {};
        };
        const leave = async () => {
          const t0 = performance.now();
          menu("mode.boards");
          await until(() => !document.querySelector(".sq-board-page"), "the board closed");
          return round(performance.now() - t0);
        };

        /** The screen's own rate, while nothing is on and nothing moves. */
        const still = async () => {
          await sleep(1500);
          const first = await frames(1500);
          interval = 1000 / first.fps;
          return first;
        };

        const enter = async ({ board }) => {
          const { kind, n } = parse(board);
          cover(board).scrollIntoView({ block: "center" });
          await sleep(500);
          const words = Array.from({ length: n }, (_, i) => KINDS[kind](i)).filter((k) => k === "text").length;
          const out = {};
          let longest = 0;
          let last = await frame();
          const t0 = performance.now();
          cover(board).click();
          let quiet = null;
          for (;;) {
            const now = await frame();
            longest = Math.max(longest, now - last);
            last = now;
            const t = performance.now() - t0;
            if (t > 90000) throw new Error(`${board} was never complete`);
            const el = root();
            if (!el) continue;
            const mounted = Number(el.dataset.mounted ?? 0);
            if (mounted > 0 || "far" in el.dataset) out.first ??= round(t);
            // Everything has its place: a picture may still be only its color.
            if ("far" in el.dataset ? mounted >= words : mounted >= n) out.placed ??= round(t);
            if (!done(el)) quiet = null;
            else {
              quiet ??= t;
              if (t - quiet > 300) break;
            }
          }
          out.complete = round(quiet);
          out.openLongest = round(longest);
          return out;
        };

        const wheel = (dx, dy, more) => {
          const r = root().getBoundingClientRect();
          root().dispatchEvent(new WheelEvent("wheel", { deltaX: dx, deltaY: dy, bubbles: true, cancelable: true,
            clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, ...more }));
        };
        /** Slow enough for a hand, there and back, so that things come and go at the edges. */
        const pan = (ms = 1500) => {
          let before = 0;
          return frames(ms, (t) => {
            const by = Math.min(50, t - before) * 1.6 * (t < ms / 2 ? 1 : -1);
            before = t;
            wheel(by, by / 3);
          });
        };
        const settled = async () => {
          await sleep(250);
          await until(() => root() && done(root()), "the board at rest", 20000);
        };
        const zoomTo = async (to) => {
          for (let i = 0; i < 80; i++) {
            const by = -100 * Math.log(to / at().a);
            if (Math.abs(by) < 0.5) break;
            wheel(0, Math.max(-25, Math.min(25, by)), { ctrlKey: true });
            await drawn();
          }
          await settled();
        };
        const pinch = (from, to, ms = 1200) => {
          let was = from;
          return frames(ms, (t) => {
            const k = t / ms < 0.5 ? (t / ms) * 2 : 2 - (t / ms) * 2;
            const zoom = Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * k);
            wheel(0, -100 * Math.log(zoom / was), { ctrlKey: true });
            was = zoom;
          });
        };

        const pointer = (type, x, y, more) => {
          const target = document.elementFromPoint(x, y) ?? root();
          (root().contains(target) ? target : root()).dispatchEvent(new PointerEvent(type, { pointerId: 1,
            pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0,
            buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true, ...more }));
        };
        /** Where in the window the middle of a thing is that no control covers. */
        const inView = (nodes) => {
          const [v, r] = [at(), root().getBoundingClientRect()];
          return nodes.filter((n) => !n.arrow && !n.frame).map((n) => ({
            x: r.left + v.e + (n.x + n.w / 2) * v.a, y: r.top + v.f + (n.y + Math.min(n.h, 30) / 2) * v.a }))
            .filter((p) => p.x > 60 && p.y > 90 && p.x < r.width - 60 && p.y < r.height - 110);
        };
        /** Drags what is chosen by the thing at `p`: the first answer, the frames, and the landing. */
        const drag = async (p, ms = 1000) => {
          pointer("pointerdown", p.x, p.y);
          await drawn();
          let t0 = performance.now();
          pointer("pointermove", p.x + 6, p.y);
          const answer = (await drawn()) - t0;
          const moved = await frames(ms, (t) => pointer("pointermove",
            p.x + 6 + 90 * Math.sin((t / ms) * Math.PI), p.y + 60 * Math.sin((t / ms) * Math.PI)));
          t0 = performance.now();
          pointer("pointerup", p.x + 6, p.y);
          const landed = (await drawn()) - t0;
          return { answer: round(answer), landed: round(landed), ...moved };
        };

        /**
         * The board opened again and presented by its own button: the way to the first stop, to the
         * next three, to the last, back and there again. At each it stands still for a moment, as
         * for someone who looks; a way is timed with the moment after it, when pictures sharpen.
         */
        const show = async ({ board }) => {
          await enter({ board });
          const press = (key) => window.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
          const shown = () => document.querySelector(".sq-board-show");
          const way = async (act) => {
            await sleep(1200);
            act();
            const took = await frames(1900);
            await until(() => done(root()), "the stop at rest", 20000);
            return took;
          };
          const out = {};
          out.begin = await way(() => page().querySelector('button[aria-label="Present"]').click());
          if (!shown()) throw new Error("the board was not presented");
          const next = [];
          for (let i = 0; i < 3; i++) next.push(await way(() => press("ArrowRight")));
          out.next = next.sort((a, b) => b.longest - a.longest)[0];
          out.last = await way(() => press("End"));
          out.first = await way(() => press("Home"));
          out.again = await way(() => press("End"));
          press("Escape");
          await until(() => !shown(), "the show ended");
          await settled();
          await leave();
          return out;
        };

        const measure = async ({ board }) => {
          const { nodes } = await rpc("boards.get", { id: ids[board] });
          const out = await enter({ board });
          const fitted = at().a;
          out.zoom = round(fitted, 1000);
          out.panAll = await pan();
          await settled();
          // As many things in view as are elements again once the board is seen from far (`NEAR` in
          // far.ts), then at their own size.
          await zoomTo(Math.max(fitted, Math.sqrt((1440 * 900) / (75 * CELL_W * CELL_H))));
          out.elements = !("far" in root().dataset);
          out.panMany = await pan();
          await settled();
          // Half of what is in view in the hand, all of it elements: the most a drag has to move.
          const some = inView(nodes).slice(0, 50);
          for (const p of some) {
            pointer("pointerdown", p.x, p.y, { shiftKey: true });
            pointer("pointerup", p.x, p.y, { shiftKey: true });
          }
          await drawn();
          out.chosen = Number(root().dataset.selected);
          out.drag50 = await drag(some.at(-1));
          await sleep(600);
          root().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          await zoomTo(1);
          out.panNear = await pan();
          await settled();
          await zoomTo(fitted);
          out.pinch = await pinch(fitted, 1);
          await settled();
          await zoomTo(fitted);

          root().focus();
          let t0 = performance.now();
          menu("selection.all");
          out.chooseAll = round((await drawn()) - t0);
          out.chosenAll = Number(root().dataset.selected);
          const middle = inView(nodes);
          out.dragAll = await drag(middle[middle.length >> 1]);
          await sleep(1200);
          root().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          await settled();
          out.leave = await leave();
          out.show = await show({ board });
          return out;
        };

        const picture = async ({ board }) => {
          const out = {};
          for (const [key, more] of [["agent", { maxSide: 1536 }], ["full", { scale: 1 }]]) {
            const t0 = performance.now();
            try {
              const p = await rpc("boards.picture", { id: ids[board], background: "light", ...more });
              out[`${key}Pixels`] = `${p.width}x${p.height}`;
            } catch (e) {
              out[`${key}Failed`] = String(e.message).slice(0, 200);
            }
            out[key] = round((performance.now() - t0) / 1000);
          }
          return out;
        };

        window.__boards = { seed, still, rest, enter, measure, picture };
        return "{}";
        """#
}
