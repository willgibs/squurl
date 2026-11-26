import Foundation
import SquurlModels
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// Undo and redo of an add while its ingest is part way through. The worker is held by not
/// starting it: steps are claimed and run by hand, as a worker does, then the worker is
/// released to finish whatever is left.
@Suite struct UndoRedoIngestTests {
    /// Adds a 900 x 600 JPEG and queues its ingest, without starting the worker.
    private func addHeld(_ h: Harness, _ name: String) async throws -> ItemID {
        let url = try Fixtures.write(
            Fixtures.image(width: 900, height: 600), to: h.scratch.file(name), type: .jpeg)
        let id = try await h.store.addItem(fromFile: url, measure: { _ in nil }).itemID
        try await h.worker.enqueue([id])
        return id
    }

    /// Claims the next queued step and runs it to completion, as the worker would.
    @discardableResult
    private func runStep(_ h: Harness, _ step: IngestPipeline.Step) async throws -> JobRecord {
        let job = try #require(
            try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 1).first)
        #expect(job.kind == step.rawValue)
        let outcome = try await IngestPipeline(store: h.store).run(job)
        try await h.store.finishJob(job.id, enqueueing: outcome.next)
        return job
    }

    private func undoThenRedo(_ h: Harness) async throws {
        let add = try #require(try await h.store.activity().first { $0.kind == "items.add" })
        let undo = try #require(try await h.store.undo(add.id))
        try await h.store.undo(undo)
    }

    private func expectAllThumbnails(_ h: Harness, _ id: ItemID) async {
        let locator = MediaLocator(store: h.store)
        for variant in [MediaVariant.thumb256, .thumb768, .thumb1536] {
            #expect(await locator.locate(id, variant) != nil, "\(variant) is missing")
        }
    }

    /// The defect: the first thumbnail and colours were made (the item is `ready`), the large
    /// sizes were still queued; the undo dropped that job with the item and the redo brought
    /// the item back `ready`, which the reconciler never queues again.
    @Test func redoWhileTheLargeThumbnailsWereQueuedMakesThem() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await addHeld(h, "a.jpg")
        try await runStep(h, .probe)
        try await runStep(h, .small)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)

        try await undoThenRedo(h)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await expectAllThumbnails(h, id)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(try await h.store.palette(of: id).isEmpty == false)
    }

    /// A redo after the derived files were removed (by hand, or a cleanup) makes them all again.
    @Test func redoAfterTheDerivedFilesWereRemovedMakesThemAgain() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await addHeld(h, "b.jpg")
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()

        let add = try #require(try await h.store.activity().first { $0.kind == "items.add" })
        let undo = try #require(try await h.store.undo(add.id))
        h.worker.removeDerived([id])
        try await h.store.undo(undo)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await expectAllThumbnails(h, id)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
    }

    /// A step in flight across an undo and a redo: it finishes after both, its job row long
    /// gone, and neither it nor the chain the redo starts fails or leaves anything queued.
    @Test func aStepInFlightAcrossUndoAndRedo() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await addHeld(h, "c.jpg")
        try await runStep(h, .probe)
        let job = try #require(
            try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 1).first)
        #expect(job.kind == IngestPipeline.Step.small.rawValue)

        try await undoThenRedo(h)
        let outcome = try await IngestPipeline(store: h.store).run(job)
        try await h.store.finishJob(job.id, enqueueing: outcome.next)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await expectAllThumbnails(h, id)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        let counts = try await h.store.jobCounts(prefix: SquurlIngest.jobPrefix)
        #expect(counts == JobCounts())
    }

    /// A regenerate asked for while the reconciler's own (unforced) chain for a redone item is
    /// still queued must still rebuild: the unforced job would take the shortcuts and keep the
    /// derived files that are there.
    @Test func aRegenerateWhileARedoneItemIsQueuedStillRebuilds() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await addHeld(h, "d.jpg")
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()

        try await undoThenRedo(h)
        let layout = DerivedLayout(package: h.store.package)
        let thumb = try #require(layout.existing(id, .thumb256))
        let marker = Data("stale".utf8)
        try marker.write(to: thumb)
        try await h.worker.enqueue([id])
        try await h.worker.regenerate([id])
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let rebuilt = try #require(layout.existing(id, .thumb256))
        #expect(try Data(contentsOf: rebuilt) != marker, "the 256 thumbnail was not rebuilt")
    }

    /// An item that had no preview stays that way: a redo does not queue it again.
    @Test func redoKeepsAnItemWithNoPreviewAsItWas() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = h.scratch.file("notes.txt")
        try Data("plain text".utf8).write(to: url)
        let id = try await h.store.addItem(fromFile: url, measure: { _ in nil }).itemID
        try await h.worker.enqueue([id])
        try await runStep(h, .probe)
        #expect(try await h.store.ingestTarget(id)?.state == .noPreview)

        try await undoThenRedo(h)
        #expect(try await h.store.ingestTarget(id)?.state == .noPreview)
        #expect(try await h.store.itemsAwaitingIngest().isEmpty)
    }
}
