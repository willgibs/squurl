import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// A library an earlier version wrote, whose PDFs it knew the first page of.
@Suite struct OlderPDFTests {
    struct Expected: Decodable {
        struct PDF: Decodable {
            let id: ItemID
            let count: Int
            let word: String?
            let page: Int?
        }
        let pdfs: [PDF]
    }

    @Test func thePDFsOfAnOlderLibraryGetTheirPages() async throws {
        let fixture = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "Fixtures/libraries/pdfs-unread-2026-12")
        let expected = try JSONDecoder().decode(
            Expected.self, from: Data(contentsOf: fixture.appending(path: "expected.json")))
        let scratch = try Scratch()
        try FileManager.default.copyItem(
            at: fixture.appending(path: "Fixture.squurllibrary"), to: scratch.libraryURL)
        let store = try LibraryStore.open(at: scratch.libraryURL)
        for pdf in expected.pdfs {
            // The migration itself reads nothing.
            #expect(try await store.pdfPages(pdf.id)?.isPDF == true)
            #expect(try await store.pdfPages(pdf.id)?.pages == nil)
        }
        var configuration = IngestConfiguration(
            reconcileInterval: .milliseconds(50), pauseReason: { nil })
        configuration.backlogStart = .zero
        configuration.backlogPause = .milliseconds(10)
        configuration.backlogPoll = .milliseconds(20)
        let worker = IngestWorker(store: store, configuration: configuration)
        let events = EventLog(worker.events())
        try await worker.start()
        let end = ContinuousClock.now + .seconds(30)
        while try await store.nextUnreadPDF() != nil, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(await worker.waitUntilIdle())
        for pdf in expected.pdfs where pdf.count > 0 {
            let pages = try #require(try await store.pdfPages(pdf.id)?.pages)
            #expect(pages.state == .ready && pages.count == pdf.count && pages.textDone)
            let word = try #require(pdf.word)
            #expect(try await store.queryLayout(ItemFilter(text: word)).rows.map(\.id) == [pdf.id])
            #expect(
                try await store.textMatches(word, ids: [pdf.id])[pdf.id]?.page?.page == pdf.page)
        }
        // The one behind a password had failed; it is opened when a person asks for it.
        let locked = try #require(expected.pdfs.first { $0.count == 0 }).id
        #expect(try await store.pdfPages(locked)?.pages == nil)
        try await worker.readPDF(locked)
        #expect(await worker.waitUntilIdle())
        #expect(try await store.pdfPages(locked)?.pages?.state == .locked)
        #expect(try await store.ingestTarget(locked)?.state == .noPreview)
        #expect(events.events.contains(.pages(expected.pdfs[0].id)))
        await worker.stop()
        try await store.close()
    }

    /// The builds that opened PDFs in Squurl itself set one aside when Squurl ended meanwhile, and
    /// kept a file for each that was open. None of that is held against a PDF any more.
    @Test func whatEndedSquurlOnceIsReadAnew() async throws {
        let fixture = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "Fixtures/libraries/pdfs-2026-12/Fixture.squurllibrary")
        let scratch = try Scratch()
        try FileManager.default.copyItem(at: fixture, to: scratch.libraryURL)
        var store = try LibraryStore.open(at: scratch.libraryURL)
        let ids = try await store.pool.read { db in
            try String.fetchAll(db, sql: "SELECT item_id FROM item_pages ORDER BY pages DESC")
        }
        try #require(ids.count == 3)
        let before = try await store.pdfPages(ItemID(unchecked: ids[0]))?.pages
        // As that build wrote them: one set aside before it was counted, one after, one tried again
        // and read since.
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE item_pages SET state = 'aside', deaths = 2, died_on = '25G80'
                    WHERE item_id = ?
                    """, arguments: [ids[0]])
            try db.execute(
                sql: """
                    UPDATE item_pages SET state = 'again', pages = 0, sizes = '[]', text_done = 0,
                        deaths = 1, died_on = '25G80' WHERE item_id = ?
                    """, arguments: [ids[1]])
            try db.execute(
                sql: "UPDATE item_pages SET deaths = 1, died_on = NULL WHERE item_id = ?",
                arguments: [ids[2]])
            try db.execute(
                sql: "UPDATE items SET ingest_state = 'failed' WHERE id = ?", arguments: [ids[1]])
        }
        try await store.close()
        let notes = scratch.libraryURL.appending(path: "derived/.opening")
        try FileManager.default.createDirectory(at: notes, withIntermediateDirectories: true)
        try Data("25G80".utf8).write(to: notes.appending(path: ids[0]))

        store = try LibraryStore.open(at: scratch.libraryURL)
        #expect(!FileManager.default.fileExists(atPath: notes.path))
        for id in ids.prefix(2) {
            #expect(try await store.pdfPages(ItemID(unchecked: id))?.pages == nil)
        }
        let locked = try #require(try await store.pdfPages(ItemID(unchecked: ids[2]))?.pages)
        #expect(locked.state == .locked && locked.deaths == 0)
        var configuration = IngestConfiguration(
            reconcileInterval: .milliseconds(50), pauseReason: { nil })
        configuration.backlogStart = .zero
        configuration.backlogPause = .milliseconds(10)
        configuration.backlogPoll = .milliseconds(20)
        let worker = IngestWorker(store: store, configuration: configuration)
        try await worker.start()
        let end = ContinuousClock.now + .seconds(60)
        while try await store.nextUnreadPDF() != nil, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(await worker.waitUntilIdle())
        #expect(try await store.pdfPages(ItemID(unchecked: ids[0]))?.pages == before)
        #expect(try await store.pdfPages(ItemID(unchecked: ids[1]))?.pages?.textDone == true)
        #expect(try await store.ingestTarget(ItemID(unchecked: ids[1]))?.state == .ready)
        await worker.stop()
        try await store.close()
    }
}
