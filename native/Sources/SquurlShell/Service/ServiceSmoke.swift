import AppKit
import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool

/// The smoke check's service half, run by the app itself on its temporary support folder and
/// library: a socket client pairs (approved through the service as the page would), adds a file,
/// and an Inbox entry written as the native host writes one is imported. The `squurl` helper has
/// no `status` or `add` yet, so the socket is driven here with `SocketClient`, the link's own
/// transport.
@MainActor public enum ServiceSmoke {
    /// The pairing waits (two clients), the two host-style handshakes, the import wait and the
    /// agent's read, each at its limit.
    nonisolated public static let worstCaseSeconds =
        4 * pairSeconds + importSeconds + 2 * unseenSeconds + 4 * readSeconds + 40
    nonisolated static let pairSeconds = 30
    nonisolated static let importSeconds = 60
    nonisolated static let unseenSeconds = 30

    public typealias Check = (name: String, ok: Bool, detail: String)

    /// Runs a script in the page and returns its JSON result.
    public typealias Page = @MainActor (String, [String: Any]) async throws -> [String: Any]

    public static func run(_ app: AppService, page: Page, setStep: (String) -> Void) async
        -> [Check]
    {
        var checks: [Check] = []
        func check(_ name: String, _ ok: Bool, _ detail: String) {
            checks.append((name, ok, detail))
        }
        let support = app.paths.supportFolder
        func exists(_ relative: String) -> Bool {
            FileManager.default.fileExists(
                atPath: support.appending(path: relative).path(percentEncoded: false))
        }

        // The helpers are where the setup text and the manifests point. Not run here: a Release
        // `squurl` or host reads only the real support folder.
        let helpers = [app.paths.helper, app.paths.nativeHost].map {
            $0.path(percentEncoded: false)
        }
        check(
            "bundled helpers present",
            helpers.allSatisfy { FileManager.default.isExecutableFile(atPath: $0) },
            "squurl, SquurlNativeHost")

        // The development extension is on in the smoke run: its client, token, list, manifest.
        check("extension token written", exists("credentials/extension.token"), "credentials/")
        let listed = BrowserExtension.readList(app.paths.originsFile)
        check(
            "development origin listed",
            listed == [BrowserExtension.origin(BrowserExtension.developmentID)]
                && app.browser.origins() == listed, listed.sorted().joined(separator: ", "))
        let manifestURL = app.paths.browserRoot.appending(
            path: "Google/Chrome/NativeMessagingHosts/\(BrowserSwitch.manifestName)")
        let manifest =
            (try? Data(contentsOf: manifestURL)).flatMap {
                try? JSONSerialization.jsonObject(with: $0) as? [String: Any]
            } ?? [:]
        check(
            "Chrome manifest written",
            manifest["path"] as? String == app.paths.nativeHost.path(percentEncoded: false)
                && manifest["allowed_origins"] as? [String] == listed.sorted(),
            manifest.isEmpty ? "missing" : "path and origins match")

        // Pairing: the client waits inside the handshake while the page, told by the
        // `client.pairingRequested` event, approves through the bridge as the panel does.
        setStep("pairing a socket client")
        do { _ = try await page(armPairing, ["label": "smoke-cli"]) } catch {
            check("pairing armed in the page", false, "\(error)")
        }
        let hello = SocketHello(kind: .cli, label: "smoke-cli", name: "Smoke")
        let pair = Data(
            #"{"control":"pair","kind":"cli","label":"smoke-cli","name":"Smoke","scopes":["read","add"]}"#
                .utf8)
        let location = app.paths.socket
        let connecting = Task { () async -> Result<SocketClient, SocketClientError> in
            do throws(SocketClientError) {
                return .success(
                    try await SocketClient.connect(
                        location: location, hello: hello, timeout: .seconds(10), pair: pair,
                        pairingTimeout: .seconds(pairSeconds)))
            } catch { return .failure(error) }
        }
        let answered: [String: Any]
        do {
            answered = try await page(answerPairing, ["ceiling": pairSeconds * 1000])
        } catch {
            answered = ["error": "\(error)"]
        }
        let requestId = answered["requestId"] as? String
        check("pairing request reaches the page", requestId != nil, requestId ?? "\(answered)")
        check(
            "pairing approved through the bridge", answered["answer"] as? String == "ok",
            answered["answer"] as? String ?? "not answered")
        let seen = answered["seen"] as? [String] ?? []
        check(
            "pairing events in order",
            seen == ["client.pairingRequested", "client.pairingResolved:approved"],
            seen.joined(separator: ", "))
        let client: SocketClient
        switch await connecting.value {
        case .success(let connected):
            client = connected
            check(
                "socket answers hello", connected.welcome.client.label == "smoke-cli",
                "welcome as \(connected.welcome.client.kind.rawValue)")
        case .failure(let error):
            check("socket answers hello", false, "\(error)")
            return checks
        }
        defer { client.close() }
        check("credential written", exists("credentials/smoke-cli.token"), "credentials/")

        // An add through the socket shows up in the library. Drawings of their own, since the
        // page's checks already added the shared fixtures (a second add is a duplicate).
        setStep("adding through the socket")
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "sqf\(UUID().uuidString.prefix(8))", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: folder) }
        let drawing = folder.appending(path: "Socket drawing.svg")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try drawingData("socket").write(to: drawing)
        } catch {
            check("fixtures written", false, "\(error)")
            return checks
        }
        let added = await call(
            client, "items.add",
            ["inputs": [["kind": "file", "path": drawing.path(percentEncoded: false)]]])
        let outcome = (added?["outcomes"] as? [[String: Any]])?.first
        let got = await call(client, "items.get", ["ids": [outcome?["id"] as? String ?? ""]])
        check(
            "add through the socket", outcome?["status"] as? String == "added" && got != nil,
            "\(outcome?["status"] ?? "no outcome"), items.get \(got == nil ? "failed" : "ok")")

        // A container the system has no type for is a video by its extension, as `squurl add`
        // sends it: a few bytes nothing can play, so no size is invented.
        let reel = folder.appending(path: "Socket reel.mkv")
        try? Data([0x1A, 0x45, 0xDF, 0xA3, 1, 2, 3, 4]).write(to: reel)
        let reelAdded = await call(
            client, "items.add",
            ["inputs": [["kind": "file", "path": reel.path(percentEncoded: false)]]])
        let reelID = (reelAdded?["outcomes"] as? [[String: Any]])?.first?["id"] as? String ?? ""
        let reelItem =
            (await call(client, "items.get", ["ids": [reelID]])?["items"] as? [[String: Any]])?
            .first
        check(
            "an mkv is a video by its extension",
            reelItem?["kind"] as? String == "video"
                && reelItem?["mime"] as? String == "video/x-matroska",
            "kind \(reelItem?["kind"] ?? "none"), mime \(reelItem?["mime"] ?? "none")")

        // The extension's link, made as SquurlNativeHost makes it (kind, label, token, origin):
        // the Release host reads only the real support folder, so the smoke run cannot start it.
        setStep("relaying as the native host")
        checks += await relayAsHost(app, drawing: drawingData("host"))

        // An entry spooled the way the native host spools one is imported.
        setStep("waiting for the Inbox import")
        let before = await call(client, "items.query", [:])?["total"] as? Int ?? -1
        do {
            let draft = try SpoolDraft(
                request: "items.add",
                params: .object([
                    "inputs": .array([
                        .object([
                            "kind": .string("data"), "mime": .string("image/svg+xml"),
                            "base64": .string(drawingData("inbox").base64EncodedString()),
                        ])
                    ])
                ]), sourceApp: "Squurl smoke")
            _ = try app.importer?.spool.write(draft)
        } catch {
            check("Inbox entry spooled", false, "\(error)")
            return checks
        }
        var after = before
        let importDeadline = ContinuousClock.now + .seconds(importSeconds)
        while after <= before, ContinuousClock.now < importDeadline {
            try? await Task.sleep(for: .milliseconds(200))
            after = await call(client, "items.query", [:])?["total"] as? Int ?? after
        }
        let failed = await app.appCall("inbox.failed", [:])?["entries"] as? [Any]
        check(
            "Inbox entry imported", after == before + 1 && failed?.isEmpty == true,
            "items \(before) -> \(after), failed \(failed.map { "\($0.count)" } ?? "?")")

        // A file put into a watched folder of this temporary support folder is added.
        setStep("waiting for the watched folder")
        let watched = app.paths.supportFolder.appending(
            path: "watched", directoryHint: .isDirectory)
        let unwatched = await call(client, "items.query", [:])?["total"] as? Int ?? -1
        var grown = unwatched
        do {
            try FileManager.default.createDirectory(at: watched, withIntermediateDirectories: true)
            let folder = await app.appCall(
                "inbox.addFolder", ["path": watched.path(percentEncoded: false)])
            guard folder != nil else { throw CocoaError(.fileWriteUnknown) }
            try drawingData("watched").write(to: watched.appending(path: "drawing.svg"))
            let deadline = ContinuousClock.now + .seconds(importSeconds)
            while grown <= unwatched, ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(250))
                grown = await call(client, "items.query", [:])?["total"] as? Int ?? grown
            }
        } catch {
            grown = unwatched
        }
        check(
            "watched folder adds a file", grown == unwatched + 1,
            "items \(unwatched) -> \(grown)")

        setStep("changing while the window cannot be seen")
        checks += await whileUnseen(client, page: page)

        // What Settings shows, asked through the page's bridge as the page asks.
        let facts = (try? await page(settingsFacts, [:])) ?? [:]
        let info = facts["app"] as? [String: Any] ?? [:]
        let bundle = Bundle.main.bundleURL
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        check(
            "app.info: the version, the running bundle's build and place",
            info["version"] as? String == AppVersion.current && build != nil
                && info["build"] as? String == build
                && info["transientPlace"] as? String == AppPlace.transient(bundle)?.rawValue,
            "\(facts["app"] ?? "?")")
        let shown = (facts["storage"] as? [String: Any])?["displayPath"] as? String
        let home = FileManager.default.homeDirectoryForCurrentUser.path(percentEncoded: false)
        check(
            "library.storage: the library's path, never the raw home folder",
            shown.map { !$0.isEmpty && !$0.contains(home) } == true, "\(facts["storage"] ?? "?")")

        setStep("an agent's read on the Activity page")
        checks += await agentRead(app, page: page)
        return checks
    }

    /// The bridge's bound while the window is out, low enough that a few real changes pass it.
    static let unseenLimit = 20
    /// Adds made at once while the window is out: each sends at least a `changes` and an
    /// `agent.activity` event, so together they pass `unseenLimit` when no frame comes.
    static let unseenAdds = 12

    /// Nothing is lost while the window cannot be seen: with the window ordered out (no frame
    /// comes) the paired client adds more than the bridge's bound, each answered; ordered in
    /// again, the page is told first, once, and its Inbox count is the core's, with no reload.
    static func whileUnseen(_ client: SocketClient, page: Page) async -> [Check] {
        let name =
            "seen again: core.reconnected first, once; the Inbox count is the core's, no reload"
        guard let host = ShellSmoke.host, let window = host.window else {
            return [(name, false, "no window")]
        }
        let began = ContinuousClock.now
        do { _ = try await page(armUnseen, [:]) } catch { return [(name, false, "\(error)")] }
        let bridge = host.bridge
        let navigations = host.navigationCount
        bridge.eventLimit = unseenLimit
        defer { bridge.eventLimit = BridgeEventQueue.maxPending }
        let place = StackPlace(of: window)
        window.orderOut(nil)
        var made = 0
        var answered = 0
        func add() async {
            let input: [String: Any] = [
                "kind": "data", "mime": "image/svg+xml",
                "base64": drawingData("unseen \(made)").base64EncodedString(),
            ]
            made += 1
            let added = await call(client, "items.add", ["inputs": [input]])
            let status = (added?["outcomes"] as? [[String: Any]])?.first?["status"] as? String
            if status == "added" { answered += 1 }
        }
        for _ in 0..<unseenAdds { await add() }
        // Frames can still come for a moment after the window is ordered out (on a loaded Mac
        // the bridge sometimes had not given way after the 12 adds, 8 December), so one more add
        // every 100 ms, within the cli client's rate, until it gives way or the wait ends.
        let deadline = ContinuousClock.now + .seconds(unseenSeconds)
        while !bridge.hasMissedEvents, ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(100))
            if !bridge.hasMissedEvents { await add() }
        }
        let inbox =
            await call(client, "items.query", ["filter": ["scope": "unsorted"], "limit": 1])?[
                "total"] as? Int ?? -1
        let gaveWay = bridge.hasMissedEvents
        // What a last frame still delivered before the bridge gave way came in its turn; the page
        // must be told of the gap before anything that comes after it.
        _ = try? await page(markGap, [:])
        let shown = ContinuousClock.now
        let putBack = place.restore(window)
        let seen =
            (try? await page(awaitUnseen, ["inbox": inbox, "ceiling": unseenSeconds * 1000]))
            ?? [:]
        let took = (ContinuousClock.now - shown) / .milliseconds(1)
        return [
            (
                "changes while the window cannot be seen are each answered",
                answered == made && inbox >= made,
                "\(answered) of \(made) adds answered, core Inbox \(inbox)"
            ),
            (
                name,
                gaveWay && seen["first"] as? String == "reconnected"
                    && seen["reconnects"] as? Int == 1 && seen["count"] as? Int == inbox
                    && host.navigationCount == navigations,
                "gave way \(gaveWay), first \(seen["first"] ?? "none"),"
                    + " notices \(seen["reconnects"] ?? "?"), page Inbox \(seen["count"] ?? "?")"
                    + " of \(inbox), navigations \(navigations) -> \(host.navigationCount)"
            ),
            (
                "seen again: the window is back at its place among the other windows",
                putBack.ok, putBack.detail
            ),
            (
                "seen again: caught up in (info)", true,
                "\(Int(took)) ms; the check took \((ContinuousClock.now - began).components.seconds) s"
            ),
        ]
    }

    /// Where the window sat among the windows on screen, front to back, so that it goes back
    /// there rather than in front of windows the person put over it: what `just smoke` showed
    /// before this check, and no more.
    @MainActor struct StackPlace {
        /// Numbers of the windows in front of it, nearest first, and of those behind it.
        let above: [Int]
        let below: [Int]

        init(of window: NSWindow) {
            let order = Self.order()
            let index = order.firstIndex(of: window.windowNumber)
            above = index.map { Array(order[..<$0].reversed()) } ?? []
            below = index.map { Array(order[($0 + 1)...]) } ?? []
        }

        /// The numbers of every app's windows on screen, front to back; numbers only.
        static func order() -> [Int] {
            NSWindow.windowNumbers(options: .allApplications)?.map(\.intValue) ?? []
        }

        /// Orders `window` back in, without focus: under the nearest window that was in front of
        /// it and is still on screen, else over the nearest that was behind it, else in front
        /// (no other window was on screen). Says whether it landed there.
        func restore(_ window: NSWindow) -> (ok: Bool, detail: String) {
            let now = Set(Self.order())
            let mode: String
            let ok: () -> Bool
            if let over = above.first(where: now.contains) {
                window.order(.below, relativeTo: over)
                mode = "under the window that was in front of it"
                ok = { self.neighbor(of: window, offset: -1) == over }
            } else if let under = below.first(where: now.contains) {
                window.order(.above, relativeTo: under)
                mode = "over the window that was behind it"
                ok = { self.neighbor(of: window, offset: 1) == under }
            } else {
                window.orderFrontRegardless()
                mode = "in front, as it was, with no other window on screen"
                ok = { Self.order().first == window.windowNumber }
            }
            let landed = ok()
            return (
                landed,
                "\(mode): \(landed ? "there" : "not there"),"
                    + " \(above.count) in front and \(below.count) behind before"
            )
        }

        private func neighbor(of window: NSWindow, offset: Int) -> Int? {
            let order = Self.order()
            guard let index = order.firstIndex(of: window.windowNumber),
                order.indices.contains(index + offset)
            else { return nil }
            return order[index + offset]
        }
    }

    static let armUnseen = #"""
        const p = window.__squurlUnseen = { order: [] };
        window.squurlBridge.subscribe("core.reconnected", () => { p.order.push("reconnected"); });
        window.squurlBridge.subscribe("core.event", () => { p.order.push("event"); });
        return "{}";
        """#

    /// Everything the page has heard so far came before the gap.
    static let markGap = #"""
        window.__squurlUnseen.gap = window.__squurlUnseen.order.length;
        return "{}";
        """#

    static let awaitUnseen = #"""
        const p = window.__squurlUnseen;
        const since = () => p.order.slice(p.gap);
        const count = () => Number(document.querySelector(".sq-rail-count")?.textContent ?? NaN);
        const end = Date.now() + ceiling;
        while ((since().length === 0 || count() !== inbox) && Date.now() < end) {
          await new Promise((r) => setTimeout(r, 20));
        }
        return JSON.stringify({ first: since()[0] ?? null, count: count(),
          reconnects: p.order.filter((o) => o === "reconnected").length });
        """#

    /// `app.info` and `library.storage` through `core.request`; each result, or its error.
    static let settingsFacts = #"""
        const ask = async (command) => {
          const reply = JSON.parse(await window.squurlBridge.request("core.request",
            JSON.stringify({ v: 1, id: `smoke-${command}`, command, params: {} })));
          return reply.result ?? reply.error;
        };
        return JSON.stringify({ app: await ask("app.info"), storage: await ask("library.storage") });
        """#

    /// A small drawing whose bytes differ by `tag`, so each add is new to the library.
    static func drawingData(_ tag: String) -> Data {
        Data(
            """
            <svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><!-- \(tag) \(UUID()) -->\
            <rect width="40" height="30" fill="#36a"/></svg>
            """.utf8)
    }

    /// Connects as the native host does with the extension's token and the development origin,
    /// adds `drawing`, and checks an origin not on the list is refused.
    static func relayAsHost(_ app: AppService, drawing: Data) async -> [Check] {
        let tokenFile = app.paths.supportFolder.appending(path: "credentials/extension.token")
        let token = (try? String(contentsOf: tokenFile, encoding: .utf8))?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        func hello(_ origin: String) -> SocketHello {
            SocketHello(
                kind: .extension, label: BrowserExtension.label, name: "Browser extension",
                token: token, origin: origin)
        }
        func connect(_ origin: String) async -> Result<SocketClient, SocketClientError> {
            do throws(SocketClientError) {
                return .success(
                    try await SocketClient.connect(
                        location: app.paths.socket, hello: hello(origin), timeout: .seconds(10)))
            } catch { return .failure(error) }
        }
        var checks: [Check] = []
        switch await connect(BrowserExtension.origin(BrowserExtension.developmentID)) {
        case .success(let client):
            defer { client.close() }
            let added = await call(
                client, "items.add",
                [
                    "inputs": [
                        [
                            "kind": "data", "mime": "image/svg+xml",
                            "base64": drawing.base64EncodedString(),
                        ]
                    ]
                ])
            let status = (added?["outcomes"] as? [[String: Any]])?.first?["status"] as? String
            checks.append(("extension relays an add", status == "added", status ?? "no outcome"))
        case .failure(let error):
            checks.append(("extension relays an add", false, "\(error)"))
        }
        let stranger = BrowserExtension.origin(String(repeating: "a", count: 32))
        switch await connect(stranger) {
        case .success(let client):
            client.close()
            checks.append(("unlisted origin refused", false, "accepted"))
        case .failure(let error):
            checks.append(("unlisted origin refused", true, "\(error)"))
        }
        return checks
    }

    /// Subscribes before the request exists (events are not replayed).
    static let armPairing = #"""
        const seen = [];
        window.__squurlPairingSeen = seen;
        window.__squurlPairing = new Promise((resolve) => {
          window.squurlBridge.subscribe("core.event", (p) => {
            const e = JSON.parse(p);
            if (e.event === "client.pairingRequested" && e.request?.label === label) {
              seen.push(e.event);
              resolve(e.request.requestId);
            } else if (e.event === "client.pairingResolved") {
              seen.push(`${e.event}:${e.outcome}`);
            }
          });
        });
        return "{}";
        """#

    /// Waits for the request event, approves it as the pairing panel does, then waits for the
    /// resolution event. `ceiling` only turns a missing event into a failure.
    static let answerPairing = #"""
        const bridge = window.squurlBridge;
        const seen = window.__squurlPairingSeen ?? [];
        const end = Date.now() + ceiling;
        const timeout = new Promise((r) => setTimeout(() => r(null), ceiling));
        const requestId = await Promise.race([window.__squurlPairing, timeout]);
        if (!requestId) return JSON.stringify({ seen });
        const reply = JSON.parse(await bridge.request("core.request", JSON.stringify({
          v: 1, id: "smoke-pair", command: "clients.answerPairing",
          params: { requestId, allow: true } })));
        while (seen.length < 2 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
        return JSON.stringify({ requestId, answer: reply.status, seen });
        """#

    /// One request over the socket; the result object, or nil on any error.
    static func call(_ client: SocketClient, _ command: String, _ params: [String: Any]) async
        -> [String: Any]?
    {
        let body: [String: Any] = [
            "v": 1, "id": "smoke-\(UUID().uuidString.prefix(8))", "command": command,
            "params": params,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: body),
            let reply = try? await client.request(data),
            let object = (try? JSONSerialization.jsonObject(with: reply)) as? [String: Any],
            object["status"] as? String == "ok"
        else { return nil }
        return object["result"] as? [String: Any]
    }
}
