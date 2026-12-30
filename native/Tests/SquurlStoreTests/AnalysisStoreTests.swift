import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// v9_analysis: what reading a picture found, the pending rule, the text in the index.
@Suite struct AnalysisStoreTests {
    private let image = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"
    private let note = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B"

    private func addPicture(_ store: LibraryStore, _ dir: TempDir, seed: UInt8) async throws
        -> ItemID
    {
        let source = try dir.png("p\(seed).png", seed: seed)
        guard case .added(let id) = try await store.addItem(fromFile: source) else {
            throw StoreError.unknownTable("no add")
        }
        return id
    }

    private func found(_ store: LibraryStore, _ text: String, scope: ItemFilter.Scope = .library)
        async throws -> [ItemID]
    {
        try await store.queryLayout(ItemFilter(scope: scope, text: text)).rows.map(\.id)
    }

    /// A library file from before the migration: nothing is analysed by it, its pictures are
    /// pending afterwards, and a note never is.
    @Test func oldLibraryIsMigratedAndPickedUpLater() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v8_tag_search")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items
                        (id, kind, title, sha256, original_path, ingest_state, width, height,
                         added_at, updated_at, rev)
                    VALUES ('\(image)', 'image', 'Poster', 'abc', 'originals/a.png', 'ready', 1,
                            1, 0, 0, 1),
                           ('\(note)', 'note', 'Words', NULL, NULL, 'no_preview', 0, 0, 0, 0, 1);
                    """)
        }
        try Schema.migrator().migrate(queue)
        try queue.read { db in
            #expect(try Int.fetchOne(db, sql: "SELECT count(*) FROM item_analysis") == 0)
            let pending = try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE \(LibraryStore.analysable)
                      AND NOT EXISTS (SELECT 1 FROM item_analysis a WHERE a.item_id = items.id)
                    """)
            #expect(pending == [image])
        }
    }

    @Test func aPassIsStoredSearchedAndRead() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let older = try await addPicture(store, dir, seed: 1)
        let newer = try await addPicture(store, dir, seed: 2)
        #expect(try await store.items([older]).first?.analysis == AnalysisSummary(state: .pending))
        #expect(try await store.analysisPendingCount() == 2)
        // Ingest has not finished with either picture yet.
        #expect(try await store.waiting(for: .reading).isEmpty)
        try await store.setIngestState(older, .ready)
        try await store.setIngestState(newer, .failed)
        #expect(try await store.waiting(for: .reading) == [newer, older])

        try await store.recordAppearance(
            older, placeholder: 0x112233,
            palette: [PaletteColor(hex: "#112233", l: 1, a: 0, b: 0, weight: 1)])
        let vector = Data([1, 2, 3])
        #expect(
            try await store.recordAnalysis(
                older,
                AnalysisResult(
                    text: "QUOKKA\nLantern ferry", textMethod: "text/v1", languages: ["en"],
                    tags: "{}", tagsMethod: "tags/v1", vector: vector, vectorMethod: "vec/v1",
                    vectorDimensions: 3)))
        try await store.recordAnalysisFailure(newer, method: "text/v1", reason: "unreadable")
        #expect(try await store.analysisPendingCount() == 0)
        #expect(try await store.waiting(for: .reading).isEmpty)

        let record = try #require(try await store.items([older]).first)
        #expect(record.analysis?.state == .done)
        #expect(record.analysis?.textLength == 20)
        #expect(record.analysis?.palette.map(\.hex) == ["#112233"])
        #expect(try await store.items([newer]).first?.analysis == AnalysisSummary(state: .failed))
        #expect(try await found(store, "quokka") == [older])
        #expect(try await found(store, "FERRY lantern") == [older])
        #expect(try await store.storedVector(of: older)?.bytes == vector)
        #expect(
            try await store.analysisMethods(of: older)
                == ["text": "text/v1", "tags": "tags/v1", "vector": "vec/v1"])

        let texts = try await store.imageTexts([older, newer, ItemID(unchecked: note)])
        #expect(texts[older] == .text("QUOKKA\nLantern ferry", truncated: false, languages: ["en"]))
        #expect(texts[newer] == StoredImageText.none)
        #expect(texts[ItemID(unchecked: note)] == nil)

        // Trashed, the item is found only in the Trash.
        try await store.trash([older])
        #expect(try await found(store, "quokka").isEmpty)
        #expect(try await found(store, "quokka", scope: .trash) == [older])
    }

    /// Each reading of a picture on a busy Mac may lack another part. What one has found stays until a
    /// later one finds it anew, or other content lies there.
    @Test func aReadingThatRanOutOfTimeTakesNothingAway() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await addPicture(store, dir, seed: 1)
        try await store.setIngestState(id, .ready)
        let late = LibraryStore.outOfTime + " the vector took too long"
        try await store.recordAnalysis(
            id,
            AnalysisResult(
                text: "Kiln", textMethod: "text/v1", tags: "{}", tagsMethod: "tags/v1",
                vector: Data([1, 2, 3]), vectorMethod: "vec/v1", vectorDimensions: 3,
                labels: ["vase"], late: late))
        try await store.recordAnalysis(
            id,
            AnalysisResult(text: "Kiln", textMethod: "text/v1", labels: nil, late: late))
        #expect(
            try await store.similarStart(id) == .vector(method: "vec/v1", bytes: Data([1, 2, 3])))
        #expect(
            try await store.analysisMethods(of: id)
                == ["text": "text/v1", "tags": "tags/v1", "vector": "vec/v1"])
        #expect(try await found(store, "vase") == [id])
        #expect(try await store.items([id]).first?.analysis?.labels == ["vase"])
        // It is read again all the same, and one that had time says all there is.
        #expect(try await store.waiting(for: .readingAgain) == [id])
        try await store.recordAnalysis(id, AnalysisResult(text: "Kiln", textMethod: "text/v1"))
        #expect(try await store.similarStart(id) == .noPicture)
        #expect(try await found(store, "vase").isEmpty)
        #expect(try await store.waiting(for: .readingAgain).isEmpty)
    }

    /// Undoing the add removes the item with what analysis stored, and redoing it brings both
    /// back; neither refuses because the analysis wrote after the add.
    @Test func undoAndRedoOfAnAnalysedAdd() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await addPicture(store, dir, seed: 3)
        try await store.setIngestState(id, .ready)
        try await store.recordAnalysis(id, AnalysisResult(text: "Kiln", textMethod: "m"))
        let add = try #require(try await store.activity().first)
        let undo = try #require(try await store.undo(add.id))
        #expect(try await store.items([id]).isEmpty)
        #expect(
            try await store.recordAnalysis(id, AnalysisResult(text: "x", textMethod: "m")) == false)
        // Nothing the analysis stored is left behind, in the tables or the index.
        #expect(try await leftovers(store) == [0, 0, 0, 0])
        _ = try await store.undo(undo)
        #expect(try await store.items([id]).first?.analysis?.state == .done)
        #expect(try await found(store, "kiln") == [id])
        // The text read in it and its (empty) labels, the reading, no vector, the index.
        #expect(try await leftovers(store) == [2, 1, 0, 1])

        // A trash and its undo keep the text indexed and found where the item is.
        try await store.trash([id])
        #expect(try await found(store, "kiln").isEmpty)
        let trash = try #require(try await store.activity().first)
        _ = try await store.undo(trash.id)
        #expect(try await found(store, "kiln") == [id])
    }

    /// What the picture shows is stored with its reading, read on the record with `done`,
    /// found by search and named `label` by "why it matched", and never becomes a tag; a
    /// picture read before labels were kept gets them later without its `rev` moving.
    @Test func labelsAreStoredSearchedAndMatchedButNeverTags() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await addPicture(store, dir, seed: 4)
        let earlier = try await addPicture(store, dir, seed: 5)
        try await store.setIngestState(id, .ready)
        try await store.setIngestState(earlier, .ready)
        let rev = try #require(try await store.items([id]).first?.rev)
        try await store.recordAnalysis(
            id,
            AnalysisResult(
                text: "QUOKKA lantern", textMethod: "m", labels: ["polka dots", "textile"]))
        let record = try #require(try await store.items([id]).first)
        #expect(record.analysis?.labels == ["polka dots", "textile"])
        #expect(record.rev == rev)
        #expect(try await found(store, "polka") == [id])
        #expect(try await found(store, "TEXTILE dots") == [id])
        let dots = try await store.textMatches("dots", ids: [id])[id]
        #expect(dots == TextMatch(fields: [.label], imageTextSnippet: nil))
        let both = try await store.textMatches("lantern dots", ids: [id])[id]
        #expect(
            both == TextMatch(fields: [.imageText, .label], imageTextSnippet: "QUOKKA lantern"))
        let tagRows = try await store.pool.read { db in
            try Int.fetchOne(
                db, sql: "SELECT (SELECT count(*) FROM tags) + (SELECT count(*) FROM item_tags)")
        }
        #expect(tagRows == 0)

        // Read by an earlier build: a done reading and no labels row, so no labels yet.
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO item_analysis (item_id, state, text_method, text_length, analyzed_at, rev)
                    VALUES (?, 'done', 'm', 0, 0, 0)
                    """, arguments: [earlier.rawValue])
        }
        let earlierRev = try #require(try await store.items([earlier]).first?.rev)
        #expect(try await store.items([earlier]).first?.analysis?.labels == nil)
        #expect(try await store.waiting(for: .labels) == [earlier])
        #expect(try await store.recordLabels(earlier, []))
        #expect(try await store.recordLabels(earlier, ["vase"]) == false)
        #expect(try await store.waiting(for: .labels).isEmpty)
        let read = try #require(try await store.items([earlier]).first)
        #expect(read.analysis?.labels == [])
        #expect(read.analysis?.state == .done && read.rev == earlierRev)

        // Deleted forever, the labels go with the item.
        try await store.trash([id])
        _ = try await store.deleteForever([id])
        #expect(try await found(store, "polka", scope: .trash).isEmpty)
        let left = try await store.pool.read { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_text WHERE item_id = ?",
                arguments: [id.rawValue])
        }
        #expect(left == 0)

        // Emptying the Trash takes them too.
        try await store.trash([earlier])
        _ = try await store.emptyTrash()
        let rows = try await store.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT count(*) FROM item_text WHERE source = 'ai'")
        }
        #expect(rows == 0)
    }

    /// Rows of item_text, item_analysis and embeddings, and search rows whose body holds "kiln".
    private func leftovers(_ store: LibraryStore) async throws -> [Int] {
        try await store.pool.read { db in
            try [
                "SELECT count(*) FROM item_text", "SELECT count(*) FROM item_analysis",
                "SELECT count(*) FROM embeddings",
                "SELECT count(*) FROM item_search WHERE item_search MATCH 'body:kiln'",
            ].map { try Int.fetchOne(db, sql: $0) ?? -1 }
        }
    }

    @Test func textIsCutAtALineEnd() {
        let line = String(repeating: "a", count: 99)
        // 208 lines of 100 code points (with their newline): 20,799 in all.
        let long = Array(repeating: line, count: 208).joined(separator: "\n") + "🙂"
        let cut = LibraryStore.cutImageText(long)
        #expect(cut.truncated)
        #expect(cut.text.unicodeScalars.count == 19_999)
        #expect(cut.text.hasSuffix("a"))
        // A first line longer than the limit is cut at the limit, never inside a scalar.
        let one = LibraryStore.cutImageText(String(repeating: "🙂", count: 20_001))
        #expect(one.text.unicodeScalars.count == 20_000 && one.truncated)
        // A line that ends exactly at the limit is kept whole.
        let exact = Array(repeating: line, count: 200).joined(separator: "\n") + "\nb"
        #expect(LibraryStore.cutImageText(exact).text.unicodeScalars.count == 19_999)
        #expect(LibraryStore.cutImageText("short").text == "short")
        #expect(!LibraryStore.cutImageText("short").truncated)
    }
}
