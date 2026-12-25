import AppKit
import SquurlShell
import WebKit

/// A whole folder given to the window by a person, on the real core: dropped by its path as Finder
/// drops it, asked about, brought in, refused an undo by the name of what was changed, and taken
/// back. The interface was built on a core that is told what lies in a folder; here the disk says it.
/// No pointer moves, no panel of the system opens, and the person's clipboard is not read.
extension ShellSmoke {
    static func checkFolders(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        let parent = FileManager.default.temporaryDirectory.appending(
            path: "squurl-smoke-folders-\(UUID().uuidString)", directoryHint: .isDirectory)
        let folder = parent.appending(path: "Smoke folder", directoryHint: .isDirectory)
        let pasteboard = NSPasteboard(name: .init("com.squurl.smoke.folder.\(UUID().uuidString)"))
        defer {
            try? FileManager.default.removeItem(at: parent)
            pasteboard.releaseGlobally()
        }
        for (n, name) in [
            "Posters/Red.png", "Posters/Blue.png", "Rooms/Grey.png", "Rooms/Lamps/Green.png",
            "Loose.png",
        ].enumerated() {
            let file = folder.appending(path: name)
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try plain(width: 300 + 20 * n, height: 260, hue: CGFloat(n) / 5)?.write(to: file)
        }
        try Data("words".utf8).write(to: folder.appending(path: "notes.txt"))

        pasteboard.clearContents()
        pasteboard.writeObjects([folder as NSURL])
        (host.webView as? ShellWebView)?.dropped?(pasteboard)
        let out = try await evaluate(
            in: host, boardTools + folderChecks, ["ceiling": boardMilliseconds])
        func compare(_ name: String, _ wanted: KeyValuePairs<String, String>) {
            Self.compare(out, name, wanted, check)
        }
        compare(
            "a folder dropped by its path is counted and asked about before anything is copied",
            [
                "title": "Bring in “Smoke folder”?", "lead": "5 pictures in 4 folders",
                "left": "Left out: 1 other file.", "before": "0",
            ])
        compare(
            "its pictures come in and are drawn, and its folders are collections, one in another",
            [
                "end": "5 pictures are in your library.", "drawn": "5",
                "collections": "Lamps in Rooms, Posters, Rooms, Smoke folder",
            ])
        compare(
            "an undo is refused by the name of what was changed since, and then takes all of it back",
            [
                "refused": "“Smoke folder” stays: “Teal chair” was changed since.",
                "back": "“Smoke folder” is out of your library again.", "left behind": "0",
            ])
    }

    /// Holds what the page found against `wanted`, as one check.
    static func compare(
        _ out: [String: Any], _ name: String, _ wanted: KeyValuePairs<String, String>,
        _ check: (String, Bool, String) -> Void
    ) {
        let late = out["timedOut"] as? [String] ?? []
        let wrong = wanted.compactMap { key, value in
            out[key] as? String == value ? nil : "\(key): \(out[key] ?? "nothing")"
        }
        let end =
            late.isEmpty
            ? "" : "; timed out: \(late.joined(separator: ", ")); \(out["saw"] ?? "")"
        check(
            name, wrong.isEmpty,
            (wrong.isEmpty ? "as it should be" : wrong.joined(separator: "; ")) + end)
    }

    static func plain(width: Int, height: Int, hue: CGFloat) -> Data? {
        let picture = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0)
        guard let picture, let context = NSGraphicsContext(bitmapImageRep: picture)?.cgContext
        else { return nil }
        context.setFillColor(NSColor(hue: hue, saturation: 0.6, brightness: 0.7, alpha: 1).cgColor)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        return picture.representation(using: .png, properties: [:])
    }

    private static let folderChecks = #"""
        const text = (s) => document.querySelector(s)?.textContent.trim() ?? "";
        const line = () => text(".sq-move-line[data-open] .sq-move-title");
        const button = (within, name) =>
          [...document.querySelectorAll(`${within} button`)].find((b) => b.textContent.trim() === name);
        const mine = async (batchId) =>
          (await rpc("items.query", { filter: { batchId }, sort: "newest", limit: 100 })).rows.map((r) => r[0]);
        // The window stands on the Inbox here, which does not hold what is in a collection.
        menu("view.all");
        await until(() => (window.__squurlShell?.grid?.controller?.rows.count ?? 0) > 0, "All");
        const data = new DataTransfer();
        data.items.add(new File(["x"], "Smoke folder"));
        for (const type of ["dragenter", "dragover", "drop"])
          document.querySelector(".sq-shell-grid")?.dispatchEvent(new DragEvent(type,
            { dataTransfer: data, bubbles: true, cancelable: true, clientX: 400, clientY: 400 }));
        await until(() => button(".sq-move-panel", "Bring In"), "the panel that asks");
        const [move] = (await rpc("moves.list", {})).moves;
        out.title = document.querySelector(".sq-move-panel")?.textContent.match(/^.*?”\?/)?.[0];
        out.lead = text(".sq-move-lead").split(",")[0];
        out.left = text(".sq-move-left-out");
        out.before = String((await mine(move.batchId)).length);

        button(".sq-move-panel", "Bring In")?.click();
        await until(() => /in your library/.test(line()), "the end of it");
        out.end = line();
        const ids = await mine(move.batchId);
        const card = (id) => document.querySelector(`.sq-grid img[src*="${id}"]`);
        // They would wait above a grid that is scrolled, and come in at its top.
        const grid = () => window.__squurlShell?.grid?.controller;
        const at = () => `from the top ${Math.round(grid()?.scrollTop ?? -1)}, rows ${grid()?.rows.count}, waiting ${grid()?.waiting}`;
        out.saw = `on ${document.querySelector("[aria-current=page]")?.textContent.trim()}, at the end: ${at()}`;
        if (grid()?.scroller) grid().scroller.scrollTop = 0;
        await until(() => ids.every((id) => drawn(card(id))), "its pictures on their cards");
        const cards = ids.map(card);
        out.saw += `; then ${at()}, cards ${cards.filter(Boolean).length} of ${ids.length}, loaded `
          + `${cards.filter((c) => c?.complete).length}, first ${cards.find(Boolean)?.src.split("/").at(-1)}, `
          + `start ${!!document.querySelector(".sq-shell-start")}, page ${document.visibilityState}`;
        out.drawn = String(ids.filter((id) => drawn(card(id))).length);
        const names = ["Lamps", "Posters", "Rooms", "Smoke folder"];
        const { collections } = await rpc("collections.list", {});
        const name = (id) => collections.find((c) => c.id === id)?.name;
        out.collections = collections.filter((c) => names.includes(c.name))
          .map((c) => (c.parentId ? `${c.name} in ${name(c.parentId)}` : c.name)).sort().join(", ");

        const { activityId } = await rpc("items.update", { id: ids[2], title: "Teal chair" });
        button(".sq-move-line", "Undo")?.click();
        await until(() => /changed since/.test(line()), "why it stays");
        out.refused = line();
        await rpc("history.undo", { target: { kind: "activity", id: activityId } });
        await rpc("history.undo", { target: { kind: "batch", id: move.batchId } });
        await until(() => /library again/.test(line()), "that it is gone again");
        out.back = line();
        const { items } = await rpc("items.get", { ids });
        const rest = (await rpc("collections.list", {})).collections.filter((c) => names.includes(c.name));
        out["left behind"] = String(items.length + rest.length);
        // Nothing of it stands in the line for the checks that follow.
        await rpc("moves.stop", { id: move.id }).catch(() => {});
        await until(() => !line(), "the line gone");
        menu("view.inbox");
        return JSON.stringify(out);
        """#
}
