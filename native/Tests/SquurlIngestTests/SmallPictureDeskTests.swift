import CoreGraphics
import Darwin
import Foundation
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// Who waits for whom, and what the desk leaves alone.
@Suite struct SmallPictureDeskTests {
    let h: Harness
    var caches: URL { h.scratch.url.appending(path: "Caches", directoryHint: .isDirectory) }
    var own: URL { caches.appending(path: h.store.manifest.id.rawValue) }

    init() throws { h = try Harness() }

    /// Pictures with their previews.
    private func add(_ range: Range<Int>) async throws -> [ItemID] {
        var ids: [ItemID] = []
        for n in range {
            let file = try Fixtures.write(
                Fixtures.image(width: 300, height: 200, seed: n + 1),
                to: h.scratch.file("\(n).png"), type: .png)
            ids.append(try await h.worker.add(file: file).itemID)
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        return ids
    }

    private var hurried: IngestConfiguration {
        var configuration = IngestConfiguration(pauseReason: { nil })
        (configuration.backlogStart, configuration.backlogPause) = (.zero, .zero)
        configuration.backlogPoll = .milliseconds(10)
        return configuration
    }
    /// As Squurl finds it at a later start: all of it was looked at before.
    private func begun(_ configuration: IngestConfiguration) async -> SmallPictureDesk {
        await SmallPictures(folder: own).begin()
        return SmallPictureDesk(store: h.store, root: caches, configuration: configuration)
    }
    /// Which of them a next start finds on the sheets.
    private func kept(_ ids: [ItemID]) async -> [Bool] {
        let layout = DerivedLayout(package: h.store.package)
        let wanted = ids.map { id in
            var info = stat()
            let file = layout.existing(id, .thumb256)
            #expect(file.map { lstat($0.path, &info) } == 0)
            return (id: id, mark: FileMark(info))
        }
        return await SmallPictures(folder: own).rows(wanted, side: 8).there
    }

    /// A Mac's own screenshots are files that could be clear and are not. One that is clear anywhere,
    /// if only in a corner, is left to whoever draws the ground behind it.
    @Test func whatCouldBeClearAndIsNotIsKept() async throws {
        func file(_ name: String, cut: Int) throws -> URL {
            let context = try #require(
                CGContext(
                    data: nil, width: 640, height: 400, bitsPerComponent: 8, bytesPerRow: 0,
                    space: Rendering.srgb,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.setFillColor(CGColor(srgbRed: 0.1, green: 0.4, blue: 0.8, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: 640, height: 400))
            context.clear(CGRect(x: 0, y: 0, width: cut, height: cut))
            let image = try #require(context.makeImage())
            #expect(Rendering.hasAlpha(image))
            return try Fixtures.write(image, to: h.scratch.file("\(name).png"), type: .png)
        }
        let screenshot = try await h.worker.add(file: file("screenshot", cut: 0)).itemID
        let window = try await h.worker.add(file: file("window", cut: 24)).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let desk = SmallPictureDesk(store: h.store, root: caches, configuration: .init())
        let answer = await desk.answer([screenshot, window], side: 16)
        #expect(Array(answer.prefix(2)) == [1, 0])
        await h.finish()
    }

    /// What was just saved gets its previews first, also when the person has gone.
    @Test func whatWasSavedGoesFirst() async throws {
        let ids = try await add(0..<2)
        await h.worker.stop()
        // One more waits, and nobody works on it.
        let file = try Fixtures.write(
            Fixtures.image(width: 300, height: 200, seed: 9), to: h.scratch.file("9.png"),
            type: .png)
        _ = try await h.worker.add(file: file)
        let desk = await begun(hurried)
        let filling = Task { await desk.fill() }
        // Not without end: one that does not wait may be done before anybody looks.
        for _ in 0..<200 where !desk.goesFirst { try await Task.sleep(for: .milliseconds(5)) }
        try await Task.sleep(for: .milliseconds(100))
        #expect(await kept(ids) == [false, false])
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await filling.value
        #expect(await kept(ids) == [true, true])
        await h.finish()
    }

    /// An older PDF that is half read is put off while this goes first. It waits in the queue then, and
    /// must not be waited for.
    @Test(.timeLimit(.minutes(1))) func whatWaitsForQuietItselfIsNotWaitedFor() async throws {
        let ids = try await add(0..<2)
        await h.worker.stop()
        try await h.store.enqueue([
            IngestPipeline.spec(.pages, ids[0], payload: .init(calm: true, once: true))
        ])
        #expect(try await h.store.hasJobsLeft(prefix: SquurlIngest.jobPrefix))
        await begun(hurried).fill()
        #expect(await kept(ids) == [true, true])
        await h.finish()
    }

    /// Only what an earlier version left waits for it: originals that were edited do not.
    @Test func onlyOlderWorkWaitsForIt() {
        var configuration = IngestConfiguration(pauseReason: { nil })
        configuration.othersFirst = { true }
        #expect(configuration.isQuiet() && !configuration.isTimeForOlder)
        configuration.othersFirst = { false }
        #expect(configuration.isTimeForOlder)
        configuration.isQuiet = { false }
        #expect(!configuration.isTimeForOlder)
    }

    /// What is never seen whole is not copied out of the library, and what was is taken back.
    @Test func whatIsHiddenOrInTheTrashIsNotKept() async throws {
        let ids = try await add(0..<3)
        let desk = await begun(hurried)
        #expect(await desk.answer(ids, side: 8).prefix(3) == Data([1, 1, 1]))
        try await h.store.setHidden([ids[0]], true)
        _ = try await h.store.trash([ids[1]])
        await desk.stop()
        await begun(hurried).fill()
        #expect(await kept(ids) == [false, false, true])
        await h.finish()
    }

    /// The page asks again for what it has not got when something changes, and the first request goes on.
    @Test func whatIsAskedForTwiceAtOnceIsMadeOnce() async throws {
        let ids = try await add(0..<4)
        let desk = await begun(hurried)
        let answers = await withTaskGroup(of: Data.self) { group in
            for _ in 0..<6 { group.addTask { await desk.answer(ids, side: 8) } }
            return await group.reduce(into: []) { $0.append($1) }
        }
        #expect(answers.count == 6)
        for answer in answers { #expect(answer.prefix(4) == Data([1, 1, 1, 1])) }
        // Each has one place on the sheet, and none was put there and taken out again.
        let sheet = try Data(contentsOf: own.appending(path: "0.open"))
        #expect(sheet.count == ids.count * Sheet.placeBytes)
        await h.finish()
    }

    @Test func onceItIsStoppedNothingIsRead() async throws {
        let ids = try await add(0..<2)
        let desk = await begun(hurried)
        #expect(await desk.answer([ids[0]], side: 8).first == 1)
        await desk.stop()
        #expect(await desk.answer([ids[0], ids[1]], side: 8).isEmpty)
        #expect(await kept(ids) == [true, false])
        await h.finish()
    }

    /// With the pause at an hour, one that goes on would not end.
    @Test(.timeLimit(.minutes(1))) func whereNothingCanBeKeptItIsNotMadeForNothing() async throws {
        let ids = try await add(0..<2)
        var configuration = hurried
        configuration.backlogPause = .seconds(3600)
        // Hardly any room is left.
        await SmallPictures(folder: own).begin()
        let full = SmallPictureDesk(
            store: h.store, root: caches, configuration: configuration,
            room: { _ in SmallPictureDesk.leastRoom - 1 })
        await full.fill()
        #expect(await kept(ids) == [false, false])

        // Nothing can be written.
        let files = FileManager.default
        try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: own.path)
        defer { try? files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: own.path) }
        await begun(configuration).fill()
        // Whoever asks is told that they are not there, and reads the previews.
        let desk = await begun(hurried)
        #expect(await desk.answer(ids, side: 8).prefix(2) == Data([0, 0]))
        #expect(await desk.answer(ids, side: 8).count == 2 * (1 + 8 * 8 * 4))
        await h.finish()
    }

    /// The link stays, so only the word that its files are gone takes its picture off the sheet.
    @Test func aLinksPictureGoesWithItsFiles() async throws {
        let png = try Data(
            contentsOf: Fixtures.write(
                Fixtures.image(width: 900, height: 600, seed: 3), to: h.scratch.file("l.png"),
                type: .png))
        let facts = LinkPictureFacts(
            mime: "image/png", fileExtension: "png", width: 900, height: 600)
        let answer = try await h.store.addItemsReportingPutBacks([
            NewItem(.url("https://example.com/work"), picture: .picture(png, facts))
        ])
        guard case .added(let id)? = answer.outcomes.first else {
            Issue.record("the link was not added")
            return
        }
        try await h.worker.enqueue([id])
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let desk = await begun(hurried)
        #expect(await desk.answer([id], side: 8).first == 1)
        _ = try await h.store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true))
        await h.store.removeWhatLeft()
        var isGone = false
        for _ in 0..<200 where !isGone {
            isGone = await SmallPictures(folder: own).count == 0
            if !isGone { try await Task.sleep(for: .milliseconds(20)) }
        }
        #expect(isGone)
        await h.finish()
    }
}
