import AppKit
import SquurlIPC
import SquurlService
import SquurlShell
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
enum ShellPictures {
    /// Whether a debug build was given its support folder (SQUURL_SUPPORT): the run never opens
    /// the person's own. Always false in a release build.
    nonisolated static var supportNamed: Bool {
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

    /// States that are over by the second picture, or show one that was made in the colors of the moment.
    static let reachedAnew: Set<String> = [
        "folders-coming", "file-coming", "everything-kept",
        "board-worked-export", "board-gone-export", "board-svg-export", "board-clear-export",
    ]
    /// States that show the controls gone, or the pointer over a place: neither outlasts a move of it.
    static let atRest: Set<String> = ["board-idle", "rediscover-rest", "focus-details-alone"]

    /// The most one state may take, so that one nobody can reach costs the run a minute.
    nonisolated static let stateSeconds = 60
    /// How long, in the whole run, a window that is on no screen or covered is waited for: WebKit
    /// stops its page then, as while the screen is locked. The display is never woken for it.
    nonisolated static let unseenSeconds = 300
    /// What is not drawn by then is named in `MISSING.txt`, and the contact sheets are made of the rest.
    nonisolated static let walkSeconds = 2400
    /// The app's watchdog, for a run that hangs all the same; `pictures.sh` has a longer limit still.
    nonisolated static let watchdogSeconds = 3000
    nonisolated private static let step = Mutex("starting")
    nonisolated static var currentStep: String { step.withLock { $0 } }
    nonisolated static func begin(_ name: String) { step.withLock { $0 = name } }

    /// Runs the whole walk; false when the page never loaded or the seeding failed. A state that
    /// cannot be reached is named in `MISSING.txt`, never skipped in silence.
    static func run(
        host: ShellHost, folder: URL, library: URL, service: Task<AppService?, Never>?,
        disk: SmokeDisk?, ingestIdle: () async -> Bool
    ) async -> Bool {
        begin("loading the interface")
        guard await host.waitForLoad(), let webView = host.webView, let window = host.window
        else {
            print("pictures: FAIL the interface did not load: \(host.lastLoadError ?? "?")")
            return false
        }
        if let disk {
            return await runAgain(webView, window, folder, onDisk) { try await disk.eject() }
        }
        if ProcessInfo.processInfo.environment["SQUURL_PICTURES_AGAIN"] != nil {
            return await runAgain(webView, window, folder, afterRestart)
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
        // The picture of everything as the app wrote it, beside the picture of its panel.
        walk.onTaken = { name in
            guard name.hasPrefix("everything-kept"), let kept = host.keptPicture else { return }
            try? FileManager.default.copyItem(at: kept, to: folder.appending(path: "\(name).jpg"))
        }
        if let only = ProcessInfo.processInfo.environment["SQUURL_PICTURES_ONLY"] {
            walk.missing.append("only the pictures matching \(only) were asked for")
        }
        var failed: String?
        do {
            try await everything(
                &walk, host: host, seed: seed, library: library, service: service,
                ingestIdle: ingestIdle)
        } catch {
            // What was drawn until then is still worth its sheets.
            failed = "\(currentStep): \(error)"
            walk.missing.append("the run ended at \(currentStep): \(error)")
            print("pictures: FAIL \(currentStep): \(error)")
        }
        let faults = await walk.faults()
        begin("writing the contact sheets")
        let sheets = ContactSheets.write(walk.taken, to: folder)
        walk.writeMissing()
        print(
            "pictures: wrote \(walk.taken.count) pictures and \(sheets) contact sheets;"
                + " \(walk.missing.count) lines in MISSING.txt")
        print("pictures: \(walk.times)")
        sayMoves()
        sayUndrawn(walk)
        for fault in faults { print("pictures: WRONG \(fault)") }
        return failed == nil && walk.undrawn.isEmpty && !walk.taken.isEmpty && faults.isEmpty
    }

    /// The walk from the first launch to the last state of Sort.
    private static func everything(
        _ walk: inout Walk, host: ShellHost, seed: String, library: URL,
        service: Task<AppService?, Never>?, ingestIdle: () async -> Bool
    ) async throws {
        begin("starting the page")
        _ = try await walk.page(helpers)
        if let percent = ProcessInfo.processInfo.environment["SQUURL_PICTURES_TEXT"] {
            begin("drawing the text at \(percent) percent")
            let drawn = try await walk.page(largerText, ["percent": percent])
            if let error = drawn["error"] as? String { throw Unready(message: error) }
        }

        // The first launch, before anything is added.
        let samples =
            (try? JSONSerialization.jsonObject(with: Data(seed.utf8)) as? [String: Any])
            .flatMap { $0["samples"] as? [[String: Any]] }
        let first = samples?.first?["path"] as? String ?? ""
        await walk.everywhere(firstLaunch(picture: first))
        _ = try await walk.page(empty)
        try await folders(&walk, host: host, seed: seed)
        _ = try await walk.page(empty)
        try await collectionFile(&walk, host: host, seed: seed, ingestIdle: ingestIdle)
        _ = try await walk.page(empty)
        await walk.everywhere(["empty-boards": emptyBoards])
        // The seeding watches the grid.
        _ = try await walk.page(toLibrary)

        begin("seeding the library")
        let ids = try await walk.page(seeding, ["seed": seed])
        if let error = ids["error"] as? String { throw Unready(message: error) }
        for line in ids["findings"] as? [String] ?? [] {
            walk.missing.append("seeding: \(line)")
        }
        if let source = ids["removedSource"] as? String {
            if !removeOriginal(matching: URL(filePath: source), in: library) {
                walk.missing.append(
                    "focus-missing: the removed save’s original was not found to remove")
            }
        }
        await walk.keepIDs()
        try? walk.ids.write(to: idsFile(walk.folder), atomically: true, encoding: .utf8)
        begin("waiting for ingest")
        if !(await ingestIdle()) { walk.missing.append("seeding: ingest never went idle") }
        if let days = ids["days"] as? [String: Double] {
            try age(days, in: library)
            try await walk.reload()
        }
        _ = try await walk.page("await window.__pics.settle(); return '{}';")
        await walk.everywhere(states)
        await walk.everywhere(passingStates)
        await walk.everywhere(askingStates)
        await held(&walk)
        await overOtherApps(&walk, host: host)
        await walk.everywhere(youngStates)
        try await features(&walk, host: host, seed: seed, service: service)
        // Sort files what the other states show, and comes after them; the thousands come after it.
        try await sortAndThousands(&walk)
        guard walk.wants(yearsStates) else { return }
        begin("spreading the saves over years")
        try await spreadOverYears(&walk, in: library)
        await walk.everywhere(yearsStates)
    }

    private static func sortAndThousands(_ walk: inout Walk) async throws {
        guard walk.wants(sortStates) || walk.wants(thousandsStates) else { return }
        for (made, list) in [(sortReady, sortStates), (thousandsReady, thousandsStates)]
        where made == sortReady || walk.wants(list) {
            begin("making the saves for \(list[0].key)")
            let ready = try await walk.page(made)
            if ready["ok"] as? Bool != true {
                walk.missing.append("\(currentStep): \(ready["reason"] as? String ?? "failed")")
            }
            await walk.keepIDs()
            await walk.everywhere(list)
        }
        begin("deleting the thousands")
        _ = try await walk.page(thousandsGone)
    }

    struct Unready: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }

    /// The watchdog's last word, from its own thread: the main one may be what hangs.
    nonisolated static func gaveUp(in folder: URL) {
        let file = folder.appending(path: "MISSING.txt")
        let before = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
        let line = "the run hung at \(currentStep) and was ended: nothing after it was drawn\n"
        try? (before + line).write(to: file, atomically: true, encoding: .utf8)
    }

    /// The launch with the library on a disk of its own (`SQUURL_PICTURES_ON_DISK`).
    static let isOnDisk =
        ProcessInfo.processInfo.environment["SQUURL_PICTURES_ON_DISK"] != nil
    private static let onDisk: KeyValuePairs<String, String> = [
        "library-away": body(
            """
            return P.done(await P.until(() => P.all(".sq-away").length, 8000), "nothing says that the disk is away");
            """)
    ]

    /// The seed's ids, for the launch after this one.
    private static func idsFile(_ folder: URL) -> URL { folder.appending(path: "ids.json") }

    /// The second launch (`SQUURL_PICTURES_AGAIN`), on the library the first one seeded and closed:
    /// what a person finds on opening Squurl again. Or the one after it, where the library lies on a
    /// disk that goes `first`.
    private static func runAgain(
        _ webView: WKWebView, _ window: NSWindow, _ folder: URL,
        _ list: KeyValuePairs<String, String>, first: () async throws -> Void = {}
    ) async -> Bool {
        guard let ids = try? String(contentsOf: idsFile(folder), encoding: .utf8) else {
            print("pictures: FAIL the first launch left no ids.json")
            return false
        }
        UnseenWindow.orderIn(window, size: NSSize(width: 1200, height: 800))
        var walk = Walk(webView: webView, window: window, folder: folder)
        let said = try? String(contentsOf: folder.appending(path: "MISSING.txt"), encoding: .utf8)
        walk.before = said == Walk.allReached ? "" : said ?? ""
        walk.ids = ids
        do {
            begin("starting the page again")
            _ = try await walk.page(helpers)
            _ = try await walk.page(
                "window.__picsIds = JSON.parse(ids); return '{}';", ["ids": ids])
            try await first()
            await walk.everywhere(list)
        } catch {
            print("pictures: FAIL \(currentStep): \(error)")
            return false
        }
        let faults = await walk.faults()
        walk.writeMissing()
        print(
            "pictures: wrote \(walk.taken.count) pictures after another launch;"
                + " \(walk.missing.count) lines in MISSING.txt")
        sayMoves()
        sayUndrawn(walk)
        for fault in faults { print("pictures: WRONG \(fault)") }
        return walk.missing.isEmpty
    }

    /// The line `pictures.sh` ends with, and fails on.
    private static func sayUndrawn(_ walk: Walk) {
        if !walk.undrawn.isEmpty {
            print("pictures: FAIL not drawn: \(named(walk.undrawn))")
        }
    }

    /// The pictures there are not, by name, or by their state and number where it is short of several.
    static func named(_ undrawn: [(state: String, name: String)]) -> String {
        var states: [String] = []
        for (state, _) in undrawn where !states.contains(state) { states.append(state) }
        return states.map { state in
            let names = undrawn.filter { $0.state == state }.map(\.name)
            return names.count == 1 ? names[0] : "\(state) (\(names.count) pictures)"
        }.joined(separator: ", ")
    }

    private static func sayMoves() {
        for move in UnseenWindow.moves { print("pictures: \(move.line)") }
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
        /// Told the name of each picture once it is written, with its state still on the page.
        var onTaken: (String) -> Void = { _ in }
        /// Every picture that was asked for and is not there, whatever kept it.
        var undrawn: [(state: String, name: String)] = []
        /// The pictures in which an error stands that their state does not name, or not the one it names.
        var wrong: [String] = []
        /// What `MISSING.txt` said before this launch.
        var before = ""
        /// `SQUURL_PICTURES_ONLY` (`just pictures <pattern>`): only the pictures whose names match.
        let only = ProcessInfo.processInfo.environment["SQUURL_PICTURES_ONLY"].flatMap {
            try? Regex($0)
        }
        private let began = ContinuousClock.now
        /// What is left of `unseenSeconds`.
        private var patience = Duration.seconds(unseenSeconds)
        /// How long each state took, all its pictures together.
        private var took: [String: Duration] = [:]

        init(webView: WKWebView, window: NSWindow, folder: URL) {
            self.webView = webView
            self.window = window
            self.folder = folder
        }

        /// Runs `body` in the page. It cannot be stopped from here: past `end` the page is still at
        /// it, and only loading the page again ends that.
        func page(
            _ body: String, _ arguments: [String: String] = [:],
            until end: ContinuousClock.Instant = .now + .seconds(240)
        ) async throws -> [String: Any] {
            let webView = webView
            let json = try await inTime(end) {
                try await webView.callAsyncJavaScript(
                    body, arguments: arguments, in: nil, contentWorld: .page) as? String
            }
            guard let json,
                let object = try JSONSerialization.jsonObject(with: Data(json.utf8))
                    as? [String: Any]
            else { return [:] }
            return object
        }

        func wants(_ name: String) -> Bool {
            only.map { name.firstMatch(of: $0) != nil } ?? true
        }

        /// Whether any of these files, which are made at no width of the window, is asked for.
        func wants(_ files: [String]) -> Bool { files.contains { wants("\($0)-default") } }

        /// Whether any picture of these states is asked for.
        func wants(_ list: KeyValuePairs<String, String>) -> Bool {
            list.contains { state, _ in
                appearances.contains { look in
                    widths.contains { wants("\(state)-\(look.name)-\($0.name)") }
                }
            }
        }

        /// Each state in `list` at each width, in Light and then, as it stands there, in Dark: getting to a
        /// state takes most of the time, and what is open has to follow the Mac when that changes.
        mutating func everywhere(_ list: KeyValuePairs<String, String>) async {
            // Only the sizes something is drawn at: through the others the window would go two sizes
            // in one frame, which no person's does and a page answers with an error.
            for width in widths {
                let wanted = list.map { state, body in
                    (state, body, appearances.filter { wants("\(state)-\($0.name)-\(width.name)") })
                }.filter { !$0.2.isEmpty }
                guard !wanted.isEmpty else { continue }
                // Narrow is the window's minimum, which grows with the text.
                let least = window.contentMinSize
                let size = NSSize(
                    width: max(width.size.width, least.width),
                    height: max(width.size.height, least.height))
                let frame = window.frameRect(forContentRect: NSRect(origin: .zero, size: size))
                UnseenWindow.hide(window, size: frame.size)
                for (state, body, looks) in wanted {
                    var stands = false
                    for look in looks {
                        let name = "\(state)-\(look.name)-\(width.name)"
                        NSApplication.shared.appearance = NSAppearance(named: look.appearance)
                        window.appearance = NSAppearance(named: look.appearance)
                        let from = ContinuousClock.now
                        let (known, there) = (missing.count, taken.count)
                        await take(
                            name, body,
                            stands: stands
                                ? ["look": look.name, "rest": "\(atRest.contains(state))"] : nil)
                        stands = taken.count > there && !reachedAnew.contains(state)
                        if taken.count == there { undrawn.append((state, name)) }
                        took[state, default: .zero] += .now - from
                        // Written as it goes: a run that is ended from outside leaves it too.
                        if missing.count > known { writeMissing() }
                    }
                }
            }
        }

        /// Loads the page again and puts the helpers and the seed's ids back.
        mutating func reload() async throws {
            whole = false
            webView.reload()
            let end = ContinuousClock.now + .seconds(stateSeconds)
            while ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(200))
                let ready = try? await page(
                    "return JSON.stringify({ ready: !window.__pics && !!window.__squurlBoot });",
                    until: end)
                if ready?["ready"] as? Bool == true { break }
            }
            _ = try await page(helpers, until: end)
            _ = try await page(
                "window.__picsIds = JSON.parse(ids); return '{}';", ["ids": ids], until: end)
            whole = true
        }

        /// Keeps what `web` shows as it is, if it is asked for.
        mutating func keep(_ name: String, of web: WKWebView) async {
            guard wants(name) else { return }
            let config = WKSnapshotConfiguration()
            config.afterScreenUpdates = true
            do {
                try await lookForErrors(in: web, name, until: .now + .seconds(stateSeconds))
                let image = try await inTime(.now + .seconds(stateSeconds)) {
                    try await web.takeSnapshot(configuration: config)
                }
                try write(image, name, size: web.bounds.size)
            } catch { missing.append("\(name): \(error)") }
        }

        /// The page has its helpers and the ids: not after a load that was cut short.
        private var whole = true

        /// The seed's ids as JSON, for a page loaded again.
        var ids = "{}"

        mutating func keepIDs() async {
            guard let now = try? await page("return JSON.stringify(window.__picsIds ?? {});"),
                let json = try? JSONSerialization.data(withJSONObject: now)
            else { return }
            ids = String(decoding: json, as: UTF8.self)
        }

        /// Draws one state, or says why not: past the run's limit, with no window to draw, not
        /// reached, or not in its time. `stands`: the page shows it already in the other
        /// appearance; what `follows` is told.
        mutating func take(
            _ name: String, _ body: String, stands: [String: String]? = nil
        ) async {
            begin(name)
            guard ContinuousClock.now < began + .seconds(walkSeconds) else {
                missing.append("\(name): not drawn, as the run’s \(walkSeconds) s were up")
                return
            }
            for again in [false, true] {
                guard await onScreen() else {
                    missing.append("\(name): not drawn, as \(UnseenWindow.unseen)")
                    return
                }
                do {
                    let stands = whole && !again ? stands : nil
                    if !whole { try await reload() }
                    try await draw(
                        name, body, stands: stands, until: .now + .seconds(stateSeconds))
                    return
                } catch is Late {
                    let covered = UnseenWindow.isCovered(window)
                    // The page may still be at it.
                    try? await reload()
                    // Its window went while it was drawn: that is not the state's fault.
                    if covered, !again { continue }
                    missing.append("\(name): not reached in \(stateSeconds) s")
                    return
                } catch {
                    let thrown = (error as NSError).userInfo["WKJavaScriptExceptionMessage"]
                    missing.append("\(name): \(thrown as? String ?? error.localizedDescription)")
                    return
                }
            }
        }

        /// Whether the window is where its page runs, waiting for that while the run has patience.
        private mutating func onScreen() async -> Bool {
            let from = ContinuousClock.now
            while UnseenWindow.isCovered(window) {
                let waited = ContinuousClock.now - from
                if waited > .seconds(1) { window.level = UnseenWindow.uncovered }
                if waited > patience { break }
                try? await Task.sleep(for: .milliseconds(200))
            }
            patience = max(.zero, patience - (.now - from))
            return !UnseenWindow.isCovered(window)
        }

        private mutating func draw(
            _ name: String, _ body: String, stands: [String: String]?,
            until end: ContinuousClock.Instant
        ) async throws {
            if let stands {
                let result = try await page(Self.follows, stands, until: end)
                return try await keepPage(name, result, until: end)
            }
            let back = try await page(
                "return JSON.stringify(await window.__pics.home());", until: end)
            if let note = back["note"] as? String { missing.append("\(name): \(note)") }
            if let left = back["left"] as? String {
                missing.append("\(name): \(left)")
                return
            }
            var result = try await page(body, until: end)
            if result["retry"] as? Bool == true {
                // A state the page could not show after what came before: noted, then drawn
                // again on a fresh page, so the picture shows the state itself.
                if let note = result["note"] as? String { missing.append("\(name): \(note)") }
                try await reload()
                _ = try await page("await window.__pics.home(); return '{}';", until: end)
                result = try await page(body, until: end)
                if let note = result["note"] as? String {
                    result["note"] = "\(note), on a fresh page too"
                } else {
                    missing.append("\(name): shown after a reload of the page")
                }
            }
            try await keepPage(name, result, until: end)
        }

        /// What is on show, once the page has the colors of an appearance that changed under it.
        static let follows = """
            const P = window.__pics;
            const there = await P.until(
              () => matchMedia("(prefers-color-scheme: " + look + ")").matches, 4000);
            // The controls have left since the first picture.
            if (rest !== "true") P.stir();
            return JSON.stringify(
              there ? { ok: true, settled: await P.settle() }
                : { ok: false, reason: "the page never heard of the new appearance" });
            """

        /// Draws the page as it stands if `result` says that it shows the state.
        private mutating func keepPage(
            _ name: String, _ result: [String: Any], until end: ContinuousClock.Instant
        ) async throws {
            if result["ok"] as? Bool != true {
                missing.append("\(name): \(result["reason"] as? String ?? "not reached")")
                return
            }
            if let note = result["note"] as? String { missing.append("\(name): \(note)") }
            if result["settled"] as? Bool == false {
                missing.append("\(name): drawn before the page settled (still moving after 10 s)")
            }
            let webView = webView
            try await lookForErrors(in: webView, name, until: end)
            let config = WKSnapshotConfiguration()
            config.afterScreenUpdates = true
            let image = try await inTime(end) {
                try await webView.takeSnapshot(configuration: config)
            }
            try write(image, name, size: webView.bounds.size)
            onTaken(name)
        }

        mutating func write(_ image: NSImage, _ name: String, size: NSSize) throws {
            let file = folder.appending(path: "\(name).png")
            try ContactSheets.png(of: image, size: size, ground: window).write(to: file)
            taken.append((name, file))
        }

        static let allReached = "Every state was reached.\n"

        func writeMissing() {
            let lines = missing.joined(separator: "\n") + (missing.isEmpty ? "" : "\n")
            let text = before + lines
            try? (text.isEmpty ? Self.allReached : text).write(
                to: folder.appending(path: "MISSING.txt"), atomically: true, encoding: .utf8)
        }

        /// How long the run took, and what took longest.
        var times: String {
            func seconds(_ d: Duration) -> Int { Int((d / .seconds(1)).rounded()) }
            let longest = took.sorted { $0.value > $1.value }.prefix(12)
                .map { "\($0.key) \(seconds($0.value))" }
            return "\(seconds(.now - began)) s; the longest states, in s for all their pictures: "
                + longest.joined(separator: ", ")
        }
    }

    /// Something in the page took longer than it was given.
    struct Late: Error {}

    /// What `work` answers, or `Late` once `end` has come: `work` is left to itself then.
    static func inTime<T>(
        _ end: ContinuousClock.Instant, _ work: @escaping @MainActor () async throws -> T
    ) async throws -> T {
        let answer = Answer<T>()
        let ended = await endsWithin(max(.zero, end - .now)) { @MainActor in
            do { answer.is = .success(try await work()) } catch { answer.is = .failure(error) }
        }
        guard ended, let got = answer.is else { throw Late() }
        return try got.get()
    }

    @MainActor private final class Answer<T> {
        var `is`: Result<T, any Error>?
    }
}
