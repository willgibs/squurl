// The page half of `ShellPictures`: helpers installed once, the seeding, and each state's body.
// Every body runs after `home()` and returns `{ ok, settled }` or `{ ok: false, reason }`.

import Foundation

extension ShellPictures {
    /// `window.__pics`: the bridge, the menu bar's commands and the shell's events delivered as
    /// the shell delivers them, DOM lookups, and `settle`, which waits for the page to stop
    /// moving (no running animation, every picture decoded, no change for 400 ms) or 10 s. On the way
    /// to a state, where nothing is drawn yet, less quiet is enough.
    static let helpers = #"""
        const bridge = window.squurlBridge;
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
        const until = async (done, ms = 8000) => {
          for (const end = Date.now() + ms; !done() && Date.now() < end;) await sleep(50);
          return !!done();
        };
        await until(() => document.getElementById("root")?.childElementCount > 0 && window.__squurlBoot, 120000);
        const emit = (event, payload) =>
          bridge._deliver(JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
        const cmd = (command) => emit("shell.menuCommand", { command });
        let n = 0;
        const rpc = async (command, params) => {
          const r = JSON.parse(await bridge.request("core.request",
            JSON.stringify({ v: 1, id: `pictures-${++n}`, command, params })));
          if (r.status !== "ok") throw new Error(`${command}: ${JSON.stringify(r.error)}`);
          return r.result;
        };
        const shown = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
        };
        const all = (s) => [...document.querySelectorAll(s)].filter(shown);
        const named = (s, text) => all(s).find((el) =>
          (el.getAttribute("aria-label") || el.textContent || "").trim().startsWith(text));
        const key = (k, target) => {
          const t = target || document.activeElement || document.body;
          for (const type of ["keydown", "keyup"]) {
            t.dispatchEvent(new KeyboardEvent(type, { key: k, code: k, bubbles: true, cancelable: true }));
          }
        };
        // A click as a mouse makes it, in the page only: pointer and mouse down and up, then click.
        // `along`: how far from its left edge, of its width.
        const press = (el, along = 0.5) => {
          const r = el.getBoundingClientRect();
          const at = { bubbles: true, cancelable: true, clientX: r.left + r.width * along,
            clientY: r.top + r.height / 2, button: 0, detail: 1, pointerType: "mouse", isPrimary: true };
          el.dispatchEvent(new PointerEvent("pointerdown", at));
          el.dispatchEvent(new MouseEvent("mousedown", at));
          el.dispatchEvent(new PointerEvent("pointerup", at));
          el.dispatchEvent(new MouseEvent("mouseup", at));
          el.dispatchEvent(new MouseEvent("click", at));
        };
        const popped = () => all("[role=dialog], [role=menu], [data-side]").length > 0;
        const setValue = (input, value) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        };
        const settle = async (ceiling = 10000, quiet = 400) => {
          const end = Date.now() + ceiling;
          let last = Date.now();
          const seen = new MutationObserver(() => { last = Date.now(); });
          seen.observe(document.documentElement,
            { subtree: true, childList: true, attributes: true, characterData: true });
          const busy = () =>
            document.getAnimations().some((a) => a.playState === "running"
              && a.effect?.getTiming?.().iterations !== Infinity)
            || all("img").some((i) => !i.complete);
          while (Date.now() < end && (busy() || Date.now() - last < quiet)) await sleep(50);
          seen.disconnect();
          await frame();
          await frame();
          return Date.now() < end;
        };
        const overlaid = () => all("[role=dialog], [role=menu], [data-side], .sq-focus-stage").length > 0;
        const searchInput = () => all("input").find((i) => i.closest("[class*=search]"));
        const searched = () => all(".sq-shell-search-button[data-pressed], .sq-search-clear").length > 0;
        const done = async (reached = true, reason = "") =>
          reached ? { ok: true, settled: await settle() } : { ok: false, reason };
        // A move in the page (never the system's pointer), clear of the stage's edges, as a person's.
        const stir = () => window.dispatchEvent(
          new PointerEvent("pointermove", { clientX: 200, clientY: innerHeight / 2, bubbles: true }));
        // The pointer at a place of the opened picture, in fractions of it: in the page only.
        const over = (x, y) => {
          const r = (document.querySelector(".sq-pdf[data-up] .sq-pdf-page[data-shown]")
            ?? document.querySelector(".sq-morph-image")).getBoundingClientRect();
          const [clientX, clientY] = [r.x + x * r.width, r.y + y * r.height];
          for (const by of [4, 0]) document.elementFromPoint(clientX, clientY)?.dispatchEvent(
            new PointerEvent("pointermove", { clientX: clientX - by, clientY, bubbles: true,
              pointerType: "mouse", isPrimary: true }));
        };
        // Details made for one state; `home` takes them away, so that no other picture shows them.
        const pointed = [];
        const point = async (itemId, parts) => {
          for (const { words, page, moment, at: [x, y, width, height] } of parts) {
            const place = { x, y, width, height, ...(page ? { page } : {}), ...(moment ? { at: moment } : {}) };
            pointed.push((await rpc("details.add", { itemId, place, ...(words ? { words } : {}) })).detail.id);
          }
        };
        // What a picture shows, said for one state, and taken away by `home` as well.
        const said = [];
        const say = async (id, words) => {
          said.push(id);
          const { outcomes } = await rpc("descriptions.write", { descriptions: [{ id, words }] });
          return outcomes[0]?.status === "written";
        };
        // How far the grid is from its top.
        const scrolled = () => {
          let most = 0;
          for (let el = document.querySelector(".sq-grid"); el; el = el.parentElement) most = Math.max(most, el.scrollTop);
          return Math.round(most);
        };
        // The grid keeps its place. `keeps` scrolls the grid down, makes a change and
        // says how far the card first in view (the lowest index on screen) moved; "" if it stayed.
        const grid = () => window.__squurlShell?.grid?.controller;
        const yOf = (c, i) => (i >= 0 ? c.viewportRect(i)?.y ?? null : null);
        const firstInView = (c) => {
          let first = -1;
          for (const i of c.visible) {
            const r = c.viewportRect(i);
            if (!r || r.y + r.h <= c.box.top || r.y >= c.box.top + c.viewportH) continue;
            if (first < 0 || i < first) first = i;
          }
          return first;
        };
        const keeps = async (what, change) => {
          const c = grid();
          const s = c?.scroller;
          if (!c || !s) return `${what}: no grid to scroll`;
          const top = Math.min(c.viewportH, Math.round((s.scrollHeight - s.clientHeight) / 2));
          if (top <= 0) return `${what}: the grid is too short to scroll`;
          s.scrollTop = top;
          await until(() => c.scrollTop === top, 2000);
          await settle(2000);
          const first = firstInView(c);
          if (first < 0) return `${what}: no card in view`;
          const id = c.rows.idAt(first);
          const before = yOf(c, first);
          await change();
          await settle(4000);
          const now = grid();
          if (!now) return `${what}: the grid went`;
          const y = yOf(now, now.rows.indexOf(id));
          // At the end of the grid the scroll stops short, and the card with it.
          const end = now.scroller && now.scroller.scrollTop >= now.scroller.scrollHeight - now.scroller.clientHeight - 1;
          if (y !== null && (Math.abs(y - before) <= 2 || end)) return "";
          return `${what} moved the card first in view ${y === null ? "out of the grid" : `${Math.round(y - before)} px`}`;
        };
        const toTop = async () => {
          for (let el = document.querySelector(".sq-grid"); el; el = el.parentElement) el.scrollTop = 0;
          await settle(2000);
        };
        // The Debug app runs from a temporary folder, so app.info names a temporary place and
        // extension.browsers says blocked: every picture would show "Move Squurl to Applications".
        // The pictures show the app as it is in Applications: the page's client (the boot's test
        // hook) leaves those two answers out, except in the temporary-place states. Only this walk
        // changes; the app's own rule, and what the core answers, stay as they are.
        const client = window.__squurlBoot?.client;
        if (client && !client.__picsPlace) {
          const call = client.call.bind(client);
          client.call = async (command, ...rest) => {
            // No page is asked for its picture here: a state says what came of it.
            if (command === "items.fetchPicture" && window.__picsVisit) return window.__picsVisit;
            const r = await call(command, ...rest);
            if (window.__picsRealPlace || !r || typeof r !== "object") return r;
            if (command === "app.info") { const { transientPlace, ...kept } = r; return kept; }
            if (command === "extension.browsers") { const { blocked, ...kept } = r; return kept; }
            // macOS says which app started an agent's program, and none started the one of these states:
            // it has the icon that the real one has.
            if (command === "clients.list" && window.__picsApp)
              return { ...r, clients: r.clients.map((c) => (c.kind === "agent" ? { ...c, app: window.__picsApp } : c)) };
            return r;
          };
          client.__picsPlace = true;
        }
        // The page asks where the app is again when the window comes back (useAppPlace), but not
        // while a question is on its way (the first one, at launch, can still be): asked until the
        // sidebar agrees, or 5 s.
        const placeTitle = "Move Squurl to Applications";
        const place = async (real) => {
          window.__picsRealPlace = real;
          for (const end = Date.now() + 5000; Date.now() < end;) {
            window.dispatchEvent(new Event("focus"));
            await sleep(250);
            if (!!named("*", placeTitle) === real) break;
          }
          await settle(3000);
        };
        await place(false);
        // Back to the library's All, Newest First, Medium cards, nothing open, nothing searched, the
        // grid at its top, the app in Applications. Returns a note when the grid was found scrolled.
        const home = async () => {
          for (let i = 0; i < 6 && overlaid(); i++) {
            key("Escape", all("[role=dialog], [role=menu]").at(-1));
            key("Escape");
            await settle(2000, 150);
          }
          for (const id of pointed.splice(0)) await rpc("details.remove", { id });
          for (const id of said.splice(0))
            await rpc("descriptions.write", { descriptions: [{ id, words: null }] });
          const input = searchInput();
          if (input && input.value) { setValue(input, ""); key("Escape", input); }
          input?.blur();
          for (const c of ["mode.library", "view.all", "order.newest", "selection.none", "cards.medium"]) cmd(c);
          await settle(4000, 150);
          // A search can hold more than words, and in a narrow window its field is away with words in it.
          if (searched()) {
            cmd("view.search");
            const clear = () => all(".sq-search-clear")[0];
            if (await until(clear, 4000)) press(clear());
            await settle(2000, 150);
            key("Escape", searchInput());
            searchInput()?.blur();
            if (!(await until(() => !searched(), 2000))) return { left: "the search of a state before it is still on" };
            await settle(4000, 150);
          }
          if (window.__picsRealPlace) await place(false);
          // Show in Squurl (focus, below) scrolls to its save: only a scroll the walk did not ask
          // for is noted.
          const asked = window.__picsShown;
          window.__picsShown = false;
          const away = scrolled();
          if (!away) return {};
          await toTop();
          return asked ? {} : { note: `the grid was ${away} px from its top before this state (put back)` };
        };
        // The focused view on one save: selected as Show in Squurl selects it, then opened.
        const focus = async (id) => {
          if (!id) return done(false, "that save was not added");
          window.__picsShown = true;
          emit("shell.showItem", { id });
          await until(() => all(".sq-grid [aria-selected='true']").length > 0, 5000);
          cmd("item.openFocused");
          const opened = await until(() => document.querySelector(".sq-focus-stage"), 5000);
          if (!opened) return done(false, "the focused view did not open (item.openFocused found no focused card)");
          // Its controls recede after 2 s without a move, which a slow opening can take: one move brings
          // them back, so the picture is the same each time.
          await settle();
          stir();
          const r = await done();
          // Is it on show? Its box, and the least opacity on the way up to the page.
          const stage = document.querySelector(".sq-focus-stage");
          const box = stage.getBoundingClientRect();
          let least = 1;
          for (let el = stage; el; el = el.parentElement) least = Math.min(least, Number(getComputedStyle(el).opacity));
          if (box.width < 2 || box.height < 2 || least < 0.05 || getComputedStyle(stage).visibility === "hidden") {
            r.note = `the focused view is in the page but not on show (visibility ${getComputedStyle(stage).visibility}, box ${Math.round(box.width)} x ${Math.round(box.height)}, opacity ${least})`;
            r.retry = true;
          }
          return r;
        };
        // Rediscover, at the save `there` finds: its day goes on from where the last picture left it, so
        // first back to its start. At rest its buttons have left; else a move brings them back.
        const nth = () => Number(document.querySelector(".sq-focus-count")?.textContent?.split(" ")[0] ?? 0);
        const rediscover = async (there, rest = false) => {
          cmd("view.rediscover");
          const here = () => nth() > 0 || all(".sq-rediscover-end").length > 0;
          if (!(await until(here, 20000))) return done(false, "Rediscover showed no save and no end");
          const step = async (k) => {
            const was = nth();
            key(k);
            await until(() => nth() !== was, 4000);
            // The count goes on before the save is drawn, and `there` looks at what is drawn.
            await settle(1500, 150);
          };
          for (let i = 0; i < 9 && nth() !== 1; i++) await step("ArrowLeft");
          for (let i = 0; i < 8 && !there(); i++) await step("ArrowRight");
          const r = await done(there(), "the day held no such save");
          if (rest) await sleep(2600);
          else window.dispatchEvent(new PointerEvent("pointermove", { clientX: innerWidth / 2, clientY: innerHeight / 2, bubbles: true }));
          await sleep(400);
          return r;
        };
        // For Sort's states: just these saves in the Inbox, the others where they belong.
        const every = async (filter) =>
          (await rpc("items.query", { filter, limit: 5000 })).rows.map((r) => r[0]);
        const records = async (ids) => {
          const out = [];
          for (let n = 0; n < ids.length; n += 500)
            out.push(...(await rpc("items.get", { ids: ids.slice(n, n + 500) })).items);
          return out;
        };
        const inbox = async (ids) => {
          const { home, print } = window.__picsIds.sort;
          const there = await every({ scope: "unsorted" });
          const wanted = new Set(ids);
          const sorted = new Set(there);
          const put = {};
          for (const id of there) if (!wanted.has(id)) (put[home[id] ?? print] ??= []).push(id);
          for (const [id, itemIds] of Object.entries(put)) await rpc("collections.addItems", { id, itemIds });
          const out = {};
          for (const item of await records(ids.filter((id) => !sorted.has(id))))
            for (const id of item.collectionIds) (out[id] ??= []).push(item.id);
          for (const [id, itemIds] of Object.entries(out)) await rpc("collections.removeItems", { id, itemIds });
        };
        window.__pics = { every, records, inbox, stir, emit, cmd, rpc, say, until, all, named, key, press, popped, setValue, settle, home, focus,
          done, searchInput, place, scrolled, grid, keeps, toTop, nth, rediscover, over, point };
        return "{}";
        """#

    /// Adds the seed (`seed`, written by pictures.sh) through `core.request` and returns the ids
    /// the states need, the source of the save whose file is then removed, and any kind the API
    /// refused (`findings`).
    static let seeding = #"""
        const P = window.__pics;
        const s = JSON.parse(seed);
        const findings = [];
        const ids = {};
        const days = {};
        const add = async (inputs, what) => {
          try {
            const r = await P.rpc("items.add", { inputs });
            return r.outcomes.map((o) => {
              if (o.status === "added") return o.id;
              findings.push(`${what}: ${o.status}${o.error ? ` (${o.error.code}: ${o.error.message})` : ""}`);
              return o.id ?? null;
            });
          } catch (e) {
            findings.push(`${what}: ${e.message}`);
            return inputs.map(() => null);
          }
        };
        const files = (list) => list.map((x) => ({ kind: "file", path: x.path, title: x.title,
          sourceUrl: x.sourceUrl, sourceTitle: x.sourceTitle }));
        try {
          // Newest first, the grid opens on the lead pictures (pictures.sh picks one per column of
          // the widest grid drawn); the saves without a picture come just before them, so they sit
          // lower in the first screen, and the rest of the pictures after.
          const rest = s.samples.filter((x) => !x.lead);
          const lead = s.samples.filter((x) => x.lead);
          // In six visits over two years, each with a note or a link among its pictures: what was
          // added first is the oldest, so the grid's order is the one they were added in.
          const words = [
            { kind: "note", text: "Water drawn as parallel lines, never as blue. Try it for the spring poster." },
            { kind: "url", url: "https://example.com/letterpress-borders", title: "Letterpress borders" },
            { kind: "note", text: "The border is what makes it: two thin lines, and a gap as wide as both." },
            { kind: "url", url: "https://example.org/paper-sizes", title: "Paper sizes, old and new" },
            { kind: "note", text: "Ask about the uncoated stock before the second proof." },
            { kind: "url", url: "https://example.net/dye-recipes", title: "Natural dye recipes" },
          ];
          const restIds = [];
          const wordIds = [];
          const each = Math.ceil(rest.length / words.length);
          for (const [i, word] of words.entries()) {
            const visit = await add(files(rest.slice(i * each, (i + 1) * each)), "the sample pictures");
            const [said] = await add([word], "an old note or link");
            for (const id of [...visit, said]) if (id) days[id] = 45 + 130 * (words.length - 1 - i);
            restIds.push(...visit);
            if (said) wordIds.push(said);
          }
          const total = () => P.grid()?.total ?? 0;
          const restCount = restIds.filter(Boolean).length + wordIds.length;
          await P.until(() => total() >= restCount, 10000);
          // The first saves come in over the start; the grid scrolls once they have.
          await P.until(() => !document.querySelector(".sq-shell-start"));
          // New saves arrive at the top. With the grid scrolled down, what is in view
          // stays where it was and they wait above; once back at its top, the next ones show.
          const kept = await P.keeps("new saves arriving", async () => {
            const dup = await P.rpc("items.add", { inputs: [{ kind: "file", path: s.duplicate }] });
            ids.duplicateStatus = dup.outcomes[0]?.status;
            [ids.note] = await add([{ kind: "note", text: s.note }], "a note");
            [ids.link] = await add([{ kind: "url", url: s.link, title: s.linkTitle }], "a link with a title");
            [ids.linkBare] = await add([{ kind: "url", url: s.linkBare }], "a link without a title");
            [ids.page, ids.pageWhite] = await add(s.pages.map((x) => ({ kind: "url", url: x.url,
              title: x.title, picture: { base64: x.picture } })), "pages with their pictures");
            [ids.pdf] = await add([{ kind: "file", path: s.pdf }], "a PDF");
            [ids.file] = await add([{ kind: "file", path: s.unknown }], "a file of an unknown type");
            [ids.removed] = await add([{ kind: "file", path: s.removed, title: "Lost original" }], "the save whose file is removed");
            // Newer than the other saves without a picture, so the grid's first screen shows them.
            await add([s.noteLong, s.noteParagraph, s.noteShort].map((text) => ({ kind: "note", text })), "notes of three lengths");
          });
          if (kept) findings.push(`${kept}, with the grid scrolled down`);
          await P.toTop();
          const before = total();
          const leadIds = await add(files(lead), "the lead pictures");
          await P.until(() => total() >= before + leadIds.filter(Boolean).length, 10000);
          await P.settle(4000);
          const away = P.scrolled();
          if (away) findings.push(`new saves arriving left the grid ${away} px from its top`);
          const idOf = new Map([...rest.map((x, i) => [x, restIds[i]]), ...lead.map((x, i) => [x, leadIds[i]])]);
          const pictures = s.samples.map((x) => idOf.get(x));
          ids.picture = pictures.find(Boolean);
          // Where each picture belongs, for the states that sort the Inbox.
          ids.homes = s.samples.map((x, i) => [pictures[i], x.collections[0] ?? null]);

          const tags = {};
          s.samples.forEach((x, i) => { for (const t of x.tags) (tags[t] ??= []).push(pictures[i]); });
          for (const [name, list] of Object.entries(tags).slice(0, 8)) {
            const itemIds = list.filter(Boolean);
            if (itemIds.length) await P.rpc("tags.add", { name, itemIds });
          }
          // Logos on nothing, in a collection and on a board of their own.
          const clear = await add(s.clear.map((path) => ({ kind: "file", path,
            title: path.split("/").at(-1).replace(".png", "") })), "pictures with a clear ground");
          ids.clear = Object.fromEntries(s.clear.map((path, i) =>
            [path.split("/").at(-1).replace(".png", ""), clear[i]]));
          for (const id of clear) if (id) days[id] = 20;
          const { collection: marks } = await P.rpc("collections.create", { name: "Logos" });
          await P.rpc("collections.addItems", { id: marks.id, itemIds: clear.filter(Boolean) });
          // SVGs, in a collection and on a board of their own.
          const named = (path) => path.split("/").at(-1).replace(".svg", "");
          const svgs = await add(s.svgs.map((path) => ({ kind: "file", path, title: named(path) })), "SVGs");
          ids.svg = Object.fromEntries(s.svgs.map((path, i) => [named(path), svgs[i]]));
          const [undrawn] = await add([{ kind: "file", path: s.undrawn }], "an SVG that is cut short");
          ids.undrawn = undrawn;
          for (const id of [...svgs, undrawn]) if (id) days[id] = 21;
          const icons = [undrawn, ...svgs].filter(Boolean);
          const { collection: iconSet } = await P.rpc("collections.create", { name: "Icons" });
          await P.rpc("collections.addItems", { id: iconSet.id, itemIds: icons });
          const made = {};
          for (const c of s.collections) {
            const r = await P.rpc("collections.create",
              { name: c.name, ...(c.parent ? { parentId: made[c.parent] } : {}) });
            made[c.name] = r.collection.id;
            const itemIds = s.samples.map((x, i) => (x.collections.includes(c.name) ? pictures[i] : null))
              .filter(Boolean);
            if (itemIds.length) await P.rpc("collections.addItems", { id: made[c.name], itemIds });
          }
          ids.collections = s.collections.map((c) => c.name);
          // The cover whose parts are pointed at: its frames are measured on this picture.
          ids.risers = restIds[rest.findIndex((x) => x.title.startsWith("Risers"))];
          // From the oldest pictures, so the grid's first rows stay as they are.
          const trash = restIds.filter((id) => id && id !== ids.risers).slice(-3);

          ids.boardClear = (await P.rpc("boards.create",
            { name: "Logos", itemIds: clear.filter(Boolean) })).board.id;
          ids.boardSVG = (await P.rpc("boards.create", { name: "Icons", itemIds: icons })).board.id;

          // Boards: a few pictures as New Board lays them out; what has no picture, and what is
          // gone; hundreds of things; the longest name; one in the Trash.
          const some = pictures.filter(Boolean);
          const board = async (name, itemIds, layout) => {
            const r = await P.rpc("boards.create", { name, itemIds, ...(layout ? { layout } : {}) });
            return r.board.id;
          };
          ids.boardLong = await board(
            "Everything for the spring poster, first and second round, with the reds that were nearly chosen",
            some.slice(20, 24));
          ids.boardTrashed = await board("First thoughts", some.slice(30, 35));
          await P.rpc("boards.trash", { ids: [ids.boardTrashed] });
          ids.boardMany = await board("Everything so far", some, "columns");
          for (let i = 0; i < 4; i++)
            await P.rpc("boards.addItems", { id: ids.boardMany, itemIds: some });
          const forever = some.at(-6);
          ids.boardGone = await board("Loose ends", [some[0], trash[0], forever, ids.removed, ids.note,
            ids.link, ids.linkBare, ids.page, ids.pageWhite, ids.pdf, ids.file].filter(Boolean));
          ids.board = await board("Spring poster", some.slice(1, 8));
          ids.boardEmpty = (await P.rpc("boards.create", { name: "Ideas" })).board.id;
          // One a person has worked on: a title, words with an arrow to a frame, a caption on a
          // picture, a picture's own colors, and pictures that lie as they were let go.
          const { board: worked } = await P.rpc("boards.create", { name: "Autumn list" });
          ids.boardWorked = worked.id;
          const at = (x, y, w, rest) => ({ op: "add", node: { x, y, w, ...rest } });
          const { nodes } = await P.rpc("boards.applyOps", { id: worked.id, ops: [
            at(1420, 40, 620, { h: 700, frame: { title: "Cover" } }),
            ...some.slice(8, 16).map((itemId, i) =>
              at([0, 210, 480, 760, 60, 330, 640, 860][i], [30, 0, 60, 20, 380, 440, 350, 420][i], 300, { item: { itemId } })),
            at(0, -150, 700, { h: 100, text: { text: "Autumn list", size: "xl", face: "serif" } }),
            at(228, 296, 250, { h: 46, text: { text: "Keep this green", size: "m", color: "#000000" } }),
            at(1210, 760, 300, { h: 46, text: { text: "These two for the cover, in one color.", size: "s" } }),
            at(1300, 600, 110, { h: 130, arrow: { start: "bottom_left", bend: -0.15 } }),
          ] });
          const frameId = nodes[0].id;
          // The core reads a picture's colors after it is saved, in its own time.
          let picture;
          for (const end = Date.now() + 90000; !picture?.palette?.length && Date.now() < end;) {
            [picture] = (await P.rpc("items.get", { ids: [some[8]] })).items;
            await P.settle(250);
          }
          if (!picture?.palette?.length) findings.push("no colors were read from a sample picture");
          await P.rpc("boards.applyOps", { id: worked.id, ops: [
            ...some.slice(16, 18).map((itemId, i) => at(1450 + i * 290, 80 + i * 40, 270, { item: { itemId }, frameId })),
            ...(picture?.palette ?? []).slice(0, 5).map((c, i) =>
              at(i * 84, 860, 74, { h: 102, color: { color: `#${c.color.toString(16).padStart(6, "0")}` } })),
          ] });
          // One with titles where people put them: on its pictures, each light or dark in its own way,
          // and one that reaches past an edge; and arrows from picture to picture and from the board.
          const { board: titled } = await P.rpc("boards.create", { name: "Living room" });
          ids.boardTitled = titled.id;
          const shown = (await P.rpc("items.get", { ids: some.slice(18, 26) })).items;
          const heights = shown.map((i) => Math.round((340 * i.height) / i.width));
          await P.rpc("boards.applyOps", { id: titled.id, ops: [
            ...shown.map((item, i) => at((i % 4) * 360, Math.floor(i / 4) * 460, 340, { item: { itemId: item.id } })),
            ...["Living room", "Hall", "Kitchen", "Garden", "Study", "Stairs", "Attic", "Porch"].map((text, i) =>
              at((i % 4) * 360 + 20, Math.floor(i / 4) * 460 + 16 + (i % 2) * (Math.min(heights[i], 440) - 90),
                300, { h: 50, text: { text, size: "l", bold: true } })),
            at(1300, 230, 420, { h: 50, text: { text: "and out to the sea", size: "l", bold: true } }),
            at(0, 960, 420, { h: 33, text: { text: "Quiet, warm, nothing on the floor", size: "m" } }),
            at(220, 90, 300, { h: 90, arrow: { start: "top_left", bend: -0.15 } }),
            at(900, 130, 320, { h: 60, arrow: { start: "bottom_left", bend: -0.2 } }),
            at(460, 620, 340, { h: 330, arrow: { start: "bottom_left", bend: 0.12 } }),
          ] });
          // A frame with a row below it, wider than the frame, and words under that; an arrow from
          // the frame to the row; beside them a picture with its caption and a column of colors.
          // `boardFrame` is what an agent puts into the frame.
          const { board: framed } = await P.rpc("boards.create", { name: "Poster wall" });
          ids.boardFramed = framed.id;
          const { nodes: [frame, , , , beside] } = await P.rpc("boards.applyOps", { id: framed.id, ops: [
            at(0, 0, 640, { h: 300, frame: { title: "Covers" } }),
            ...some.slice(26, 29).map((itemId, i) => at(i * 330, 340, 300, { item: { itemId } })),
            at(990, 0, 200, { item: { itemId: some[29] } }),
            at(0, 800, 600, { h: 46, text: { text: "Flat color, big lettering", size: "m" } }),
            ...["#132038", "#3c4e49", "#a35e33", "#d99010", "#f4c989"].map((color, i) =>
              at(1250, i * 100, 80, { h: 80, color: { color } })),
          ] });
          ids.boardFrame = { frameId: frame.id, itemIds: some.slice(32, 36) };
          await P.rpc("boards.applyOps", { id: framed.id, ops: [
            ...some.slice(30, 32).map((itemId, i) =>
              at(24 + i * 190, 24, 170, { item: { itemId }, frameId: frame.id })),
            { op: "set", id: beside.id, set: { y: 330 - beside.h } },
            at(990, 340, 200, { h: 30, text: { text: "From the second round", size: "s" } }),
            at(120, 100, 300, { h: 232, frameId: frame.id, arrow: { start: "top_left", bend: 0.15 } }),
          ] });
          if (forever) {
            await P.rpc("items.trash", { ids: [forever] });
            await P.rpc("items.deleteForever", { ids: [forever] });
          }
          if (trash.length) await P.rpc("items.trash", { ids: trash });
        } catch (e) {
          return JSON.stringify({ error: String(e?.message ?? e) });
        }
        ids.search = s.search;
        window.__picsIds = ids;
        return JSON.stringify({ removedSource: s.removed, findings, days });
        """#

    /// The start again, whatever the state before it did: the samples left, a first save deleted.
    private static let startAgain = #"""
        const start = () => all(".sq-shell-start").length > 0 && !document.querySelector("[data-start-gone]");
        const all = P.all;
        const leave = P.named(".sq-shell-sample-note button", "Leave");
        if (leave) leave.click();
        const { rows } = await P.rpc("items.query", { filter: { scope: "library" }, limit: 100 });
        if (rows.length) {
          const ids = rows.map((r) => r[0]);
          await P.rpc("items.trash", { ids });
          await P.rpc("items.deleteForever", { ids });
        }
        if (!(await P.until(start))) return P.done(false, "the start did not come back");
        await P.until(() => document.querySelector(".sq-shell-start-band[data-up]"));
        """#

    /// The states before anything is added: the start, the samples opened from it, and a first save
    /// (`picture`, a file's path) come from another client, as the extension or an agent adds it.
    static func firstLaunch(picture: String) -> KeyValuePairs<String, String> {
        let path =
            (try? JSONEncoder().encode(picture)).map { String(decoding: $0, as: UTF8.self) }
            ?? "null"
        return [
            "empty-first-launch": body("\(startAgain) return P.done();"),
            "first-launch-samples": body(
                """
                \(startAgain)
                // Not offered while the samples of the picture before are still closing.
                const samples = () => P.named("button", "Try the Sample Library");
                if (!(await P.until(samples))) return P.done(false, "the start does not offer the samples");
                samples().click();
                if (!(await P.until(() => all(".sq-shell-sample-note").length))) return P.done(false, "the samples did not open");
                return P.done();
                """),
            "first-launch-first-save": body(
                """
                \(startAgain)
                await P.rpc("items.add", { inputs: [{ kind: "file", path: \(path) }] });
                if (!(await P.until(() => all(".sq-grid-card").length === 1))) return P.done(false, "the first save did not show");
                return P.done();
                """),
        ]
    }
    /// Nothing in the library, for the seeding.
    static let empty = body("\(startAgain) return P.done();")

    static func body(_ code: String) -> String {
        "const P = window.__pics; const I = window.__picsIds; return JSON.stringify(await (async () => { \(code) })());"
    }

    /// Before anything is added.
    static let emptyBoards = body(#"P.cmd("mode.boards"); return P.done();"#)
    static let toLibrary = body(
        """
        P.cmd("view.all");
        return P.done(await P.until(() => window.__squurlShell?.grid?.controller?.scroller, 5000), "no grid");
        """)

    /// The board of the seed's id `which`, open and at rest, then `more`.
    private static func board(_ which: String, _ more: String = "return P.done();") -> String {
        body(
            """
            P.cmd("mode.boards");
            const cover = () => document.querySelector(`[data-board="${I.\(which)}"]`);
            if (!(await P.until(cover))) return P.done(false, "no cover for \(which)");
            cover().click();
            const open = () => document.querySelector(".sq-board-page:not([data-leaving]) .sq-board");
            if (!(await P.until(open))) return P.done(false, "the board did not open");
            await P.settle();
            const board = open();
            // The controls recede after 2 s without a move: one brings them back.
            const wake = () => window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
            wake();
            \(more)
            """)
    }

    /// The board a person has worked on, as it was before Tidy Up was drawn, then `more`.
    private static func worked(_ more: String) -> String {
        board(
            "boardWorked",
            """
            if (window.__picsTidied) {
              window.__picsTidied = false;
              P.cmd("history.undo");
              await P.settle();
            }
            \(more)
            """)
    }

    /// The board with a frame above a row, as it was before anything was put into the frame, then
    /// `more`.
    private static func framed(_ more: String) -> String {
        board(
            "boardFramed",
            """
            const places = () => P.all(".sq-node").map((n) => n.style.transform).join();
            const fit = () => board.dispatchEvent(new KeyboardEvent("keydown",
              { key: "!", code: "Digit1", shiftKey: true, bubbles: true, cancelable: true }));
            if (window.__picsGrown) {
              await P.rpc("history.undo", { target: { kind: "activity", id: window.__picsGrown } });
              window.__picsGrown = null;
            }
            fit();
            await P.settle();
            \(more)
            """)
    }

    /// The panel that hands a picture of the open board out, with every picture in it there.
    private static let export = """
        document.querySelector('[aria-label="Export"]')?.click();
        const small = () => document.querySelector(".sq-board-export-picture");
        if (!(await P.until(small, 3000))) return P.done(false, "the panel did not open");
        const there = () => P.all(".sq-board-export-picture img").every((i) => i.complete);
        return P.done(await P.until(there, 5000), "a picture in the small one did not load");
        """

    /// The library beside the board that is open, then `more`.
    private static func library(_ more: String = "") -> String {
        """
        P.cmd("view.search");
        const cards = () => P.all(".sq-board-library .sq-grid-card");
        if (!(await P.until(() => cards().length > 2, 5000))) {
          const panel = document.querySelector(".sq-board-library");
          return P.done(false, !panel ? "no library in the page"
            : `the library beside the board is ${panel.dataset.open ? "open" : "shut"} with ${cards().length} cards`);
        }
        await P.settle();
        \(more)
        return P.done();
        """
    }

    /// What a second launch draws of the library the first one left: it was closed in between.
    static let afterRestart: KeyValuePairs<String, String> = [
        "again-boards": body(#"P.cmd("mode.boards"); return P.done();"#),
        "again-board": board("board"),
        "again-board-gone": board("boardGone"),
        "again-board-many": board("boardMany"),
        "again-grid": body("return P.done();"),
    ]

    static func settings(_ page: String) -> String {
        body(
            """
            P.emit("shell.settings", null);
            if (!(await P.until(() => P.all(".sq-settings-rail").length))) return P.done(false, "Settings did not open");
            const link = document.querySelector('.sq-settings-rail a[href="#\(page)"]');
            if (!link) return P.done(false, "no \(page) link in the Settings rail");
            link.click();
            return P.done();
            """)
    }

    private static func search(_ words: String, _ first: String = "") -> String {
        body(
            """
            \(first)
            P.cmd("view.search");
            await P.until(() => P.searchInput());
            const input = P.searchInput();
            if (!input) return P.done(false, "no search field");
            input.focus();
            P.setValue(input, \(words));
            await P.settle(3000);
            P.key("Enter", input);
            return P.done();
            """)
    }

    /// Before Sort's states: everything is filed, a picture where the samples have it and the rest in
    /// Print, and `I.sort` says which saves each state puts back into the Inbox. No state looks for a
    /// save that suits it by walking: `sure` is the picture whose collection stands nearest beside the
    /// others, `unsure` the one between two that stand as near, by the core's own distances.
    static let sortReady = body(
        #"""
        const { records, every } = P;
        const at = {};
        for (const c of (await P.rpc("collections.list", {})).collections) at[c.name] = c.id;
        const homes = I.homes.filter(([id, name]) => id && name);
        for (const name of [...homes.map(([, name]) => name), "Print"])
          at[name] ??= (await P.rpc("collections.create", { name })).collection.id;
        const home = new Map(homes.map(([id, name]) => [id, at[name]]));
        // The core reads each picture after it is saved, in its own time.
        for (const end = Date.now() + 120000; Date.now() < end; await new Promise((r) => setTimeout(r, 500)))
          if (!(await records([...home.keys()])).some((i) => i.analysis === "pending")) break;

        I.sort = { home: Object.fromEntries(home), print: at.Print };
        const words = await records(await every({ scope: "unsorted", picture: false }));
        const kind = (...kinds) => words.filter((i) => kinds.includes(i.kind)).map((i) => i.id);
        const [links, notes, files] = [kind("url", "post"), kind("note"), kind("file")];
        await P.inbox([]);

        // Where each collection stands from a picture: as far as its two nearest pictures do.
        const pictures = await records(await every({ picture: true }));
        const filed = new Map(pictures.map((i) => [i.id, i.collectionIds]));
        const stands = [];
        for (const { id, addedAt } of pictures.filter((i) => home.has(i.id))) {
          const { rows, distances } = await P.rpc("items.similar", { id, filter: { picture: true }, limit: 200 });
          const near = new Map();
          rows.forEach(([other], i) => {
            for (const c of filed.get(other) ?? []) {
              const own = near.get(c) ?? [];
              if (own.length < 2) near.set(c, [...own, distances[i]]);
            }
          });
          const [first, second] = [...near].filter(([, own]) => own.length === 2)
            .map(([c, own]) => ({ c, far: (own[0] + own[1]) / 2 })).sort((a, b) => a.far - b.far);
          if (second) stands.push({ id, addedAt, by: [first.c, second.c], far: first.far, apart: second.far / first.far });
        }
        stands.sort((a, b) => b.apart - a.apart);
        const sure = stands.find((s) => s.far < 0.3);
        const unsure = stands.findLast((s) => s.far < 0.4 && s.id !== sure?.id);
        if (!sure || !unsure) return P.done(false, "no two sample pictures are near enough to file one by the other");
        const rest = stands.filter((s) => s !== sure && s !== unsure)
          .sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
        // Passed over until none is left, so they are none of those behind another state's save.
        const passed = rest.slice(-9).map((s) => s.id);
        // What waits behind it: older, as the newest comes first, and of collections it is not near.
        const behind = (s) => [s.id, ...rest.filter((o) => o.addedAt < s.addedAt && !passed.includes(o.id)
          && !s.by.includes(home.get(o.id))).slice(0, 8).map((o) => o.id)];
        Object.assign(I.sort, {
          links, notes, files,
          sure: [...behind(sure), ...links, ...notes, ...files],
          unsure: [...behind(unsure), ...links, ...notes, ...files],
          passed: [...passed, links.at(-1), notes.at(-1)],
          pictures: stands.map((s) => s.id),
        });
        return { ok: true };
        """#)

    /// Sort with just the saves `inbox` in the Inbox (JavaScript over `S`, what `sortReady` left), at
    /// the first of them; then `after`.
    private static func sort(_ inbox: String, then after: String = "") -> String {
        body(
            """
            const S = I.sort;
            if (!S?.sure) return P.done(false, "the saves for Sort were not made");
            await P.inbox(\(inbox));
            const at = () => document.querySelector(".sq-shell")?.dataset.sort;
            const shows = () => document.querySelector(".sq-morph")?.getAttribute("aria-label");
            const offered = () => P.all(".sq-sort-offer").length > 0;
            const open = async () => {
              P.cmd("inbox.sort");
              const opened = await P.until(() => at() === "save");
              await P.settle(3000);
              return opened;
            };
            if (!(await open())) return P.done(false, "Sort did not open");
            \(after)
            return P.done();
            """)
    }

    /// The first save is of this kind.
    private static func first(a kind: String) -> String {
        """
        if (!(await P.until(() => P.all(".sq-focus-page[data-kind=\(kind)]").length, 3000)))
          return P.done(false, `${shows()} came, not a \(kind)`);
        """
    }

    /// An offer that comes late is not put in the bar, as on a busy Mac: Sort is opened once more.
    private static let anOffer = """
        if (!(await P.until(offered, 1000))) {
          await P.home();
          await open();
        }
        if (!(await P.until(offered, 1000)))
          return P.done(false, `nothing was offered for ${shows()}, whose collection stands nearest of all`);
        """

    /// An SVG in the focused view, its own picture drawn; `keys` are pressed with Command, and then the
    /// part on screen is waited for.
    private static func svg(_ name: String, _ keys: String) -> String {
        body(
            """
            const r = await P.focus(I.svg["\(name)"]);
            if (!r.ok) return r;
            const drawn = (n) => P.all(`.sq-pdf[data-up] .sq-pdf-page[data-svg] > div:nth-of-type(${n}) > img`).length;
            if (!(await P.until(() => drawn(1), 8000))) return P.done(false, "the SVG was not drawn");
            for (const key of "\(keys)") document.activeElement.dispatchEvent(
              new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true }));
            if ("\(keys)" && !(await P.until(() => drawn(2), 8000)))
              return P.done(false, "the part on screen was not drawn");
            P.stir();
            return P.done();
            """)
    }

    /// `then`: more to do there, such as another card size, which is medium again for the next state.
    private static func collection(_ which: String, _ then: String = "") -> String {
        body(
            """
            const name = \(which);
            P.cmd("cards.medium");
            P.cmd("mode.collections");
            await P.settle(4000);
            const link = P.named("a, [role=link]", name + ",") ?? P.named("a, [role=link]", name);
            if (!link) return P.done(false, `no link for the collection ${name}`);
            link.click();
            await P.settle(4000);
            \(then)
            return P.done();
            """)
    }

    /// Another card size, first from partway down the grid, where the card first in view stays
    /// where it was, then from its top, where the grid stays and the picture is drawn.
    /// Either move is noted.
    private static func cards(_ size: String) -> String {
        body(
            """
            const kept = await P.keeps("the card size change", async () => P.cmd("cards.\(size)"));
            P.cmd("cards.medium");
            await P.settle(4000);
            await P.toTop();
            P.cmd("cards.\(size)");
            const r = await P.done();
            const away = P.scrolled();
            const notes = [kept, away ? `the grid is ${away} px from its top after the card size changed` : ""];
            if (notes.some(Boolean)) r.note = notes.filter(Boolean).join("; ");
            return r;
            """)
    }

    /// A save in the focused view with the Inspector beside it once everything in it has come; a view
    /// too narrow to show it on its own is asked to.
    private static func inspector(_ id: String) -> String {
        body(
            """
            const r = await P.focus(\(id));
            if (!r.ok) return r;
            const shown = () => P.all(".sq-shell-inspector .sq-shell-details").length > 0;
            // Drawn once the picture has been read: its colors no longer hold a blank place
            // (aria-busy), and what comes with them has come (looks pass 2, fault 7).
            if (!shown()) P.cmd("focus.inspector");
            if (!(await P.until(shown, 4000))) return P.done(false, "the Inspector did not open");
            const read = await P.until(() => !P.all(".sq-shell-inspector [aria-busy=true]").length, 30000);
            // The view's controls recede after 2 s without a move: one move in the page (never the
            // system's pointer), clear of the stage's edges, brings them back as a person's would.
            P.stir();
            const done = await P.done();
            if (!read) done.note = "the Inspector was still working out the palette or the similar pictures after 30 s";
            return done;
            """)
    }

    /// The PDF in the focused view, turned to its second page; `then` is waited for before the picture.
    private static func pdfPage(_ then: String) -> String {
        body(
            """
            const r = await P.focus(I.pdf);
            if (!r.ok) return r;
            const at = (n) => P.all(`.sq-pdf[data-up] .sq-pdf-page[data-shown][data-page="${n}"] > div:first-of-type > img`).length;
            if (!(await P.until(() => at(1), 8000))) return P.done(false, "the PDF's pages did not come");
            P.key("ArrowDown");
            if (!(await P.until(() => at(2), 4000))) return P.done(false, "its second page did not come");
            if (!(await \(then))) return P.done(false, "what was asked of the pages did not come");
            P.stir();
            return P.done();
            """)
    }

    /// A save with parts of it pointed at, their list beside it, or without it as the view is that
    /// narrow. `then` is done before the picture.
    private static func details(_ id: String, _ parts: String, beside: Bool = true, _ then: String)
        -> String
    {
        body(
            """
            const id = \(id);
            const parts = \(parts);
            if (!id) return P.done(false, "the save to point at was not found");
            await P.point(id, parts);
            const r = await P.focus(id);
            if (!r.ok) return r;
            const shown = () => P.all(".sq-shell-inspector .sq-shell-details").length > 0;
            if (shown() !== \(beside)) P.cmd("focus.inspector");
            if (!(await P.until(() => shown() === \(beside), 4000))) return P.done(false, "the Inspector did not come or go");
            const rows = () => P.all(".sq-pointed-crop img").length;
            if (\(beside) && !(await P.until(() => rows() === parts.length, 20000)))
              return P.done(false, `${rows()} of ${parts.length} details have their crop in the list`);
            await P.until(() => !P.all(".sq-shell-inspector [aria-busy=true]").length, 30000);
            await P.settle();
            \(then)
            const marks = () =>
              [...document.querySelectorAll(".sq-pointed-mark")].some((m) => Number(m.style.opacity) > 0);
            if (!(await P.until(marks, 2000))) return P.done(false, "no corners show on the picture");
            return P.done();
            """)
    }
    /// The magazine cover with what it shows beside it, said in these words.
    private static func described(_ words: String) -> String {
        inspector("(await P.say(I.risers, \"\(words)\")) ? I.risers : null")
    }
    private static let risersWords = "A green staircase from above, curled like a snail shell"
    private static let risersParts = """
        [{ at: [0.225, 0.045, 0.075, 0.055], words: "The dot of the i stands exactly on the cap line" },
         { at: [0.665, 0.62, 0.15, 0.095], words: "One warm line against all that green" },
         { at: [0.69, 0.9, 0.28, 0.07], words: "Three lines ranged right, in the size of the issue line at the top" },
         { at: [0.33, 0.55, 0.22, 0.17] }]
        """

    /// The first pictures of the grid, chosen as a pointer chooses them and compared, then `more`.
    private static func compared(_ count: Int, _ more: String = "") -> String {
        body(
            """
            const cards = P.all(".sq-grid [role=option]:not([data-words], [data-page], [data-missing])").slice(0, \(count));
            cards.forEach((card, i) => {
              const r = card.getBoundingClientRect();
              const at = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + 40, button: 0,
                detail: 1, pointerType: "mouse", isPrimary: true, metaKey: i > 0 };
              card.dispatchEvent(new PointerEvent("pointerdown", at));
              card.dispatchEvent(new PointerEvent("pointerup", at));
              card.dispatchEvent(new MouseEvent("click", at));
            });
            const button = () => P.named(".sq-shell-selection button", "Compare");
            if (!(await P.until(button, 4000))) return P.done(false, "no Compare in the selection bar");
            button().click();
            if (!(await P.until(() => P.all(".sq-compare-picture").length === \(count), 5000)))
              return P.done(false, "they do not stand beside each other");
            await P.settle();
            \(more)
            P.all(".sq-compare")[0].dispatchEvent(
              new PointerEvent("pointermove", { bubbles: true, clientX: 4, clientY: innerHeight / 2, pointerType: "mouse" }));
            return P.done();
            """)
    }

    /// The states after the seed, in the order they are drawn.
    static let states: KeyValuePairs<String, String> = [
        "grid-small": cards("small"),
        "grid-medium": body("return P.done();"),
        "grid-large": cards("large"),
        "grid-by-color": body(
            """
            const ids = () => {
              const c = window.__squurlShell?.grid?.controller;
              return Array.from({ length: c?.rows.count ?? 0 }, (_, i) => c.rows.idAt(i)).join();
            };
            const want = (await P.rpc("items.query", { sort: "by_color" })).rows.map((r) => r[0]).join();
            P.cmd("order.by_color");
            return P.done(await P.until(() => ids() === want, 8000), "the grid did not go into the order by color");
            """),
        // Farther down, where the quiet ones are: the PDF, whose first page is mostly paper.
        "grid-by-color-pdf": body(
            """
            const place = (await P.rpc("items.query", { sort: "by_color" })).rows.findIndex((r) => r[0] === I.pdf);
            P.cmd("order.by_color");
            const c = () => P.grid();
            if (!(await P.until(() => c()?.rows.indexOf(I.pdf) === place, 8000)))
              return P.done(false, "the PDF does not stand where its colors put it");
            c().scroller.scrollTop += c().viewportRect(place).y - innerHeight / 2;
            window.__picsShown = true;
            return P.done();
            """),
        // All of it at once. The canvas says as each picture comes, which `settle` waits for.
        "everything": body(
            """
            P.cmd("everything.see");
            return P.done(
              await P.until(() => P.all("[data-wall=everything]").length, 8000), "it did not open");
            """),
        "everything-kept": body(
            """
            P.cmd("everything.see");
            if (!(await P.until(() => P.all("[data-wall=everything]").length, 8000)))
              return P.done(false, "it did not open");
            P.all("button[aria-label='Keep as Picture']")[0]?.click();
            const made = () => P.all(".sq-wall-keep img").some((img) => img.naturalWidth > 0);
            return P.done(await P.until(made, 30000), "the picture was not made");
            """),
        "compare": compared(4),
        "compare-overlay": compared(
            2,
            """
            P.key("o");
            if (!(await P.until(() => P.all(".sq-compare-edge").length, 3000)))
              return P.done(false, "they do not lie over each other");
            """),
        "focus-picture": body("return P.focus(I.picture);"),
        "focus-picture-inspector": inspector("I.picture"),
        "focus-note": body("return P.focus(I.note);"),
        "focus-link": body("return P.focus(I.link);"),
        "focus-link-bare": body("return P.focus(I.linkBare);"),
        // Links with a picture of their page: the picture is large, a white one with an edge.
        "focus-page": body("return P.focus(I.page);"),
        "focus-page-white": body("return P.focus(I.pageWhite);"),
        "focus-pdf": body("return P.focus(I.pdf);"),
        "focus-pdf-inspector": inspector("I.pdf"),
        // Its second page, the third, which lies on its side, and the second looked at closely.
        "focus-pdf-page": pdfPage("true"),
        "focus-pdf-sideways": pdfPage("(P.key(\"ArrowDown\"), P.until(() => at(3), 4000))"),
        "focus-pdf-close": pdfPage(
            """
            (() => {
              for (const key of ["1", "=", "=", "="]) document.activeElement.dispatchEvent(
                new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true }));
              return P.until(() => P.all(".sq-pdf-page[data-shown] > div:nth-of-type(2) > img").length, 4000);
            })()
            """),
        // Parts of a picture somebody pointed at: their list, with the pointer on the second; the way
        // to it gone; without the Inspector, where the words stand on the picture; and on a PDF's page.
        "focus-described": described(risersWords),
        // As long as one can be.
        "focus-described-long": described(
            "A magazine cover: one word in tall letters over a staircase seen from above, green on sand, "
                + "with a single warm line along the rail. The steps turn inward like a snail shell, ring "
                + "in ring, to a small light at the middle. Small dark type runs along the top and stands "
                + "in both corners at the foot."),
        "focus-details": details("I.risers", risersParts, "P.over(0.74, 0.667);"),
        "focus-details-there": details(
            "I.risers", risersParts,
            """
            P.press(P.all(".sq-pointed-crop")[1]);
            await P.settle();
            P.over(0.74, 0.667);
            """),
        "focus-details-alone": details(
            "I.risers", risersParts, beside: false, "P.over(0.74, 0.667);"),
        "focus-details-pdf": details(
            "I.pdf",
            """
            [{ page: 1, at: [0.09, 0.18, 0.82, 0.31], words: "One flower carries it from across the street" },
             { page: 2, at: [0.06, 0.1, 0.5, 0.26], words: "The two letters show the whole face" }]
            """,
            """
            P.press(P.all(".sq-pointed-crop")[1]);
            await P.settle();
            P.over(0.3, 0.2);
            """),
        "focus-file": body("return P.focus(I.file);"),
        // A logo on nothing stands on the tile it is seen on, whatever the window's ground.
        "focus-clear-white": body(#"return P.focus(I.clear["logo-white"]);"#),
        "focus-clear-black": body(#"return P.focus(I.clear["logo-black"]);"#),
        // An SVG as large as fits, at its own size, at 800 percent drawn anew at the screen's own pixels, and one that
        // cannot be drawn.
        "focus-svg": svg("50-illustrator", ""),
        "focus-svg-clear": svg("10-white-logo", ""),
        "focus-svg-shadow": svg("39-shadow-filter", ""),
        "focus-svg-100": svg("34-text-system", "1"),
        "focus-svg-800": svg("34-text-system", "1======"),
        "focus-svg-icon": svg("06-em-units", ""),
        "focus-svg-icon-100": svg("06-em-units", "1"),
        "focus-svg-undrawn": body("return P.focus(I.undrawn);"),
        "focus-missing": body("return P.focus(I.removed);"),
        // A few old saves a day, one at a time: the first, one at rest (its buttons have left), the
        // note or the link among them, and the day's saves together.
        "rediscover": body("return P.rediscover(() => P.nth() === 1);"),
        "rediscover-rest": body("return P.rediscover(() => P.nth() === 2, true);"),
        "rediscover-words": body(
            #"return P.rediscover(() => P.all(".sq-focus-page").length > 0);"#),
        "rediscover-end": body("return P.rediscover(() => P.nth() === 0);"),
        "search-results": search("I.search"),
        // Found by what is said of the picture alone.
        "search-described": search(
            "\"snail shell\"", "await P.say(I.risers, \"\(risersWords)\");"),
        // The brick red of the brief's first page: the PDF stands among the pictures that have it.
        "search-color-pdf": search(#""color:9C3B29""#),
        "like-pdf": body(
            """
            const read = async () => (await P.rpc("items.get", { ids: [I.pdf] })).items[0]?.analysis === "done";
            for (const end = Date.now() + 30000; !(await read()) && Date.now() < end;) await P.settle(500);
            window.__picsShown = true;
            P.emit("shell.showItem", { id: I.pdf });
            const card = () => P.all(".sq-grid [aria-selected='true']")[0];
            if (!(await P.until(card, 5000))) return P.done(false, "the PDF's card was not chosen");
            await P.settle(2000);
            const r = card().getBoundingClientRect();
            card().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true,
              clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 }));
            const row = () => P.all("[role=menuitem]").find((m) => m.textContent.includes("More Like This"));
            if (!(await P.until(row, 4000))) return P.done(false, "its menu has no More Like This");
            P.press(row());
            // Among the saves the view it is shown in holds, as the core has them.
            const near = await P.rpc("items.similar", { id: I.pdf, filter: { scope: "unsorted" } });
            const first = () => P.grid()?.rows.count && P.grid().rows.idAt(0) === near.rows[0]?.[0];
            return P.done(await P.until(first, 8000), "nothing like it came");
            """),
        "search-none": search(#""qqzx nothing like this""#),
        "collections": body(#"P.cmd("mode.collections"); return P.done();"#),
        "collection": collection("I.collections[0]"),
        "collection-clear": collection(#""Logos""#),
        "collection-svg": collection(#""Icons""#),
        "collection-svg-small": collection(#""Icons""#, #"P.cmd("cards.small");"#),
        "collection-svg-large": collection(#""Icons""#, #"P.cmd("cards.large");"#),
        "collection-nested": collection("I.collections[2]"),
        "boards": body(#"P.cmd("mode.boards"); return P.done();"#),
        "board": board("board"),
        "board-chosen": board(
            "board",
            """
            P.key("Tab", board);
            if (!(await P.until(() => P.all(".sq-board-bar-inside[data-face=chosen]").length, 3000)))
              return P.done(false, "Tab chose nothing on the board");
            return P.done();
            """),
        "board-everything-chosen": board(
            "board",
            """
            P.cmd("selection.all");
            if (!(await P.until(() => P.all(".sq-board-bar-inside[data-face=chosen]").length, 3000)))
              return P.done(false, "Select All chose nothing on the board");
            return P.done();
            """),
        "board-worked": worked("return P.done();"),
        "board-worked-title": worked(
            """
            P.key("Tab", board);
            return P.done(await P.until(() => P.all(".sq-board-bar-inside[data-face=words]").length, 3000),
              "Tab did not choose the title");
            """),
        "board-worked-colors": worked(
            """
            P.key("c", board);
            return P.done(await P.until(() => P.all(".sq-board-colors").length, 3000), "C drew no colors");
            """),
        "board-worked-tidied": worked(
            """
            const places = () => P.all(".sq-node").map((n) => n.style.transform).join();
            const was = places();
            board.dispatchEvent(new KeyboardEvent("keydown",
              { key: "t", code: "KeyT", ctrlKey: true, bubbles: true, cancelable: true }));
            window.__picsTidied = await P.until(() => places() !== was, 5000);
            return P.done(window.__picsTidied, "Control-T moved nothing");
            """),
        "board-worked-export": worked(export),
        "board-frame-grown": framed(
            """
            const was = places();
            const done = await P.rpc("boards.addItems", { id: I.boardFramed, ...I.boardFrame });
            window.__picsGrown = done.activityId;
            if (!(await P.until(() => places() !== was, 5000))) return P.done(false, "nothing moved");
            await P.settle();
            fit();
            await P.settle();
            return P.done();
            """),
        "board-frame": framed("return P.done();"),
        "board-titled": board("boardTitled"),
        "board-gone-export": board("boardGone", export),
        "board-library": board("board", library()),
        "board-library-added": board(
            "board",
            library(
                """
                P.press(cards()[2]);
                P.key("Enter", cards()[2]);
                if (!(await P.until(() => P.all(".sq-board-bar-inside[data-face=chosen]").length, 5000)))
                  return P.done(false, "Return put nothing on the board");
                """)),
        "board-empty": board("boardEmpty"),
        "board-gone": board("boardGone"),
        "board-long-name": board("boardLong"),
        "board-many": board("boardMany"),
        "board-clear": board("boardClear"),
        "board-svg": board("boardSVG"),
        "board-svg-export": board("boardSVG", export),
        "board-clear-export": board("boardClear", export),
        "board-item": board(
            "board",
            """
            P.key("Tab", board);
            P.key("Enter", board);
            return P.done(await P.until(() => document.querySelector(".sq-focus-stage"), 5000),
              "Return opened no focused view");
            """),
        "board-idle": board(
            "board",
            """
            return P.done(await P.until(() => document.querySelector(".sq-board-controls[data-idle]"), 5000),
              "the controls did not leave");
            """),
        "add-to-board": body(
            """
            P.cmd("selection.all");
            const add = () => P.named("button", "Add to Board");
            if (!(await P.until(add, 4000))) return P.done(false, "no Add to Board in the selection bar");
            await P.settle(2000);
            P.press(add());
            return P.done(await P.until(() => P.all("[role=menu]").length, 4000), "Add to Board drew no menu");
            """),
        "trash": body(#"P.cmd("view.trash"); return P.done();"#),
        "settings-general": settings("general"),
        "settings-capture": settings("capture"),
        "settings-browser": settings("browser"),
        "settings-tags": settings("tags"),
        "settings-agents": settings("agents"),
        "settings-activity": settings("activity"),
        "settings-about": settings("about"),
        "palette-svg": body(
            """
            P.cmd("palette.open");
            const field = () => P.all("[role=dialog] input")[0];
            if (!(await P.until(field, 4000))) return P.done(false, "the palette did not open");
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            set.call(field(), "gradient");
            field().dispatchEvent(new Event("input", { bubbles: true }));
            await P.settle(4000);
            return P.done();
            """),
        "palette": body(
            #"P.cmd("palette.open"); return P.done(await P.until(() => P.all("[role=dialog]").length, 4000), "the palette did not open");"#
        ),
        "card-menu": body(
            """
            await P.until(() => P.all(".sq-grid [role=option]").length, 4000);
            const card = P.all(".sq-grid [role=option]")[1];
            if (!card) return P.done(false, "no card in the grid");
            const r = card.getBoundingClientRect();
            card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true,
              clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 }));
            return P.done(await P.until(() => P.all("[role=menu]").length, 4000), "a right click on a card drew no menu");
            """),
        // Add opens the system's open panel, never drawn here: it would be a real window.
        "view-menu": body(
            """
            const view = P.all('[aria-label="View"]')[0];
            if (!view) return P.done(false, "no View button in the toolbar");
            P.press(view);
            return P.done(await P.until(P.popped, 4000), "the View button drew no menu");
            """),
        // The app run from a temporary place (a disk image, translocated, Downloads' quarantine):
        // the sidebar's card and the Browser page's row that say to move it to Applications.
        "temporary-place": body(
            """
            await P.place(true);
            return P.done(!!P.named("*", "Move Squurl to Applications"), "the sidebar showed no Move Squurl to Applications card");
            """),
        "temporary-place-browser": body(
            """
            await P.place(true);
            P.emit("shell.settings", null);
            if (!(await P.until(() => P.all(".sq-settings-rail").length))) return P.done(false, "Settings did not open");
            const link = document.querySelector('.sq-settings-rail a[href="#browser"]');
            if (!link) return P.done(false, "no browser link in the Settings rail");
            link.click();
            return P.done(await P.until(() => P.named("*", "Move Squurl to Applications"), 4000), "the Browser page showed no Move Squurl to Applications row");
            """),
    ]

    /// Before anything here was old: the page's day is put back three years and then set right. After
    /// that Rediscover holds other saves than before, so this comes once the others are drawn at every
    /// size: they show one and the same day.
    static let youngStates: KeyValuePairs<String, String> = [
        "rediscover-young": body(
            """
            const Real = window.Date;
            window.Date = class extends Real {
              constructor(...given) { if (given.length) super(...given); else super(Real.now() - 3 * 365 * 864e5); }
            };
            P.cmd("view.rediscover");
            const young = await P.until(() => P.named("h2", "Nothing to rediscover yet"), 8000);
            window.Date = Real;
            return P.done(young, "Rediscover did not say that nothing is old yet");
            """)
    ]

    /// Sort's states, after `sortReady`.
    static let sortStates: KeyValuePairs<String, String> = [
        "sort-offer": sort("S.sure", then: anOffer),
        "sort-filed": sort(
            "S.sure", then: anOffer + #"P.key("Enter"); await P.settle(2000);"#),
        // The nearest filed pictures do not agree: no offer, and the list says where they are.
        "sort-declined": sort(
            "S.unsure",
            then: #"""
                if (offered()) return P.done(false, `a collection was offered for ${shows()}, which stands between two`);
                P.key("c");
                if (!(await P.until(() => P.all(".sq-sort-list").length, 2000))) return P.done(false, "C drew no list");
                """#),
        "sort-two": sort(
            "S.sure",
            then: #"""
                for (const n of ["1", "2"]) {
                  document.body.dispatchEvent(new KeyboardEvent("keydown",
                    { key: n, code: `Digit${n}`, shiftKey: true, bubbles: true, cancelable: true }));
                  await P.settle(1500);
                }
                """#),
        "sort-inspector": sort(
            "S.sure",
            then: #"""
                P.cmd("focus.inspector");
                await P.until(() => P.all(".sq-shell-inspector").length, 4000);
                """#),
        // Pictures come first, then links, notes and files: these wait with none before them.
        "sort-link": sort(
            "[...S.links, ...S.notes, ...S.files]",
            then: first(a: "link")),
        "sort-note": sort(
            "[...S.notes, ...S.files]",
            then: first(a: "note")),
        "sort-file": sort(
            "S.files",
            then: first(a: "file")),
        "sort-passed": sort(
            "S.passed",
            then: #"""
                for (let i = 0; i < S.passed.length && at() === "save"; i++) {
                  const was = shows();
                  P.key("ArrowRight");
                  if (!(await P.until(() => at() !== "save" || shows() !== was, 3000)))
                    return P.done(false, `the right arrow does not go on from ${was}`);
                }
                if (!(await P.until(() => P.all(".sq-sort-end").length, 3000))) return P.done(false, "Sort did not come to its end");
                """#),
    ]

    /// 3,000 notes, for an Inbox of thousands: behind the pictures, which come first.
    static let thousandsReady = body(
        #"""
        const S = I.sort;
        if (!S?.sure) return P.done(false, "the saves for Sort were not made");
        S.thousands = [];
        for (let n = 0; n < 3000; n += 100) {
          const added = await P.rpc("items.add", { inputs: Array.from({ length: 100 }, (_, i) =>
            ({ kind: "note", text: `Sheet ${n + i + 1}: a note from the print room.` })) });
          S.thousands.push(...added.outcomes.map((o) => o.id).filter(Boolean));
        }
        return { ok: true };
        """#)
    /// Gone again and the pictures filed, for the library that is opened after a restart.
    static let thousandsGone = body(
        #"""
        const ids = I.sort?.thousands ?? [];
        await P.home();
        if (ids.length) {
          await P.rpc("items.trash", { ids });
          await P.rpc("items.deleteForever", { ids });
        }
        if (I.sort?.sure) await P.inbox(I.sort.sure);
        return { ok: true };
        """#)

    static let thousandsStates: KeyValuePairs<String, String> = [
        // The note says how long after a key the next picture was drawn. Then back to the first: what
        // stays passed over comes last the next time.
        "sort-thousands": sort(
            "[...S.pictures, ...S.thousands]",
            then: #"""
                const row = document.querySelector('.sq-shell-rail [aria-current="page"]')?.textContent ?? "";
                const count = Number(row.replace(/\D/g, ""));
                if (count < 3000) return P.done(false, `the Inbox holds ${count}, not thousands`);
                const step = async (key) => {
                  const image = document.querySelector(".sq-morph-image");
                  const before = image.getAttribute("src");
                  const t0 = performance.now();
                  P.key(key);
                  const went = await P.until(() => at() === "save" && image.getAttribute("src") !== before && image.complete, 5000);
                  return went ? Math.round(performance.now() - t0) : null;
                };
                const took = [];
                for (let i = 0; i < 8 && !took.includes(null); i++) {
                  took.push(await step("ArrowRight"));
                  await P.settle(1500);
                }
                if (took.includes(null)) return P.done(false, `the right arrow does not go on from ${shows()}`);
                for (let i = 0; i < 8; i++) await step("ArrowLeft");
                const r = await P.done();
                r.note = `the next picture, in ms after each of eight keys (looked for every 50 ms): ${took.join(", ")}`;
                return r;
                """#)
    ]
}
