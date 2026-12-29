import AppKit
import Metal
import SquurlShell
import Synchronization
import WebKit

/// The headless smoke check behind `Squurl --smoke`, run on a temporary library: load the
/// bundled interface through `squurl-app://`, round-trip bridge calls both ways, add an image
/// and an HTML file renamed `.png` by path through `core.request`, find the image with
/// `items.query`, and once ingest is idle load its thumbnail and a byte range of its original
/// through `squurl-media://`, check the impostor is refused or served inert, and confirm the
/// 120 Hz override applied.
@MainActor
enum ShellSmoke {
    struct Result: Sendable {
        var passed: Bool
        var checks: [(name: String, ok: Bool, detail: String)]

        var report: String {
            let lines = checks.map { "  [\($0.ok ? "ok" : "FAIL")] \($0.name): \($0.detail)" }
            return (["smoke: \(passed ? "PASS" : "FAIL")"] + lines).joined(separator: "\n")
        }
    }

    struct Fixtures {
        var folder: URL
        var image: URL
        var impostor: URL
        var svg: URL
        var reel: URL
        /// A red picture, a shade off the palette's red: `color:red` must find it.
        var red: URL
    }

    /// A 64 x 48 PNG, an HTML document named `.png`, an SVG with script and a file no probe can
    /// read (`.mkv` of noise: no picture is made of it), in a fresh temporary folder.
    static func makeFixtures() throws -> Fixtures {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-smoke-fixtures-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        guard
            let context = CGContext(
                data: nil, width: 64, height: 48, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw CocoaError(.fileWriteUnknown) }
        for x in 0..<64 {
            context.setFillColor(red: CGFloat(x) / 64, green: 0.3, blue: 0.6, alpha: 1)
            context.fill(CGRect(x: x, y: 0, width: 1, height: 48))
        }
        guard let cgImage = context.makeImage(),
            let png = NSBitmapImageRep(cgImage: cgImage).representation(
                using: .png, properties: [:])
        else { throw CocoaError(.fileWriteUnknown) }
        let image = folder.appending(path: "Smoke image.png")
        try png.write(to: image)
        context.setFillColor(red: 0xC6 / 255, green: 0x2D / 255, blue: 0x2D / 255, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 64, height: 48))
        guard let redImage = context.makeImage(),
            let redPNG = NSBitmapImageRep(cgImage: redImage).representation(
                using: .png, properties: [:])
        else { throw CocoaError(.fileWriteUnknown) }
        let red = folder.appending(path: "Smoke red.png")
        try redPNG.write(to: red)
        let impostor = folder.appending(path: "Not an image.png")
        let html = "<!doctype html><title>x</title><script>top.__pwned = 1</script>"
        try Data(html.utf8).write(to: impostor)
        let svg = folder.appending(path: "Scripted drawing.svg")
        let drawing = """
            <svg xmlns="http://www.w3.org/2000/svg" width="40" height="30" onload="top.__pwned = 2">\
            <script>top.__pwned = 3</script><rect width="40" height="30" fill="#3a6"/></svg>
            """
        try Data(drawing.utf8).write(to: svg)
        let reel = folder.appending(path: "Smoke reel.mkv")
        try Data((0..<4096).map { UInt8(truncatingIfNeeded: $0 &* 2_654_435_761 >> 7) }).write(
            to: reel)
        return Fixtures(
            folder: folder, image: image, impostor: impostor, svg: svg, reel: reel, red: red)
    }

    /// The longest any page-side wait may take before it counts as a failure. Each wait is for a
    /// condition or an event and ends as soon as it holds, so this is a bound on a hang, not a
    /// budget: a loaded machine (load average 150 on 14 cores) must never reach it.
    nonisolated static let ceilingMilliseconds = 120_000
    /// How long the ingest wait may take, in seconds.
    nonisolated static let ingestSeconds = 180
    /// When this run's window appears if its page never says it has drawn, in seconds: well past
    /// the limit a person's copy has (`WindowReveal.limit`), so the check sees what the page does
    /// and not which of the two came first. Within the watchdog's room.
    nonisolated static let revealSeconds = 20

    /// The most the run can take if every wait reaches its limit: three page waits (the interface
    /// rendering, the CSP report, the changes event), ingest, the media card, the native event, a
    /// video that moves, the pictures of a board and the service checks (pairing and the Inbox import).
    /// The app's watchdog and the script's outer limit are both larger, so a slow run ends on the
    /// check that timed out, never on a bare "killed after N s". The order is `worstCaseSeconds` <
    /// `watchdogSeconds` < `limit=` in native/App/scripts/smoke.sh: raise them together
    /// (SmokeLimitsTests holds it).
    nonisolated static let worstCaseSeconds =
        3 * ceilingMilliseconds / 1000 + ingestSeconds
        + 2 * ceilingMilliseconds / 1000 + movingSeconds + boardPictureSeconds
        + ServiceSmoke.worstCaseSeconds + diskSeconds + anotherSeconds
    /// Three of them, each waited for this long.
    nonisolated static let boardPictureSeconds = 3 * onePictureSeconds
    nonisolated static let onePictureSeconds = 30
    /// The app's watchdog: every wait at its limit plus room for the work between them. smoke.sh's
    /// outer kill is longer still (a test holds the two apart).
    nonisolated static let watchdogSeconds = worstCaseSeconds + 120

    /// What the run is doing, for the watchdog: a step that never ends (a load or a script that
    /// hangs, which no inner wait bounds) is named instead of a bare time-out.
    nonisolated static var currentStep: String { step.withLock { $0 } }
    nonisolated private static let step = Mutex("opening the library")
    /// View › Hide Sidebar: enabled once the page has described it; run by its action (no key,
    /// no pointer), it hides the rail and the page names it "Show Sidebar"; run again, it shows
    /// the rail and the page names it "Hide Sidebar" again.
    private static func checkViewMenu(_ check: (String, Bool, String) -> Void) async {
        begin("the View menu")
        let actions = MainMenu.Actions.shared
        let item = NSApplication.shared.mainMenu?.item(withTitle: "View")?.submenu?.items.first {
            $0.representedObject as? String == "rail.toggle"
        }
        func settle(_ done: () -> Bool) async -> Bool {
            for _ in 0..<200 {
                if done() { return true }
                try? await Task.sleep(for: .milliseconds(50))
            }
            return done()
        }
        guard let item, let action = item.action else {
            check("View › Hide Sidebar in the menu", false, "missing")
            return
        }
        let enabled = await settle { actions.validateMenuItem(item) }
        check(
            "View › Hide Sidebar enabled once the page has loaded",
            enabled && item.keyEquivalent == "s"
                && item.keyEquivalentModifierMask.intersection(.deviceIndependentFlagsMask)
                    == [.control, .command],
            item.title)
        for title in ["Show Sidebar", "Hide Sidebar"] {
            NSApplication.shared.sendAction(action, to: item.target, from: item)
            let turned = await settle { actions.pageStates["rail.toggle"]?.title == title }
            check(
                "View › Hide Sidebar by its action: the page names it \(title)", turned,
                actions.pageStates["rail.toggle"]?.title ?? "not described")
        }
    }

    /// The menu bar after the page has loaded: every page item described (none left as the
    /// shell made it), and Go › Collections run by its action switches the window, the page then
    /// naming Collections disabled and Library enabled; Go › Library takes it back.
    private static func checkMenuBar(_ check: (String, Bool, String) -> Void) async {
        begin("the menu bar")
        let actions = MainMenu.Actions.shared
        func settle(_ done: () -> Bool) async -> Bool {
            for _ in 0..<200 {
                if done() { return true }
                try? await Task.sleep(for: .milliseconds(50))
            }
            return done()
        }
        let all = await settle { MainMenu.pageCommands.isSubset(of: actions.pageStates.keys) }
        let missing = MainMenu.pageCommands.subtracting(actions.pageStates.keys).sorted()
        // Where AppKit put its own Enter Full Screen (the menu adds none of its own).
        let menus = NSApplication.shared.mainMenu?.items ?? []
        let fullScreen = menus.first {
            $0.submenu?.items.contains { $0.action == #selector(NSWindow.toggleFullScreen(_:)) }
                == true
        }
        check(
            "every page item of the menu bar described once the page has loaded", all,
            missing.isEmpty
                ? "full screen item: \(fullScreen?.title ?? "none")"
                : "missing: \(missing.joined(separator: ", "))")
        let go = NSApplication.shared.mainMenu?.item(withTitle: "Go")?.submenu
        func run(_ id: String) {
            guard let item = go?.items.first(where: { $0.representedObject as? String == id }),
                let action = item.action
            else { return }
            NSApplication.shared.sendAction(action, to: item.target, from: item)
        }
        run("mode.collections")
        // Go checks the page that shows and dims neither (FX3 decision 8).
        let switched = await settle {
            actions.pageStates["mode.collections"]?.checked == true
                && actions.pageStates["mode.library"]?.checked == false
                && actions.pageStates["mode.collections"]?.enabled == true
                && actions.pageStates["mode.library"]?.enabled == true
        }
        check(
            "Go › Collections by its action: Collections checked, Library not, both enabled",
            switched,
            "collections \(actions.pageStates["mode.collections"]?.checked.description ?? "?"), "
                + "library \(actions.pageStates["mode.library"]?.checked.description ?? "?")")
        run("mode.library")
        _ = await settle { actions.pageStates["mode.library"]?.checked == true }
    }

    /// Where the time to the first screen went (`FirstScreenTimes`), once the page has drawn it.
    private static func steps(_ host: ShellHost) async -> (line: String, frame: Double?)? {
        guard let times = host.times,
            let read = try? await host.webView?.evaluateJavaScript(FirstScreenTimes.readPage),
            let page = try? JSONDecoder().decode(
                FirstScreenTimes.Page.self, from: Data("\(read)".utf8))
        else { return nil }
        return (times.line(page), page.frame)
    }

    /// Said as it starts, on the error output: the report comes only at the end, and a run that is
    /// ended from outside would say nothing of where it was.
    nonisolated static func begin(_ name: String) {
        step.withLock { $0 = name }
        FileHandle.standardError.write(Data("smoke: \(name)\n".utf8))
    }

    /// Gives `host` the smoke run's fake effects, before `start` so that nothing the page asks
    /// for can reach the real ones, and its own reveal limit. Returns them (the same ones when called again).
    @discardableResult
    static func installFakeEffects(on host: ShellHost) -> SmokeHostEffects {
        if let fake = host.hostEffects as? SmokeHostEffects { return fake }
        let fake = SmokeHostEffects()
        host.hostEffects = fake
        host.revealLimitTime = .seconds(revealSeconds)
        host.times = FirstScreenTimes()
        watchUnseen()
        return fake
    }

    /// Why a person could have noticed the run, the first time one could; nil is the rule.
    private static var noticed: String?

    /// Looks whenever the app becomes active or a window of its moves, takes the keys or changes
    /// screen, from before the window is ordered in.
    private static func watchUnseen() {
        for name in [
            NSApplication.didBecomeActiveNotification, NSWindow.didBecomeKeyNotification,
            NSWindow.didMoveNotification, NSWindow.didChangeScreenNotification,
            NSApplication.didChangeScreenParametersNotification,
        ] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
                MainActor.assumeIsolated { noticed = noticed ?? UnseenWindow.noticed() }
            }
        }
    }

    /// Why the run ended before its checks did, or nil.
    private(set) static var gaveUp: String?

    /// Ends the run when its page gets no frame for ten seconds. Nearly every wait of the checks is
    /// for something a frame brings, and each would go on to its own limit without a word of why.
    private static func watchFrames(_ host: ShellHost) {
        let frame = """
            return await Promise.race([
              new Promise((r) => requestAnimationFrame(() => r(true))),
              new Promise((r) => setTimeout(() => r(false), 5000))]);
            """
        Task {
            var missed = 0
            while missed < 2 {
                try? await Task.sleep(for: .seconds(1))
                guard let webView = host.webView, let window = webView.window else { return }
                // Ordered out by a check, or a page that is loading again: no frame is owed.
                guard window.isVisible,
                    let came = try? await webView.callAsyncJavaScript(
                        frame, arguments: [:], in: nil, contentWorld: .page) as? Bool,
                    window.isVisible
                else {
                    missed = 0
                    continue
                }
                missed = came ? 0 : missed + 1
            }
            let covered = host.window.map(UnseenWindow.isCovered) == true
            gaveUp =
                (covered ? "covered, no frames" : "no frames, though the window is not covered")
                + " for 10 s, while \(currentStep)"
            kill(getpid(), SIGTERM)
        }
    }

    /// Writes to a pipe that nobody reads any more. Where that would end the app it is not tried.
    private static func writeToNobody() -> (ok: Bool, said: String) {
        var now = sigaction()
        sigaction(SIGPIPE, nil, &now)
        guard unsafeBitCast(now.__sigaction_u.__sa_handler, to: Int.self) == 1 else {
            return (false, "it would: SIGPIPE is not ignored")
        }
        var ends: [Int32] = [-1, -1]
        guard pipe(&ends) == 0 else { return (false, "no pipe, errno \(errno)") }
        close(ends[0])
        let sent = write(ends[1], "x", 1)
        let error = errno
        close(ends[1])
        return (sent == -1 && error == EPIPE, "write \(sent), errno \(error)")
    }

    /// Made as the app quits, over all the run did: the checks above see what they look at, and a page
    /// that was refused something can look whole.
    static func faultsCheck() -> (name: String, ok: Bool, detail: String) {
        let faults = PageFaults.shared.report
        let late = PageFaults.shared.late.map(\.description)
        return (
            "no page was refused what it asked, or had an error that nobody took", faults.isEmpty,
            (faults.isEmpty ? ["but for what the checks asked for on purpose"] : faults)
                .joined(separator: "; ")
                + (late.isEmpty
                    ? "" : "; sizes that settled a frame late: " + late.joined(separator: "; "))
        )
    }

    /// The run's last check, made as the app quits.
    static func unseenCheck() -> (name: String, ok: Bool, detail: String) {
        // Put back at once or not: it was on a screen, clear, for as long as that took.
        let moves = UnseenWindow.moves
        let why =
            noticed ?? UnseenWindow.noticed() ?? moves.first(where: \.onScreen).map(\.line)
        let raised = host?.window?.level == UnseenWindow.uncovered
        return (
            "the run could not be noticed: no Dock icon, never active, its window clear, past the "
                + "screens, no mouse",
            why == nil,
            ([
                why ?? "from its start to its quit"
                    + (raised ? "; covered, so above the menu bar" : "")
            ]
                + moves.map(\.line)).joined(separator: "; ")
        )
    }

    /// The run's host, for the service half's check of a window that cannot be seen.
    static weak var host: ShellHost?

    static func run(host: ShellHost, library: LibraryHost?) async -> Result {
        let started = ContinuousClock.now
        Self.host = host
        var checks: [(name: String, ok: Bool, detail: String)] = []
        func check(_ name: String, _ ok: Bool, _ detail: String) {
            checks.append((name, ok, detail))
        }
        func text(_ value: Any?) -> String { value.map { "\($0)" } ?? "?" }
        // The page's host commands reach fakes, never the browser, the general pasteboard or
        // Finder: installed before the host starts (`installFakeEffects`), or here at the latest.
        let effects = installFakeEffects(on: host)
        defer { effects.board.releaseGlobally() }

        check(
            "frame-rate override", host.frameRateStatus.isApplied, host.frameRateStatus.rawValue)
        let hidden = QuietLaunch.shipped.map(QuietLaunch.outOfDock)
        check(
            "the app people get belongs in the Dock: its Info.plist does not say otherwise",
            hidden == [], hidden.map { $0.joined(separator: ", ") } ?? "no Info.plist")
        let late = writeToNobody()
        check(
            "a write to a program that is gone fails and does not end the app", late.ok, late.said)
        check("library opened", library != nil, library == nil ? "no library" : "temporary")
        let menus = NSApplication.shared.mainMenu?.items.map(\.title) ?? []
        let paste = NSApplication.shared.mainMenu?.item(withTitle: "Edit")?.submenu?.item(
            withTitle: "Paste")
        check(
            "main menu installed",
            menus.dropFirst() == ["File", "Edit", "View", "Go", "Window", "Help"]
                && paste?.action == #selector(NSText.paste(_:)),
            menus.joined(separator: ", "))
        let settings = NSApplication.shared.mainMenu?.items.first?.submenu?.item(
            withTitle: "Settings…")
        check(
            "Settings… in the app menu, enabled",
            settings.map { $0.keyEquivalent == "," && MainMenu.Actions.shared.validateMenuItem($0) }
                == true,
            settings == nil ? "missing" : "present")

        begin("loading the interface")
        let loaded = await host.waitForLoad()
        check(
            "interface loaded", loaded,
            host.lastLoadError ?? host.webView?.url?.absoluteString ?? "")
        guard loaded, let webView = host.webView, let library else {
            return Result(passed: false, checks: checks)
        }
        watchFrames(host)
        // Before anything is added, so the page's first screen is the new library's welcome. The
        // page's word that it has drawn is what shows a person's window (WindowRevealTests: a real
        // window turns opaque on it). This run's stays clear.
        begin("waiting for the window to appear")
        let shown = await host.waitForReveal()
        // Held to the limit from the page's own start. Before that WebKit starts a process for it,
        // which nothing here can hurry: 1.1 to 2.2 s of the launch on GitHub's virtual Macs.
        //
        // On those the rest takes 0.7 to 2.8 s, and one frame in it often stands still for 0.5 to
        // 1.1 s: the first that paints much, on the loading screen or on the first one. The next
        // launch may take 10 ms for it, as a Mac with graphics of its own does. A sample of the
        // page's process had its main thread in Core Animation's first flush to Metal, waiting for
        // the virtual graphics. Painting something small earlier did not shorten it. So there that
        // wait stands by itself, after the first screen's frame (`FirstScreenInTime`); on the
        // loading screen it still counts as the page's.
        let own = (try? await webView.evaluateJavaScript("performance.now()")) as? Double
        let went = await steps(host)
        let inTime = FirstScreenInTime.judge(
            own: own, frame: went?.frame, graphics: MTLCreateSystemDefaultDevice()?.name,
            limit: WindowReveal.limit / .milliseconds(1))
        check(
            "the page says it has drawn its first screen, on which a person's window appears",
            shown.reason == .drawn("welcome") && shown.wasHidden && host.window?.alphaValue == 0
                && inTime.ok,
            shown.line + (shown.wasHidden ? "" : "; it was never transparent before")
                + "; \(inTime.line); " + (went?.line ?? "its steps unknown"))

        let fixtures: Fixtures
        do { fixtures = try makeFixtures() } catch {
            check("fixtures written", false, "\(error)")
            return Result(passed: false, checks: checks)
        }
        defer { try? FileManager.default.removeItem(at: fixtures.folder) }

        do {
            let arguments: [String: Any] = [
                "image": fixtures.image.path(percentEncoded: false),
                "impostor": fixtures.impostor.path(percentEncoded: false),
                "svg": fixtures.svg.path(percentEncoded: false),
                "reel": fixtures.reel.path(percentEncoded: false),
                "red": fixtures.red.path(percentEncoded: false),
                "book": pdfOfTwoPages(),
                "ceiling": ceilingMilliseconds,
            ]
            begin("running the page checks")
            // On purpose, and heard, or the run would be deaf to the others.
            PageFaults.shared.mean("core.notACommand")
            PageFaults.shared.mean("a rejection of the check's own")
            let page = try await evaluate(webView, pageChecks, arguments)
            check(
                "origin is squurl-app",
                page["href"] as? String == ShellScheme.indexURL.absoluteString, text(page["href"]))
            if let names = page["timedOut"] as? [String], !names.isEmpty {
                check(
                    "page waits finished in time", false,
                    "timed out after \(ceilingMilliseconds / 1000) s: \(names.joined(separator: ", "))"
                )
            }
            check("bridge injected", page["bridge"] as? String == "object", text(page["bridge"]))
            check(
                "interface rendered under CSP", page["rendered"] as? Bool == true,
                "root children: \(text(page["rootChildren"]))")
            check(
                "real core, no sample library",
                page["booted"] as? Bool == true && page["sample"] as? Bool == false,
                "booted \(text(page["booted"])), sample \(text(page["sample"]))")
            await checkViewMenu(check)
            await checkMenuBar(check)
            check(
                "CSP enforced (eval blocked)", page["evalBlocked"] as? Bool == true,
                text(page["evalBlocked"]))
            check("shell.ping round trip", page["ping"] as? Bool == true, text(page["ping"]))
            check(
                "other commands are unknown",
                page["unknownCommand"] as? String == "unknown_command", text(page["unknownCommand"])
            )
            check(
                "page sees override applied",
                page["frameRate"] as? String == FrameRateOverride.Status.applied.rawValue,
                text(page["frameRate"]))
            check(
                "library.info through core.request", page["libraryInfo"] as? String == "ok",
                text(page["libraryInfo"]))
            check(
                "items.add by path with batchId", page["added"] as? String == "added",
                text(page["added"]))
            check(
                "items.query finds the image", page["queried"] as? Bool == true,
                text(page["queried"]))
            check(
                "invalid envelope answered by the core", page["invalid"] as? String == "INVALID",
                text(page["invalid"]))
            check(
                "a page on this Mac is not visited for a picture",
                page["visit"] as? String == "failed blocked_address", text(page["visit"]))
            check(
                "changes event reached the page", page["changesEvent"] as? Bool == true,
                text(page["changesEvent"]))
            check(
                "media traversal refused", page["traversalStatus"] as? Int == 404,
                text(page["traversalStatus"]))

            begin("waiting for ingest")
            let idle = await library.waitUntilIngestIdle(timeout: .seconds(ingestSeconds))
            check("ingest idle", idle, idle ? "idle" : "timed out after \(ingestSeconds) s")

            begin("running the media checks")
            let media = try await evaluate(
                webView, mediaChecks, ["ceiling": ceilingMilliseconds])
            check(
                "thumbnail loads through squurl-media",
                media["thumbStatus"] as? Int == 200 && (media["thumbWidth"] as? Int ?? 0) > 0,
                "\(text(media["thumbStatus"])) \(text(media["thumbType"])) width \(text(media["thumbWidth"]))"
            )
            check(
                "original byte range",
                media["rangeStatus"] as? Int == 206
                    && (media["rangeHeader"] as? String ?? "").hasPrefix("bytes 0-7/")
                    && media["rangeType"] as? String == "image/png",
                "\(text(media["rangeStatus"])) \(text(media["rangeHeader"]))")
            check(
                "original carries sandbox and nosniff",
                (media["originalCSP"] as? String ?? "").hasPrefix("sandbox")
                    && media["originalNosniff"] as? String == "nosniff",
                "\(text(media["originalCSP"])) / \(text(media["originalNosniff"]))")
            let pdf = try await evaluate(webView, pdfCheck, [:])
            check(
                "a PDF's pages are drawn for the page", pdf["pdf"] as? String == "drawn",
                text(pdf["pdf"]))
            await checkWhoReadPDFs(library.core.pages, check)
            let impostor = media["impostor"] as? String
            check(
                "HTML renamed .png refused or inert",
                impostor == "inert" || impostor == "refused",
                "\(text(impostor)) \(text(media["impostorDetail"]))")
            check(
                "new card gets its thumbnail after media.ready, no reload",
                media["cardThumb"] as? String == "loaded" && host.navigationCount == 1,
                "\(text(media["cardThumb"]))"
                    + " (waited up to \(ceilingMilliseconds / 1000) s), navigations \(host.navigationCount)"
            )
            check(
                "every card shows a picture or its words (a note, a link, a file)",
                (media["cardsSay"] as? String ?? "").hasPrefix("all "), text(media["cardsSay"]))
            check(
                "an SVG with script is drawn, and the page never gets the file itself",
                media["svg"] as? String == "drawn", text(media["svg"]))
            let violations = media["csp"] as? [String] ?? ["?"]
            check("no CSP violations", violations.isEmpty, violations.joined(separator: ", "))

            begin("opening the parts fetched after the first frame")
            let parts = try await evaluate(webView, partChecks, ["ceiling": ceilingMilliseconds])
            if let names = parts["timedOut"] as? [String], !names.isEmpty {
                check(
                    "part waits finished in time", false,
                    "timed out after \(ceilingMilliseconds / 1000) s: \(names.joined(separator: ", "))"
                )
            }
            check(
                "Settings opens at once on its first open after launch",
                parts["settings"] as? String == "at once", text(parts["settings"]))
            check(
                "the palette opens at once on its first open after launch",
                parts["palette"] as? String == "at once", text(parts["palette"]))
            check(
                "a menu opens at once on its first open after launch",
                parts["menu"] as? String == "at once", text(parts["menu"]))
            check(
                "the Collections page opens at once on its first open after launch",
                parts["collections"] as? String == "at once", text(parts["collections"]))
            check(
                "the Boards page opens at once on its first open after launch",
                parts["boards"] as? String == "at once", text(parts["boards"]))
            check(
                "a video opens at once in the focused view on its first open after launch",
                parts["video"] as? String == "at once", text(parts["video"]))

            begin("resizing the window across a column")
            let resized = await checkResize(host, through: [1320, 960], folds: false)
            check(
                "the first frame after a resize is laid out for the new size", resized.ok,
                resized.detail)
            // Under 900 the sidebar folds: it and the columns change in one frame.
            let folded = await checkResize(host, through: [1320, 720, 1320], folds: true)
            check(
                "so is the first frame after one across the width at which the sidebar folds",
                folded.ok, folded.detail)

            begin("going through the window by Tab")
            try await checkTab(host, check)

            begin("running the host commands")
            // The appearance goes back to the system's however the commands end, even on a throw.
            defer { NSApplication.shared.appearance = nil }
            let copied = "Squurl smoke \(UUID().uuidString)"
            let commands = try await evaluate(webView, hostChecks, ["copied": copied])
            check(
                "shell.openExternal opens an https address",
                effects.opened.map(\.absoluteString) == ["https://example.com/smoke"],
                "\(effects.opened.map(\.absoluteString)) \(text(commands["open"]))")
            check(
                "shell.openExternal refuses a file address",
                commands["openRefused"] as? String == "bad_request", text(commands["openRefused"]))
            check(
                "shell.copyText writes the private pasteboard",
                effects.board.string(forType: .string) == copied, text(commands["copy"]))
            let folder = library.url.standardizedFileURL.resolvingSymlinksInPath()
            // In the order the page asked: an original, the library folder, the app.
            func bare(_ url: URL) -> String {
                let path = url.standardizedFileURL.resolvingSymlinksInPath()
                    .path(percentEncoded: false)
                return path.hasSuffix("/") ? String(path.dropLast()) : path
            }
            let shown = effects.revealed
            check(
                "shell.reveal shows an original inside the library",
                shown.count == 3 && AppPath.contains(shown[0], in: folder),
                "\(shown.map(\.lastPathComponent)) \(text(commands["reveal"]))")
            check(
                "shell.revealLibrary shows the library folder, whatever the page sends",
                shown.count == 3 && bare(shown[1]) == bare(folder),
                "\(shown.map(\.lastPathComponent)) \(text(commands["revealLibrary"]))")
            check(
                "shell.revealApp shows the running app",
                shown.count == 3 && bare(shown[2]) == bare(Bundle.main.bundleURL),
                "\(shown.map(\.lastPathComponent)) \(text(commands["revealApp"]))")
            // Offered only when the database is damaged, which this run cannot make without a
            // second launch: the healthy library offers none, through the registered command.
            check(
                "shell.libraryCopies offers no copy for a library that opened",
                commands["libraryCopies"] as? String == #"{"copies":[]}"#,
                text(commands["libraryCopies"]))
            check(
                "shell.libraryMended says that nothing was left out of a whole library",
                commands["libraryMended"] as? String == #"{"leftOut":false}"#,
                text(commands["libraryMended"]))
            check(
                "shell.libraryFailure reports no failure for a library that opened",
                commands["libraryFailure"] as? String == "{}",
                text(commands["libraryFailure"]))
            check(
                "shell.licenses answers at least one package from the app's own Resources",
                (Int(text(commands["licenses"])) ?? 0) >= 1, text(commands["licenses"]))
            check(
                "shell.reveal refuses a path for an id",
                commands["revealRefused"] as? String == "bad_request",
                text(commands["revealRefused"]))
            check(
                "shell.setAppearance: the page's color scheme follows light, then dark",
                commands["appearanceLight"] as? String == "{} followed"
                    && commands["appearanceDark"] as? String == "{} followed",
                "\(text(commands["appearanceLight"])) \(text(commands["appearanceDark"]))")
            check(
                "shell.setAppearance refuses another value and gives the choice back to the system",
                commands["appearanceRefused"] as? String == "bad_request"
                    && commands["appearanceSystem"] as? String == "{}"
                    && NSApplication.shared.appearance == nil,
                "\(text(commands["appearanceRefused"])) \(text(commands["appearanceSystem"]))")
            // Kept in the run's own support folder, a temporary one, never the person's.
            let file = host.configuration.preferencesFile?.resolvingSymlinksInPath()
            let temporary = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            check(
                "shell.setPreference twice at once keeps the later; shell.loadPreferences reads it,"
                    + " in the temporary support folder",
                commands["preference"] as? String == copied
                    && file.map { PreferenceFile(url: $0).load()["smoke.check"] } == copied
                    && file.map { AppPath.contains($0, in: temporary) } == true,
                "\(text(commands["preferenceSet"])) \(file?.lastPathComponent ?? "no file")")

            let nonce = UUID().uuidString
            host.bridge.emit("shell.smoke", payload: #"{"nonce":"\#(nonce)"}"#)
            begin("waiting for the native-to-page event")
            let event = try await evaluate(
                webView, awaitSmokeEvent, ["ceiling": ceilingMilliseconds])
            check(
                "native-to-page event", event["nonce"] as? String == nonce,
                event["nonce"] == nil
                    ? "timed out after \(ceilingMilliseconds / 1000) s" : text(event["nonce"]))

            begin("finding a color by its word in the palette")
            try await checkColorSearch(host, check)

            begin("following a renamed tag and a read that failed")
            try await checkLiveData(host, check)

            begin("reading a PDF of twelve pages")
            try await checkPDFReader(host, check)
            begin("an SVG that keeps its helper busy")
            try await checkHarmfulSVG(host, check)

            begin("undoing a drop that took two calls")
            try await checkOneUndo(host, check)

            begin("playing a saved video on its card")
            try await checkMoving(host, check)
            begin("picking a color from what is open")
            try await checkPickedColors(host, check)
            begin("dragging what is open into another app")
            try await checkDragOut(host, check)

            begin("Squurl from any app")
            try await checkAnyApp(host, effects: effects, check)
            try await checkLargePanel(host, check)
            begin("pictures kept in sight")
            try await checkInSight(host, check)
            begin("sizes of their own")
            try await checkOwnSizes(host, check)

            begin("a board on the real core")
            try await checkBoards(host, check)
            begin("things opened and closed many times")
            try await checkAlive(host, check)
            begin("files given to the window by their paths")
            try await checkGivenFiles(host, library, check)
            begin("a folder given to the window by its path")
            try await checkFolders(host, check)
            begin("a collection given to the window as one file")
            try await checkCollectionFile(host, check)
            await checkBoardPicture(host, library, check)
            await checkBoardPDF(library, check)
            await checkBoardMovie(library, check)

            begin("a title typed as the library closes")
            await checkLeaving(host, library, check)

            begin("a window that stays closed")
            await checkClosedWindow(host, library, check)

            // MF1: a file removed from the library while the page runs. The core notices it and
            // says so; the card shows the mark without being opened or the page reloaded, and
            // loses it once the file is put back.
            begin("a file removed from the library while the page runs")
            let live = try await evaluate(
                webView,
                "return JSON.stringify({ good: window.__squurlSmokeIds?.good ?? null });", [:])
            let away = fixtures.folder.appending(path: "away.png")
            if let good = live["good"] as? String,
                let original = Self.moveOriginal(
                    matching: fixtures.image, in: library.url, to: away)
            {
                await show(webView, "removed-while-running-0-at-once")
                let gone = try await evaluate(
                    webView, missingMarkCheck,
                    ["ceiling": liveMarkMilliseconds, "id": good, "want": true])
                await show(webView, "removed-while-running-1-marked")
                check(
                    "a file removed while the page runs: its card says the file is missing, unopened",
                    gone["card"] as? String == "missing" && gone["focused"] as? Bool == false,
                    "card \(text(gone["card"])) after \(text(gone["ms"])) ms"
                        + ", focused view \(text(gone["focused"]))")
                let putBack = (try? FileManager.default.moveItem(at: away, to: original)) != nil
                let back = try await evaluate(
                    webView, missingMarkCheck,
                    ["ceiling": liveMarkMilliseconds, "id": good, "want": false])
                await show(webView, "removed-while-running-2-put-back")
                check(
                    "the file put back while the page runs: its card no longer says it is missing",
                    putBack && back["card"] as? String == "no mark",
                    "put back \(putBack), card \(text(back["card"])) after \(text(back["ms"])) ms")
            } else {
                check(
                    "a file removed while the page runs: its card says the file is missing", false,
                    "picture \(text(live["good"])); its original was not found to move")
            }

            // FC1, last because it reloads the page: a file removed from the library before the
            // page starts. Its card says the file is missing without being opened, from the real
            // core's answer.
            begin("a file removed from the library before the page starts")
            let lost = try await evaluate(
                webView,
                "return JSON.stringify({ svg: window.__squurlSmokeIds?.svg ?? null });", [:])
            let removed = ShellPictures.removeOriginal(matching: fixtures.svg, in: library.url)
            var detail = removed ? "" : "the drawing's original was not found to remove; "
            if removed, lost["svg"] is String {
                webView.reload()
                if await pageBack(webView) {
                    let mark = try await evaluate(
                        webView, missingMarkCheck,
                        ["ceiling": markMilliseconds, "id": lost["svg"] ?? "", "want": true])
                    detail +=
                        "card \(text(mark["card"])), picture \(text(mark["picture"]))"
                        + ", focused view \(text(mark["focused"]))"
                    check(
                        "a file removed before the page starts: its card says the file is missing,"
                            + " unopened",
                        mark["card"] as? String == "missing" && mark["focused"] as? Bool == false,
                        detail)
                } else {
                    check("the page came back after a reload", false, "timed out")
                }
            } else {
                check(
                    "a file removed before the page starts: its card says the file is missing",
                    false, detail + "drawing \(text(lost["svg"]))")
            }
        } catch {
            check("page checks ran", false, "\(error)")
        }

        if let window = host.window, let frame = window.contentView?.superview {
            let point = NSPoint(x: frame.bounds.midX, y: frame.bounds.maxY - 12)
            let hit = frame.hitTest(point).map { String(describing: type(of: $0)) } ?? "nil"
            checks.append(("title-bar hit view (info)", true, hit))
        }
        let elapsed = (ContinuousClock.now - started).components.seconds
        checks.append(("elapsed (info)", true, "\(elapsed) s"))
        let passed = checks.allSatisfy(\.ok)
        return Result(passed: passed, checks: checks)
    }

    /// The removed file's two waits (the page back, then the mark): short, so that the run's
    /// worst case and its watchdog need no new room; both take a second or two.
    private static let markMilliseconds = 30_000
    /// The file removed while the page runs: the mark comes, then goes, each within this (about
    /// a second each: FSEvents' half second, then one `items.media`). Short for the same reason.
    private static let liveMarkMilliseconds = 10_000

    /// After a reload: true once the new page's shell has its grid, false after `markMilliseconds`.
    private static func pageBack(_ webView: WKWebView) async -> Bool {
        let end = ContinuousClock.now + .milliseconds(markMilliseconds)
        while ContinuousClock.now < end {
            try? await Task.sleep(for: .milliseconds(200))
            let ready = try? await evaluate(
                webView,
                "return JSON.stringify({ ok: !!window.__squurlShell?.grid?.controller });", [:])
            if ready?["ok"] as? Bool == true { return true }
        }
        return false
    }

    /// Moves the library's copy of `source` to `away`; the place it was taken from, or nil.
    private static func moveOriginal(matching source: URL, in library: URL, to away: URL) -> URL? {
        guard let want = try? Data(contentsOf: source),
            let files = FileManager.default.enumerator(
                at: library.appending(path: "originals"), includingPropertiesForKeys: nil)
        else { return nil }
        for case let file as URL in files where (try? Data(contentsOf: file)) == want {
            return (try? FileManager.default.moveItem(at: file, to: away)) != nil ? file : nil
        }
        return nil
    }

    /// With `SQUURL_SMOKE_SHOW` naming a folder, writes the window there as `<name>.png`: the
    /// before and after pictures a change that moves something visible leaves for review.
    private static func show(_ webView: WKWebView, _ name: String) async {
        guard let folder = ProcessInfo.processInfo.environment["SQUURL_SMOKE_SHOW"],
            !folder.isEmpty, let window = webView.window
        else { return }
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = true
        guard let image = try? await webView.takeSnapshot(configuration: config) else { return }
        let file = URL(filePath: folder).appending(path: "\(name).png")
        try? FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? ContactSheets.png(of: image, size: webView.bounds.size, ground: window).write(to: file)
    }

    /// The removed file's card once it is marked missing (`want` true) or once it is not (false):
    /// "missing" or "no mark", after how many `ms`, its picture's state, and whether the focused
    /// view opened (it must not have). A missing card says so in its words (lane CD1: a plain card,
    /// no picture); a picture card with no words would show the round mark instead.
    private static let missingMarkCheck = #"""
        const out = {};
        const cardFor = () => {
          const ctl = window.__squurlShell?.grid?.controller;
          const idx = ctl?.rows.indexOf(id) ?? -1;
          return idx < 0 ? null : document.querySelector(`.sq-grid [data-idx='${idx}']`);
        };
        const start = Date.now();
        const end = start + ceiling;
        while (Date.now() < end && cardFor()?.hasAttribute("data-missing") !== want) {
          await new Promise((r) => setTimeout(r, 50));
        }
        out.ms = Date.now() - start;
        const card = cardFor();
        const says = !!card?.hasAttribute("data-words") &&
          (card.querySelector(".sq-grid-words")?.textContent ?? "").includes("File missing");
        out.card = !card ? "not in the grid" : card.hasAttribute("data-missing")
          ? (card.querySelector(".sq-grid-missing") || says ? "missing" : "missing, not said")
          : "no mark";
        const img = card?.querySelector("img");
        out.picture = !img ? "none" : img.complete && img.naturalWidth === 0 ? "failed"
          : img.complete ? "loaded" : "loading";
        out.focused = !!document.querySelector(".sq-focus-stage");
        return JSON.stringify(out);
        """#

    /// Runs `body` in the page (the service half of the smoke check); `[:]` without a page.
    static func evaluate(in host: ShellHost, _ body: String, _ arguments: [String: Any])
        async throws -> [String: Any]
    {
        guard let webView = host.webView else { return [:] }
        return try await evaluate(webView, body, arguments)
    }

    static func evaluate(
        _ webView: WKWebView, _ body: String, _ arguments: [String: Any]
    ) async throws -> [String: Any] {
        let value = try await webView.callAsyncJavaScript(
            body, arguments: arguments, in: nil, contentWorld: .page)
        guard let json = value as? String,
            let object = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
        else { return [:] }
        return object
    }

    private static let pageChecks = #"""
        // Every wait below is for a condition or an event, never for a time; `ceiling` only turns
        // something that never happens into a failure instead of a hang.
        const until = async (done, name) => {
          for (const end = Date.now() + ceiling; !done() && Date.now() < end;) {
            await new Promise((r) => setTimeout(r, 50));
          }
          if (!done()) out.timedOut.push(name);
          return done();
        };
        const out = { href: location.href, bridge: typeof window.squurlBridge, timedOut: [] };
        const bridge = window.squurlBridge;
        const root = document.getElementById("root");
        await until(() => root && root.childElementCount > 0 && window.__squurlBoot, "interface rendered");
        out.rootChildren = root ? root.childElementCount : -1;
        out.rendered = out.rootChildren > 0;
        out.booted = !!window.__squurlBoot;
        out.sample = window.__squurlBoot?.host?.sample === true
          || document.querySelector(".sq-shell-sample") !== null;
        // Proves the policy is enforced, not merely unviolated. Its own violation report (sent
        // asynchronously, so awaited) is left out of the later check.
        const violations = () => (window.__squurlCSPViolations || []).length;
        const before = violations();
        try { new Function("return 1")(); out.evalBlocked = false; } catch { out.evalBlocked = true; }
        if (out.evalBlocked) await until(() => violations() > before, "CSP violation report");
        window.__squurlSmokeEvalReport = [before, violations()];
        if (!bridge) return JSON.stringify(out);

        const nonce = Math.random().toString(36).slice(2);
        out.ping = JSON.parse(await bridge.request("shell.ping", JSON.stringify({ nonce }))).nonce === nonce;
        try {
          await bridge.request("core.notACommand", "{}");
          out.unknownCommand = "resolved";
        } catch (e) {
          out.unknownCommand = e.code;
        }
        void Promise.reject(new Error("a rejection of the check's own"));
        out.frameRate = JSON.parse(await bridge.request("shell.info", "{}")).frameRateOverride;

        // Subscribed before the add, since events are not replayed.
        let sawChanges;
        const changes = new Promise((resolve) => { sawChanges = resolve; });
        const off = bridge.subscribe("core.event", (p) => {
          if (JSON.parse(p).event === "changes") sawChanges(true);
        });
        let n = 0;
        const rpc = async (command, params, extra = {}) => JSON.parse(await bridge.request(
          "core.request", JSON.stringify({ v: 1, id: `smoke-${++n}`, command, params, ...extra })));

        const info = await rpc("library.info", {});
        out.libraryInfo = info.status === "ok" ? "ok" : JSON.stringify(info.error);
        const add = await rpc("items.add",
          { inputs: [{ kind: "file", path: image }, { kind: "file", path: impostor },
            { kind: "file", path: svg },
            // Saves the core makes no picture for (lane KC1): a note, a link by its address and
            // a file it cannot read. Each card must still say what it is (`cardsSay`).
            { kind: "note", text: "Kerning notes: tighten the wordmark at small sizes.",
              title: "Kerning notes" },
            { kind: "url", url: "https://example.com/type-specimens" },
            { kind: "file", path: reel }, { kind: "file", path: red },
            { kind: "data", mime: "application/pdf", base64: book, fileName: "Book.pdf" }] },
          { batchId: "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" });
        const outcomes = add.result?.outcomes ?? [];
        const good = outcomes.find((o) => o.index === 0);
        const bad = outcomes.find((o) => o.index === 1);
        const drawing = outcomes.find((o) => o.index === 2);
        out.added = add.status === "ok" ? good?.status : JSON.stringify(add.error);
        window.__squurlSmokeIds = { good: good?.id, bad: bad?.status === "added" ? bad.id : null,
          badStatus: bad?.status, badError: bad?.error?.message,
          svg: drawing?.status === "added" ? drawing.id : null,
          svgStatus: drawing?.status ?? JSON.stringify(add.error),
          pdf: outcomes.find((o) => o.index === 7)?.id,
          words: [3, 4, 5].map((i) => {
            const o = outcomes.find((x) => x.index === i);
            return o?.status === "added" ? o.id : `not added: ${o?.status ?? JSON.stringify(add.error)}`;
          }) };
        const query = await rpc("items.query", {});
        out.queried = (query.result?.rows ?? []).some((row) => row[0] === good?.id);
        const invalid = await rpc("items.get", { ids: [] });
        out.invalid = invalid.status === "error" ? invalid.error.code : "ok";
        // Get Picture, through to the core's own fetcher: an address on this Mac is refused before
        // anything is asked of anybody, so this sends nothing.
        const local = await rpc("items.add",
          { inputs: [{ kind: "url", url: "https://localhost/smoke" }] });
        const ids = [local.result?.outcomes?.[0]?.id];
        const visit = await rpc("items.fetchPicture", { id: ids[0] });
        out.visit = visit.status === "ok"
          ? `${visit.result.picture} ${visit.result.error?.details?.reason}` : JSON.stringify(visit.error);
        await rpc("items.trash", { ids });
        await rpc("items.deleteForever", { ids });
        out.changesEvent = await Promise.race(
          [changes, new Promise((r) => setTimeout(() => r(false), ceiling))]);
        if (!out.changesEvent) out.timedOut.push("changes event");
        off();

        try {
          out.traversalStatus = (await fetch("squurl-media://media/..%2F..%2Fetc/passwd")).status;
        } catch (e) {
          out.traversalStatus = String(e);
        }

        // Subscribed now (no replay), but native sends it only after the media checks, so no
        // clock starts here; `awaitSmokeEvent` sets the ceiling once the event has been sent.
        window.__squurlSmokeEvent = new Promise((resolve) => {
          const stop = bridge.subscribe("shell.smoke", (payload) => { stop(); resolve(payload); });
        });
        return JSON.stringify(out);
        """#

    /// The five host commands, the two preference commands and the appearance through the bridge, as the page
    /// sends them.
    /// The parts of the interface its first frame does not draw (Settings, the palette, the menus,
    /// the pages of Collections and Boards, the focused view and its player) are fetched in the
    /// background just after that frame: on this cold launch each must draw within two frames of its
    /// first ask, as the menu bar, a key or a button asks.
    private static let partChecks = #"""
        const out = { timedOut: [] };
        \#(cardShows)
        const until = async (done, name) => {
          for (const end = Date.now() + ceiling; !done() && Date.now() < end;) {
            await new Promise((r) => setTimeout(r, 50));
          }
          if (!done()) out.timedOut.push(name);
          return done();
        };
        const bridge = window.squurlBridge;
        const emit = (event, payload) =>
          bridge._deliver(JSON.stringify([[event, JSON.stringify(payload ?? null)]]));
        const key = (k, meta, at) => (at || document.activeElement || document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key: k, code: k, metaKey: !!meta, bubbles: true, cancelable: true }));
        // Two frames, or half a second where frames are held back (a window off screen).
        const twoFrames = () => Promise.race([
          new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          new Promise((r) => setTimeout(r, 500))]);
        // Behind the task the ask queued to draw what it changed: on a slow Mac two quick frames
        // can pass before that task's turn comes, and they say nothing of what it draws.
        const taken = () => new Promise((r) => {
          const queue = new MessageChannel();
          queue.port1.onmessage = r;
          queue.port2.postMessage(null);
        });
        // What stands in the window where something was asked for and did not come.
        const instead = () => {
          const all = (selector) => [...document.querySelectorAll(selector)];
          const words = (el) => (el?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
          const area = document.querySelector(".sq-shell-grid-area");
          const page = all(".sq-shell-toolbar [aria-current]").map(words).join(", ") || "none";
          const over = all("[role='menu'], [data-sq-modal], [aria-modal='true']")
            .filter((el) => !el.closest("[inert], [hidden]"))
            .map((el) => el.getAttribute("role") + " " + (el.getAttribute("aria-label") ?? ""));
          return `page ${page}, ${area?.querySelector(".sq-shell-loading") ? "Loading" : "not Loading"}, `
            + `over it ${over.join(", ") || "nothing"}, reading "${words(area)}"`;
        };
        const atOnce = async (name, ask, shown) => {
          if (shown()) return "already on show before the ask";
          const from = performance.now();
          ask();
          await taken();
          await twoFrames();
          const ms = Math.round(performance.now() - from);
          if (shown()) return "at once";
          if (await until(shown, name)) return `not within two frames (${ms} ms; drawn later)`;
          const stood = instead();
          // Whether the ask was lost, or what it opens cannot be drawn: it stays a failure.
          ask();
          for (const end = Date.now() + 5000; !shown() && Date.now() < end;) {
            await new Promise((r) => setTimeout(r, 50));
          }
          const again = shown() ? "drawn when asked again" : `asked again, not either: ${instead()}`;
          return `not within two frames (${ms} ms; never drawn). Instead: ${stood}; ${again}`;
        };
        await until(() => !document.querySelector("[data-settling]"), "the shell settled");

        out.settings = await atOnce("Settings", () => emit("shell.settings", null),
          () => document.querySelector(".sq-settings"));
        key("Escape");
        await until(() => !document.querySelector(".sq-settings"), "Settings closed");

        // The palette's layer stays in the page once it has arrived; open, it is marked.
        const palette = () => document.querySelector(".sq-palette-layer[data-open]");
        out.palette = await atOnce("Palette", () => key("k", true), palette);
        // Escape at the layer: a window off screen never focuses its field.
        key("Escape", false, palette());
        await until(() => !palette(), "the palette closed");

        // The View button's, as a key or VoiceOver presses it; Escape at the menu, as above.
        const menu = () => document.querySelector("[role='menu'][data-open]");
        out.menu = await atOnce("popups",
          () => document.querySelector(".sq-shell-toolbar [aria-label='View']")?.click(), menu);
        key("Escape", false, menu());
        await until(() => !document.querySelector("[role='menu']"), "the menu closed");

        // Each page with something on it or its own words for nothing; "Loading" is neither.
        const page = (mode) => emit("shell.menuCommand", { command: `mode.${mode}` });
        out.collections = await atOnce("small", () => page("collections"),
          () => document.querySelector(".sq-collections, .sq-collections-none"));
        out.boards = await atOnce("part", () => page("boards"),
          () => document.querySelector(".sq-boards, .sq-boards-none"));
        page("library");
        await until(() => document.querySelector(".sq-shell-grid"), "the library again");

        const reel = window.__squurlSmokeIds?.words?.[2];
        if (!reel || reel.startsWith("not added")) out.video = `no video: ${reel}`;
        else {
          emit("shell.showItem", { id: reel });
          // A person opens a card they see. The grid came back a moment ago: a row is selected as
          // soon as it is laid out, but shows nothing before its record is read, and what is opened
          // before that has to be asked for first.
          const card = () => document.querySelector(".sq-grid [aria-selected='true']");
          await until(() => card() && shows(card()), "the video's card shown");
          out.video = await atOnce("FocusStage",
            () => emit("shell.menuCommand", { command: "item.openFocused" }),
            () => document.querySelector(".sq-focus-stage") && document.querySelector("video"));
          key("Escape");
          await until(() => !document.querySelector(".sq-focus-stage"), "the focused view closed");
          emit("shell.menuCommand", { command: "selection.none" });
        }
        return JSON.stringify(out);
        """#

    private static let hostChecks = #"""
        const bridge = window.squurlBridge;
        const ask = async (command, params) => {
          try {
            return JSON.parse(await bridge.request(command, JSON.stringify(params)));
          } catch (e) {
            return { error: e?.code ?? String(e) };
          }
        };
        const out = {};
        out.open = JSON.stringify(await ask("shell.openExternal", { url: "https://example.com/smoke" }));
        out.openRefused = (await ask("shell.openExternal", { url: "file:///etc/hosts" })).error ?? "opened";
        out.copy = JSON.stringify(await ask("shell.copyText", { text: copied }));
        out.reveal = JSON.stringify(
          await ask("shell.reveal", { itemId: window.__squurlSmokeIds?.good ?? "none" }));
        out.revealRefused = (await ask("shell.reveal", { itemId: "../../etc/hosts" })).error ?? "shown";
        out.revealLibrary = JSON.stringify(await ask("shell.revealLibrary", { path: "/etc" }));
        out.revealApp = JSON.stringify(await ask("shell.revealApp", {}));
        out.libraryCopies = JSON.stringify(await ask("shell.libraryCopies", {}));
        out.libraryMended = JSON.stringify(await ask("shell.libraryMended", {}));
        out.libraryFailure = JSON.stringify(await ask("shell.libraryFailure", {}));
        const licenses = await ask("shell.licenses", {});
        out.licenses = licenses.error ?? String(licenses.packages?.length ?? "none");
        // Two changes sent at once, as quick choices are: the later one is the one kept.
        const [, kept] = await Promise.all([
          ask("shell.setPreference", { key: "smoke.check", value: "first" }),
          ask("shell.setPreference", { key: "smoke.check", value: copied }),
        ]);
        out.preferenceSet = JSON.stringify(kept);
        out.preference = (await ask("shell.loadPreferences", {})).values?.["smoke.check"] ?? "missing";
        // The window's appearance: the page's color scheme follows the app's, light then dark,
        // and the choice goes back to the system before the run goes on.
        const dark = window.matchMedia("(prefers-color-scheme: dark)");
        const follows = async (appearance, want) => {
          const answer = JSON.stringify(await ask("shell.setAppearance", { appearance }));
          const bound = Date.now() + 5000;
          while (dark.matches !== want && Date.now() < bound) {
            await new Promise((r) => setTimeout(r, 20));
          }
          return `${answer} ${dark.matches === want ? "followed" : "stayed"}`;
        };
        out.appearanceLight = await follows("light", false);
        out.appearanceDark = await follows("dark", true);
        out.appearanceRefused = (await ask("shell.setAppearance", { appearance: "Dark" })).error ?? "set";
        out.appearanceSystem = JSON.stringify(await ask("shell.setAppearance", { appearance: "system" }));
        return JSON.stringify(out);
        """#

    /// Runs right after `emit("shell.smoke")`: the event is due from this moment, and arrives on
    /// the next display frame. The ceiling is a failure bound only; it resolves on the event.
    private static let awaitSmokeEvent = #"""
        let timer;
        const ceilingHit = new Promise((r) => { timer = setTimeout(() => r("{}"), ceiling); });
        try {
          return await Promise.race([window.__squurlSmokeEvent ?? Promise.resolve("{}"), ceilingHit]);
        } finally {
          clearTimeout(timer);
        }
        """#

    /// Whether a card of the grid shows what it is: its picture, or its words. Both come from the
    /// save's record.
    private static let cardShows = #"""
        const shows = (card) => {
          const img = card.querySelector("img[data-loaded]");
          if (img && img.complete && img.naturalWidth > 0) return true;
          const words = card.querySelector(".sq-grid-words");
          return !!words && words.innerText.trim() !== "" && words.offsetHeight > 0
            && Number(getComputedStyle(words).opacity) > 0;
        };
        """#

    private static let mediaChecks = #"""
        const out = {};
        const ids = window.__squurlSmokeIds ?? {};
        const media = (id, variant) => `squurl-media://media/${encodeURIComponent(id)}/${variant}`;
        if (ids.good) {
          const thumb = await fetch(media(ids.good, "thumb256"));
          out.thumbStatus = thumb.status;
          out.thumbType = thumb.headers.get("Content-Type");
          const img = new Image();
          img.src = media(ids.good, "thumb256");
          try { await img.decode(); out.thumbWidth = img.naturalWidth; } catch (e) { out.thumbWidth = String(e); }

          const range = await fetch(media(ids.good, "original"), { headers: { Range: "bytes=0-7" } });
          out.rangeStatus = range.status;
          out.rangeHeader = range.headers.get("Content-Range");
          out.rangeType = range.headers.get("Content-Type");
          out.originalCSP = range.headers.get("Content-Security-Policy");
          out.originalNosniff = range.headers.get("X-Content-Type-Options");

          // The interface's own grid: the new card was shown before its thumbnail existed, and
          // media.ready made it ask again (a versioned address) with no reload. Polled, not
          // timed: it passes as soon as the image is in; `ceiling` only bounds a failure.
          const wanted = `${encodeURIComponent(ids.good)}/thumb768?v=`;
          const findCard = () => [...document.querySelectorAll(".sq-grid-card img")].find((img) =>
            (img.getAttribute("src") ?? "").includes(wanted) && img.complete && img.naturalWidth > 0);
          let card = findCard();
          for (const end = Date.now() + ceiling; !card && Date.now() < end; card = findCard()) {
            await new Promise((r) => setTimeout(r, 100));
          }
          out.cardThumb = card
            ? "loaded"
            : [...document.querySelectorAll(".sq-grid-card img")]
                .map((img) => `${img.getAttribute("src")} ${img.naturalWidth}`).join(", ")
              || "no card images";
        }
        if (!ids.bad) {
          // The core refused it: nothing of it is served.
          out.impostor = ids.badStatus === "error" ? "refused" : "missing";
          out.impostorDetail = `${ids.badStatus} ${ids.badError ?? ""}`;
        } else {
          const original = await fetch(media(ids.bad, "original"));
          const type = original.headers.get("Content-Type") ?? "";
          const csp = original.headers.get("Content-Security-Policy") ?? "";
          const nosniff = original.headers.get("X-Content-Type-Options");
          const thumb = await fetch(media(ids.bad, "thumb256"));
          const img = new Image();
          img.src = media(ids.bad, "original");
          let decoded = false;
          try { await img.decode(); decoded = true; } catch {}
          const inert = !/html|xml|script/i.test(type) && csp.startsWith("sandbox")
            && nosniff === "nosniff" && !decoded && window.__pwned === undefined;
          out.impostor = inert ? "inert" : "served";
          out.impostorDetail = `${original.status} ${type}, thumb ${thumb.status}, decoded ${decoded}`;
        }
        if (!ids.svg) {
          out.svg = `not added: ${ids.svgStatus}`;
        } else {
          // Its preview shows, and what is on screen of it is drawn on the way; the file is refused.
          const wide = async (variant) => {
            const img = new Image();
            img.src = media(ids.svg, variant);
            try { await img.decode(); return img.naturalWidth; } catch { return 0; }
          };
          const end = Date.now() + ceiling;
          let thumb = 0;
          while (!(thumb = await wide("thumb256")) && Date.now() < end)
            await new Promise((r) => setTimeout(r, 100));
          const [part, whole] = [await wide("page.1.z16000.8.8.300.200"), await wide("original")];
          const refused = (await fetch(media(ids.svg, "original"))).status;
          out.svg = thumb === 256 && part === 300 && whole === 0 && refused === 404
            && window.__pwned === undefined
            ? "drawn"
            : `thumbnail ${thumb}, part ${part}, original ${refused} and ${whole} wide, pwned ${window.__pwned}`;
        }
        // Every card in the grid shows a loaded picture or visible words: a note, a link and a
        // file with no picture are never a blank tile (lane KC1). Polled until it holds (the
        // file's picture must fail first); `ceiling` only bounds a failure.
        \#(cardShows)
        const cardFor = (id) => {
          const ctl = window.__squurlShell?.grid?.controller;
          const idx = ctl?.rows.indexOf(id) ?? -1;
          return idx < 0 ? null : document.querySelector(`.sq-grid [data-idx='${idx}']`);
        };
        // The impostor, when kept, is an image whose picture can never be made: an image keeps
        // its ground and never shows words (KC1 decision 3), so it is the one card left out.
        const cardsShown = () => {
          const impostor = ids.bad ? cardFor(ids.bad) : null;
          return [...document.querySelectorAll(".sq-grid-card")].filter((c) => c !== impostor);
        };
        const said = () => {
          const cards = cardsShown();
          const words = (ids.words ?? []).map(cardFor);
          return cards.length > 0 && cards.every(shows)
            && words.every((c) => c && c.hasAttribute("data-words"));
        };
        for (const end = Date.now() + ceiling; !said() && Date.now() < end;) {
          await new Promise((r) => setTimeout(r, 100));
        }
        out.cardsSay = said()
          ? `all ${cardsShown().length}${ids.bad ? " (and the impostor's ground)" : ""}`
          : `${(ids.words ?? []).join(" ")}; blank: ${cardsShown()
              .filter((c) => !shows(c))
              .map((c) => c.getAttribute("aria-label")).join(" | ") || "none"}; words: ${
              (ids.words ?? []).map((id) => (cardFor(id) ? cardFor(id).hasAttribute("data-words") : "no card")).join(" ")}`;
        const [from, to] = window.__squurlSmokeEvalReport ?? [0, 0];
        out.csp = (window.__squurlCSPViolations || []).filter((_, i) => i < from || i >= to);
        return JSON.stringify(out);
        """#
}

/// The smoke run's host effects: addresses and files are only recorded, and copies go to a
/// private pasteboard with a unique name, released when the run ends.
@MainActor
final class SmokeHostEffects: HostEffects {
    let board = NSPasteboard(name: NSPasteboard.Name("com.squurl.smoke.\(UUID().uuidString)"))
    private(set) var opened: [URL] = []
    private(set) var revealed: [URL] = []

    func open(_ url: URL) -> Bool {
        opened.append(url)
        return true
    }

    func copy(_ text: String) -> Bool {
        board.clearContents()
        return board.setString(text, forType: .string)
    }

    func copy(files: [URL]) -> Bool { PictureCopy.write(files, to: board) }

    func reveal(_ file: URL) { revealed.append(file) }
}
