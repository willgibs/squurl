import AppKit
import SquurlShell
import WebKit

/// A collection saved as one file and given back to the window, on the real core: dropped by its path
/// as Finder drops it, looked around in with its own pictures while the library has none of it, added,
/// and refused when a part of it is missing. The interface was built on two cores in one page; here the
/// second one, its pictures and the way to them are the app's.
/// No pointer moves, no panel of the system opens, and the person's clipboard is not read.
extension ShellSmoke {
    static func checkCollectionFile(
        _ host: ShellHost, _ check: (String, Bool, String) -> Void
    ) async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-smoke-file-\(UUID().uuidString)", directoryHint: .isDirectory)
        let pasteboard = NSPasteboard(name: .init("com.squurl.smoke.file.\(UUID().uuidString)"))
        defer {
            try? FileManager.default.removeItem(at: folder)
            pasteboard.releaseGlobally()
        }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var pictures: [String] = []
        for n in 0..<3 {
            let file = folder.appending(path: "Smoke \(n).png")
            try plain(width: 620 + 20 * n, height: 410, hue: 0.1 + CGFloat(n) / 4)?.write(to: file)
            pictures.append(file.path)
        }
        let whole = folder.appending(path: "Smoke ring.squurl")
        let made = try await evaluate(
            in: host, boardTools + fileMade,
            ["ceiling": boardMilliseconds, "pictures": pictures, "path": whole.path])
        compare(
            made, "a collection is saved as one file, and is out of the library again",
            ["saved": "4", "left": "0"], check)

        func drop(_ file: URL) {
            pasteboard.clearContents()
            pasteboard.writeObjects([file as NSURL])
            (host.webView as? ShellWebView)?.dropped?(pasteboard)
        }
        drop(whole)
        let out = try await evaluate(
            in: host, boardTools + fileOpened, ["ceiling": boardMilliseconds])
        compare(
            out,
            "a file dropped on the window is looked around in, with its pictures, before it is added",
            [
                "name": "Smoke ring", "cards": "4", "drawn": "3", "large": "true",
                "facts": "Not in your library yet", "before": "0",
            ], check)
        compare(
            out, "added, it is a collection of the library, and one undo takes it back",
            ["page": "gone", "after": "4", "shown": "Smoke ring", "back": "0"], check)

        let broken = folder.appending(path: "Smoke broken.squurl")
        try Data(contentsOf: whole).dropLast(300).write(to: broken)
        drop(broken)
        let refused = try await evaluate(
            in: host, boardTools + fileRefused, ["ceiling": boardMilliseconds])
        compare(
            refused, "a file that broke on its way is not opened, and it is said why",
            ["title": "“Smoke broken” could not be opened", "page": "none"], check)
    }

    private static let fileMade = #"""
        const { collection } = await rpc("collections.create", { name: "Smoke ring" });
        const inputs = [...pictures.map((path) => ({ kind: "file", path })), { kind: "note", text: "Smoke note" }];
        const { outcomes } = await rpc("items.add", { collectionId: collection.id, inputs });
        const ids = outcomes.map((o) => o.id);
        await until(async () => (await rpc("items.get", { ids: ids.slice(0, 3) })).items
          .every((i) => i.width > 0), "its pictures read");
        out.saved = String((await rpc("collections.saveFile", { id: collection.id, path })).items);
        await rpc("collections.delete", { id: collection.id });
        await rpc("items.trash", { ids });
        await rpc("items.deleteForever", { ids });
        out.left = String((await rpc("items.get", { ids })).items.length);
        return JSON.stringify(out);
        """#

    /// The drop as the page sees it; the paths are the shell's.
    private static let fileDrop = #"""
        const dropIt = () => {
          const data = new DataTransfer();
          data.items.add(new File(["x"], "Smoke ring.squurl"));
          for (const type of ["dragenter", "dragover", "drop"])
            document.querySelector(".sq-shell-grid, .sq-shell-start")?.dispatchEvent(new DragEvent(type,
              { dataTransfer: data, bubbles: true, cancelable: true, clientX: 400, clientY: 400 }));
        };
        const text = (s) => document.querySelector(s)?.textContent.trim() ?? "";
        const mine = async () => (await rpc("collections.list", {})).collections.find((c) => c.name === "Smoke ring");
        const held = async () => (await mine())?.itemCount ?? 0;
        """#

    private static let fileOpened =
        fileDrop + #"""
            menu("view.all");
            await until(() => document.querySelector(".sq-shell-grid"), "All");
            const began = performance.now();
            const heard = [];
            const unheard = bridge.subscribe("opened.event", (payload) => {
              const { event } = JSON.parse(payload);
              heard.push(`${event.event} ${event.itemIds?.length ?? ""} at ${Math.round(performance.now() - began)}`);
            });
            dropIt();
            const cards = () => [...document.querySelectorAll(".sq-opened .sq-grid-card")];
            await until(() => cards().length === 4, "its cards");
            out.name = text(".sq-opened .sq-shell-head-name");
            out.facts = text(".sq-opened .sq-shell-head-facts").match(/Not in your library yet/)?.[0];
            const pictures = () => cards().map((c) => c.querySelector("img")).filter(drawn);
            if (!(await until(() => pictures().length === 3, "its pictures"))) {
              // Whether they were never made, or are there and were not asked for again.
              const load = (src) => new Promise((done) => {
                const img = new Image();
                img.onload = () => done(`there, ${img.naturalWidth} wide`);
                img.onerror = () => done("not there");
                img.src = `${src.split("?")[0]}?v=now`;
              });
              for (const img of cards().map((c) => c.querySelector("img"))) {
                const src = img?.getAttribute("src") ?? "";
                out.timedOut.push(`${src.split("/").slice(-1)} complete ${img?.complete} width ${img?.naturalWidth}: ${src && await load(src)}`);
              }
              out.timedOut.push(`heard ${heard.join(", ") || "nothing"}`);
            }
            unheard();
            out.cards = String(cards().length);
            out.drawn = String(pictures().length);
            out.saw = pictures().map((i) => i.src).join(" ");
            out.before = String(await held());
            const card = cards().find((c) => c.querySelector("img"));
            card?.focus();
            card?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
            const large = () => document.querySelector(".sq-opened .sq-morph[role=dialog]");
            await until(() => large() && [...large().querySelectorAll("img")].some(drawn), "one of them large");
            out.large = String(!!large());
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
            await until(() => !large(), "it closed again");
            document.querySelector(".sq-opened-add button")?.click();
            await until(() => !document.querySelector(".sq-opened"), "its page gone");
            out.page = document.querySelector(".sq-opened") ? "there" : "gone";
            out.after = String(await held());
            await until(() => text(".sq-shell-head-name") === "Smoke ring", "its collection");
            out.shown = text(".sq-shell-head-name");
            const [move] = (await rpc("moves.list", {})).moves;
            await rpc("history.undo", { target: { kind: "batch", id: move.batchId } });
            await until(async () => (await held()) === 0 && !(await mine()), "that it is gone again");
            out.back = String(await held());
            await rpc("moves.stop", { id: move.id }).catch(() => {});
            await until(() => !document.querySelector(".sq-move-line[data-open]"), "the line gone");
            menu("view.all");
            return JSON.stringify(out);
            """#

    private static let fileRefused =
        fileDrop + #"""
            await until(() => document.querySelector(".sq-shell-grid"), "All");
            dropIt();
            await until(() => document.querySelector(".sq-move-panel"), "why");
            out.title = document.querySelector(".sq-move-panel")?.textContent.match(/^.*? could not be opened/)?.[0];
            out.page = document.querySelector(".sq-opened") ? "there" : "none";
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
            document.querySelector(".sq-move-panel button")?.click();
            await until(() => !document.querySelector(".sq-move-panel"), "it closed");
            menu("view.inbox");
            return JSON.stringify(out);
            """#
}
