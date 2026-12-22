import AppKit
import SquurlIPC
import Synchronization
import WebKit

/// The Debug app's `--pictures <folder>` (`just pictures`): on the scratch library the script gave
/// it, seeds a library that looks like a person's through `core.request`, as a client would, then
/// walks the window through its main states and writes one PNG of the web view's content for each,
/// in Light and Dark at three widths, plus contact sheets and `MISSING.txt`.
///
/// Nothing reaches the screen. The window is put in the window list (so the web view's display
/// link runs and the core's events reach the page) clear, without the mouse and past the edge of
/// every screen, behind every other window (`UnseenWindow`); the app is an accessory that never
/// takes the focus. Pictures come from the web view's own snapshot. The page is driven from inside: the menu
/// bar's commands and the shell's events through the bridge's own delivery, DOM clicks and key
/// events, never a posted event.
@MainActor
public enum ShellPictures {
    /// Whether a debug build was given its support folder (SQUURL_SUPPORT): the run never opens
    /// the person's own. Always false in a release build.
    nonisolated public static var supportNamed: Bool {
        #if DEBUG
            !(ProcessInfo.processInfo.environment[
                DebugOverride.support.description] ?? "").isEmpty
        #else
            false
        #endif
    }

    /// One window width the states are drawn at.
    struct Width {
        var name: String
        var size: NSSize
    }

    /// Narrow is the window's own minimum width (the height is taller, so more of each state
    /// shows): what breaks first when a person makes the window as small as it goes.
    static let widths = [
        Width(
            name: "narrow", size: NSSize(width: ShellChrome.minimumContentSize.width, height: 820)),
        Width(name: "default", size: ShellChrome.defaultContentSize),
        Width(name: "wide", size: NSSize(width: 1680, height: 1000)),
    ]
    static let appearances: [(name: String, appearance: NSAppearance.Name)] = [
        ("light", .aqua), ("dark", .darkAqua),
    ]

    /// The app's watchdog: generous, since about two hundred pictures each wait for the page to
    /// settle; `pictures.sh` has a longer outer limit still.
    nonisolated public static let watchdogSeconds = 3000
    nonisolated private static let step = Mutex("starting")
    nonisolated public static var currentStep: String { step.withLock { $0 } }
    nonisolated static func begin(_ name: String) { step.withLock { $0 = name } }

    /// Runs the whole walk; false when the page never loaded or the seeding failed. A state that
    /// cannot be reached is named in `MISSING.txt`, never skipped in silence.
    public static func run(
        host: ShellHost, folder: URL, library: URL, ingestIdle: () async -> Bool
    ) async -> Bool {
        begin("loading the interface")
        guard await host.waitForLoad(), let webView = host.webView, let window = host.window
        else {
            print("pictures: FAIL the interface did not load: \(host.lastLoadError ?? "?")")
            return false
        }
        if ProcessInfo.processInfo.environment["SQUURL_PICTURES_AGAIN"] != nil {
            return await runAgain(webView, window, folder)
        }
        let seedFile = folder.appending(path: "seed.json")
        guard let seed = try? String(contentsOf: seedFile, encoding: .utf8) else {
            print("pictures: FAIL no seed.json in \(folder.lastPathComponent)")
            return false
        }
        try? FileManager.default.removeItem(at: seedFile)

        // In the window list, so the page runs as it does for a person, but never seen.
        UnseenWindow.orderIn(window, size: NSSize(width: 1200, height: 800))
        var walk = Walk(webView: webView, window: window, folder: folder)
        if let only = ProcessInfo.processInfo.environment["SQUURL_PICTURES_ONLY"] {
            walk.missing.append("only the pictures matching \(only) were asked for")
        }
        do {
            begin("starting the page")
            _ = try await walk.page(helpers)

            // The first launch, before anything is added.
            let samples =
                (try? JSONSerialization.jsonObject(with: Data(seed.utf8)) as? [String: Any])
                .flatMap { $0["samples"] as? [[String: Any]] }
            let first = samples?.first?["path"] as? String ?? ""
            await walk.everywhere(firstLaunch(picture: first))
            _ = try await walk.page(empty)
            await walk.everywhere(["empty-boards": emptyBoards])
            // The seeding watches the grid.
            _ = try await walk.page(toLibrary)

            begin("seeding the library")
            let ids = try await walk.page(seeding, ["seed": seed])
            if let error = ids["error"] as? String {
                print("pictures: FAIL seeding: \(error)")
                return false
            }
            for line in ids["findings"] as? [String] ?? [] {
                walk.missing.append("seeding: \(line)")
            }
            if let source = ids["removedSource"] as? String {
                if !removeOriginal(matching: URL(filePath: source), in: library) {
                    walk.missing.append(
                        "focus-missing: the removed save’s original was not found to remove")
                }
            }
            if let json = try? await walk.page("return JSON.stringify(window.__picsIds ?? {});") {
                walk.ids =
                    String(
                        data: (try? JSONSerialization.data(withJSONObject: json))
                            ?? Data("{}".utf8),
                        encoding: .utf8) ?? "{}"
            }
            try? walk.ids.write(to: idsFile(folder), atomically: true, encoding: .utf8)
            begin("waiting for ingest")
            if !(await ingestIdle()) { walk.missing.append("seeding: ingest never went idle") }
            if let days = ids["days"] as? [String: Double] {
                try age(days, in: library)
                try await walk.reload()
            }
            _ = try await walk.page("await window.__pics.settle(); return '{}';")
            await walk.everywhere(states)
        } catch {
            print("pictures: FAIL \(currentStep): \(error)")
            return false
        }
        begin("writing the contact sheets")
        let sheets = ContactSheets.write(walk.taken, to: folder)
        let missing =
            walk.missing.isEmpty
            ? "Every state was reached.\n" : walk.missing.joined(separator: "\n") + "\n"
        try? missing.write(
            to: folder.appending(path: "MISSING.txt"), atomically: true, encoding: .utf8)
        print(
            "pictures: wrote \(walk.taken.count) pictures and \(sheets) contact sheets;"
                + " \(walk.missing.count) lines in MISSING.txt")
        return !walk.taken.isEmpty
    }

    /// The seed's ids, for the launch after this one.
    private static func idsFile(_ folder: URL) -> URL { folder.appending(path: "ids.json") }

    /// The second launch (`SQUURL_PICTURES_AGAIN`), on the library the first one seeded and closed:
    /// what a person finds on opening Squurl again.
    private static func runAgain(_ webView: WKWebView, _ window: NSWindow, _ folder: URL) async
        -> Bool
    {
        guard let ids = try? String(contentsOf: idsFile(folder), encoding: .utf8) else {
            print("pictures: FAIL the first launch left no ids.json")
            return false
        }
        UnseenWindow.orderIn(window, size: NSSize(width: 1200, height: 800))
        var walk = Walk(webView: webView, window: window, folder: folder)
        walk.ids = ids
        do {
            begin("starting the page again")
            _ = try await walk.page(helpers)
            _ = try await walk.page(
                "window.__picsIds = JSON.parse(ids); return '{}';", ["ids": ids])
            await walk.everywhere(afterRestart)
        } catch {
            print("pictures: FAIL \(currentStep): \(error)")
            return false
        }
        let file = folder.appending(path: "MISSING.txt")
        if !walk.missing.isEmpty, let before = try? String(contentsOf: file, encoding: .utf8) {
            try? (before + walk.missing.joined(separator: "\n") + "\n")
                .write(to: file, atomically: true, encoding: .utf8)
        }
        print(
            "pictures: wrote \(walk.taken.count) pictures after a second launch;"
                + " \(walk.missing.count) lines in MISSING.txt")
        return walk.missing.isEmpty
    }

    /// Deletes the library's copy of `source` (found by its bytes), as a file lost from the
    /// library folder would be. The smoke check's removed file uses it too.
    static func removeOriginal(matching source: URL, in library: URL) -> Bool {
        guard let want = try? Data(contentsOf: source),
            let files = FileManager.default.enumerator(
                at: library.appending(path: "originals"), includingPropertiesForKeys: nil)
        else { return false }
        for case let file as URL in files where (try? Data(contentsOf: file)) == want {
            return (try? FileManager.default.removeItem(at: file)) != nil
        }
        return false
    }

    /// The walk's state: what was written and what could not be.
    @MainActor struct Walk {
        let webView: WKWebView
        let window: NSWindow
        let folder: URL
        var taken: [(name: String, file: URL)] = []
        var missing: [String] = []
        /// `SQUURL_PICTURES_ONLY` (`just pictures <pattern>`): only the pictures whose names match.
        let only = ProcessInfo.processInfo.environment["SQUURL_PICTURES_ONLY"].flatMap {
            try? Regex($0)
        }

        func page(_ body: String, _ arguments: [String: Any] = [:]) async throws -> [String: Any] {
            let value = try await webView.callAsyncJavaScript(
                body, arguments: arguments, in: nil, contentWorld: .page)
            guard let json = value as? String,
                let object = try JSONSerialization.jsonObject(with: Data(json.utf8))
                    as? [String: Any]
            else { return [:] }
            return object
        }

        /// Each state in `list`, in each appearance at each width.
        mutating func everywhere(_ list: KeyValuePairs<String, String>) async {
            for (look, appearance) in appearances {
                NSApplication.shared.appearance = NSAppearance(named: appearance)
                window.appearance = NSAppearance(named: appearance)
                for width in widths {
                    let frame = window.frameRect(
                        forContentRect: NSRect(origin: .zero, size: width.size))
                    UnseenWindow.hide(window, size: frame.size)
                    for (state, body) in list {
                        let name = "\(state)-\(look)-\(width.name)"
                        if let only, name.firstMatch(of: only) == nil { continue }
                        await take(name, body)
                    }
                }
            }
        }

        /// Loads the page again and puts the helpers and the seed's ids back.
        func reload() async throws {
            webView.reload()
            let end = ContinuousClock.now + .seconds(120)
            while ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(200))
                let ready = try? await page(
                    "return JSON.stringify({ ready: !window.__pics && !!window.__squurlBoot });")
                if ready?["ready"] as? Bool == true { break }
            }
            _ = try await page(helpers)
            _ = try await page(
                "window.__picsIds = JSON.parse(ids); return '{}';", ["ids": ids])
        }

        /// The seed's ids as JSON, for a page loaded again.
        var ids = "{}"

        mutating func take(_ name: String, _ body: String) async {
            begin(name)
            do {
                let back = try await page("return JSON.stringify(await window.__pics.home());")
                if let note = back["note"] as? String { missing.append("\(name): \(note)") }
                var result = try await page(body)
                if result["retry"] as? Bool == true {
                    // A state the page could not show after what came before: noted, then drawn
                    // again on a fresh page, so the picture shows the state itself.
                    if let note = result["note"] as? String { missing.append("\(name): \(note)") }
                    try await reload()
                    _ = try await page("await window.__pics.home(); return '{}';")
                    result = try await page(body)
                    if let note = result["note"] as? String {
                        result["note"] = "\(note), on a fresh page too"
                    } else {
                        missing.append("\(name): shown after a reload of the page")
                    }
                }
                if result["ok"] as? Bool != true {
                    missing.append("\(name): \(result["reason"] as? String ?? "not reached")")
                    return
                }
                if let note = result["note"] as? String { missing.append("\(name): \(note)") }
                if result["settled"] as? Bool == false {
                    missing.append(
                        "\(name): drawn before the page settled (still moving after 10 s)")
                }
                let config = WKSnapshotConfiguration()
                config.afterScreenUpdates = true
                let image = try await webView.takeSnapshot(configuration: config)
                let file = folder.appending(path: "\(name).png")
                try ContactSheets.png(of: image, size: webView.bounds.size, ground: window)
                    .write(to: file)
                taken.append((name, file))
            } catch {
                missing.append("\(name): \(error.localizedDescription)")
            }
        }
    }
}
