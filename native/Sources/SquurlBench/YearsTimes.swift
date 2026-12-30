import Darwin
import Foundation
import GRDB
import SquurlCore
import SquurlModels
import SquurlStore

/// How long the core takes with a library as `BenchYears` makes it, command by command as the
/// interface and an agent ask, with what SQLite did for each: a clock says how it feels on this Mac
/// at this moment, the steps say why, and stay the same on a busy one.
///
/// `squurl-bench years-times <library> <lines> [<part of a name>...]` writes one JSON line for each,
/// and changes the library: give it a copy.
public final class BenchYearsTimes {
    /// One figure, as it is written down.
    struct Line: Codable {
        struct Statement: Codable {
            var sql: String
            var runs: Int
            var steps: Int
            var milliseconds: Double
        }
        var name: String
        /// Milliseconds, each time it was done, in order.
        var times: [Double]
        /// Of the last answer.
        var bytes: Int
        /// The longest that one write kept every other waiting, over all the times.
        var longestHold: Double
        /// What SQLite did the last time, the longest first.
        var statements: [Statement]
        var steps: Int
        /// The load average of the last minute.
        var load: Double
        var note: String?
    }

    private let library: URL
    private let lines: FileHandle
    private let only: [String]
    private let scratch: URL

    public init(library: URL, lines: URL, only: [String], scratch: URL) throws {
        self.library = library
        self.only = only
        self.scratch = scratch
        FileManager.default.createFile(atPath: lines.path, contents: nil)
        self.lines = try FileHandle(forWritingTo: lines)
    }

    // MARK: Taking a figure

    private var bench: BenchSession!

    private func wants(_ name: String) -> Bool {
        only.isEmpty || only.contains { name.localizedCaseInsensitiveContains($0) }
    }

    private static func load() -> Double {
        var loads = [Double](repeating: 0, count: 3)
        return getloadavg(&loads, 3) > 0 ? loads[0] : 0
    }

    private func write(_ line: Line) throws {
        try lines.write(contentsOf: try JSONEncoder().encode(line) + Data("\n".utf8))
        let sorted = line.times.sorted()
        let name = line.name.padding(toLength: 52, withPad: " ", startingAt: 0)
        print(
            name,
            String(
                format: "%9.1f ms %9.1f ms  %8.0f kB  hold %7.1f  steps %11d  load %.1f",
                sorted[sorted.count / 2], sorted[sorted.count - 1], Double(line.bytes) / 1000,
                line.longestHold, line.steps, line.load), line.note ?? "")
    }

    /// Does `body` a few times, each with what `before` made ready and none of that counted.
    private func time<Given>(
        _ name: String, times: Int = 3, note: String? = nil,
        before: (Int) async throws -> Given, _ body: (Given) async throws -> Int
    ) async throws {
        guard wants(name) else { return }
        var took: [Double] = []
        var (bytes, hold) = (0, 0.0)
        var taken = StatementMeter.Taken()
        for index in 0..<times {
            let given = try await before(index)
            // Whatever the one before set going behind it is not part of this one.
            _ = await bench.core.waitUntilIngestIdle(timeout: .seconds(600))
            _ = bench.meter.take()
            let started = ContinuousClock.now
            bytes = try await body(given)
            took.append((ContinuousClock.now - started) / .milliseconds(1))
            taken = bench.meter.take()
            hold = max(hold, taken.longestHold)
        }
        try write(line(name, took, bytes, hold, taken, note))
    }

    private func line(
        _ name: String, _ took: [Double], _ bytes: Int, _ hold: Double,
        _ taken: StatementMeter.Taken, _ note: String?
    ) -> Line {
        Line(
            name: name, times: took, bytes: bytes, longestHold: hold,
            statements: taken.statements.prefix(8).map {
                Line.Statement(
                    sql: $0.sql, runs: $0.runs, steps: $0.steps, milliseconds: $0.milliseconds)
            }, steps: taken.statements.reduce(0) { $0 + $1.steps }, load: Self.load(), note: note)
    }

    private func command(
        _ name: String, _ command: String, _ params: [String: Any], times: Int = 5,
        by session: Session? = nil
    ) async throws {
        let session = session ?? bench.app
        try await time(name, times: times) { _ in
            try BenchSession.envelope(command, params)
        } _: { request in
            let reply = await session.handle(request)
            guard !reply.starts(with: Data(#"{"error""#.utf8)) else {
                throw BenchYears.Failed(
                    "\(name): \(String(decoding: reply.prefix(300), as: UTF8.self))")
            }
            return reply.count
        }
    }

    // MARK: All of them

    public func run() async throws {
        // A line at a time, also into a file: a run takes a while.
        setvbuf(stdout, nil, _IOLBF, 0)
        try await opening()
        try await openingFirst()
        bench = try await BenchSession.open(library)
        // What a start sets going (the look at every original, for one) is a figure of its own.
        try await Task.sleep(for: .seconds(20))
        let events = Task { [bench] in
            var count = 0
            for await _ in bench!.app.events { count += 1 }
            return count
        }
        do {
            try await reads()
            try await changes()
            try await copies()
            try await idle()
            try await moving()
        } catch {
            await bench.close()
            throw error
        }
        await bench.close()
        print("events the app heard: \(await events.value)")
        print("memory at the end: \(Self.footprint()) MB, at most \(Self.footprint(peak: true)) MB")
    }

    static func footprint(peak: Bool = false) -> Int {
        var info = rusage_info_v4()
        withUnsafeMutablePointer(to: &info) {
            _ = $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(getpid(), RUSAGE_INFO_V4, $0)
            }
        }
        return Int(peak ? info.ri_lifetime_max_phys_footprint : info.ri_phys_footprint) / 1_048_576
    }

    /// From a closed library to the first answers a window needs.
    private func opening() async throws {
        for (name, checked) in [("open", true), ("open, with the day's check", false)] {
            guard wants(name) else { continue }
            var (opens, firsts): ([Double], [Double]) = ([], [])
            var taken = StatementMeter.Taken()
            for _ in 0..<3 {
                if !checked {
                    // What a crash leaves, and every first start of a day.
                    try? FileManager.default.removeItem(
                        at: library.appending(path: "squurl.closed"))
                }
                let started = ContinuousClock.now
                let opened = try await BenchSession.open(library)
                opens.append((ContinuousClock.now - started) / .milliseconds(1))
                _ = try await opened.app("library.info", [:])
                _ = try await opened.app("items.query", [:])
                firsts.append((ContinuousClock.now - started) / .milliseconds(1))
                taken = opened.meter.take()
                await opened.close()
            }
            try write(line(name, opens, 0, taken.longestHold, taken, nil))
            try write(line("\(name), to the first page", firsts, 0, 0, taken, nil))
        }
    }

    /// The first opening of an ordinary day, as the app opens it: the look through the library comes
    /// afterwards. Then how long that look takes, and how long a close waits that comes in its middle.
    private func openingFirst() async throws {
        let name = "open first, look then"
        guard wants(name) else { return }
        var times: [String: [Double]] = [:]
        func one(_ what: String, _ body: () async throws -> Void) async throws {
            let started = ContinuousClock.now
            try await body()
            times[what, default: []].append((ContinuousClock.now - started) / .milliseconds(1))
        }
        for isCutShort in [false, true, false, true, false, true] {
            // As if the last look were long ago.
            let database = try DatabaseQueue(
                path: library.appending(path: "squurl.db").path(percentEncoded: false),
                configuration: .searchWords)
            try await database.write { db in
                try db.execute(
                    sql: "DELETE FROM settings WHERE key = 'integrity.checked_at'")
            }
            try database.close()
            var opened: BenchSession!
            try await one(isCutShort ? "opened, to be cut short" : "to the first page") {
                opened = try await BenchSession.open(library, looksAfter: true)
                _ = try await opened.app("library.info", [:])
                _ = try await opened.app("items.query", [:])
            }
            if isCutShort {
                try await Task.sleep(for: .milliseconds(500))
                try await one("a close in the middle of the look") { await opened.close() }
            } else {
                try await one("until it is looked through") {
                    let outcome = await opened.core.lookedThrough()
                    guard outcome == .passed else { throw BenchYears.Failed("\(outcome)") }
                }
                await opened.close()
            }
        }
        for (what, all) in times.sorted(by: { $0.key < $1.key }) {
            try write(line("\(name): \(what)", all, 0, 0, StatementMeter.Taken(), nil))
        }
    }

    /// A screenful of ids from the first page.
    private func ids(_ count: Int, _ filter: [String: Any] = [:]) async throws -> [String] {
        let page = try await bench.app(
            "items.query", ["filter": filter, "limit": min(5000, count)])
        var ids = (page["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
        var cursor = page["cursor"] as? String
        while ids.count < count, let next = cursor {
            let more = try await bench.app(
                "items.query", ["cursor": next, "limit": min(5000, count - ids.count)])
            ids += (more["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
            cursor = more["cursor"] as? String
        }
        return ids
    }

    /// Every page of a list, as the grid reads it: 2,000 rows at a time, one page after another.
    private func pages(_ name: String, _ params: [String: Any], times: Int = 3) async throws {
        try await time(name, times: times) { _ in
        } _: { _ in
            var (bytes, cursor): (Int, String?) = (0, nil)
            repeat {
                let request = try BenchSession.envelope(
                    "items.query",
                    cursor.map { ["cursor": $0, "limit": 2000] }
                        ?? params.merging(["limit": 2000]) { _, new in new })
                let reply = await self.bench.app.handle(request)
                bytes += reply.count
                cursor = try BenchSession.result("items.query", reply)["cursor"] as? String
            } while cursor != nil
            return bytes
        }
    }

    // MARK: Looking

    private func reads() async throws {
        try await command("counts (library.info)", "library.info", [:])
        try await command("collections with counts", "collections.list", [:])
        try await command("tags with counts", "tags.list", [:])
        try await command(
            "the Inbox's count", "items.query", ["filter": ["scope": "unsorted"], "limit": 1])
        try await command("first page", "items.query", [:])
        try await pages("every page", [:])
        try await command("oldest first", "items.query", ["sort": "oldest"])
        try await command("most viewed first", "items.query", ["sort": "most_viewed"])
        try await command("Inbox, first page", "items.query", ["filter": ["scope": "unsorted"]])
        try await pages("Inbox, every page", ["filter": ["scope": "unsorted"]])
        try await command("Trash, first page", "items.query", ["filter": ["scope": "trash"]])

        let screen = try await ids(60)
        try await command("records of a screenful", "items.get", ["ids": screen])
        try await command(
            "pictures of a screenful", "items.media", ["ids": screen, "variant": "thumbnail"])

        let collections =
            try await bench.app("collections.list", [:])["collections"] as? [[String: Any]] ?? []
        let largest = collections.max {
            ($0["itemCount"] as? Int ?? 0) < ($1["itemCount"] as? Int ?? 0)
        }
        let shelf = largest?["id"] as? String ?? ""
        try await command(
            "the largest collection, first page", "items.query",
            ["filter": ["collectionIds": [shelf]]])
        try await pages(
            "the largest collection, every page", ["filter": ["collectionIds": [shelf]]])
        let marks = collections.prefix(30).compactMap { $0["id"] as? String }
        try await time("pictures for 30 collections", times: 3) { _ in
        } _: { _ in
            var bytes = 0
            for id in marks {
                let request = try BenchSession.envelope(
                    "items.query",
                    [
                        "filter": ["collectionIds": [id], "kinds": ["image", "gif", "video"]],
                        "limit": 24,
                    ])
                bytes += await self.bench.app.handle(request).count
            }
            return bytes
        }
        let tags = try await bench.app("tags.list", [:])["tags"] as? [[String: Any]] ?? []
        let common = tags.max { ($0["itemCount"] as? Int ?? 0) < ($1["itemCount"] as? Int ?? 0) }
        try await command(
            "the commonest tag, first page", "items.query",
            ["filter": ["tagIds": [common?["id"] as? String ?? ""]]])

        try await searches(screen)

        try await command("the library's colors", "library.colors", [:])
        try await command("a page of Activity", "history.list", ["limit": 50])
        try await command(
            "Activity, changes only", "history.list", ["limit": 50, "changes": true])
        try await command("sizes on disk", "library.storage", [:], times: 3)
        try await command("the change feed, a page", "sync.changes", ["limit": 500])

        let agent = try await bench.core.openSession(
            id: ClientID.generate(), name: "Bench Agent", kind: .agent, scopes: [.read, .organize])
        try await command(
            "an agent's page of a search", "items.query",
            ["filter": ["text": "poster"], "limit": 50], by: agent)
        try await command(
            "an agent's records", "items.get", ["ids": Array(screen.prefix(50))], by: agent)
        try await command(
            "an agent's page of Activity", "history.list", ["limit": 50], by: agent)
        try await command("an agent's contact sheet", "items.sheet", ["limit": 50], by: agent)
        try await command(
            "an agent's sheet of a search", "items.sheet",
            ["filter": ["text": "poster"], "limit": 50], by: agent)
        agent.close()
    }

    private func searches(_ screen: [String]) async throws {
        func search(_ name: String, _ text: String, _ more: [String: Any] = [:]) async throws {
            try await command(
                name, "items.query",
                ["filter": ["text": text].merging(more) { $1 }, "sort": "best_match"])
        }
        try await command(
            "a common word, newest", "items.query", ["filter": ["text": "poster"]])
        try await search("a common word", "poster")
        try await search("a rare word", Words.all[1500])
        try await search("one letter", "p")
        try await search("two letters", "po")
        try await search("two common words", "poster landing")
        try await search("three words", "poster landing pri")
        try await search("a word beside a color", "poster", ["color": 0x2040A0])
        try await pages(
            "a common word, every page", ["filter": ["text": "poster"], "sort": "best_match"])
        // A color word, and a word nothing has.
        try await command(
            "closest: two words, one unknown", "items.query",
            ["filter": ["text": "poster zzyzx"], "sort": "best_match", "closest": true])
        try await command(
            "closest: a color and a word", "items.query",
            ["filter": ["text": "teal poster zzyzx"], "sort": "best_match", "closest": true])
        try await command(
            "closest: four words", "items.query",
            [
                "filter": ["text": "poster landing pricing zzyzx"], "sort": "best_match",
                "closest": true,
            ])
        try await command("a color", "items.query", ["filter": ["color": 0x2040A0]])
        try await pages("a color, every page", ["filter": ["color": 0x2040A0]])
        try await command("By Color, first page", "items.query", ["sort": "by_color"])
        try await pages("By Color, every page", ["sort": "by_color"])
        try await command("By Likeness, first page", "items.query", ["sort": "by_likeness"])
        try await pages("By Likeness, every page", ["sort": "by_likeness"])
        for id in screen {
            let near = try await bench.app("items.similar", ["id": id])
            guard (near["rows"] as? [Any])?.isEmpty == false else { continue }
            try await command("more like this", "items.similar", ["id": id])
            break
        }
    }

    // MARK: Changing

    private func batch(_ command: String, _ params: [String: Any]) async throws -> (
        reply: Data, activity: String
    ) {
        let reply = await bench.app.handle(try BenchSession.envelope(command, params))
        let result = try BenchSession.result(command, reply)
        let undone = (result["activityIds"] as? [String])?.last
        return (reply, result["activityId"] as? String ?? undone ?? "")
    }

    private func changes() async throws {
        let all = try await ids(20_000)
        let shelf = try await bench.app("collections.create", ["name": "Bench Shelf"])
        let id = (shelf["collection"] as? [String: Any])?["id"] as? String ?? ""
        try await time("a new title", times: 5) {
            $0
        } _: { index in
            try await self.batch(
                "items.update",
                ["id": all[index], "title": "A title \(UInt64.random(in: 0...(.max)))"]
            ).reply.count
        }
        for count in [1, 500, 5000] {
            let some = Array(all.prefix(count))
            let kinds: [(String, String, [String: Any])] = [
                ("file", "collections.addItems", ["id": id, "itemIds": some]),
                ("tag", "tags.add", ["name": "bench-tag", "itemIds": some]),
                ("trash", "items.trash", ["ids": some]),
            ]
            for (word, command, params) in kinds where wants("\(word) \(count)") {
                var last = ""
                try await time("\(word) \(count)") { _ in
                    if !last.isEmpty {
                        _ = try await self.batch(
                            "history.undo", ["target": ["kind": "activity", "id": last]])
                    }
                } _: { _ in
                    let done = try await self.batch(command, params)
                    last = done.activity
                    return done.reply.count
                }
                try await time("undo of \(word) \(count)") { index in
                    if index > 0 { last = try await self.batch(command, params).activity }
                    return last
                } _: { activity in
                    try await self.batch(
                        "history.undo", ["target": ["kind": "activity", "id": activity]]
                    ).reply.count
                }
            }
        }
        // As the window trashes everything: 5,000 to a request, all in one batch, taken back whole.
        if wants("undo of trash 20,000") {
            try await time("undo of trash 20,000", times: 1) { _ in
                let batch = BatchID.generate().rawValue
                for start in stride(from: 0, to: all.count, by: 5000) {
                    let part = Array(all[start..<min(all.count, start + 5000)])
                    let request = try JSONSerialization.data(withJSONObject: [
                        "v": 1, "id": "b", "command": "items.trash", "params": ["ids": part],
                        "batchId": batch,
                    ])
                    _ = try BenchSession.result("items.trash", await self.bench.app.handle(request))
                }
                return batch
            } _: { batch in
                try await self.batch("history.undo", ["target": ["kind": "batch", "id": batch]])
                    .reply.count
            }
        }
        for (place, count) in [1, 500].enumerated() {
            try await time("delete forever \(count)", times: 3) { index in
                let start = 10_000 + place * 3000 + index * count
                let some = Array(all[start..<(start + count)])
                _ = try await self.batch("items.trash", ["ids": some])
                return some
            } _: { some in
                try await self.batch("items.deleteForever", ["ids": some]).reply.count
            }
        }
    }

    // MARK: The daily copy

    private func copies() async throws {
        guard wants("the daily copy") else { return }
        let store = bench.store
        var slowest = 0.0
        let looking = Task { [bench] in
            while !Task.isCancelled {
                let started = ContinuousClock.now
                _ = try? await bench!.app("items.query", ["limit": 200])
                slowest = max(slowest, (ContinuousClock.now - started) / .milliseconds(1))
                try? await Task.sleep(for: .milliseconds(20))
            }
            return slowest
        }
        try await time("the daily copy", times: 2) { _ in
        } _: { _ in
            try await withCheckedThrowingContinuation { done in
                DispatchQueue.global(qos: .utility).async {
                    done.resume(
                        with: Result {
                            let copy = try store.snapshot()
                            let size = try FileManager.default.attributesOfItem(
                                atPath: copy.url.path)[.size]
                            try FileManager.default.removeItem(at: copy.url)
                            return (size as? Int) ?? 0
                        })
                }
            }
        }
        looking.cancel()
        print(
            "  the slowest page of 200 meanwhile: \(String(format: "%.1f", await looking.value)) ms"
        )
    }

    // MARK: Nothing to do

    private func idle() async throws {
        guard wants("idle") else { return }
        _ = await bench.core.waitUntilIngestIdle(timeout: .seconds(600))
        try await Task.sleep(for: .seconds(5))
        _ = bench.meter.take()
        let before = Self.usage()
        try await Task.sleep(for: .seconds(120))
        let after = Self.usage()
        let taken = bench.meter.take()
        let runs = taken.statements.reduce(0) { $0 + $1.runs }
        try write(
            line(
                "idle for two minutes", [after.cpu - before.cpu], 0, taken.longestHold, taken,
                "\(runs) statements, \(after.wakeups - before.wakeups) wake-ups, \(Self.footprint()) MB"
            ))
    }

    private static func usage() -> (cpu: Double, wakeups: UInt64) {
        var info = rusage_info_v4()
        withUnsafeMutablePointer(to: &info) {
            _ = $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(getpid(), RUSAGE_INFO_V4, $0)
            }
        }
        var base = mach_timebase_info()
        mach_timebase_info(&base)
        let ticks = Double(info.ri_user_time + info.ri_system_time)
        return (
            ticks * Double(base.numer) / Double(base.denom) / 1_000_000,
            info.ri_interrupt_wkups + info.ri_pkg_idle_wkups
        )
    }

    // MARK: Ten thousand more, while it is used

    private func moving() async throws {
        guard wants("a move of 10,000") else { return }
        let folder = scratch.appending(path: "Ten Thousand")
        try Self.fill(folder, count: 10_000)
        defer { try? FileManager.default.removeItem(at: folder) }
        let looked = try await bench.app("moves.look", ["paths": [folder.path]])
        guard let id = (looked["move"] as? [String: Any])?["id"] as? String else {
            throw BenchYears.Failed("moves.look")
        }
        func state() async throws -> [String: Any] {
            let moves = try await bench.app("moves.list", [:])["moves"] as? [[String: Any]] ?? []
            return moves.first { $0["id"] as? String == id } ?? [:]
        }
        while try await state()["state"] as? String == "looking" {
            try await Task.sleep(for: .milliseconds(100))
        }
        let some = try await ids(2000)
        _ = bench.meter.take()
        let started = ContinuousClock.now
        _ = try await bench.app("moves.start", ["id": id])
        try await used("a move of 10,000", since: started, some) {
            try await state()["end"] == nil
        }
        let batch = try await state()["batchId"] as? String ?? ""
        _ = await bench.core.waitUntilIngestIdle(timeout: .seconds(3600))
        print("  every preview made after \((ContinuousClock.now - started) / .seconds(1)) s")

        _ = bench.meter.take()
        let back = ContinuousClock.now
        let undo = Task { [bench] in
            _ = try await bench!.app(
                "history.undo", ["target": ["kind": "batch", "id": batch]])
        }
        try await used("taking a move of 10,000 back", since: back, some) {
            try await state()["end"] as? String != "taken_back"
        }
        try await undo.value
    }

    /// Goes on using the library while `running`, and says how long each thing took meanwhile.
    private func used(
        _ name: String, since started: ContinuousClock.Instant, _ some: [String],
        while running: () async throws -> Bool
    ) async throws {
        var times: [String: [Double]] = [:]
        func one(_ what: String, _ command: String, _ params: [String: Any]) async throws {
            let from = ContinuousClock.now
            _ = try await bench.app(command, params)
            times[what, default: []].append((ContinuousClock.now - from) / .milliseconds(1))
        }
        var index = 0
        while try await running() {
            try await one("a page", "items.query", [:])
            try await one(
                "a search", "items.query", ["filter": ["text": "poster"], "sort": "best_match"])
            try await one("counts", "library.info", [:])
            try await one("collections", "collections.list", [:])
            try await one(
                "a new title", "items.update",
                ["id": some[index % some.count], "title": "Meanwhile \(index)"])
            index += 1
            try await Task.sleep(for: .milliseconds(100))
        }
        let took = (ContinuousClock.now - started) / .milliseconds(1)
        let taken = bench.meter.take()
        try write(line(name, [took], 0, taken.longestHold, taken, "\(Self.footprint()) MB"))
        for (what, all) in times.sorted(by: { $0.key < $1.key }) {
            try write(
                line(
                    "\(name): \(what) meanwhile", all, 0, 0, StatementMeter.Taken(),
                    "\(all.count) times"))
        }
    }

    /// Pictures of their own, clones of a few drawn ones with other bytes after their end.
    static func fill(_ folder: URL, count: Int) throws {
        let files = FileManager.default
        var drawn: [URL] = []
        for index in 0..<40 {
            let file = folder.appending(path: "Drawn/\(index).jpg")
            try files.createDirectory(
                at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            guard let data = BenchArt.jpeg(BenchArt.spec(20_000 + index)) else {
                throw BenchYears.Failed("picture \(index)")
            }
            try data.write(to: file)
            drawn.append(file)
        }
        for index in 0..<(count - drawn.count) {
            let shelf = folder.appending(path: "Folder \(index % 24)")
            try files.createDirectory(at: shelf, withIntermediateDirectories: true)
            let file = shelf.appending(path: "picture-\(index).jpg")
            guard clonefile(drawn[index % drawn.count].path, file.path, 0) == 0 else {
                throw BenchYears.Failed("cannot clone: errno \(errno)")
            }
            let handle = try FileHandle(forWritingTo: file)
            try handle.seekToEnd()
            try handle.write(contentsOf: Data("\n\(index)-\(UInt64.random(in: 0...(.max)))".utf8))
            try handle.close()
        }
    }
}
