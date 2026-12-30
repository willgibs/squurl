import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

@Suite struct ItemTests {
    @Test func addsAFileAndDetectsAnExactDuplicate() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let source = try dir.png("Mood Board Ünïcode.PNG", width: 30, height: 20, seed: 7)

        // The size comes from the caller's measure, read from the stored copy.
        let result = try await store.addItem(
            fromFile: source, options: ItemDetails(sourceURL: "https://example.com/a"),
            measure: { url in
                url.path.contains("/originals/")
                    ? MediaHeader(width: 30, height: 20, author: " Studio Quarterdeck ") : nil
            })
        guard case .added(let id) = result else {
            Issue.record("expected an add, got \(result)")
            return
        }
        let record = try #require(try await store.items([id]).first)
        #expect(record.kind == .image)
        #expect(record.width == 30 && record.height == 20)
        #expect(record.fileExtension == "png")
        #expect(record.mimeType == "image/png")
        #expect(record.sha256?.count == 64)
        #expect(record.sourceURL == "https://example.com/a")
        #expect(record.originalName == "Mood Board Ünïcode.PNG")
        let path = try #require(record.originalPath)
        #expect(path.hasPrefix("originals/2026/11/mood-board-unicode--\(id.rawValue)"))
        #expect(path.hasSuffix(".png"))
        let stored = store.package.url(forRelativePath: path)
        #expect(try Data(contentsOf: stored) == Data(contentsOf: source))

        // The same bytes under another name are a duplicate, even from the trash.
        let copy = dir.url.appending(path: "copy.png")
        try FileManager.default.copyItem(at: source, to: copy)
        #expect(try await store.addItem(fromFile: copy) == .duplicate(id))
        try await store.trash([id])
        #expect(try await store.addItem(fromFile: copy) == .duplicateInTrash(id))
        let originals = try FileManager.default.subpathsOfDirectory(
            atPath: store.package.originalsURL.path)
        #expect(originals.filter { $0.hasSuffix(".png") }.count == 1)

        // Different bytes are a new item.
        let other = try dir.png("other.png", seed: 9)
        guard case .added = try await store.addItem(fromFile: other) else {
            Issue.record("expected a second add")
            return
        }
    }

    @Test func updatesTrashesRestoresAndHides() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await store.addItem(fromFile: try dir.png("a.png")).itemID
        try await store.updateItem(
            id, ItemDetailsPatch(title: .set("  Hero shot "), note: .set("warm light")))
        var record = try #require(try await store.items([id]).first)
        #expect(record.title == "Hero shot")
        #expect(record.note == "warm light")
        try await store.updateItem(id, ItemDetailsPatch(note: .set(nil)))
        record = try #require(try await store.items([id]).first)
        #expect(record.title == "Hero shot" && record.note == nil)

        try await store.setHidden([id], true)
        #expect(try await store.queryLayout().total == 0)
        #expect(try await store.queryLayout(ItemFilter(scope: .hidden)).rows.map(\.id) == [id])
        try await store.setHidden([id], false)
        try await store.trash([id])
        #expect(try await store.queryLayout().total == 0)
        #expect(try await store.queryLayout(ItemFilter(scope: .trash)).rows.map(\.id) == [id])
        try await store.restore([id])
        // Unmeasured (no measure passed): 0 x 0 until ingest reads the file.
        #expect(try await store.queryLayout().rows == [LayoutRow(id: id, width: 0, height: 0)])
        let missing = ItemID.generate()
        await #expect(throws: StoreError.notFound(missing.rawValue)) {
            try await store.updateItem(missing, ItemDetailsPatch(title: .set("x")))
        }
    }

    @Test func fullTextSearchCoversTitlesNotesTextAndSource() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let first = try await store.addItem(
            fromFile: try dir.png("one.png", seed: 1),
            options: ItemDetails(title: "Brutalist poster")
        ).itemID
        let second = try await store.addItem(
            fromFile: try dir.png("two.png", seed: 2),
            options: ItemDetails(author: "@typefoundry")
        ).itemID
        let third = try await store.addItem(fromFile: try dir.png("three.png", seed: 3)).itemID
        try await store.updateItem(third, ItemDetailsPatch(note: .set("Café signage in Lisbon")))
        // OCR text arrives through a later lane; write it the way that lane will.
        _ = try await store.recordedWrite("test.text", nil) { tx in
            try tx.insert(
                "item_text",
                [
                    "item_id": .text(second.rawValue), "source": .text("ocr"),
                    "text": .text("Grotesk specimen"), "updated_at": .int(tx.now),
                ])
        }

        func search(_ text: String) async throws -> Set<ItemID> {
            Set(try await store.queryLayout(ItemFilter(text: text)).rows.map(\.id))
        }
        #expect(try await search("brutal") == [first])
        #expect(try await search("POSTER brutalist") == [first])
        #expect(try await search("grotesk") == [second])
        #expect(try await search("typefoundry") == [second])
        #expect(try await search("cafe") == [third])
        #expect(try await search("lisbon café") == [third])
        #expect(try await search("png").count == 3)
        #expect(try await search("nothing-like-this").isEmpty)
        // No words: nothing matches (not "no filter", which would return everything).
        #expect(try await search("\"*)(").isEmpty)
        #expect(try await search("  ").count == 3)  // blank: no text filter
        // FTS5 syntax is only ever words: no error, no column filter, no operators.
        for hostile in [
            "title:brutal", "brutal OR swiss", "NEAR(brutal poster)", "brutal NOT poster",
            "\"brutal", "brutal*", "^brutal", "{title}: brutal", "brutal AND", "(", "-brutal",
        ] {
            #expect(try await search(hostile).isSubset(of: [first]), "\(hostile)")
        }
        #expect(try await search("title:brutal") == [])  // "title" is a word here, not a column
        #expect(try await search("brutal NOT poster") == [])  // NOT is a word too

        try await store.updateItem(first, ItemDetailsPatch(title: .set("Swiss poster")))
        #expect(try await search("brutalist").isEmpty)
        #expect(try await search("swiss") == [first])
        try await store.trash([first])
        #expect(try await search("swiss").isEmpty)
    }

    @Test func windowedQueriesPageFiftyThousandItems() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let tag = TagID.generate()
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        let count = 50_000
        let seedStart = ContinuousClock.now
        try store.seedSyntheticItems(count: count, start: start, taggedEvery: 10, tag: tag)
        let seedTime = ContinuousClock.now - seedStart

        func timed<T>(_ label: String, _ body: () async throws -> T) async rethrows -> T {
            let begin = ContinuousClock.now
            let value = try await body()
            let elapsed = ContinuousClock.now - begin
            print(
                "[timing] \(label): \(elapsed.formatted(.units(allowed: [.milliseconds], fractionalPart: .show(length: 2))))"
            )
            // Reported, not asserted: one run on a loaded machine can take any time.
            return value
        }
        print("[timing] seed \(count) rows: \(seedTime)")

        let first = try await timed("first page of 200, newest, with total") {
            try await store.queryLayout(limit: 200)
        }
        #expect(first.total == count)
        #expect(first.rows.count == 200)
        #expect(first.rows.first?.width == 100 + (count - 1) % 400)

        // Walk every page; ids must be unique, ordered, and complete.
        var seen: [ItemID] = []
        var cursor: PageCursor?
        let walkStart = ContinuousClock.now
        var pages = 0
        repeat {
            let page = try await store.queryLayout(after: cursor, limit: 1000)
            #expect(page.total == count)
            seen += page.rows.map(\.id)
            cursor = page.next
            pages += 1
        } while cursor != nil
        let walk = ContinuousClock.now - walkStart
        print("[timing] walk all \(pages) pages of 1000: \(walk), \(walk / pages) per page")
        #expect(seen.count == count)
        #expect(Set(seen).count == count)
        #expect(seen == seen.sorted(by: >))

        let token = try #require(first.next).token
        let deep = try #require(PageCursor(token: token))
        _ = try await timed("page after a cursor token") {
            try await store.queryLayout(after: deep)
        }
        let middle = PageCursor(key: start.addingTimeInterval(25_000).millis, id: "itm_")
        let middlePage = try await timed("page from the middle (keyset seek)") {
            try await store.queryLayout(after: middle, limit: 200)
        }
        #expect(middlePage.rows.count == 200)
        let oldest = try await timed("first page, oldest") {
            try await store.queryLayout(sort: .oldest)
        }
        #expect(oldest.rows.first?.id == seen.last)
        let viewed = try await timed("first page, most viewed") {
            try await store.queryLayout(sort: .mostViewed)
        }
        #expect(viewed.total == count)
        let tagged = try await timed("tag filter (5,000 matches)") {
            try await store.queryLayout(ItemFilter(tags: [tag]))
        }
        #expect(tagged.total == count / 10)
        let searched = try await timed("full-text 'poster' (500 matches)") {
            try await store.queryLayout(ItemFilter(text: "poster"))
        }
        #expect(searched.total == count / 100)
        let unsorted = try await timed("unsorted scope") {
            try await store.queryLayout(ItemFilter(scope: .unsorted))
        }
        #expect(unsorted.total == count)
        let records = try await timed("full records for 200 ids") {
            try await store.items(first.rows.map(\.id))
        }
        #expect(records.map(\.id) == first.rows.map(\.id))
        #expect(records[0].tags.isEmpty == ((count - 1) % 10 != 0))
    }
}
