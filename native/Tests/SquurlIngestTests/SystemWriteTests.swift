import Foundation
import SquurlModels
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// Ingest results are system writes: no activity, no `rev` bump, nothing in the change feed.
@Suite struct SystemWriteTests {
    @Test func ingestLeavesHistoryRevAndFeedAlone() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file("s.jpg"), type: .jpeg)
        let id = try await h.worker.add(file: url).itemID
        let revBefore = try #require(try await h.store.items([id]).first).rev
        let seqBefore = try await h.store.latestChangeSeq()
        let activityBefore = try await h.store.activity()
        #expect(activityBefore.map(\.kind) == ["items.add"])

        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(try await h.store.palette(of: id).isEmpty == false)

        #expect(try #require(try await h.store.items([id]).first).rev == revBefore)
        #expect(try await h.store.latestChangeSeq() == seqBefore)
        #expect(try await h.store.activity() == activityBefore)

        // The user's undo still works over ingested data, and so does the redo.
        let undo = try #require(try await h.store.undo(activityBefore[0].id))
        #expect(try await h.store.items([id]).isEmpty)
        #expect(try await h.store.palette(of: id).isEmpty)
        try await h.store.undo(undo)
        #expect(try await h.store.items([id]).count == 1)
    }
}
