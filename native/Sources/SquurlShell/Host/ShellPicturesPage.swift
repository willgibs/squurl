// The page half of `ShellPictures`: helpers installed once, the seeding, and each state's body.
// Every body runs after `home()` and returns `{ ok, settled }` or `{ ok: false, reason }`.

extension ShellPictures {
    /// `window.__pics`: the bridge, the menu bar's commands and the shell's events delivered as
    /// the shell delivers them, DOM lookups, and `settle`, which waits for the page to stop
    /// moving (no running animation, every picture decoded, no change for 400 ms) or 10 s.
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
        const press = (el) => {
          const r = el.getBoundingClientRect();
          const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2,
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
        const settle = async (ceiling = 10000) => {
          const end = Date.now() + ceiling;
          let last = Date.now();
          const seen = new MutationObserver(() => { last = Date.now(); });
          seen.observe(document.documentElement,
            { subtree: true, childList: true, attributes: true, characterData: true });
          const busy = () =>
            document.getAnimations().some((a) => a.playState === "running"
              && a.effect?.getTiming?.().iterations !== Infinity)
            || all("img").some((i) => !i.complete);
          while (Date.now() < end && (busy() || Date.now() - last < 400)) await sleep(50);
          seen.disconnect();
          await frame();
          await frame();
          return Date.now() < end;
        };
        const overlaid = () => all("[role=dialog], [role=menu], [data-side], .sq-focus-stage").length > 0;
        const searchInput = () => all("input").find((i) => i.closest("[class*=search]"));
        const done = async (reached = true, reason = "") =>
          reached ? { ok: true, settled: await settle() } : { ok: false, reason };
        // Back to the library's All, Medium cards, nothing open, nothing searched.
        const home = async () => {
          for (let i = 0; i < 6 && overlaid(); i++) {
            key("Escape", all("[role=dialog], [role=menu]").at(-1));
            key("Escape");
            await settle(2000);
          }
          const input = searchInput();
          if (input && input.value) { setValue(input, ""); key("Escape", input); }
          input?.blur();
          for (const c of ["mode.library", "view.all", "selection.none", "cards.medium"]) cmd(c);
          await settle(4000);
        };
        // The focused view on one save: selected as Show in Squurl selects it, then opened.
        const focus = async (id) => {
          if (!id) return done(false, "that save was not added");
          emit("shell.showItem", { id });
          await until(() => all(".sq-grid [aria-selected='true']").length > 0, 5000);
          cmd("item.openFocused");
          const opened = await until(() => document.querySelector(".sq-focus-stage"), 5000);
          if (!opened) return done(false, "the focused view did not open (item.openFocused found no focused card)");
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
        window.__pics = { emit, cmd, rpc, until, all, named, key, press, popped, setValue, settle, home, focus,
          done, searchInput };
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
        try {
          const pictures = await add(s.samples.map((x) => ({ kind: "file", path: x.path, title: x.title,
            sourceUrl: x.sourceUrl, sourceTitle: x.sourceTitle })), "the sample pictures");
          ids.picture = pictures.find(Boolean);
          [ids.note] = await add([{ kind: "note", text: s.note }], "a note");
          [ids.link] = await add([{ kind: "url", url: s.link, title: s.linkTitle }], "a link with a title");
          [ids.linkBare] = await add([{ kind: "url", url: s.linkBare }], "a link without a title");
          [ids.pdf] = await add([{ kind: "file", path: s.pdf }], "a PDF");
          [ids.file] = await add([{ kind: "file", path: s.unknown }], "a file of an unknown type");
          [ids.removed] = await add([{ kind: "file", path: s.removed, title: "Lost original" }], "the save whose file is removed");
          const dup = await P.rpc("items.add", { inputs: [{ kind: "file", path: s.duplicate }] });
          ids.duplicateStatus = dup.outcomes[0]?.status;

          const tags = {};
          s.samples.forEach((x, i) => { for (const t of x.tags) (tags[t] ??= []).push(pictures[i]); });
          for (const [name, list] of Object.entries(tags).slice(0, 8)) {
            const itemIds = list.filter(Boolean);
            if (itemIds.length) await P.rpc("tags.add", { name, itemIds });
          }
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
          const trash = pictures.filter(Boolean).slice(-3);
          if (trash.length) await P.rpc("items.trash", { ids: trash });
        } catch (e) {
          return JSON.stringify({ error: String(e?.message ?? e) });
        }
        ids.search = s.search;
        window.__picsIds = ids;
        return JSON.stringify({ removedSource: s.removed, findings });
        """#

    static let emptyLaunch = "return JSON.stringify(await window.__pics.done());"

    private static func body(_ code: String) -> String {
        "const P = window.__pics; const I = window.__picsIds; return JSON.stringify(await (async () => { \(code) })());"
    }

    private static func settings(_ page: String) -> String {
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

    private static func search(_ words: String) -> String {
        body(
            """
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

    private static func collection(_ which: String) -> String {
        body(
            """
            const name = \(which);
            P.cmd("mode.collections");
            await P.settle(4000);
            const link = P.named("a, [role=link]", name + ",") ?? P.named("a, [role=link]", name);
            if (!link) return P.done(false, `no link for the collection ${name}`);
            link.click();
            return P.done();
            """)
    }

    /// The states after the seed, in the order they are drawn.
    static let states: KeyValuePairs<String, String> = [
        "grid-small": body(#"P.cmd("cards.small"); return P.done();"#),
        "grid-medium": body("return P.done();"),
        "grid-large": body(#"P.cmd("cards.large"); return P.done();"#),
        "focus-picture": body("return P.focus(I.picture);"),
        "focus-picture-inspector": body(
            """
            const r = await P.focus(I.picture);
            if (!r.ok) return r;
            P.cmd("focus.inspector");
            return P.done(await P.until(() => P.all("[class*=inspector]").length, 4000), "the Inspector did not open");
            """),
        "focus-note": body("return P.focus(I.note);"),
        "focus-link": body("return P.focus(I.link);"),
        "focus-link-bare": body("return P.focus(I.linkBare);"),
        "focus-pdf": body("return P.focus(I.pdf);"),
        "focus-file": body("return P.focus(I.file);"),
        "focus-missing": body("return P.focus(I.removed);"),
        "search-results": search("I.search"),
        "search-none": search(#""qqzx nothing like this""#),
        "collections": body(#"P.cmd("mode.collections"); return P.done();"#),
        "collection": collection("I.collections[0]"),
        "collection-nested": collection("I.collections[2]"),
        "trash": body(#"P.cmd("view.trash"); return P.done();"#),
        "settings-general": settings("general"),
        "settings-capture": settings("capture"),
        "settings-browser": settings("browser"),
        "settings-tags": settings("tags"),
        "settings-agents": settings("agents"),
        "settings-activity": settings("activity"),
        "settings-about": settings("about"),
        "agents-popover": body(
            """
            const agentsButton = P.all("#sq-agents-button")[0];
            if (!agentsButton) return P.done(false, "no agents button in the toolbar");
            if (agentsButton.getAttribute("aria-label") === "Agents: none working") {
              return P.done(false, "with no agent connected the agents button opens nothing (by design); a paired client is needed");
            }
            P.press(agentsButton);
            return P.done(await P.until(P.popped, 4000), "the Agents popover did not open");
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
    ]
}
