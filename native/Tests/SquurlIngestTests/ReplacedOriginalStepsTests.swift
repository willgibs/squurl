import Darwin
import Foundation
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// The steps of ingest on an original that other content took the place of.
@Suite struct ReplacedOriginalStepsTests {
    /// The change is noticed in the very moment a step fails with what lay there before.
    @Test func aStepThatFailedWithEarlierContentIsBegunAgain() async throws {
        let h = try Harness()
        let source = h.scratch.file("half.png")
        try Data("not a picture yet".utf8).write(to: source)
        guard case .added(let id) = try await h.store.addItem(fromFile: source) else {
            throw StoreError.invalid("not added")
        }
        try await h.store.enqueue([IngestPipeline.spec(.probe, id)])
        let job = try #require(try await h.store.claimJobs(prefix: "ingest.", limit: 1).first)
        let whole = h.scratch.file("whole.png")
        try Fixtures.write(Fixtures.image(width: 90, height: 60), to: whole, type: .png)
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Data(contentsOf: whole).write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        try await h.worker.enqueue([id])
        await h.worker.handleFailure(job, IngestError.unreadable("not a picture"), turn: 0)
        #expect(try await h.store.ingestTarget(id)?.state == .pending)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(try await h.store.items([id]).first?.width == 90)
        await h.finish()
    }

    private func picture(_ h: Harness, _ name: String, width: Int, height: Int) throws -> URL {
        let file = h.scratch.file(name)
        try Fixtures.write(Fixtures.image(width: width, height: height), to: file, type: .png)
        return file
    }

    private func width(_ h: Harness, _ id: ItemID, _ variant: MediaVariant) async -> Int? {
        guard let file = await MediaLocator(store: h.store).locate(id, variant) else { return nil }
        return await MediaProbe.imageHeaderSize(file, limit: .seconds(300))?.width
    }

    /// The change is noticed after a step has stored what it found and before the next one is queued.
    @Test func whatAStepFoundOfEarlierContentIsNotHandedOn() async throws {
        let h = try Harness()
        guard
            case .added(let id) = try await h.store.addItem(
                fromFile: try picture(h, "a.png", width: 64, height: 48))
        else { throw StoreError.invalid("not added") }
        try await h.store.enqueue([IngestPipeline.spec(.probe, id)])
        let job = try #require(try await h.store.claimJobs(prefix: "ingest.", limit: 1).first)
        let outcome = try await h.pipeline.run(job)
        #expect(try await h.store.items([id]).first?.width == 64)
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Data(contentsOf: try picture(h, "b.png", width: 90, height: 60)).write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        // Swallowed, as the step still counts as running.
        try await h.worker.regenerate([id])
        try await h.store.finishJob(job.id, enqueueing: outcome.next)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(try await h.store.items([id]).first?.width == 90)
        #expect(await width(h, id, .thumb1536) == 90)
        await h.finish()
    }

    /// Its add is taken back and brought again before the new picture's previews were made: what is
    /// noted of the file went with the row, and the old previews are still there.
    @Test func oneThatWentAndCameBackBeforeItWasMadeReadyGetsAllItsPreviews() async throws {
        let h = try Harness()
        try await h.worker.start()
        guard
            case .added(let id) = try await h.worker.add(
                file: try picture(h, "a.png", width: 64, height: 48))
        else { throw StoreError.invalid("not added") }
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Data(contentsOf: try picture(h, "b.png", width: 90, height: 60)).write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        let add = try #require(try await h.store.activity().first { $0.kind == "items.add" }?.id)
        let undo = try #require(try await h.store.undo(add))
        try await h.store.undo(undo)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        for variant in [MediaVariant.thumb256, .thumb768, .thumb1536] {
            #expect(await width(h, id, variant) == 90, "\(variant)")
        }
        await h.finish()
    }

    /// Only its large previews fail. Those of the earlier picture do not stand for them, and the next
    /// start tries again.
    @Test func largePreviewsThatCannotBeMadeAreNotThoseOfTheEarlierPicture() async throws {
        let h = try Harness()
        try await h.worker.start()
        guard
            case .added(let id) = try await h.worker.add(
                file: try picture(h, "a.png", width: 64, height: 48))
        else { throw StoreError.invalid("not added") }
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        #expect(try await h.store.failedSinceReplaced().isEmpty)
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Data(contentsOf: try picture(h, "b.png", width: 90, height: 60)).write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        try await h.worker.regenerate([id])
        for step in [IngestPipeline.Step.probe, .small, .large] {
            let job = try #require(try await h.store.claimJobs(prefix: "ingest.", limit: 1).first)
            #expect(job.kind == step.rawValue)
            if step == .large {
                await h.worker.handleFailure(job, IngestError.unreadable("no room"), turn: 1)
            } else {
                let outcome = try await h.pipeline.run(job)
                try await h.store.finishJob(job.id, enqueueing: outcome.next)
            }
        }
        #expect(await width(h, id, .thumb256) == 90)
        #expect(await width(h, id, .thumb768) == nil)
        #expect(await width(h, id, .thumb1536) == nil)
        #expect(try await h.store.failedSinceReplaced() == [id])
        try await h.worker.regenerate([id])
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(await width(h, id, .thumb1536) == 90)
        #expect(try await h.store.failedSinceReplaced().isEmpty)
        await h.finish()
    }

    /// A pipe has no end, and opening one waits for whoever writes to it: ingest would stand still.
    @Test func aPipeInAnOriginalsPlaceHoldsNothingUp() async throws {
        let h = try Harness()
        guard
            case .added(let id) = try await h.store.addItem(
                fromFile: try picture(h, "a.png", width: 64, height: 48))
        else { throw StoreError.invalid("not added") }
        let original = try #require(try await h.store.originalFileURL(for: id))
        try FileManager.default.removeItem(at: original)
        #expect(mkfifo(original.path, 0o600) == 0)
        try await h.worker.enqueue([id])
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle(timeout: .seconds(20)))
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        // Lets go of whatever does wait there.
        let end = open(original.path, O_RDWR | O_NONBLOCK)
        if end >= 0 { close(end) }
        await h.finish()
    }

    /// Nothing can be made of what lies there now, and what is left of the earlier picture is not its.
    @Test func whatNobodyCanReadShowsNothingOfTheEarlierPicture() async throws {
        let h = try Harness()
        try await h.worker.start()
        guard
            case .added(let id) = try await h.worker.add(
                file: try picture(h, "a.png", width: 64, height: 48))
        else { throw StoreError.invalid("not added") }
        #expect(await h.worker.waitUntilIdle())
        #expect(try await !h.store.palette(of: id).isEmpty)
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Data("not a picture".utf8).write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        #expect(try await !h.store.palette(of: id).isEmpty, "until somebody has tried")
        try await h.worker.regenerate([id])
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(await width(h, id, .thumb256) == nil)
        #expect(try await h.store.palette(of: id).isEmpty)
        await h.finish()
    }

    /// It was away when its step began, and is back before that is written down: nobody has seen what
    /// it holds, so nothing says that its previews are wrong for good.
    @Test func aFileThatWasOnlyMissingKeepsItsPreviews() async throws {
        let h = try Harness()
        try await h.worker.start()
        guard
            case .added(let id) = try await h.worker.add(
                file: try picture(h, "a.png", width: 64, height: 48))
        else { throw StoreError.invalid("not added") }
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        let original = try #require(try await h.store.originalFileURL(for: id))
        try Data(contentsOf: try picture(h, "b.png", width: 90, height: 60)).write(to: original)
        #expect(try await h.store.checkOriginal(id, .whileOpen) == .replaced)
        try await h.worker.enqueue([id])
        let job = try #require(try await h.store.claimJobs(prefix: "ingest.", limit: 1).first)
        let away = h.scratch.file("away.png")
        try FileManager.default.moveItem(at: original, to: away)
        var failure: (any Error)?
        do { _ = try await h.pipeline.run(job) } catch { failure = error }
        try FileManager.default.moveItem(at: away, to: original)
        await h.worker.handleFailure(
            job, try #require(failure), turn: (failure as? IngestPipeline.Failure)?.turn)
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(await width(h, id, .thumb256) == 64)
        #expect(try await !h.store.palette(of: id).isEmpty)
        await h.finish()
    }
}
