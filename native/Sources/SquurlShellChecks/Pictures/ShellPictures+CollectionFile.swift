import AppKit
import SquurlShell

/// A collection sent as one file, on the real core: saved from a library that is then emptied, so that
/// whoever opens it has none of it, looked around in while its pictures are made, added, and opened again
/// beside a collection of its name. The open panel is answered here; all else is a person's press.
extension ShellPictures {
    static func collectionFile(
        _ walk: inout Walk, host: ShellHost, seed: String, ingestIdle: () async -> Bool
    ) async throws {
        let lists = [
            fewFileStates, fileStates, sameFileStates, fileAgainStates, awkwardFileStates,
            brokenFileStates,
        ]
        guard lists.contains(where: { walk.wants($0) }) else { return }
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-pictures-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let whole = folder.appending(path: "For the spring poster.squurl")
        let few = folder.appending(path: "Three for you.squurl")
        func give(_ file: URL) throws {
            let answer = try JSONSerialization.data(withJSONObject: [
                "paths": [file.path], "collections": [file.path], "release": NSNull(),
            ])
            let picked = String(decoding: answer, as: UTF8.self)
            host.bridge.register("shell.chooseFiles") { _ in picked }
        }

        begin("the collection that is sent")
        _ = try await walk.page(fileTools, ["seed": seed, "path": whole.path])
        _ = try await walk.page("await window.__file.make(); return '{}';")
        if !(await ingestIdle()) {
            walk.missing.append("the collection that is sent: ingest never went idle")
        }
        _ = try await walk.page(
            "await window.__file.send(few); return '{}';", ["few": few.path])
        try give(few)
        await walk.everywhere(fewFileStates)
        try give(whole)
        await walk.everywhere(fileStates)
        begin("a collection of its name")
        _ = try await walk.page("await window.__file.add(); return '{}';")
        await walk.everywhere(sameFileStates)
        _ = try await walk.page("await window.__file.without(1); return '{}';")
        await walk.everywhere(fileAgainStates)
        begin("a collection with much to ask about")
        _ = try await walk.page("await window.__file.awkward(); return '{}';")
        await walk.everywhere(awkwardFileStates)
        begin("a file that broke on its way")
        let broken = folder.appending(path: "Smart ring.squurl")
        try Data(contentsOf: whole).dropLast(5000).write(to: broken)
        try give(broken)
        await walk.everywhere(brokenFileStates)
        begin("the library empty again")
        _ = try await walk.page("await window.__file.clear(); return '{}';")
    }

    private static func file(_ code: String) -> String {
        "return JSON.stringify(await (async (P, F) => { \(code) })(window.__pics, window.__file));"
    }

    /// Fewer than fill a window: all of them are made before the page has asked for the first.
    static let fewFileStates: KeyValuePairs<String, String> = [
        "file-few": file("await F.full(); return P.done(true);")
    ]

    /// It is opened anew for each, since its pictures are made once and gone with its page.
    static let fileStates: KeyValuePairs<String, String> = [
        // As it stands before the first picture has come, and once six have.
        "file-opening": file("await F.openHeld(0); return { ok: true };"),
        "file-filling": file("await F.openHeld(6); return { ok: true };"),
        "file-full": file("await F.full(); return P.done(true);"),
        "file-large": file(
            """
            await F.full();
            P.press(F.cards()[1]);
            P.key("Enter");
            const isOpen = await P.until(() => P.all(".sq-opened .sq-focus-count")[0], 8000);
            const drawn = await P.done(isOpen, "the picture did not open");
            // Its controls go away after a rest.
            P.stir();
            await F.wait(400);
            return drawn;
            """),
    ]

    /// The library has a collection of its name now, with all that is in the file.
    static let sameFileStates: KeyValuePairs<String, String> = [
        "file-all-here": file("await F.full(); return P.done(true);")
    ]

    /// And here one item is no longer in that collection.
    static let fileAgainStates: KeyValuePairs<String, String> = [
        // In the middle of its way in, over a library that is full: held there.
        "file-coming": file("await F.openAt(150); return { ok: true };"),
        "file-asks": file(
            """
            await F.full();
            P.press(P.all(".sq-opened-add button")[0]);
            return P.done(await P.until(() => P.all(".sq-opened-question")[0], 8000),
              "it did not ask where it goes");
            """),
        "file-saving": file(saving),
    ]

    /// A long name, and something of each kind that is asked about or stays here.
    static let awkwardFileStates: KeyValuePairs<String, String> = [
        "file-saving-asks": file(saving)
    ]

    private static let saving = """
        await F.toCollection();
        P.cmd("collection.saveFile");
        await P.until(() => /MB|KB/.test(P.all(".sq-file-panel-end p")[0]?.textContent), 20000);
        await P.until(() => P.all(".sq-file-panel-page img").length > 0, 5000);
        return P.done(P.all(".sq-file-panel").length > 0, "no panel");
        """

    static let brokenFileStates: KeyValuePairs<String, String> = [
        "file-broken": file(
            """
            P.cmd("library.add");
            return P.done(await P.until(() => P.all(".sq-move-panel")[0], 20000), "nothing was said");
            """)
    ]

    private static let fileTools = #"""
        const P = window.__pics;
        const s = JSON.parse(seed);
        const name = "For the spring poster";
        const long = "Everything we looked at for the spring poster, the catalog and the little cards that go with both of them";
        const every = async (scope) =>
          (await P.rpc("items.query", { filter: { scope }, limit: 2000 })).rows.map((r) => r[0]);
        const make = async () => {
          await clear();
          const create = async (name, parentId) =>
            (await P.rpc("collections.create", { name, ...(parentId ? { parentId } : {}) })).collection.id;
          const top = await create(name);
          const inside = {};
          for (const c of s.collections) inside[c.name] = await create(c.name, top);
          for (const x of [...s.samples].reverse()) {
            const own = (x.collections ?? []).map((c) => inside[c]).find(Boolean);
            const input = { kind: "file", path: x.path, title: x.title };
            if (x.sourceUrl) input.sourceUrl = x.sourceUrl;
            if (x.sourceTitle) input.sourceTitle = x.sourceTitle;
            await P.rpc("items.add", { inputs: [input], collectionId: own ?? top });
          }
          await P.rpc("items.add", { inputs: [{ kind: "note", text: s.noteParagraph }], collectionId: top });
        };
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const mine = async () =>
          (await P.rpc("collections.list", {})).collections.find((c) => [name, long].includes(c.name));
        const clear = async () => {
          for (const m of (await P.rpc("moves.list", {})).moves) await P.rpc("moves.stop", { id: m.id }).catch(() => {});
          const ids = [...(await every("library")), ...(await every("hidden"))];
          if (ids.length) await P.rpc("items.trash", { ids });
          await P.rpc("items.emptyTrash", {});
          for (const c of (await P.rpc("collections.list", {})).collections.filter((c) => !c.parentId))
            await P.rpc("collections.delete", { id: c.id });
          for (const c of (await P.rpc("collections.list", {})).collections)
            await P.rpc("collections.delete", { id: c.id });
          await P.settle(4000);
        };
        // The whole collection, and one of three pictures of it.
        const send = async (few) => {
          await P.rpc("collections.saveFile", { id: (await mine()).id, path });
          const { collection } = await P.rpc("collections.create", { name: "Three for you" });
          const { rows } = await P.rpc("items.query", { filter: { scope: "library" }, limit: 4 });
          await P.rpc("collections.addItems", { id: collection.id, itemIds: rows.slice(1).map((r) => r[0]) });
          await P.rpc("collections.saveFile", { id: collection.id, path: few });
          await clear();
        };
        const cards = () => P.all(".sq-opened .sq-grid-card");
        // What holds the page still for a picture, until the next is opened.
        const held = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, held];
        const open = async (hold = "") => {
          held.replaceSync(hold);
          P.cmd("library.add");
          const isThere = () => cards().length > 0 || P.all(".sq-dialog").length > 0;
          if (!(await P.until(isThere, 30000)) || cards().length === 0)
            throw new Error("the file did not open: "
              + (document.querySelector(".sq-opened, .sq-dialog, .sq-toast")?.innerText.slice(0, 120) ?? "nothing is there"));
        };
        // Those in view that show a picture, and all in view that will.
        const pictures = () => {
          const seen = cards().filter((el) => {
            const r = el.getBoundingClientRect();
            return r.bottom > 0 && r.top < innerHeight && !el.querySelector(".sq-grid-words");
          });
          const made = seen.filter((el) => {
            const img = el.querySelector("img");
            return img?.complete && img.naturalWidth > 0;
          });
          return { made: made.length, seen: seen.length };
        };
        const ways = () => document.querySelector(".sq-opened").getAnimations({ subtree: true })
          .filter((a) => a.transitionProperty === "opacity" && !a.effect.target.closest(".sq-opened > * > *"));
        // Its first `count` pictures in view have come up, and the others wait.
        const openHeld = async (count) => {
          await open(".sq-opened .sq-grid-card > img:not([data-first]) { visibility: hidden !important; }");
          await Promise.all(ways().map((a) => a.finished));
          // A low window, as the largest text leaves of the default one, has fewer cards in it.
          const some = innerHeight < 600 ? Math.min(count, 4) : count;
          const up = () => P.all(".sq-opened .sq-grid-card").flatMap((el) => {
            const img = el.querySelector(":scope > img");
            const isUp = img?.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity === "1";
            return isUp && el.getBoundingClientRect().top < innerHeight ? [img] : [];
          });
          if (!(await P.until(() => up().length >= some, 45000)))
            throw new Error(`${up().length} of ${some} pictures after 45 s`);
          for (const img of up().slice(0, some)) img.dataset.first = "";
          await wait(50);
        };
        // So many ms on its way in.
        const openAt = async (ms) => {
          new MutationObserver((_, self) => {
            if (P.all(".sq-opened").length === 0) return;
            self.disconnect();
            for (const a of ways()) {
              a.pause();
              a.currentTime = ms;
            }
          }).observe(document.body, { subtree: true, childList: true });
          await open();
          await wait(50);
        };
        const full = async () => {
          await open();
          const isFull = () => { const { made, seen } = pictures(); return seen > 0 && made === seen; };
          if (!(await P.until(isFull, 45000))) {
            const { made, seen } = pictures();
            throw new Error(`${made} of ${seen} pictures after 45 s`);
          }
        };
        const leave = async () => {
          const isOpen = () => P.all(".sq-opened").length > 0;
          for (let i = 0; i < 4 && isOpen(); i++) {
            P.key("Escape");
            await P.settle(2000);
          }
          if (isOpen()) throw new Error("the page of the file did not close");
        };
        const add = async () => {
          await leave();
          await full();
          P.press(P.all(".sq-opened-add button")[0]);
          if (!(await P.until(() => P.all(".sq-opened").length === 0, 60000)))
            throw new Error("it was not added: "
              + document.querySelector(".sq-toast, .sq-opened")?.innerText.slice(0, 120));
          await P.settle();
        };
        const toCollection = async () => {
          const its = (await mine()).name;
          P.cmd("mode.collections");
          const shelf = () => P.all(".sq-collection").find((el) => el.textContent.includes(its));
          if (!(await P.until(shelf, 8000))) throw new Error("no shelf of it");
          P.press(shelf().querySelector("[data-collection]"));
          await P.until(() => P.all(".sq-shell-head-name")[0]?.textContent === its, 8000);
          await P.settle();
        };
        // Takes so many out of the collection.
        const without = async (count) => {
          const { id } = await mine();
          const { rows } = await P.rpc("items.query", { filter: { collectionIds: [id] }, limit: count });
          await P.rpc("collections.removeItems", { id, itemIds: rows.map((r) => r[0]) });
          await P.settle();
        };
        const awkward = async () => {
          const { id } = await mine();
          const { rows } = await P.rpc("items.query", { filter: { collectionIds: [id] }, limit: 12 });
          const ids = rows.map((r) => r[0]);
          await P.rpc("collections.update", { id, name: long });
          await P.rpc("items.hide", { ids: ids.slice(8, 10) });
          await P.rpc("items.update", { id: ids[2], note: "The client is not sure of this one." });
          await P.rpc("details.add", { itemId: ids[3], words: "This red",
            place: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 } });
          await P.settle();
        };
        window.__file = { make, awkward, send, clear, open, full, add, without, cards, openHeld, openAt, toCollection, wait };
        return "{}";
        """#
}
