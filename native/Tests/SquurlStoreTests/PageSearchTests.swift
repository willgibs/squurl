import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A search over the items' own texts and the words of their PDFs' pages: "every word somewhere in
/// the item". Two indexes answer it, and a plain read of every text says what the answer is.
@Suite struct PageSearchTests {
    private struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    private static let words = ["kelp", "kelpie", "straw", "loom", "linen", "brick", "clay", "ink"]
    private static let searches = [
        "kelp", "kel", "straw loom", "lin brick", "clay", "ink kelpie straw", "loom loom",
        "nothing",
    ]

    /// The words of each PDF's pages as last read, by item.
    private typealias Pages = [ItemID: [String]]

    private static func some(_ dice: inout Dice, _ most: Int) -> String {
        (0..<Int.random(in: 0...most, using: &dice)).map { _ in words.randomElement(using: &dice)! }
            .joined(separator: " ")
    }

    private static func read(_ store: LibraryStore, _ id: ItemID, _ pages: [String]) async throws {
        let path = try await store.ingestTarget(id)?.originalPath
        try await store.recordPDF(id, .ready(count: max(1, pages.count), sizes: []), of: path)
        let texts = pages.map { PageWords(text: $0, truncated: false) }
        // In two goes, as a longer one is read.
        let half = texts.count / 2
        for part in [texts[..<half], texts[half...]] where !part.isEmpty {
            _ = try await store.recordPageTexts(
                id, from: part.startIndex + 1, Array(part), of: path)
        }
    }

    /// Holds every search against what the texts say.
    private static func compare(_ store: LibraryStore, _ pages: Pages, _ after: String) async throws
    {
        let own = try await store.pool.read { db in
            try Row.fetchAll(db, sql: "SELECT id, title, note, original_name FROM items").map {
                row in
                (
                    ItemID(unchecked: row["id"]),
                    [row["title"], row["note"], row["original_name"]].compactMap { $0 as String? }
                )
            }
        }
        let tokens = { (text: String) in
            text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
        }
        let holds = { (text: String, word: String) in
            tokens(text).contains { $0.hasPrefix(word) }
        }
        for search in searches {
            let wanted = tokens(search)
            var expected = Set<ItemID>()
            for (id, texts) in own {
                let all = texts + (pages[id] ?? [])
                if wanted.allSatisfy({ word in all.contains { holds($0, word) } }) {
                    expected.insert(id)
                }
            }
            let found = try await store.queryLayout(
                ItemFilter(scope: .all, text: search), limit: 1000
            ).rows.map(\.id)
            let trashed = try await store.queryLayout(
                ItemFilter(scope: .trash, text: search), limit: 1000
            ).rows.map(\.id)
            #expect(Set(found + trashed) == expected, "\(search), after \(after)")
            #expect(found.count + trashed.count == expected.count)
            let matches = try await store.textMatches(search, ids: own.map(\.0))
            for (id, _) in own {
                let of = pages[id] ?? []
                let page =
                    of.firstIndex { text in wanted.allSatisfy { holds(text, $0) } }
                    ?? of.firstIndex { text in wanted.contains { holds(text, $0) } }
                #expect(matches[id]?.page?.page == page.map { $0 + 1 }, "\(search), after \(after)")
            }
        }
        try await store.pool.write { db in
            for index in ["item_search", "page_search"] {
                try db.execute(
                    sql: "INSERT INTO \(index) (\(index), rank) VALUES ('integrity-check', 1)")
            }
        }
    }

    @Test(arguments: [1, 2, 3] as [UInt64])
    func theTwoIndexesSayWhatAPlainReadSays(_ seed: UInt64) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: seed)
        var pages: Pages = [:]
        var serial = 0
        var undone: [ActivityID] = []
        for step in 0..<140 {
            let ids = try await store.pool.read { db in
                try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY rid")
            }.map { ItemID(unchecked: $0) }
            let any = ids.randomElement(using: &dice)
            var action = ""
            switch (Int.random(in: 0..<12, using: &dice), any) {
            case (0...2, _), (_, nil):
                action = "an add"
                serial += 1
                let word = Self.words.randomElement(using: &dice)!
                let file = dir.url.appending(path: "\(word) \(serial).pdf")
                try Data("%PDF-1.4 \(serial)".utf8).write(to: file)
                guard case .added(let id) = try await store.addItem(fromFile: file) else {
                    throw StoreError.invalid("add")
                }
                pages[id] = (0..<Int.random(in: 0...4, using: &dice)).map { _ in
                    Self.some(&dice, 5)
                }
                try await Self.read(store, id, pages[id]!)
            case (3, let id?):
                action = "another title"
                try await store.updateItem(id, ItemDetailsPatch(title: .set(Self.some(&dice, 3))))
            case (4, let id?):
                action = "another note"
                try await store.updateItem(id, ItemDetailsPatch(note: .set(Self.some(&dice, 3))))
            case (5, let id?):
                action = "a replaced file"
                pages[id] = (0..<3).map { _ in Self.some(&dice, 4) }
                try await Self.read(store, id, pages[id]!)
            case (6, let id?):
                action = "the Trash"
                try await store.trash([id])
            case (7, let id?):
                action = "a restore"
                try await store.restore([id])
            case (8, let id?):
                action = "deleting forever"
                try await store.trash([id])
                #expect(try await store.deleteForever([id]).deleted == 1)
            case (9, _):
                action = "an undo"
                if let last = try await store.activity(limit: 20).first(where: {
                    $0.undoneBy == nil && $0.cannotUndo == nil
                }) {
                    if let undo = try? await store.undo(last.id) { undone.append(undo) }
                }
            case (10, _):
                action = "a redo"
                if let undo = undone.popLast() { _ = try? await store.undo(undo) }
            case (_, let id?):
                action = "no PDF any more"
                try await store.recordMediaFacts(
                    id,
                    MediaFacts(mime: "image/png", byteSize: 1, width: 1, height: 1, duration: nil))
                pages[id] = nil
            }
            // An item that went took its pages along, and is read again when it comes back.
            let kept = try await store.pool.read { db in
                try String.fetchAll(db, sql: "SELECT item_id FROM item_pages")
            }
            pages = pages.filter { kept.contains($0.key.rawValue) }
            let rows = try await store.pool.read { db in
                try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM page_text")
            }
            #expect(rows == pages.values.reduce(0) { $0 + $1.count { !$0.isEmpty } })
            try await Self.compare(store, pages, "\(action) (step \(step))")
        }
        #expect(serial > 20)
    }
}
