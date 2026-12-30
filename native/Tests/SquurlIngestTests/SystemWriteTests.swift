import Foundation
import SquurlModels
import SquurlTestKit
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
        let sized: MediaMeasure = { _ in MediaHeader(width: 30, height: 20) }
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

    /// Edits made before ingest finished (a title, a trash) undo cleanly once ingest has
    /// written, and so does the batch that added the items unsized and mislabelled.
    @Test func undoingEditsAndABatchAddAfterIngestCaughtUp() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let unsized = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file("u.jpg"), type: .jpeg)
        let misnamed = try Fixtures.write(
            Fixtures.image(width: 30, height: 20), to: h.scratch.file("m.png"), type: .jpeg)
        let context = MutationContext(client: h.store.appClientID)
        let (outcomes, _) = try await h.store.addItems(
            [NewItem(.file(unsized)), NewItem(.file(misnamed))], measure: { _ in nil },
            context: context)
        guard case .added(let a) = outcomes[0], case .added(let b) = outcomes[1] else {
            Issue.record("not added")
            return
        }
        let retitle = try #require(
            try await h.store.updateItemDetails(a, ItemDetailsPatch(title: .set("Renamed"))))
        let trash = try #require(
            try await h.store.setItemState(.trashed, true, ids: [b]).activity)
        try await h.worker.enqueue([a, b])
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.items([a, b]).map(\.width) == [900, 30])

        try await h.store.undo(trash)
        try await h.store.undo(retitle)
        try await h.store.undo(batch: context.batch)
        #expect(try await h.store.items([a, b]).isEmpty)
    }

    /// Colours are ingest's too: a redone add whose palette ingest rewrote (a regenerate)
    /// can still be undone.
    @Test func undoingARedoneAddAfterIngestRewroteItsColours() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 90, height: 60), to: h.scratch.file("c.jpg"), type: .jpeg)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.palette(of: id).isEmpty == false)
        let add = try #require(try await h.store.activity().first { $0.kind == "items.add" })
        let undo = try #require(try await h.store.undo(add.id))
        let redo = try #require(try await h.store.undo(undo))
        #expect(try await h.store.palette(of: id).isEmpty == false)

        try await h.store.recordAppearance(
            id, placeholder: 0x1234_5678,
            palette: [PaletteColor(hex: "#123456", l: 20, a: 1, b: -20, weight: 1)])
        try await h.store.recordMediaFacts(
            id, MediaFacts(mime: "image/jpeg", byteSize: 1, width: 91, height: 61, duration: nil))
        try await h.store.undo(redo)
        #expect(try await h.store.items([id]).isEmpty)
        #expect(try await h.store.palette(of: id).isEmpty)
    }

    /// Undoing an add whose ingest is still queued drops the job with the item; the worker
    /// then has nothing to do and brings nothing back. A redo is ingested from scratch.
    @Test func undoingAnAddWhoseIngestIsQueued() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file("q.jpg"), type: .jpeg)
        guard case .added(let id) = try await h.store.addItem(fromFile: url, measure: { _ in nil })
        else {
            Issue.record("not added")
            return
        }
        try await h.worker.enqueue([id])
        let add = try #require(try await h.store.activity().first)
        let undo = try #require(try await h.store.undo(add.id))
        #expect(try await h.store.jobCounts(prefix: SquurlIngest.jobPrefix) == JobCounts())

        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.items([id]).isEmpty)
        #expect(try await h.store.palette(of: id).isEmpty)
        #expect(try await h.store.jobCounts(prefix: SquurlIngest.jobPrefix) == JobCounts())
        await h.worker.stop()

        try await h.store.undo(undo)
        #expect(try await h.store.items([id]).map(\.width) == [0])
        try await h.worker.start()  // its reconcile queues the restored, unsized item
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.items([id]).map(\.width) == [900])
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
    }

    /// A job in flight when its item is undone: what the step writes afterwards (facts,
    /// colours, the next job) lands nowhere and fails nothing. Held deterministically by
    /// claiming the job by hand, as a worker does, and finishing it after the undo.
    @Test func aJobInFlightWhenItsAddIsUndoneWritesNothing() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file("r.jpg"), type: .jpeg)
        guard case .added(let id) = try await h.store.addItem(fromFile: url, measure: { _ in nil })
        else {
            Issue.record("not added")
            return
        }
        try await h.worker.enqueue([id])
        let job = try #require(
            try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 1).first)
        let add = try #require(try await h.store.activity().first)
        try await h.store.undo(add.id)

        // The probe's writes and its hand-off to the next step, after the item has gone.
        try await h.store.recordMediaFacts(
            id, MediaFacts(mime: "image/jpeg", byteSize: 1, width: 900, height: 600, duration: nil))
        try await h.store.recordAppearance(
            id, placeholder: 1, palette: [PaletteColor(hex: "#000000", l: 0, a: 0, b: 0, weight: 1)]
        )
        try await h.store.finishJob(job.id, enqueueing: [IngestPipeline.spec(.small, id)])
        #expect(try await h.pipeline.run(job).next.isEmpty)
        #expect(try await h.store.items([id]).isEmpty)
        #expect(try await h.store.palette(of: id).isEmpty)
        #expect(try await h.store.jobCounts(prefix: SquurlIngest.jobPrefix) == JobCounts())
    }
}
