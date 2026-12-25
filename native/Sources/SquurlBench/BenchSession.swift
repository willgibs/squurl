import Foundation
import GRDB
import SQLite3
import SquurlCore
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// A library opened as the app opens it, with the core at work over it, asked as the interface and an
/// agent ask it: a request envelope in, a response envelope out.
final class BenchSession: Sendable {
    let store: LibraryStore
    let core: Core
    let app: Session
    let meter: StatementMeter

    private init(store: LibraryStore, core: Core, app: Session, meter: StatementMeter) {
        (self.store, self.core, self.app, self.meter) = (store, core, app, meter)
    }

    static func open(_ library: URL, dailyCopy: Bool = false, looksAfter: Bool = false) async throws
        -> BenchSession
    {
        let meter = StatementMeter()
        var options = LibraryStore.OpenOptions(dailySnapshot: dailyCopy, looksAfter: looksAfter)
        options.prepare = { meter.watch($0) }
        let store = try LibraryStore.open(at: library, options: options)
        let core = Core(
            store: store, analysis: AnalysisConfiguration(analyzer: BenchReader()),
            log: { FileHandle.standardError.write(Data("core: \($0)\n".utf8)) })
        try await core.start()
        let app = try await core.openSession(
            id: store.appClientID, name: "Bench", kind: .app,
            scopes: [.read, .add, .organize, .canvas, .settings, .destroy])
        return BenchSession(store: store, core: core, app: app, meter: meter)
    }

    func close() async {
        app.close()
        await core.stop()
        try? await store.close()
    }

    func app(_ command: String, _ params: [String: Any]) async throws -> [String: Any] {
        try await Self.ask(app, command, params)
    }

    /// Another client of the library, as an agent is one.
    func agent() async throws -> (_ command: String, _ params: [String: Any]) async throws ->
        [String: Any]
    {
        let session = try await core.openSession(
            id: ClientID.generate(), name: "Bench Agent", kind: .agent,
            scopes: [.read, .add, .organize, .canvas])
        return { try await Self.ask(session, $0, $1) }
    }

    static func ask(_ session: Session, _ command: String, _ params: [String: Any]) async throws
        -> [String: Any]
    {
        try result(command, await session.handle(try envelope(command, params)))
    }

    static func envelope(_ command: String, _ params: [String: Any]) throws -> Data {
        try JSONSerialization.data(
            withJSONObject: ["v": 1, "id": "b", "command": command, "params": params])
    }

    static func result(_ command: String, _ reply: Data) throws -> [String: Any] {
        let json = try JSONSerialization.jsonObject(with: reply) as? [String: Any]
        guard let result = json?["result"] as? [String: Any] else {
            throw BenchYears.Failed(
                "\(command): \(String(decoding: reply.prefix(500), as: UTF8.self))")
        }
        return result
    }
}

/// Reads no picture: it answers at once, with words and a vector like those of the library's others.
private struct BenchReader: PictureAnalyzing {
    private static let count = Mutex(100_000)
    var method: String { "bench" }

    func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        let index = Self.count.withLock { count in
            count += 1
            return count
        }
        var words = Words(seed: UInt64(index))
        return .done(BenchYears.reading(index, &words))
    }
}

/// What SQLite does on a library's connections: for each statement how often it ran, how long, and how
/// many steps its machine took, which a busy Mac does not change; and how long the one connection that
/// writes was held.
final class StatementMeter: Sendable {
    struct Work: Sendable {
        var sql: String
        var runs = 0
        var steps = 0
        var milliseconds = 0.0
        var writes = false
    }

    struct Taken: Sendable {
        /// The one that took longest first.
        var statements: [Work] = []
        /// The longest one transaction kept the writer, in milliseconds, and all of them together.
        var longestHold = 0.0
        var held = 0.0
        var transactions = 0
    }

    private struct State {
        var works: [String: Work] = [:]
        var began: ContinuousClock.Instant?
        var taken = Taken()
    }

    private let state = Mutex(State())

    /// What was done since the last take.
    func take() -> Taken {
        state.withLock { state in
            defer { state = State(began: state.began) }
            var taken = state.taken
            taken.statements = state.works.values.sorted { $0.milliseconds > $1.milliseconds }
            return taken
        }
    }

    /// The meter must outlive the connection.
    func watch(_ db: Database) {
        sqlite3_trace_v2(
            db.sqliteConnection, UInt32(SQLITE_TRACE_PROFILE),
            { _, meter, statement, nanoseconds in
                guard let meter, let statement = statement.map(OpaquePointer.init),
                    let sql = sqlite3_sql(statement).map({ String(cString: $0) })
                else { return 0 }
                let steps = Int(sqlite3_stmt_status(statement, SQLITE_STMTSTATUS_VM_STEP, 1))
                let took = nanoseconds.map { $0.assumingMemoryBound(to: Int64.self).pointee } ?? 0
                let writes = sqlite3_db_readonly(sqlite3_db_handle(statement), "main") == 0
                Unmanaged<StatementMeter>.fromOpaque(meter).takeUnretainedValue()
                    .note(sql, steps, Double(took) / 1_000_000, writes: writes)
                return 0
            }, Unmanaged.passUnretained(self).toOpaque())
    }

    private func note(_ sql: String, _ steps: Int, _ milliseconds: Double, writes: Bool) {
        state.withLock { state in
            var work = state.works[sql] ?? Work(sql: sql, writes: writes)
            work.runs += 1
            work.steps += steps
            work.milliseconds += milliseconds
            state.works[sql] = work
            guard writes else { return }
            if sql.hasPrefix("BEGIN") {
                state.began = .now
            } else if sql.hasPrefix("COMMIT") || sql.hasPrefix("ROLLBACK"), let began = state.began
            {
                let held = (ContinuousClock.now - began) / .milliseconds(1)
                state.began = nil
                state.taken.held += held
                state.taken.transactions += 1
                state.taken.longestHold = max(state.taken.longestHold, held)
            }
        }
    }
}
