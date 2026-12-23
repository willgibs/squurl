import Foundation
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
}
