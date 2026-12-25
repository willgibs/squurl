import Foundation
import GRDB
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A disk that forgets a letter. One place in a library's file is changed; then the library is opened as
/// after an end in the middle, and read and written through the core.
///
/// Whatever was hit, Squurl goes on. What the other rows say is as it was: a fault takes along the one row
/// it met, and what belongs to that, and the person is told of it. The faults are the same in every run;
/// `SQUURL_FAULTS_SEED` and `SQUURL_FAULTS_COUNT` ask for others, or for one again.
@Suite struct RandomFaultTests {
    /// The same numbers for the same seed, everywhere.
    struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    /// The newest, and three that a migration goes through first.
    static let fixtures = [
        "descriptions-2026-12", "searches-2026-12", "reads-2026-12", "pages-2026-12",
    ]
    static let folder = URL(filePath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "Fixtures/libraries")

    // MARK: What a person made

    /// The tables of what a person made, the columns that tell a row, and those that name another one
    /// it goes with.
    static let made: [(table: String, key: [String], belongsTo: [String])] = [
        ("items", ["id"], []), ("tags", ["id"], []), ("collections", ["id"], ["parent_id"]),
        ("collection_items", ["collection_id", "item_id"], ["collection_id", "item_id"]),
        ("item_tags", ["item_id", "tag_id"], ["item_id", "tag_id"]), ("boards", ["id"], []),
        ("board_nodes", ["id"], ["board_id", "parent_id", "item_id"]), ("searches", ["id"], []),
        ("item_details", ["id"], ["item_id"]), ("activity", ["id"], []),
        ("item_descriptions", ["item_id", "layer"], ["item_id"]),
    ]
    /// What Squurl keeps of its own in these rows, and makes again.
    static let ours = ["ingest_state", "rev", "placeholder"]

    struct Made: Sendable {
        struct Line: Sendable, Equatable {
            var says: String
            var belongsTo: [String]
        }
        /// By the table and what tells the row in it.
        var rows: [String: Line] = [:]

        init(_ db: Database) throws {
            for (table, key, belongsTo) in RandomFaultTests.made {
                let columns = try db.columns(in: table).map(\.name)
                    .filter { !RandomFaultTests.ours.contains($0) }
                let quoted = columns.map { "quote(\($0))" }.joined(separator: " || ' ' || ")
                for row in try Row.fetchAll(
                    db, sql: "SELECT *, \(quoted) AS says FROM \(table) NOT INDEXED")
                {
                    func text(_ column: String) -> String {
                        let value: DatabaseValue = row[column]
                        guard case .string(let text) = value.storage else { return "\(value)" }
                        return text
                    }
                    rows["\(table) \(key.map(text).joined(separator: " "))"] = Line(
                        says: row["says"], belongsTo: belongsTo.map(text))
                }
            }
        }

        /// The rows that are gone or say something else since `before`, without what went with them.
        func differs(from before: Made) -> [String] {
            let changed = before.rows.filter { rows[$0.key] != $0.value }
            // Of what others can belong to, the key is the table and the id.
            let gone = Set(
                changed.keys.filter { rows[$0] == nil }.map { $0.split(separator: " ") }
                    .filter { $0.count == 2 }.map { String($0[1]) })
            return changed.filter { !$0.value.belongsTo.contains(where: gone.contains) }
                .map(\.key).sorted()
        }
    }

    // MARK: One fault

    enum Outcome: Equatable {
        case opened(lost: Bool)
        /// With the words of the page that stands there then.
        case refused(StoreError)
    }

    struct Fault {
        let seed: Int
        let fixture: String
        let at: Int
        /// Of so many bytes in a row, what one is now.
        let bytes: [UInt8]

        /// Half of them somewhere in the file, half in a page that holds what a person made or an index of
        /// it, where something is written: these libraries are small, and their pages mostly empty. Nine of
        /// ten in one byte, and mostly in one bit of it.
        init(_ seed: Int, _ file: Data, _ fixture: String, _ pages: [Int], _ size: Int) {
            var dice = Dice(state: UInt64(truncatingIfNeeded: seed))
            self.seed = seed
            self.fixture = fixture
            var at = Int.random(in: 0..<file.count - 16, using: &dice)
            if Bool.random(using: &dice) {
                for _ in 0..<100 {
                    let page = pages.randomElement(using: &dice)! - 1
                    at = page * size + Int.random(in: 0..<size - 16, using: &dice)
                    if file[at] != 0 { break }
                }
            }
            self.at = at
            switch Int.random(in: 0..<10, using: &dice) {
            case 0..<6: bytes = [file[at] ^ (1 << UInt8.random(in: 0..<8, using: &dice))]
            case 6..<9: bytes = [UInt8.random(in: 0...255, using: &dice)]
            default: bytes = (0..<16).map { _ in UInt8.random(in: 0...255, using: &dice) }
            }
        }
    }

    /// Asks the core for all there is, and changes some of it. Whatever it answers is right.
    private func use(_ harness: Harness) async throws {
        let app = try await harness.session()
        var ids: [String] = []
        for scope in ["all", "trash"] {
            let answer = try await app.send("items.query", ["filter": ["scope": scope]])
            ids += (answer.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
        }
        try await app.send("items.query", ["filter": ["text": "a"]])
        for description in ["written", "wanted"] {
            try await app.send("items.query", ["filter": ["description": description]])
        }
        for command in [
            "collections.list", "tags.list", "boards.list", "searches.list", "sync.changes",
            "library.info", "library.colors",
        ] { try await app.send(command) }
        guard let id = ids.first else { return }
        for command in ["items.get", "items.imageText"] {
            try await app.send(command, ["ids": ids])
        }
        try await app.send("items.matches", ["ids": ids, "text": "a"])
        for command in ["items.pages", "items.similar"] { try await app.send(command, ["id": id]) }
        let boards = try await app.send("boards.list").result["boards"] as? [[String: Any]] ?? []
        for board in boards { try await app.send("boards.get", ["id": board["id"] ?? ""]) }
        try await app.send("items.update", ["id": id, "title": "Lamp"])
        try await app.send("items.trash", ["ids": [id]])
        let past = try await app.send("history.list").result["activities"] as? [[String: Any]] ?? []
        for one in past.prefix(4) {
            try await app.send(
                "history.undo", ["target": ["kind": "activity", "id": one["id"] ?? ""]])
        }
    }

    /// Opens a copy of a fixture, with `fault` in it.
    private func open(
        _ fixture: String, _ fault: Fault?, _ then: (Harness, Made) async throws -> Void
    ) async throws -> Outcome {
        let dir = try TempDir()
        let library = dir.url.appending(path: "Test.squurllibrary")
        try FileManager.default.copyItem(
            at: Self.folder.appending(path: "\(fixture)/Fixture.squurllibrary"), to: library)
        try? FileManager.default.removeItem(at: library.appending(path: "squurl.closed"))
        if let fault {
            let file = try FileHandle(forUpdating: library.appending(path: "squurl.db"))
            try file.seek(toOffset: UInt64(fault.at))
            try file.write(contentsOf: Data(fault.bytes))
            try file.close()
        }
        let harness: Harness
        do { harness = try Harness(reopening: dir) } catch let error as StoreError {
            return .refused(error)
        }
        let store = harness.core.store
        let lost = try await store.mended()?.lost ?? 0
        try await then(harness, try await store.pool.read { try Made($0) })
        try await store.close()
        return .opened(lost: lost > 0)
    }

    // MARK: Tests

    @Test(.timeLimit(.minutes(10))) func aFaultTakesOnlyTheRowItMet() async throws {
        let environment = ProcessInfo.processInfo.environment
        let first = environment["SQUURL_FAULTS_SEED"].flatMap { Int($0) } ?? 1
        let count = environment["SQUURL_FAULTS_COUNT"].flatMap { Int($0) } ?? 240
        // Where Squurl ended at one, this says which it was.
        let note = FileManager.default.temporaryDirectory.appending(path: "squurl-random-fault.txt")
        var whole: [(name: String, file: Data, pages: [Int], size: Int, made: Made)] = []
        for name in Self.fixtures {
            let url = Self.folder.appending(path: "\(name)/Fixture.squurllibrary/squurl.db")
            var configuration = Configuration.searchWords
            configuration.readonly = true
            let queue = try DatabaseQueue(
                path: url.absoluteString + "?immutable=1", configuration: configuration)
            let names = Self.made.map { "'\($0.table)'" }.joined(separator: ", ")
            let (pages, size) = try await queue.read { db in
                (
                    try Int.fetchAll(
                        db,
                        sql: """
                            SELECT pageno FROM dbstat WHERE name IN
                                (SELECT name FROM sqlite_master WHERE tbl_name IN (\(names)))
                            """), try Int.fetchOne(db, sql: "PRAGMA page_size") ?? 4096
                )
            }
            try queue.close()
            var made: Made?
            let outcome = try await open(name, nil) { harness, rows in
                made = rows
                try await use(harness)
            }
            #expect(outcome == .opened(lost: false))
            whole.append((name, try Data(contentsOf: url), pages, size, try #require(made)))
        }

        var (opened, changed, told, refused) = (0, 0, 0, 0)
        for seed in first..<first + count {
            let (name, file, pages, size, before) = whole[seed % whole.count]
            let fault = Fault(seed, file, name, pages, size)
            let said = "fault \(seed) in \(name) at \(fault.at): \(fault.bytes)"
            try Data(said.utf8).write(to: note)
            var after = before
            let outcome = try await open(name, fault) { harness, rows in
                after = rows
                try await use(harness)
            }
            guard case .opened(let lost) = outcome else {
                refused += 1
                continue
            }
            opened += 1
            if lost { told += 1 }
            let differs = after.differs(from: before)
            if !differs.isEmpty { changed += 1 }
            if fault.bytes.count == 1 { #expect(differs.count <= 1, "\(said): \(differs)") }
            #expect(after.rows.count >= before.rows.count || lost, "not told, \(said): \(differs)")
        }
        try? FileManager.default.removeItem(at: note)
        print(
            """
            Of \(count) faults \(refused) libraries were refused and \(opened) opened. In \(changed) of those \
            something a person made was hit, and \(told) told of a loss.
            """)
        #expect(opened > count / 2)
        // Else most of them hit nothing, and the rest of this says little.
        #expect(count < 100 || changed > count / 20)
    }
}
