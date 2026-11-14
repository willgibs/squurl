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

    /// The add's header probe has a time limit, so on a loaded machine an item can be added
    /// unsized (0 x 0) and sized by the worker later. Forced here with a probe that gives up,
    /// and alongside it a file whose name lies about its type: ingest corrects both, and
    /// undoing the add must still work, since those columns are facts of the file, not edits.
    @Test func undoingAnAddIsNotBlockedByWhatIngestFilledIn() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let unsized = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file("u.jpg"), type: .jpeg)
        let misnamed = try Fixtures.write(
            Fixtures.image(width: 30, height: 20), to: h.scratch.file("m.png"), type: .jpeg)
        // Fixed answers, so nothing here depends on how fast the probe runs.
        let gaveUp: MediaMeasure = { _ in nil }
        let sized: MediaMeasure = { _ in (30, 20) }
        guard case .added(let a) = try await h.store.addItem(fromFile: unsized, measure: gaveUp),
            case .added(let b) = try await h.store.addItem(fromFile: misnamed, measure: sized)
        else {
            Issue.record("not added")
            return
        }
        try await h.worker.enqueue([a, b])
        let before = try await h.store.items([a, b])
        #expect(before.map(\.width) == [0, 30])
        #expect(before.map(\.mimeType) == ["image/jpeg", "image/png"])

        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let after = try await h.store.items([a, b])
        #expect(after.map(\.width) == [900, 30])
        #expect(after.map(\.mimeType) == ["image/jpeg", "image/jpeg"])

        for add in try await h.store.activity() where add.kind == "items.add" {
            let undo = try #require(try await h.store.undo(add.id))
            try await h.store.undo(undo)
        }
        #expect(try await h.store.items([a, b]).count == 2)
    }
}
