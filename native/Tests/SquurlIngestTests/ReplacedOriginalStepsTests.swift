import Foundation
import SquurlModels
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
}
