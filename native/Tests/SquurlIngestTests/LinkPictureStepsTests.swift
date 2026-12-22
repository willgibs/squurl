import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// A link gives its picture up for another while a step is at work on it. The steps are claimed
/// and run by hand, as a worker does; one that is never written down as finished stands for a
/// Squurl that ended in the middle of it.
@Suite struct LinkPictureStepsTests {
    typealias Color = (UInt8, UInt8, UInt8)
    private static let red: Color = (200, 30, 30)
    private static let green: Color = (20, 160, 60)

    private func give(_ h: Harness, _ color: Color) async throws -> ItemID {
        let file = try Fixtures.write(
            Fixtures.image(width: 900, height: 600, left: color, right: color),
            to: h.scratch.file("\(color.0).png"), type: .png)
        let facts = LinkPictureFacts(
            mime: "image/png", fileExtension: "png", width: 900, height: 600)
        let answer = try await h.store.addItemsReportingPutBacks([
            NewItem(
                .url("https://example.com/work"),
                picture: .picture(try Data(contentsOf: file), facts))
        ])
        #expect(answer.pictures == [.added])
        let outcome: ItemAddOutcome = try #require(answer.outcomes.first)
        switch outcome {
        case .added(let id), .duplicate(let id, _, _, _):
            try await h.worker.enqueue([id])
            return id
        case .failed(let error): throw error
        }
    }

    private func take(_ h: Harness, _ id: ItemID) async throws {
        _ = try await h.store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true))
    }

    private func claim(_ h: Harness) async throws -> JobRecord? {
        try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 5).first
    }

    /// Runs the link's steps up to `step`, which is claimed and at work.
    private func atWork(_ h: Harness, on step: IngestPipeline.Step) async throws -> JobRecord {
        while true {
            let job = try #require(try await claim(h))
            if job.kind == step.rawValue { return job }
            let next = try await IngestPipeline(store: h.store).run(job).next
            try await h.store.finishJob(job.id, enqueueing: next)
        }
    }

    /// The next start, and what is shown once it has nothing left to do.
    private func start(_ h: Harness) async throws {
        try await h.worker.start()
        try await Task.sleep(for: .milliseconds(500))
        #expect(await h.worker.waitUntilIdle())
    }

    private func shows(_ h: Harness, _ id: ItemID, _ color: Color) async throws {
        let locator = MediaLocator(store: h.store)
        for variant in [MediaVariant.thumb256, .thumb768, .thumb1536] {
            let file = try #require(await locator.locate(id, variant), "no \(variant)")
            let source = try #require(CGImageSourceCreateWithURL(file as CFURL, nil))
            let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
            var pixel = [UInt8](repeating: 0, count: 4)
            let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
            let drawn = CGContext(
                data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            let context = try #require(drawn)
            context.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            let far = max(
                abs(Int(pixel[0]) - Int(color.0)), abs(Int(pixel[1]) - Int(color.1)),
                abs(Int(pixel[2]) - Int(color.2)))
            #expect(far < 30, "\(variant) shows \(pixel)")
        }
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(try await h.worker.status().failed == 0)
    }

    @Test(arguments: [IngestPipeline.Step.probe, .small, .large], [false, true])
    func theNewPictureIsMadeReadyAfterTheOldStep(step: IngestPipeline.Step, killed: Bool)
        async throws
    {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await give(h, Self.red)
        let old = try await atWork(h, on: step)
        try await take(h, id)
        #expect(try await give(h, Self.green) == id)
        // Its steps wait for the one at work, and nobody is woken for them meanwhile.
        #expect(try await claim(h) == nil)
        #expect(try await h.store.untilNextJob(prefix: SquurlIngest.jobPrefix) == nil)
        let next = try await IngestPipeline(store: h.store).run(old).next
        if !killed { try await h.store.finishJob(old.id, enqueueing: next) }
        try await start(h)
        try await shows(h, id, Self.green)
    }

    /// Taken away and brought back by an undo after a step has written its preview and before it
    /// says so. The picture is the one it began with, so what it made is taken, and has to be there.
    @Test func anUndoInTheMiddleOfAStepKeepsItsPreview() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await give(h, Self.red)
        let small = try await atWork(h, on: .small)
        let target = try #require(try await h.store.ingestTarget(id))
        let thumb = try Rendering.thumbnail(of: try #require(target.originalURL), maxPixel: 256)
        _ = try DerivedEncoder.write(
            thumb, layout: DerivedLayout(package: h.store.package), id: id, variant: .thumb256,
            quality: 0.7)

        let taken = try #require(
            try await h.store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true)))
        try await h.store.undo(taken)
        try await h.worker.enqueue(try await h.store.itemsAwaitingIngest(among: [id]))

        let look = AppearanceExtractor.extract(from: thumb)
        #expect(
            try await h.store.recordAppearance(
                id, placeholder: look.placeholder, palette: look.palette, of: target.originalPath))
        try await h.store.finishJob(
            small.id, enqueueing: [IngestPipeline.spec(.large, id, payload: .init(force: true))])
        try await start(h)
        try await shows(h, id, Self.red)
    }

    /// Taken away and not given anew: the step that is taken up finds nothing to do.
    @Test(arguments: [IngestPipeline.Step.probe, .small, .large])
    func aLinkWithoutItsPictureHasNothingLeftToDo(step: IngestPipeline.Step) async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let id = try await give(h, Self.red)
        _ = try await atWork(h, on: step)
        try await take(h, id)
        // What the step wrote before Squurl ended.
        let folder = h.store.package.root.appending(
            path: LibraryStore.derivedFolder(of: id.rawValue))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("old".utf8).write(to: folder.appending(path: "thumb256.heic"))
        try await start(h)
        #expect(await MediaLocator(store: h.store).locate(id, .thumb256) == nil)
        #expect(try await h.store.ingestTarget(id)?.state == .pending)
        #expect(try await h.store.jobCounts(prefix: SquurlIngest.jobPrefix) == JobCounts())
    }

    /// The library in between gave the link another picture, whose previews lie where the first
    /// one's did. The restored copy shows its own again.
    @Test func aRestoredLinkShowsTheOneItNames() async throws {
        let h = try Harness()
        let id = try await give(h, Self.red)
        try await start(h)
        try await shows(h, id, Self.red)
        let backup = try h.store.snapshot()
        try await take(h, id)
        _ = try await give(h, Self.green)
        #expect(await h.worker.waitUntilIdle())
        try await shows(h, id, Self.green)
        await h.finish()

        try LibraryStore.restore(libraryAt: h.scratch.libraryURL, from: backup)
        let store = try LibraryStore.open(at: h.scratch.libraryURL)
        let again = Harness(scratch: h.scratch, store: store)
        defer { Task { await again.finish() } }
        try await start(again)
        try await shows(again, id, Self.red)
    }
}
