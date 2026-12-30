import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// The person's word on a picture over every order of writing, undoing and doing again, and that the
/// index of descriptions says what stands after each of them.
@Suite struct DescriptionHistoryTests {
    /// The same numbers every time.
    struct Numbers {
        var state: UInt64
        mutating func below(_ limit: Int) -> Int {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Int((state >> 33) % UInt64(limit))
        }
        mutating func pick<T>(_ from: [T]) -> T? { from.isEmpty ? nil : from[below(from.count)] }
        mutating func words() -> String {
            let some = ["lamp", "lamps", "a red chair", "море", "등대가", "壺", "منارة", "🐈", "none"]
            return (0...below(4)).map { _ in some[below(some.count)] }.joined(separator: " ")
        }
    }

    static func agent(_ store: LibraryStore) async throws -> ClientID {
        let id = ClientID.generate()
        try await store.registerClient(
            id: id, name: "Agent", kind: .agent, scopes: ["read", "add", "organize"])
        return id
    }

    /// The person's rows: their words, or nil for "there is to be none".
    private func own(_ store: LibraryStore) async throws -> [String: String?] {
        try await store.pool.read { db in
            let rows = try Row.fetchAll(
                db, sql: "SELECT item_id, words FROM item_descriptions WHERE layer = 'own'")
            return Dictionary(
                uniqueKeysWithValues: rows.map { ($0["item_id"] as String, $0["words"] as String?) }
            )
        }
    }

    /// The index beside one built anew from the rows as this test reads them: every word, where it
    /// stands, and nothing of an item that has none.
    static func expectIndexAsAnew(_ store: LibraryStore, _ after: String) async throws {
        let (extra, missing, lines) = try await store.pool.write { db in
            var standing: [Int64: String] = [:]
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT i.rid, d.layer, d.words FROM item_descriptions d
                    JOIN items i ON i.id = d.item_id ORDER BY d.layer DESC
                    """)
            { standing[row["rid"]] = row["words"] as String? }
            try db.execute(
                sql: """
                    CREATE VIRTUAL TABLE IF NOT EXISTS temp.anew USING fts5(
                        words, content = '', contentless_delete = 1,
                        tokenize = '\(Schema.searchTokenizer)');
                    CREATE VIRTUAL TABLE IF NOT EXISTS temp.is_said
                        USING fts5vocab(main, description_search, instance);
                    CREATE VIRTUAL TABLE IF NOT EXISTS temp.to_say
                        USING fts5vocab(temp, anew, instance);
                    INSERT INTO temp.anew (anew) VALUES ('delete-all');
                    """)
            for (rid, words) in standing {
                try db.execute(
                    sql: "INSERT INTO temp.anew (rowid, words) VALUES (?, ?)",
                    arguments: [rid, words])
            }
            try db.execute(
                sql:
                    "INSERT INTO description_search (description_search) VALUES ('integrity-check')"
            )
            func less(_ one: String, _ other: String) throws -> [String] {
                try Row.fetchAll(
                    db,
                    sql: """
                        SELECT term, doc, "offset" FROM temp.\(one)
                        EXCEPT SELECT term, doc, "offset" FROM temp.\(other)
                        """
                ).map { "\($0)" }
            }
            return (
                try less("is_said", "to_say"), try less("to_say", "is_said"),
                Set(try Int64.fetchAll(db, sql: "SELECT rowid FROM description_search"))
                    == Set(standing.keys)
            )
        }
        #expect(extra == [] && missing == [] && lines, "\(after)")
    }

    /// Three thousand changes by two agents and the person, in any order: writing, taking away,
    /// undoing and doing again, whole batches, items that come and go, the Trash, and the library
    /// closed in between. Nothing an agent does touches a word of the person's, and what is found is
    /// what stands.
    @Test func noOrderOfChangesLosesThePersonsWordOrTheIndex() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        var store = try makeStore(dir, clock: clock)
        var numbers = Numbers(state: 11)
        let agents = [try await Self.agent(store), try await Self.agent(store)]
        var contexts = agents.map { MutationContext(client: $0) }
        var seed: UInt8 = 0
        var done: [String: Int] = [:]

        for step in 0..<3000 {
            clock.advance(1)
            let before = try await own(store)
            let there = try await store.pool.read { db in
                try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY id")
            }.map { ItemID(unchecked: $0) }
            /// Nil: the person.
            var actor = numbers.below(3) == 0 ? nil : Int?(numbers.below(2))
            var what = "nothing"
            var expected: [String: String?]?
            do {
                switch numbers.below(100) {
                case 0..<34:
                    var given: [(item: ItemID, words: String?)] = []
                    for _ in 0...numbers.below(3) {
                        guard let item = numbers.pick(there),
                            !given.contains(where: { $0.0 == item })
                        else { continue }
                        given.append((item, numbers.below(5) == 0 ? nil : numbers.words()))
                    }
                    what = "wrote"
                    let (outcomes, _) = try await store.writeDescriptions(
                        given, language: nil, replace: numbers.below(3) == 0,
                        asPerson: actor == nil,
                        context: actor.map { contexts[$0] })
                    if actor == nil {
                        var now = before
                        for (one, outcome) in zip(given, outcomes) {
                            if outcome.status == .written { now[one.item.rawValue] = one.words }
                            if outcome.status == .removed {
                                now.updateValue(nil, forKey: one.item.rawValue)
                            }
                        }
                        expected = now
                    }
                case 34..<68:
                    let log = try await store.activity(limit: 25).filter {
                        $0.undoneBy == nil && (actor == nil || $0.clientID == agents[actor!])
                    }
                    guard let one = numbers.pick(log) else { continue }
                    what = "undid"
                    try await store.undo(
                        one.id, context: actor.map { contexts[$0] },
                        force: actor == nil && numbers.below(3) == 0)
                case 68..<76:
                    // Few, so that nobody was in the way of all of them.
                    guard let index = actor else { continue }
                    let batch = contexts[index].batch
                    contexts[index] = MutationContext(client: agents[index])
                    what = "undid a batch"
                    try await store.undo(batch: batch, context: contexts[index])
                case 76..<79:
                    guard let item = numbers.pick(there) else { continue }
                    what = "trashed"
                    try await store.trash([item], context: actor.map { contexts[$0] })
                case 79..<82:
                    guard let item = numbers.pick(there) else { continue }
                    what = "restored"
                    try await store.restore([item], context: actor.map { contexts[$0] })
                case 82..<84:
                    guard let item = numbers.pick(there) else { continue }
                    try await store.setHidden([item], numbers.below(2) == 0)
                case 84..<93:
                    guard there.count < 14 else { continue }
                    seed &+= 1
                    what = "added"
                    let file = try dir.png("\(step).png", width: 8, height: 8, seed: seed)
                    _ = try await store.addItem(
                        fromFile: file, context: actor.map { contexts[$0] })
                case 93..<95:
                    guard let item = numbers.pick(there) else { continue }
                    (actor, what) = (nil, "deleted forever")
                    guard try await store.deleteForever([item]).deleted == 1 else { continue }
                case 95..<97:
                    (actor, what) = (nil, "removed all")
                    _ = try await store.removeDescriptions(most: 1 + numbers.below(6))
                    expected = before
                case 97..<99:
                    // As a look at the original writes it that finds another picture there.
                    try await store.pool.write { db in
                        try db.execute(
                            sql: """
                                UPDATE original_reads SET sha256 = ?, turn = turn + 1
                                WHERE item_id = (SELECT id FROM items ORDER BY id LIMIT 1)
                                """, arguments: ["picture \(step)"])
                    }
                default:
                    what = "opened again"
                    try await store.close()
                    store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
                    expected = before
                }
                done[what, default: 0] += 1
            } catch let error as StoreError {
                // Refused as a whole: nothing of it was done.
                expected = before
                done["refused", default: 0] += 1
                what += ", refused: \(error)"
            }
            let now = try await own(store)
            if actor != nil { expected = before }
            if let expected { #expect(now == expected, "step \(step): \(what)") }
            if step % 20 == 19 { try await Self.expectIndexAsAnew(store, "step \(step): \(what)") }
        }
        try await Self.expectIndexAsAnew(store, "the end")
        for what in ["wrote", "undid", "undid a batch", "added", "deleted forever", "removed all"] {
            #expect(done[what, default: 0] > 10, "\(done)")
        }
        try await store.close()
    }

    /// What an agent wrote, the person's correction and their removal of it, each undone and done
    /// again in any order. The two of the person's only go in their order, and the agent's always.
    @Test func eachLayerIsUndoneByItself() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        var store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        let agent = MutationContext(client: try await Self.agent(store))
        func write(_ words: String?, _ context: MutationContext?) async throws -> ActivityID {
            try #require(
                try await store.writeDescriptions(
                    [(id, words)], language: nil, replace: false, asPerson: context == nil,
                    context: context
                ).activity)
        }
        // The last to undo or do again for each, and whether it is done now.
        var changes = [
            (last: try await write("theirs", agent), isDone: true),
            // The word itself, and not that there is to be none.
            (last: try await write("none", nil), isDone: true),
            (last: try await write(nil, nil), isDone: true),
        ]
        var numbers = Numbers(state: 3)
        var refused = 0
        for step in 0..<300 {
            let which = numbers.below(3)
            clock.advance(1)
            if numbers.below(12) == 0 {
                try await store.close()
                store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
            }
            // The correction can neither go nor come back under the removal that followed it.
            let isRefused = which == 1 && changes[2].isDone || which == 2 && !changes[1].isDone
            do {
                let undone = try await store.undo(
                    changes[which].last, context: which == 0 ? agent : nil)
                #expect(!isRefused, "step \(step)")
                changes[which] = (try #require(undone), !changes[which].isDone)
            } catch is StoreError {
                #expect(isRefused, "step \(step)")
                refused += 1
            }
            let stands =
                changes[2].isDone
                ? nil : changes[1].isDone ? "none" : changes[0].isDone ? "theirs" : nil
            let said = try #require(try await store.items([id]).first).description
            #expect(said?.words == stands, "step \(step)")
            #expect(said?.origin == stands.map { $0 == "none" ? "user" : "agent" })
            for word in ["none", "theirs"] {
                let total = try await store.queryLayout(ItemFilter(text: word)).total
                #expect(total == (stands == word ? 1 : 0), "step \(step), \(word)")
            }
            let wanted = try await store.queryLayout(ItemFilter(description: .wanted)).total
            #expect(wanted == (changes.contains { $0.isDone } ? 0 : 1), "step \(step)")
        }
        #expect(refused > 20)
        try await store.close()
    }

    /// The index is copied with the library and is right in the copy.
    @Test func aRestoredCopyFindsWhatStoodInIt() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let id = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        _ = try await store.writeDescriptions(
            [(id, "A lighthouse")], language: nil, replace: false, asPerson: true)
        let copy = try store.snapshot()
        clock.advance(5)
        _ = try await store.writeDescriptions(
            [(id, "A windmill")], language: nil, replace: false, asPerson: true)
        try await store.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        try await Self.expectIndexAsAnew(restored, "a restore")
        #expect(try await restored.queryLayout(ItemFilter(text: "lighthouse")).total == 1)
        #expect(try await restored.queryLayout(ItemFilter(text: "windmill")).total == 0)
        _ = try await restored.writeDescriptions(
            [(id, nil)], language: nil, replace: false, asPerson: true)
        try await Self.expectIndexAsAnew(restored, "a change of the restored")
        try await restored.close()
    }
}
