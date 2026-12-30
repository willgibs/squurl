import Foundation
import SquurlIPC
import SquurlModels
import SquurlService
import SquurlShell
import SquurlSpool
import Synchronization

/// The disk that a check's library lies on, as far as Squurl is told: in truth it is a folder in the
/// temporary one, and no disk is connected, mounted or ejected.
final class SmokeDisk: Volumes {
    static let name = "Smoke disk"
    private let name: String
    private let folder: URL
    private let aside: URL
    private let there = Mutex(true)
    private let watchers = Mutex<[any VolumeWatcher]>([])

    init(_ folder: URL, name: String = SmokeDisk.name) {
        self.name = name
        self.folder = folder
        aside = folder.deletingLastPathComponent().appending(
            path: folder.lastPathComponent + "-away", directoryHint: .isDirectory)
    }

    private static func path(_ url: URL) -> String {
        let path = url.path(percentEncoded: false)
        let plain = path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
        // The folder itself is made with the library.
        let parent = (plain as NSString).deletingLastPathComponent
        guard let real = realpath(parent, nil) else { return plain }
        defer { free(real) }
        return String(cString: real) + "/" + (plain as NSString).lastPathComponent
    }

    private var disk: Volume {
        Volume(uuid: "SMOKE-DISK", name: name, top: Self.path(folder), own: false)
    }

    func all() -> [Volume] {
        let own = Volume(uuid: "SMOKE-MAC", name: "Smoke Mac", top: "/", own: true)
        return there.withLock { $0 } ? [own, disk] : [own]
    }

    func volume(of path: String) -> Volume? {
        guard FileManager.default.fileExists(atPath: path) else { return nil }
        let top = Self.path(folder)
        guard path.hasPrefix(folder.path(percentEncoded: false)) || path.hasPrefix(top) else {
            return all().first
        }
        return there.withLock { $0 } ? disk : nil
    }

    func watch(_ watcher: any VolumeWatcher) -> any Sendable {
        watchers.withLock { $0.append(watcher) }
        return 0
    }

    /// As Finder's Eject: whoever has something open on it is asked first. Off the main thread, as
    /// macOS asks.
    func eject() async throws {
        let (watchers, top) = (watchers.withLock { $0 }, Self.path(folder))
        await withCheckedContinuation { done in
            DispatchQueue.global().async {
                for watcher in watchers { watcher.letGo(of: top) }
                done.resume()
            }
        }
        try FileManager.default.moveItem(at: folder, to: aside)
        there.withLock { $0 = false }
        for watcher in watchers { watcher.volumesChanged() }
    }

    func connect() throws {
        try FileManager.default.moveItem(at: aside, to: folder)
        there.withLock { $0 = true }
        for watcher in watchers.withLock({ $0 }) { watcher.volumesChanged() }
    }

    func remove() { try? FileManager.default.removeItem(at: aside) }
}

/// The library's disk goes and comes back while Squurl runs: the window says so and holds nothing
/// that needs a library, the page's questions are refused with the reason, what the extension saves
/// waits in the Inbox, and with the disk everything is back by itself.
extension ShellSmoke {
    /// How long the page may take to follow the disk, twice, and the Inbox to come in.
    nonisolated static let diskSeconds = 3 * onePictureSeconds

    static func checkDisk(
        _ host: ShellHost, _ library: AppLibrary, _ app: AppService, _ disk: SmokeDisk
    ) async -> [(name: String, ok: Bool, detail: String)] {
        var checks: [(name: String, ok: Bool, detail: String)] = []
        func ask(_ script: String) async -> [String: Any] {
            (try? await evaluate(
                in: host, diskTools + script,
                ["ceiling": onePictureSeconds * 1000, "disk": SmokeDisk.name])) ?? [:]
        }
        func said(_ out: [String: Any]) -> String {
            out.map { "\($0.key) \($0.value)" }.sorted().joined(separator: ", ")
        }
        begin("the library's disk is ejected")
        let held = library.now
        // Somebody is typing as they eject it.
        let words = "Typed as the disk is ejected"
        var typed: Typed?
        if let held { typed = await typing(words, in: host, held) }
        let before = await ask("return JSON.stringify({ items: await count() });")["items"] as? Int
        do { try await disk.eject() } catch {
            return [("the library's disk is ejected", false, "\(error)")]
        }
        let gone = await ask(awayChecks)
        checks.append(
            (
                "the library's disk goes: the window says so, and shows nothing that needs a library",
                gone["title"] as? Bool == true && gone["toolbar"] as? Bool == false
                    && gone["cards"] as? Int == 0, said(gone)
            ))
        checks.append(
            (
                "meanwhile the page's questions are refused with the reason, and place.get answers",
                gone["code"] as? String == "LIBRARY_LOCKED"
                    && gone["reason"] as? String == "disk_away"
                    && gone["state"] as? String == "disk_away"
                    && gone["name"] as? String == SmokeDisk.name, said(gone)
            ))
        checks.append(
            (
                "nothing of the library is held open once its disk may go",
                held != nil && library.now == nil && app.importer == nil, "closed"
            ))
        // As the native host writes one when `hello` is refused.
        do {
            let draft = try SpoolDraft(
                request: "items.add",
                params: .object([
                    "inputs": .array([
                        .object(["kind": .string("note"), "text": .string("Saved while away")])
                    ])
                ]), sourceApp: "Squurl smoke")
            _ = try Spool(
                root: app.paths.supportFolder.appending(
                    path: "Inbox", directoryHint: .isDirectory)
            ).write(draft)
        } catch { checks.append(("a save while the disk is away", false, "\(error)")) }

        begin("the library's disk comes back")
        do { try disk.connect() } catch {
            return checks + [("the library's disk comes back", false, "\(error)")]
        }
        let back = await ask(
            "const want = \((before ?? -2) + 1);" + #"""
                const out = {};
                out.page = await until(() => !document.querySelector(".sq-away") && card());
                out.items = null;
                await until(async () => (out.items = await count()) >= want);
                out.toolbar = !!document.querySelector(".sq-shell-toolbar-wrap");
                return JSON.stringify(out);
                """#)
        checks.append(
            (
                "the disk comes back: the library opens by itself, with what was saved meanwhile",
                before != nil && back["page"] as? Bool == true && back["toolbar"] as? Bool == true
                    && back["items"] as? Int == (before ?? -2) + 1,
                "\(before ?? -1) items before; " + said(back)
            ))
        let title = typed.flatMap { found($0) }
        checks.append(
            (
                "a title being typed as the disk is ejected is saved before it goes",
                typed?.note.isEmpty == true && title == words,
                (title ?? "no such item") + (typed?.note ?? "")
            ))
        return checks
    }

    private static let diskTools = #"""
        const until = async (done) => {
          for (const end = Date.now() + ceiling; Date.now() < end; ) {
            if (await done()) return true;
            await new Promise((r) => setTimeout(r, 50));
          }
          return false;
        };
        const ask = async (command, params = {}) => JSON.parse(
          await window.squurlBridge.request("core.request",
            JSON.stringify({ v: 1, id: `disk-${command}`, command, params })));
        const count = async () => (await ask("items.query")).result?.total ?? null;
        const card = () => !!document.querySelector(".sq-grid [data-idx]");

        """#

    private static let awayChecks = #"""
        const out = {};
        out.title = await until(
          () => document.querySelector(".sq-away h2")?.textContent.includes(disk) ?? false);
        out.toolbar = !!document.querySelector(".sq-shell-toolbar-wrap");
        out.cards = document.querySelectorAll(".sq-grid [data-idx]").length;
        const refused = await ask("library.info");
        out.code = refused.error?.code;
        out.reason = refused.error?.details?.reason;
        const place = (await ask("place.get")).result?.place;
        out.state = place?.state;
        out.name = place?.disk?.name;
        return JSON.stringify(out);
        """#
}
