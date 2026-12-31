import AppKit
import SquurlIPC
import SquurlService
import SquurlShell
import WebKit

/// One state for each thing a person can do that the main walk never comes by: a board on its way out
/// or presented, a stack of screenshots, a collection that takes what is saved, an agent app that asks.
/// They make what they need after the others are drawn, and take it away again.
extension ShellPictures {
    static func features(
        _ walk: inout Walk, host: ShellHost, seed: String,
        service: Task<AppService?, Never>?
    ) async throws {
        let sight = appearances.contains { walk.wants("in-sight-\($0.name)-default") }
        let agents = walk.wants(agentAsks) || walk.wants(agentStates)
        let lifts = walk.wants(liftedStates) || walk.wants(liftedFiles)
        guard walk.wants(featureStates) || sight || agents || lifts else { return }
        let named =
            (try? JSONSerialization.jsonObject(with: Data(seed.utf8)) as? [String: Any]) ?? [:]
        let given = try JSONSerialization.data(
            withJSONObject: ["paths": [named["stranger"] ?? ""], "release": NSNull()])
        let picked = String(decoding: given, as: UTF8.self)
        // What the system's panel would answer, and what a drop carries.
        for command in ["shell.chooseFiles", "shell.takeDrop"] {
            host.bridge.register(command) { _ in picked }
        }
        begin("making what the states of the features show")
        let made = try await walk.page(featuresReady, ["seed": seed])
        if made["ok"] as? Bool != true {
            walk.missing.append("\(currentStep): \(made["reason"] as? String ?? "failed")")
        }
        await walk.keepIDs()
        await walk.everywhere(featureStates)
        if lifts { await lifted(&walk, host: host) }
        if sight { await inSight(&walk, host: host) }
        if agents { await agentApp(&walk, service: service?.value) }
        begin("taking away what the states of the features showed")
        _ = try await walk.page(featuresGone)
    }

    /// Goes back to a library without what the other states here made, and then `code`, with `F` for the
    /// ids that `featuresReady` left.
    static func feature(_ code: String) -> String {
        """
        const P = window.__pics; const I = window.__picsIds; const F = I.features;
        return JSON.stringify(await (async () => {
          if (!F) return P.done(false, "what it shows was not made");
          if ((await P.rpc("collections.list", {})).savesTo) await P.rpc("collections.saveHere", { id: null });
          // A message stays for a while, and is not this state's.
          for (const b of P.all('.sq-toast [aria-label="Dismiss"]')) b.click();
          \(code)
        })());
        """
    }

    /// The board of `which`, open and at rest, then `more`.
    static func featureBoard(_ which: String, _ more: String) -> String {
        feature(
            """
            P.cmd("mode.boards");
            const cover = () => document.querySelector(`[data-board="${\(which)}"]`);
            if (!(await P.until(cover))) return P.done(false, "no cover for the board");
            cover().click();
            const open = () => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
            if (!(await P.until(open))) return P.done(false, "the board did not open");
            await P.settle();
            const board = open();
            const wake = () => window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
            wake();
            \(more)
            """)
    }

    /// The library, played from its first row that is `which`, and paused there.
    private static func played(_ which: String) -> String {
        feature(
            """
            P.cmd("view.all");
            const row = () => P.grid()?.rows.rows.find(\(which));
            if (!(await P.until(row, 8000))) return P.done(false, "it is not in the grid");
            await P.settle(3000);
            const ctl = P.grid();
            ctl.setSelection(ctl.selection.union([row()[0]]));
            P.cmd("view.play");
            const layer = () => P.all(".sq-play")[0];
            const stands = () => P.all('.sq-play [data-phase="stands"] img:not([data-waits])').length > 0;
            if (!(await P.until(() => layer() && stands(), 10000))) return P.done(false, "nothing is played");
            P.key(" ", layer());
            // The one that comes next is made ready meanwhile.
            await P.settle();
            const move = (x) => layer().dispatchEvent(
              new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: 300, pointerType: "mouse" }));
            for (const x of [300, 340]) move(x);
            const r = await P.done();
            move(380);
            return r;
            """)
    }

    /// The panel the board goes out by, at one of its formats, then `more`.
    private static func export(as format: String, _ more: String) -> String {
        """
        document.querySelector('[aria-label="Export"]')?.click();
        const small = () => document.querySelector(".sq-board-export-picture");
        if (!(await P.until(small, 3000))) return P.done(false, "the panel did not open");
        P.press(P.named(".sq-board-export *", "\(format)"));
        \(more)
        const there = () => P.all(".sq-board-export-picture img").every((i) => i.complete);
        return P.done(await P.until(there, 5000), "a picture in the small one did not load");
        """
    }

    static let featureStates: KeyValuePairs<String, String> = [
        "board-export-pdf": featureBoard(
            "I.boardWorked",
            export(
                as: "PDF",
                """
                if (!(await P.until(() => /PDF/.test(document.querySelector(".sq-board-export")?.textContent ?? "")
                  && !P.named(".sq-board-export *", "Size"), 3000))) return P.done(false, "PDF was not chosen");
                """)),
        // It plays there, so it is held once it rests at its first place.
        "board-export-movie": featureBoard(
            "I.boardFramed",
            export(
                as: "Movie",
                """
                const button = (name) => document.querySelector(`.sq-board-export-play [aria-label="${name}"]`);
                if (!(await P.until(() => button("Pause"), 3000))) return P.done(false, "the movie does not play");
                button("Pause").click();
                if (!(await P.until(() => /second|minute|:/.test(document.querySelector(".sq-board-export-facts")?.textContent ?? ""), 8000)))
                  return P.done(false, "it does not say how long it is");
                """)),
        "board-take": featureBoard(
            "F.board",
            """
            const node = document.querySelector(`.sq-board-page [data-node-id="${F.taken}"]`);
            if (!node) return P.done(false, "the picture is not on the board");
            P.key("Tab", board);
            for (let i = 0; i < 8 && !document.querySelector(`[data-node-id="${F.taken}"][data-selected], [data-node-id="${F.taken}"][aria-selected="true"]`); i++) {
              P.key("Tab", board);
              await P.settle(500, 100);
            }
            if (!(await P.until(() => P.named(".sq-board-bar-inside *", "Take…") || P.all("[aria-label^='Take']")[0], 3000)))
              return P.done(false, "a chosen picture has no Take in its bar");
            P.key("w", board);
            return P.done(await P.until(() => P.all(".sq-take-panel").length, 3000), "W did not open what to take");
            """),
        "board-presented": featureBoard(
            "I.boardFramed",
            """
            P.cmd("board.present");
            const show = () => P.all(".sq-board-show")[0];
            if (!(await P.until(show, 8000))) return P.done(false, "the board is not presented");
            await P.settle();
            // The bar comes under a pointer that moves, and leaves again after a while.
            for (const x of [300, 340]) show().dispatchEvent(
              new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: 300, pointerType: "mouse" }));
            const r = await P.done();
            show().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 380, clientY: 300, pointerType: "mouse" }));
            return r;
            """),
        // A picture and then a page far taller than the window, each held where it stands, with the bar.
        "play": played("([id]) => id === I.picture"),
        "play-page": played("([, w, h]) => w > 0 && h > 3 * w"),
        "hidden-collection": feature(
            """
            P.cmd("view.hidden");
            return P.done(await P.until(() => P.all(".sq-hidden-shelves img").length > 1, 8000),
              "Hidden has no collection with its pictures on top");
            """),
        // What was added the last time goes first, or the core would say that it has it.
        "saves-here": feature(
            """
            const { rows } = await P.rpc("items.query", { filter: { collectionIds: [F.show], scope: "all" }, limit: 50 });
            const before = rows.map((r) => r[0]).filter((id) => !F.showItems.includes(id));
            if (before.length) {
              await P.rpc("items.trash", { ids: before });
              await P.rpc("items.deleteForever", { ids: before });
            }
            await P.rpc("collections.saveHere", { id: F.show });
            const row = () => document.querySelector(`.sq-shell-rail a[href="#collection:${F.show}"]`);
            if (row()) row().click();
            else {
              P.cmd("mode.collections");
              const link = () => P.named("a, [role=link]", "Trade Show,");
              if (!(await P.until(link))) return P.done(false, "no way to Trade Show");
              link().click();
            }
            if (!(await P.until(() => P.all(".sq-saves").length, 5000)))
              return P.done(false, "its head does not say that new items go here");
            await P.settle(4000);
            const add = P.all("button").find((b) => b.textContent.trim() === "Add" || b.matches(".sq-shell-add-icon"));
            if (!add) return P.done(false, "no Add in the toolbar");
            add.click();
            await P.until(P.popped, 1000);
            const files = P.all("[role=menuitem]").find((m) => /Files|Pictures|Add/.test(m.textContent));
            if (files) P.press(files);
            const said = () => P.all(".sq-toast").map((t) => t.textContent).join(" / ");
            const named = await P.until(() => /Trade Show/.test(said()), 8000);
            return P.done(named, `no message says where it was saved, but: ${said()}`);
            """),
        "inbox-stack": feature(
            """
            P.cmd("view.inbox");
            return P.done(await P.until(() => P.all('.sq-grid [aria-label*="screenshots of Harbor"]').length, 8000),
              "the screenshots of Harbor are no stack in the Inbox");
            """),
        "inbox-stack-open": feature(
            """
            P.cmd("view.inbox");
            const stack = () => P.all('.sq-grid [aria-label*="screenshots of Harbor"]')[0];
            if (!(await P.until(stack, 8000))) return P.done(false, "no stack in the Inbox");
            await P.settle(3000);
            stack().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            await P.settle(1000, 150);
            P.cmd("item.openFocused");
            return P.done(await P.until(() => P.all(".sq-shell-head[data-run]").length, 5000), "the stack did not open");
            """),
        // As Finder drags a picture over the window and lets it go on the search.
        "find-like": feature(
            """
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(new File([new Uint8Array(8)], "picture.webp", { type: "image/webp" }));
            const fire = (type, at = { clientX: innerWidth / 2, clientY: innerHeight / 2 }) => document.body.dispatchEvent(
              new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }));
            fire("dragenter");
            fire("dragover");
            const field = () => document.querySelector(".sq-find-field");
            if (!(await P.until(field, 3000))) return P.done(false, "the search does not offer to take the picture");
            const r = field().getBoundingClientRect();
            const on = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
            fire("dragover", on);
            fire("drop", on);
            const found = () => /picture/.test(document.querySelector(".sq-shell-view-line")?.textContent ?? "");
            return P.done(await P.until(found, 20000), "nothing says what it looks like");
            """),
        "focus-maker": feature(
            """
            const r = await P.focus(I.picture);
            if (!r.ok) return r;
            const line = () => P.all(".sq-shell-inspector .sq-inspector-maker").length > 0;
            if (!line()) P.cmd("focus.inspector");
            if (!(await P.until(line, 5000))) return P.done(false, "the Inspector does not say who made it");
            await P.until(() => !P.all(".sq-shell-inspector [aria-busy=true]").length, 30000);
            P.stir();
            return P.done();
            """),
        "maker-search": feature(
            """
            const r = await P.focus(I.picture);
            if (!r.ok) return r;
            const name = () => P.all(".sq-shell-inspector .sq-inspector-maker .sq-shell-link")[0];
            if (!name()) P.cmd("focus.inspector");
            if (!(await P.until(name, 5000))) return P.done(false, "there is no name of its maker to press");
            // The whole library comes back where the picture was looked at.
            window.__picsShown = true;
            name().click();
            const count = () => P.grid()?.rows.count;
            return P.done(await P.until(() => !document.querySelector(".sq-focus-stage") && count() === F.made.length, 8000),
              `${count()} show, not the ${F.made.length} by them`);
            """),
        "kept-search": feature(
            """
            P.cmd("mode.collections");
            // In a narrow window the sidebar is away until it is asked for.
            const show = P.all(".sq-shell-rail-show")[0];
            if (show) show.click();
            const link = () => P.all(`.sq-shell-rail a[href="#search:${F.search}"]`)[0];
            if (!(await P.until(link))) return P.done(false, "the kept search is not in the page");
            link().click();
            window.__picsShown = true;
            return P.done(await P.until(() => P.all(".sq-search-title").length && P.grid()?.rows.count > 0, 8000),
              "the kept search did not open");
            """),
        // Held at one of its frames, with the line that goes through them.
        "focus-video": feature(
            """
            if (!F.video) return P.done(false, "the video was not added");
            window.__picsShown = true;
            P.emit("shell.showItem", { id: F.video });
            await P.until(() => P.all(".sq-grid [aria-selected='true']").length > 0, 5000);
            P.cmd("item.openFocused");
            const video = () => [...document.querySelectorAll("video")].find((v) => !v.closest(".sq-grid"));
            if (!(await P.until(() => video()?.readyState >= 2, 10000))) return P.done(false, "the video has no frame");
            // The video itself says which frame is drawn; the number in its bar is the one asked for.
            let drawn = 0;
            const hear = (_, frame) => {
              drawn = frame.mediaTime;
              video()?.requestVideoFrameCallback(hear);
            };
            video().requestVideoFrameCallback(hear);
            // Paused before it has begun to play, WebKit draws no other frame of it until it plays.
            if (!(await P.until(() => drawn > 0.2, 10000))) return P.done(false, "the video does not play");
            const button = (name) => P.all(`.sq-focus-bar [aria-label="${name}"]`)[0];
            P.stir();
            if (await P.until(() => button("Pause"), 3000)) button("Pause").click();
            if (!(await P.until(() => video().paused, 3000))) return P.done(false, "the video cannot be paused");
            // By the player's own line of time, with the line for its frames open.
            P.key(".");
            const line = () => P.all(".sq-focus-track")[0];
            const frame = () => Number(P.all(".sq-focus-closely")[0]?.textContent.match(/\\d+/)?.[0] ?? 0);
            if (!(await P.until(() => frame() > 0 && line(), 5000))) return P.done(false, "the line for its frames did not open");
            // Its middle looks as its beginning does; the last quarter as nothing before it.
            P.press(line(), 0.75);
            if (!(await P.until(() => frame() > 50 && drawn > 2, 15000)))
              return P.done(false, `the video says frame ${frame()} and shows ${drawn.toFixed(2)} s, not its last quarter`);
            P.stir();
            const bar = P.all(".sq-focus-bar")[0];
            if (!bar) return P.done(false, "the video has no bar");
            bar.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
            return P.done(await P.until(() => P.all(".sq-focus-closely").length, 3000), "the line for its frames did not open");
            """),
        // Two moments of it pointed at, and the second one pressed: the video stands there.
        "focus-video-details": feature(
            """
            if (!F.video) return P.done(false, "the video was not added");
            await P.point(F.video, [
              { moment: 0.6, at: [0.1, 0.2, 0.3, 0.3], words: "The first frame that reads on its own" },
              { moment: 1.8, at: [0.45, 0.35, 0.3, 0.35], words: "Everything rests here before it turns back" }]);
            // Not by P.focus: a video that plays is never still, which that waits for.
            window.__picsShown = true;
            P.emit("shell.showItem", { id: F.video });
            await P.until(() => P.all(".sq-grid [aria-selected='true']").length > 0, 5000);
            P.cmd("item.openFocused");
            if (!(await P.until(() => P.all(".sq-focus-bar").length, 8000))) return P.done(false, "the video did not open");
            const shown = () => P.all(".sq-shell-inspector .sq-shell-details").length > 0;
            if (!shown()) P.cmd("focus.inspector");
            if (!(await P.until(shown, 4000))) return P.done(false, "the Inspector did not open");
            const rows = () => P.all(".sq-pointed-crop");
            if (!(await P.until(() => rows().length === 2, 5000))) return P.done(false, `${rows().length} of 2 details are in the list`);
            P.press(rows()[1]);
            const marks = () =>
              [...document.querySelectorAll(".sq-pointed-mark")].some((m) => Number(m.style.opacity) > 0);
            if (!(await P.until(marks, 5000))) return P.done(false, "no corners show on the video");
            P.stir();
            return P.done();
            """),
    ]

    /// Makes what they show. The pictures are the seed's: makers for a few, two collections, a kept
    /// search, a board whose pictures say what they are there for; and a run of screenshots and a video.
    private static let featuresReady = #"""
        const P = window.__pics; const I = window.__picsIds; const s = JSON.parse(seed);
        const add = async (inputs) => (await P.rpc("items.add", { inputs })).outcomes.map((o) => o.id);
        try {
          const pictures = I.homes.map(([id]) => id).filter(Boolean);
          const F = {};
          F.made = [pictures[0], ...pictures.slice(3, 8)];
          for (const id of F.made) await P.rpc("items.update", { id, author: "Studio Quarterdeck" });

          const made = async (name, itemIds) => {
            const { collection } = await P.rpc("collections.create", { name });
            await P.rpc("collections.addItems", { id: collection.id, itemIds });
            return collection.id;
          };
          F.hidden = await made("Northlight, not yet public", pictures.slice(10, 18));
          await P.rpc("collections.hide", { id: F.hidden });
          F.hiddenItem = pictures[19];
          await P.rpc("items.hide", { ids: [F.hiddenItem] });
          F.showItems = pictures.slice(20, 26);
          F.show = await made("Trade Show", F.showItems);

          F.search = (await P.rpc("searches.create",
            { name: "By Quarterdeck", words: "quarterdeck", conditions: [{ type: "kinds", kinds: ["image"] }] })).search.id;

          const { board } = await P.rpc("boards.create", { name: "Label" });
          F.board = board.id;
          const shown = (await P.rpc("items.get", { ids: pictures.slice(26, 30) })).items;
          const takes = [
            { kinds: ["type"], words: "how the letters sit on the line" }, { kinds: ["color", "mood"] },
            { kinds: ["not_this"], words: "too loud" }, null];
          const { nodes } = await P.rpc("boards.applyOps", { id: board.id, ops: shown.map((item, i) => ({ op: "add",
            node: { x: i * 340, y: 0, w: 300, item: { itemId: item.id, ...(takes[i] ? { take: takes[i] } : {}) } } })) });
          F.taken = nodes[0].id;

          // Three things to be lifted out of their pictures, each a little over the next.
          F.things = await add(s.things.map(({ path, title }) => ({ kind: "file", path, title })));
          const { board: living } = await P.rpc("boards.create", { name: "By the window" });
          F.lifts = living.id;
          const places = [{ x: 0, y: 0, h: 460, crop: { x: 0, y: 0, w: 0.68, h: 1 } }, { x: 180, y: 0, h: 480 }, { x: 330, y: 10, h: 500 }];
          for (const end = Date.now() + 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 250)))
            if (!(await P.records(F.things)).some((i) => i.analysis === "pending")) break;
          const records = await P.records(F.things);
          F.liftNodes = (await P.rpc("boards.applyOps", { id: living.id, ops: F.things.map((itemId, i) => {
            const { width, height } = records.find((r) => r.id === itemId);
            const { crop, ...place } = places[i];
            const w = Math.round(place.h * (width / height) * (crop?.w ?? 1));
            return { op: "add", node: { ...place, w, item: { itemId, ...(crop ? { crop } : {}) } } };
          }) })).nodes.map((n) => n.id);

          F.shots = await add(s.shots.map((x) => ({ kind: "file", path: x.path, sourceTitle: x.app })));
          [F.video] = await add([{ kind: "file", path: s.reel, title: "Radio, tuning" }]);
          I.features = F;
          for (const end = Date.now() + 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 250)))
            if (!(await P.records([F.video, ...F.shots])).some((i) => i.analysis === "pending")) break;
          return JSON.stringify({ ok: ![F.video, ...F.shots, ...F.things].some((id) => !id), reason: "a file was not added" });
        } catch (e) { return JSON.stringify({ ok: false, reason: String(e?.message ?? e) }); }
        """#

    /// The library as the main walk left it, for the states after these.
    private static let featuresGone = #"""
        const P = window.__pics; const F = window.__picsIds.features;
        await P.home();
        if (!F) return "{}";
        await P.rpc("collections.saveHere", { id: null });
        const { rows } = await P.rpc("items.query", { filter: { collectionIds: [F.show], scope: "all" }, limit: 50 });
        const added = rows.map((r) => r[0]).filter((id) => !F.showItems.includes(id));
        const ids = [...F.shots, ...F.things, F.video, ...added].filter(Boolean);
        await P.rpc("items.trash", { ids });
        await P.rpc("items.deleteForever", { ids });
        await P.rpc("collections.unhide", { id: F.hidden });
        await P.rpc("items.unhide", { ids: [F.hiddenItem] });
        for (const id of [F.hidden, F.show]) await P.rpc("collections.delete", { id });
        await P.rpc("searches.delete", { id: F.search });
        await P.rpc("boards.trash", { ids: [F.board, F.lifts] });
        await P.rpc("boards.deleteForever", { ids: [F.board, F.lifts] });
        for (const id of F.made) await P.rpc("items.update", { id, author: null });
        delete window.__picsIds.features;
        return "{}";
        """#

    // MARK: Over the person's work

    /// A picture kept in sight as its window draws it, with its controls, on the window's own ground: the
    /// window itself is made for nobody here.
    private static func inSight(_ walk: inout Walk, host: ShellHost) async {
        guard let sights = host.inSight, let stage = sights.stage as? UnseenSights else {
            return walk.missing.append("in-sight: the host has none, or a real one")
        }
        do {
            _ = try await walk.page(
                """
                await window.__pics.home();
                await window.squurlBridge.request("shell.keepInSight",
                  JSON.stringify({ itemIds: [window.__picsIds.picture] }));
                return "{}";
                """)
            try await ShellSmoke.until { !sights.sights.all.isEmpty }
            guard let window = stage.windows.last(where: { !$0.isClosed }) else {
                throw Unready(message: "the picture is not in sight")
            }
            for (look, appearance) in appearances {
                let name = "in-sight-\(look)-default"
                guard walk.wants(name), let drawn = NSAppearance(named: appearance) else {
                    continue
                }
                guard let image = await window.drawn(in: drawn) else {
                    walk.missing.append("\(name): nothing was drawn")
                    walk.undrawn.append(("in-sight", name))
                    continue
                }
                walk.window.appearance = drawn
                try walk.write(image, name, size: image.size)
            }
        } catch {
            walk.missing.append("in-sight: \(error)")
            walk.undrawn.append(("in-sight", "in-sight"))
        }
        sights.closeAll()
    }

    // MARK: An agent app

    private static let agentAsks: KeyValuePairs<String, String> = [
        "agent-asks": feature(
            #"return P.done(await P.until(() => P.all("[role=alertdialog]").length, 5000), "nobody is asked");"#
        )
    ]
    private static let agentStates: KeyValuePairs<String, String> = [
        "agents-popover": feature(
            """
            const button = () => P.all(".sq-shell-agents-button")[0];
            if (!(await P.until(button, 5000))) return P.done(false, "no agents button in the toolbar");
            button().click();
            return P.done(await P.until(P.popped, 4000), "the agents button opened nothing");
            """),
        "settings-agents-paired": feature(
            """
            const settings = await (async () => { \(settings("agents")) })();
            return P.all(".sq-settings-main *").some((el) => el.textContent.trim() === "Cursor")
              ? JSON.parse(settings) : P.done(false, "the Agents page does not name the app");
            """),
    ]

    /// An agent app that asks, is allowed, reads something and stays connected: a client of the service's
    /// own socket, as one is.
    private static func agentApp(_ walk: inout Walk, service: AppService?) async {
        begin("an agent app that asks")
        do {
            guard let service else { throw Unready(message: "the service did not start") }
            _ = try await walk.page(
                """
                await window.__pics.home();
                await window.__pics.rpc("clients.setAccess", { agentAccess: true });
                return "{}";
                """)
            _ = try await walk.page(ServiceSmoke.armPairing, ["label": "cursor"])
            let hello = SocketHello(kind: .agent, label: "cursor", name: "Cursor")
            let pair = Data(
                #"{"control":"pair","kind":"agent","label":"cursor","name":"Cursor","scopes":["read","add","organize"]}"#
                    .utf8)
            let location = service.paths.socket
            let connecting = Task {
                try await SocketClient.connect(
                    location: location, hello: hello, timeout: .seconds(10), pair: pair,
                    pairingTimeout: .seconds(500))
            }
            await walk.everywhere(agentAsks)
            _ = try await walk.page(#"window.__picsApp = "cursor"; return "{}";"#)
            _ = try await walk.page(ServiceSmoke.answerPairing, ["ceiling": "30000"])
            let agent = try await connecting.value
            defer { agent.close() }
            for (command, params) in [
                ("collections.list", [:]),
                ("items.query", ["filter": ["text": "poster"], "limit": 20]),
            ] as [(String, [String: Any])] {
                if await ServiceSmoke.call(agent, command, params) == nil {
                    walk.missing.append("agents-popover: \(command) was not answered")
                }
            }
            await walk.everywhere(agentStates)
        } catch {
            walk.missing.append("agents: \(error)")
            for (state, _) in agentStates { walk.undrawn.append((state, state)) }
        }
        _ = try? await walk.page(
            """
            const P = window.__pics;
            window.__picsApp = null;
            await P.home();
            for (const { id, kind } of (await P.rpc("clients.list", {})).clients)
              if (kind === "agent") {
                await P.rpc("clients.revoke", { id }).catch(() => {});
                await P.rpc("clients.remove", { id }).catch(() => {});
              }
            await P.rpc("clients.setAccess", { agentAccess: false });
            return "{}";
            """)
    }
}
