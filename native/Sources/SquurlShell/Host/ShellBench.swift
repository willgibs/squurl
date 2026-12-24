import Darwin
import Foundation
import SquurlIPC
import WebKit

/// The app's half of `just bench` (native/App/scripts/bench.sh), run by a copy launched with
/// `--bench` on a temporary support folder and the library the bench made. It prints its
/// figures as `bench<TAB>…` lines (SquurlBench's `BenchReport.Line`) and judges nothing.
/// Only `--bench-window` (`just bench window`, run by hand) shows the window; without it no
/// frame is drawn, and the frame probes say so.
@MainActor public enum ShellBench {
    public struct Options: Sendable {
        /// Only the launch figures (the 10k library); otherwise the searches, the scroll (with
        /// frames) and the memory too.
        public var launchOnly = false
        /// Time drawn frames: the first one and a 5 s scroll.
        public var frames = false
        /// A folder of pictures to add through the socket, timing ingest and analysis.
        public var ingest: URL?
        /// Large boards, and nothing else (`ShellBoardsBench`).
        var boards: ShellBoardsBench.Options?
        public init() {}
        public var watchdogSeconds: Int {
            boards == nil ? ShellBench.watchdogSeconds : ShellBench.boardsWatchdogSeconds
        }

        /// `--bench-boards <board,board…>`, with `--bench-rounds <n>`, `--bench-pictures` or
        /// `--bench-memory <folder>`.
        public mutating func readBoards(_ arguments: [String]) {
            func value(_ name: String) -> String? {
                arguments.firstIndex(of: name).flatMap {
                    $0 + 1 < arguments.count ? arguments[$0 + 1] : nil
                }
            }
            guard let names = value("--bench-boards") else { return }
            boards = ShellBoardsBench.Options(
                boards: names.split(separator: ",").map(String.init),
                rounds: value("--bench-rounds").flatMap(Int.init) ?? 3,
                pictures: arguments.contains("--bench-pictures"),
                memory: value("--bench-memory").map {
                    URL(fileURLWithPath: $0, isDirectory: true)
                })
        }
    }

    /// Printed after the figures when the app has idled 60 seconds: bench.sh reads the memory of
    /// the app and its WebKit processes now, from outside, then quits the app.
    public static let memoryNow = "bench: idle 60 s, measure the memory now"

    /// The bench copy's whole run, longer than every wait below at its limit.
    nonisolated public static let watchdogSeconds = 900
    /// Large boards take longer: every kind at every size, three rounds of each.
    nonisolated public static let boardsWatchdogSeconds = 3600

    public static func run(host: ShellHost, service: AppService?, options: Options) async
        -> [String]
    {
        if let boards = options.boards {
            await ShellBoardsBench.run(host: host, options: boards)
            return []
        }
        var out: [String] = []
        func line(_ kind: String, _ key: String, _ value: String, _ note: String = "") {
            out.append(
                ["bench", kind, key, value, String(format: "%.2f", load()), note]
                    .joined(separator: "\t"))
        }
        guard await host.waitForLoad() else {
            line("figure", "launchLaidOut", "", "the interface did not load")
            return out
        }
        let shown = options.frames && host.window?.isVisible == true
        line("fact", "refreshHz", "\(NSScreen.main?.maximumFramesPerSecond ?? 0)")
        let laidOut = (try? await page(host, gridLaidOut))?["at"] as? Double
        line(
            "figure", "launchLaidOut", laidOut.map { seconds($0 / 1000 - processStart()) } ?? "",
            laidOut == nil ? "the grid was not laid out in 120 s" : shown ? "" : "window not shown")
        if options.frames {
            let first = (try? await page(host, firstFrame))?["at"] as? Double
            line(
                "figure", "launchFirstFrame",
                first.map { seconds($0 / 1000 - processStart()) } ?? "",
                first == nil ? "no frames were drawn" : "")
        }
        if options.launchOnly { return out }
        guard let service else {
            line("figure", "searchP95", "", "not serving the socket")
            return out
        }
        if let folder = options.ingest {
            let (value, note) = await ingest(folder, service)
            line("figure", "ingest", value, note)
            return out
        }
        if options.frames {
            let frames = (try? await page(host, scroll))?["deltas"] as? [Double] ?? []
            line(
                "samples", "scroll",
                frames.map { String(format: "%.2f", $0) }.joined(separator: ","),
                frames.isEmpty ? "no frames were drawn" : "\(frames.count) frames")
        }
        let (times, note) = await searches(service)
        line(
            "samples", "searchP95", times.map { String(format: "%.3f", $0) }.joined(separator: ","),
            note)
        let (library, picks, colorNote) = await colors(service)
        line(
            "samples", "libraryColors", library.map { String(format: "%.3f", $0) } ?? "",
            library == nil ? colorNote : "")
        line(
            "samples", "colorQueryP95",
            picks.map { String(format: "%.3f", $0) }.joined(separator: ","),
            colorNote)
        // The memory is read from outside, by bench.sh, once these 60 idle seconds have passed
        // (`ShellBench.memoryNow`): the app keeps running until the bench quits it.
        try? await Task.sleep(for: .seconds(60))
        out.append(memoryNow)
        return out
    }

    // MARK: The page

    static func page(_ host: ShellHost, _ body: String) async throws -> [String: Any] {
        try await ShellSmoke.evaluate(in: host, body, ["ceiling": 120_000])
    }

    /// The first grid card with a size; the time as milliseconds since 1970.
    static let gridLaidOut = #"""
        const end = Date.now() + ceiling;
        const laidOut = () => [...document.querySelectorAll(".sq-grid-card")]
          .some((c) => c.getBoundingClientRect().height > 0);
        while (!laidOut() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
        return JSON.stringify(laidOut() ? { at: performance.timeOrigin + performance.now() } : {});
        """#

    /// The frame after the next one: the grid has been painted once. Nothing when no frame
    /// comes within 5 s (a window that is not on a screen draws none).
    static let firstFrame = #"""
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const none = new Promise((r) => setTimeout(() => r(null), 5000));
        const at = await Promise.race([frame().then(frame).then(
          () => performance.timeOrigin + performance.now()), none]);
        return JSON.stringify(at ? { at } : {});
        """#

    /// Scrolls the grid at 2,000 points a second for 5 s from a script, timing every frame.
    static let scroll = #"""
        let el = document.querySelector(".sq-grid");
        while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement;
        el ??= document.scrollingElement;
        const deltas = [];
        await new Promise((done) => {
          let first = null, last = null;
          // No frame in 2 s: none drawn at all, or frames that stopped (then the wait is one).
          let quiet = setTimeout(done, 2000);
          const step = (t) => {
            clearTimeout(quiet);
            if (first === null) first = t; else deltas.push(t - last);
            last = t;
            el.scrollTop = 2000 * (t - first) / 1000;
            if (t - first >= 5000) return done();
            quiet = setTimeout(() => { deltas.push(performance.now() - last); done(); }, 2000);
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        return JSON.stringify({ deltas });
        """#

    // MARK: The socket

    /// A command-line client made as Settings makes one, connected with its credential.
    static func connect(_ service: AppService, scopes: [String]) async -> SocketClient? {
        let create: [String: Any] = [
            "v": 1, "id": "bench-client", "command": "clients.create",
            "params": [
                "kind": "cli", "label": "bench", "name": "Bench", "scopes": scopes,
                "setup": "manual",
            ],
        ]
        guard let body = try? JSONSerialization.data(withJSONObject: create) else { return nil }
        _ = await service.handleAppRequest(body)
        let file = service.paths.supportFolder.appending(path: "credentials/bench.token")
        guard let token = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        let hello = SocketHello(
            kind: .cli, label: "bench", name: "Bench",
            token: token.trimmingCharacters(in: .whitespacesAndNewlines))
        return try? await SocketClient.connect(location: service.paths.socket, hello: hello)
    }

    /// The 200 fixed searches.
    static let queries: [String] = {
        let words = [
            "poster", "landing", "pricing", "dashboard", "type", "gradient", "editorial", "pack",
            "nav", "hero", "settings", "gallery", "pattern", "palette", "logo", "serif", "mono",
            "motion", "menu", "zine",
        ]
        return (0..<200).map { i in
            i < 100 ? words[i % 20] : "\(words[i % 20]) \(words[(i * 7 + 3) % 20].prefix(3))"
        }
    }()

    /// Each search's round trip through the socket, ms. Paced under the command line's rate
    /// limit (a burst of 120, then 10 a second), so no request waits for the bucket.
    static func searches(_ service: AppService) async -> ([Double], String) {
        guard let client = await connect(service, scopes: ["read"]) else {
            return ([], "the bench client could not connect")
        }
        defer { client.close() }
        var times: [Double] = []
        var failed = 0
        for (i, text) in queries.enumerated() {
            if i >= 100 { try? await Task.sleep(for: .milliseconds(105)) }
            let request: [String: Any] = [
                "v": 1, "id": "bench-\(i)", "command": "items.query",
                // As the app's own searches ask.
                "params": ["filter": ["text": text], "sort": "best_match"],
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: request) else { continue }
            let start = ContinuousClock.now
            let reply = try? await client.request(data)
            let elapsed = (ContinuousClock.now - start) / .milliseconds(1)
            let ok =
                reply.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?[
                    "status"] as? String == "ok"
            if ok { times.append(elapsed) } else { failed += 1 }
        }
        return (failed == 0 ? times : [], failed == 0 ? "" : "\(failed) searches failed")
    }

    /// The spike's twelve named picks (docs/spikes/color-nearness.md); the library's four
    /// most common colors make them sixteen, as the spike's four most common entries did.
    static let namedPicks = [
        0xE5352B, 0xF28C28, 0xF2C94C, 0x3FA34D, 0x2A9D8F, 0x2F6FDE, 0x7B4BC4, 0xE86FA7, 0x8B5E3C,
        0x111111, 0xF5F5F5, 0x808080,
    ]

    /// `library.colors`' round trip, then each of the sixteen picks' color query (`filter.color`,
    /// nearest first), ms, through the socket. Paced at 10 a second: the searches before them
    /// have used the rate limit's burst.
    static func colors(_ service: AppService) async -> (Double?, [Double], String) {
        guard let client = await connect(service, scopes: ["read"]) else {
            return (nil, [], "the bench client could not connect")
        }
        defer { client.close() }
        func timed(_ id: String, _ command: String, _ params: [String: Any]) async -> (
            Double, [String: Any]?
        ) {
            try? await Task.sleep(for: .milliseconds(105))
            let request: [String: Any] = ["v": 1, "id": id, "command": command, "params": params]
            guard let data = try? JSONSerialization.data(withJSONObject: request) else {
                return (0, nil)
            }
            let start = ContinuousClock.now
            let reply = try? await client.request(data)
            let elapsed = (ContinuousClock.now - start) / .milliseconds(1)
            let json = reply.flatMap {
                try? JSONSerialization.jsonObject(with: $0) as? [String: Any]
            }
            return (elapsed, json?["status"] as? String == "ok" ? json : nil)
        }
        let (library, answer) = await timed("bench-colors", "library.colors", [:])
        guard let answer else { return (nil, [], "library.colors failed") }
        let common = ((answer["result"] as? [String: Any])?["colors"] as? [[String: Any]] ?? [])
            .prefix(4).compactMap { $0["color"] as? Int }
        var times: [Double] = []
        for (i, pick) in (namedPicks + common).enumerated() {
            let (elapsed, reply) = await timed(
                "bench-color-\(i)", "items.query", ["filter": ["color": pick]])
            guard reply != nil else { return (library, [], "a color query failed") }
            times.append(elapsed)
        }
        return (library, times, "\(times.count) picks")
    }

    /// Adds every picture in `folder` through the socket, 20 a request, then waits until the
    /// library holds them all and nothing waits for analysis. Seconds from the first add.
    static func ingest(_ folder: URL, _ service: AppService) async -> (String, String) {
        guard let client = await connect(service, scopes: ["read", "add"]) else {
            return ("", "the bench client could not connect")
        }
        defer { client.close() }
        let files = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [])
            .filter { $0.hasSuffix(".jpg") }.map { folder.appending(path: $0).path }
        let start = ContinuousClock.now
        for (i, chunk) in stride(from: 0, to: files.count, by: 20).enumerated() {
            let inputs = files[chunk..<min(chunk + 20, files.count)].map {
                ["kind": "file", "path": $0]
            }
            let body: [String: Any] = [
                "v": 1, "id": "bench-add-\(i)", "command": "items.add",
                "params": ["inputs": inputs],
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: body) else { continue }
            _ = try? await client.request(data)
        }
        var settled = 0
        while settled < 3, ContinuousClock.now - start < .seconds(watchdogSeconds - 60) {
            try? await Task.sleep(for: .seconds(1))
            let body = Data(#"{"v":1,"id":"bench-info","command":"library.info","params":{}}"#.utf8)
            let info = (try? await client.request(body)).flatMap {
                (try? JSONSerialization.jsonObject(with: $0) as? [String: Any])?["result"]
                    as? [String: Any]
            }
            let done =
                info?["itemCount"] as? Int == files.count
                && info?["analysisPendingCount"] as? Int == 0
            settled = done ? settled + 1 : 0
        }
        let seconds = (ContinuousClock.now - start) / .seconds(1) - 2
        return settled == 3
            ? (String(format: "%.1f", seconds), "\(files.count) pictures, ingest and analysis")
            : ("", "ingest or analysis did not finish")
    }

    // MARK: The process

    static func load() -> Double {
        var loads = [0.0, 0, 0]
        return getloadavg(&loads, 3) > 0 ? loads[0] : 0
    }

    static func seconds(_ value: Double) -> String { String(format: "%.3f", value) }

    /// When this process started, in seconds since 1970.
    static func processStart() -> Double {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return 0 }
        let start = info.kp_proc.p_un.__p_starttime
        return Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000
    }
}
