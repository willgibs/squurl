import AppKit
import ImageIO
import SquurlCore
import SquurlIngest
import SquurlShell
import Synchronization
import WebKit

/// Holds the core's reading of pictures (their colors among it) until it is let go. The smoke run
/// opens its library with it: whether the red picture has been read when its color is searched is
/// then the check's choice, not a race the machine's load decides, and neither heat nor Low Power
/// Mode, which pause the reading for a person, leaves the check waiting for the machine.
final class HeldReading: Sendable {
    private let held = Mutex(true)

    var configuration: AnalysisConfiguration {
        AnalysisConfiguration(
            pausedPoll: .milliseconds(50),
            pauseReason: { [self] in held.withLock { $0 } ? .lowPower : nil })
    }

    func letGo() { held.withLock { $0 = false } }
}

/// Searching by color on the real core. The red picture is in the library and not read yet when
/// `color:red` is searched, so the grid and the palette both say there is none; then it is read,
/// with nothing else happening, and both must show it. With every picture read, the Inbox it is
/// searched in is laid out by color.
extension ShellSmoke {
    nonisolated static let reading = HeldReading()

    static func checkColorSearch(_ host: ShellHost, _ check: (String, Bool, String) -> Void)
        async throws
    {
        // After a failure on the way too, so that nothing later waits on a held reading.
        defer { reading.letGo() }
        func text(_ value: Any?) -> String { value.map { "\($0)" } ?? "?" }
        func late(_ page: [String: Any]) -> String {
            let names = (page["timedOut"] as? [String] ?? []).joined(separator: ", ")
            return names.isEmpty ? "" : ", timed out: \(names); then: \(text(page["page"]))"
        }
        let unread = try await evaluate(
            in: host, colorScript + searchUnread, ["ceiling": ceilingMilliseconds])
        check(
            "the palette's color:red makes a Color chip; a picture not read yet is not found",
            unread["chip"] as? String == "Red" && unread["grid"] as? Int == 0
                && text(unread["row"]).hasPrefix("Show 0 items in "),
            "chip \(text(unread["chip"])), grid \(text(unread["grid"])), \(text(unread["row"]))"
                + late(unread))
        reading.letGo()
        let read = try await evaluate(
            in: host, colorScript + followReading, ["ceiling": ceilingMilliseconds])
        check(
            "its colors are read while the search is open: the palette's count and the grid show it",
            text(read["row"]).hasPrefix("Show 1 item in ") && read["shown"] as? Bool == true
                && late(read).isEmpty,
            "\(text(read["row"])) after \(text(read["countMs"])) ms, red card "
                + "\(text(read["shown"])) after \(text(read["gridMs"])) ms; "
                + "the core has read it: \(text(read["state"]))" + late(read))
        let laid = try await evaluate(
            in: host, colorScript + layByColor, ["ceiling": ceilingMilliseconds])
        check(
            "View › By Color lays the Inbox out as the core orders it, what has no picture last; Newest First puts it back",
            laid["byColor"] as? Bool == true && laid["picturesFirst"] as? Bool == true
                && laid["back"] as? Bool == true && late(laid).isEmpty,
            "by color \(text(laid["byColor"])), \(text(laid["pictures"])) of "
                + "\(text(laid["rows"])) rows have colors and stand first: "
                + "\(text(laid["picturesFirst"])), back \(text(laid["back"]))" + late(laid))
        let seen = try await evaluate(
            in: host, colorScript + seeEverything, ["ceiling": ceilingMilliseconds])
        check(
            "View › See Everything draws every picture of the Inbox, and Escape goes back to the grid as it was",
            seen["stood"] as? Bool == true && seen["drawn"] as? Bool == true
                && seen["back"] as? Bool == true && late(seen).isEmpty,
            "stood \(text(seen["stood"])), \(text(seen["came"])) of \(text(seen["pictures"])) "
                + "pictures drawn, back \(text(seen["back"]))" + late(seen))
        // Its Copy puts the file on the run's own pasteboard.
        let board = (host.hostEffects as? SmokeHostEffects)?.board
        let files =
            board?.readObjects(
                forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
        let file = files?.first { $0.lastPathComponent.hasPrefix("Everything, ") }
        let source = file.flatMap { MediaProbe.imageSource($0)?.source }
        let about =
            source.flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) } as? [CFString: Any]
        let size = [kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight].map {
            about?[$0] as? Int ?? 0
        }
        check(
            "Keep as Picture writes one JPEG of everything, as large as the panel says",
            seen["copied"] as? Bool == true && size[0] == 4096 && file?.pathExtension == "jpg"
                && size == seen["kept"] as? [Int],
            "copied \(text(seen["copied"])), \(file?.lastPathComponent ?? "no file"), \(size) "
                + "of \(text(seen["kept"]))")
        check(
            "the small pictures of the Inbox come in one answer",
            (seen["small"] as? Int ?? -1) > 0,
            "\(text(seen["small"])) of \(text(seen["pictures"])) pictures")
    }

    /// What both halves use. Events are dispatched as the pictures walk does (ShellPicturesPage).
    private static let colorScript = #"""
        const out = { timedOut: [] };
        const until = async (done, name) => {
          for (const end = Date.now() + ceiling; !done() && Date.now() < end;) {
            await new Promise((r) => setTimeout(r, 50));
          }
          if (!done()) {
            out.timedOut.push(name);
            out.page ??= await describe();
          }
          return !!done();
        };
        // Keys and pointer events a person made: the check's own are not trusted.
        const touched = (window.__squurlSmokeTouched ??= (() => {
          const seen = { count: 0 };
          for (const type of ["keydown", "pointerdown", "pointermove", "wheel"]) {
            window.addEventListener(type, (e) => { if (e.isTrusted) seen.count++; }, true);
          }
          return seen;
        })());
        // What the page shows when a wait runs out. Once, on a busy Mac, the count was right and the
        // grid stayed empty: this tells a page that stopped drawing, a grid still loading or
        // failed, another search than the one asked for, and a person's keys apart.
        const describe = async () => {
          let frames = 0, counting = true;
          const count = () => { frames++; if (counting) requestAnimationFrame(count); };
          requestAnimationFrame(count);
          await new Promise((r) => setTimeout(r, 500));
          counting = false;
          const c = window.__squurlShell?.grid?.controller;
          const texts = (selector) =>
            [...document.querySelectorAll(selector)].map((e) => e.textContent.trim()).join(" + ");
          const search = document.querySelector(".sq-shell-search .sq-search-input");
          return [`${frames} frames in 0.5 s, ${document.visibilityState}`,
            c ? `grid ${c.rows.count} of ${c.total}${c.loading ? ", loading" : ""}${c.loadFailed ? ", failed" : ""}` : "no grid",
            `${document.querySelectorAll(".sq-grid [data-idx]").length} cards`,
            `toolbar "${search?.value ?? ""}" [${texts(".sq-search .sq-shell-search-chip")}]`,
            `palette ${open() ? `open [${texts(".sq-palette-layer .sq-shell-search-chip")}]` : "closed"}`,
            `${touched.count} events from a person`].join("; ");
        };
        const key = (target, k, extra = {}) => target.dispatchEvent(new KeyboardEvent("keydown",
          { key: k, bubbles: true, cancelable: true, ...extra }));
        const field = () => document.querySelector(
          "[role='combobox'][aria-label='Search items, collections, tags and commands']");
        const open = () => document.querySelector(".sq-palette-layer[data-open]");
        const openPalette = async () => {
          key(window, "k", { metaKey: true });
          return until(() => open() && field() && document.activeElement === field(), "palette");
        };
        // The search's total, the palette's first row: the real core's answer.
        const row = () => [...(open()?.querySelectorAll("[role='option']") ?? [])]
          .map((o) => o.textContent.trim()).find((t) => /^Show [\d,]+ items? in /.test(t));
        const redCard = () => document.querySelector(".sq-grid [aria-label^='Smoke red']");
        const total = () => window.__squurlShell?.grid?.controller?.total;

        """#

    /// Types `color:red` and Return (a chip) in the palette and runs the search, then opens the
    /// palette over it: it carries the search. Both have the core's answer before this ends.
    private static let searchUnread = #"""
        if (!await openPalette()) return JSON.stringify(out);
        const input = field();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set
          .call(input, "color:red");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        key(input, "Enter");
        const chip = () => open()?.querySelector(".sq-shell-search-chip");
        await until(chip, "chip");
        out.chip = chip()?.textContent?.trim() ?? null;
        if (!await until(row, "the search's row")) return JSON.stringify(out);
        key(field(), "Enter");
        await until(() => !open(), "palette closed");
        await until(() => total() === 0 && !redCard(), "a grid with nothing in it");
        out.grid = total() ?? null;
        if (await openPalette()) await until(row, "the search's row, carried over");
        out.row = row() ?? null;
        return JSON.stringify(out);
        """#

    /// Waits for the count and the card, neither touched meanwhile, then clears the search.
    /// `state` is the core's own word on the picture, so a reading that failed or never came is
    /// told from an interface that did not notice.
    private static let followReading = #"""
        const from = Date.now();
        const since = (key) => (done) => { if (done) out[key] = Date.now() - from; return done; };
        await Promise.all([
          until(() => /^Show 1 item in /.test(row() ?? ""), "a count of 1").then(since("countMs")),
          until(redCard, "red card").then(since("gridMs")),
        ]);
        out.row = row() ?? null;
        out.shown = !!redCard();
        const core = window.__squurlBoot.client;
        const { rows } = await core.call("items.query", { filter: { text: "Smoke red" } });
        const { items } = await core.call("items.get", { ids: rows.map((r) => r[0]) });
        out.state = items[0]?.analysis ?? "not found";
        // The other pictures were let go too: the next checks count on nothing else happening.
        let waiting = -1;
        for (const end = Date.now() + ceiling; waiting !== 0 && Date.now() < end;) {
          waiting = (await core.call("library.info")).analysisPendingCount;
          if (waiting !== 0) await new Promise((r) => setTimeout(r, 50));
        }
        if (waiting !== 0) out.timedOut.push(`${waiting} pictures still to read`);
        if (open()) key(field(), "Escape");
        // Back to the whole library for whatever runs next.
        const clear = [...document.querySelectorAll("button")]
          .find((b) => b.textContent.trim() === "Clear Search" || b.getAttribute("aria-label") === "Clear Search");
        clear?.click();
        return JSON.stringify(out);
        """#

    /// By Color from the menu bar's command, then the order from before.
    private static let layByColor = #"""
        const core = window.__squurlBoot.client;
        const menu = (command) => window.squurlBridge._deliver(
          JSON.stringify([["shell.menuCommand", JSON.stringify({ command })]]));
        const rows = () => window.__squurlShell?.grid?.controller?.rows;
        const listed = () => Array.from({ length: rows()?.count ?? 0 }, (_, i) => rows().idAt(i));
        // The window is in the Inbox here.
        const asCore = async (sort) => {
          const { rows } = await core.call("items.query", { sort, filter: { scope: "unsorted" } });
          return rows.map((r) => r[0]);
        };
        const newest = await asCore("newest");
        if (!await until(() => listed().join() === newest.join(), "the Inbox, newest first"))
          return JSON.stringify(out);
        const byColor = await asCore("by_color");
        menu("order.by_color");
        out.byColor = byColor.join() !== newest.join()
          && await until(() => listed().join() === byColor.join(), "the Inbox by color");
        const { items } = await core.call("items.get", { ids: listed().slice(0, 500) });
        const colored = items.map((item) => (item.palette?.length ?? 0) > 0);
        out.rows = colored.length;
        out.pictures = colored.filter(Boolean).length;
        out.picturesFirst = out.pictures > 1 && !colored.slice(0, out.pictures).includes(false);
        menu("order.newest");
        out.back = await until(() => listed().join() === newest.join(), "the newest first");
        return JSON.stringify(out);
        """#

    /// Everything at once from the menu bar's command: the canvas says how many pictures it has, which
    /// a worker reads from the shell's own scheme. Then Escape.
    private static let seeEverything = #"""
        const core = window.__squurlBoot.client;
        const menu = (command) => window.squurlBridge._deliver(
          JSON.stringify([["shell.menuCommand", JSON.stringify({ command })]]));
        const grid = () => window.__squurlShell?.grid?.controller;
        const listed = () => Array.from({ length: grid()?.rows.count ?? 0 }, (_, i) => grid().rows.idAt(i)).join();
        const area = () => document.querySelector(".sq-shell-grid-area");
        const before = [listed(), grid()?.scrollTop].join();
        const ids = listed().split(",");
        const { items } = await core.call("items.get", { ids: ids.slice(0, 500) });
        out.pictures = items.filter((item) => (item.palette?.length ?? 0) > 0).length;
        // What a wall of a thousand and more reads: all of them in one answer.
        const small = await fetch(`squurl-media://media/small/16?ids=${ids.join()}`)
          .then((r) => r.arrayBuffer()).catch(() => null);
        out.small = small?.byteLength === ids.length * (1 + 16 * 16 * 4)
          ? new Uint8Array(small, 0, ids.length).reduce((sum, one) => sum + one, 0) : -1;
        menu("everything.see");
        out.stood = await until(() => area()?.dataset.wall === "everything", "everything");
        const came = () => Number(document.querySelector(".sq-wall canvas")?.dataset.pictures ?? 0);
        out.drawn = out.pictures > 1 && await until(() => came() >= out.pictures, "its pictures");
        out.came = came();
        document.querySelector("button[aria-label='Keep as Picture']")?.click();
        const panel = () => document.querySelector(".sq-wall-keep");
        if (await until(() => panel()?.querySelector("img")?.naturalWidth > 0, "the picture of it")) {
          const { naturalWidth, naturalHeight } = panel().querySelector("img");
          out.kept = [naturalWidth, naturalHeight];
          const button = (name) =>
            [...panel().querySelectorAll("button")].find((b) => b.textContent.trim() === name);
          button("Copy")?.click();
          out.copied = await until(() => button("Copied"), "Copied");
          key(document.activeElement ?? window, "Escape");
          await until(() => !panel(), "its panel closed");
        }
        key(document.querySelector(".sq-wall-list") ?? window, "Escape");
        out.back = await until(() => area()?.dataset.wall === undefined, "the grid")
          && [listed(), grid()?.scrollTop].join() === before;
        return JSON.stringify(out);
        """#
}
