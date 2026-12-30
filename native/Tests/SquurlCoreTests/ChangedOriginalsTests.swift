import Darwin
import Foundation
import SquurlIngest
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Reads of the first picture that opens how wide it is, as its words, its label and its vector, and
/// keeps count.
private final class WidthReader: PictureAnalyzing {
    private let widths = Mutex<[Int]>([])
    /// A wider picture is not opened, as one of too many pixels is not.
    private let most: Int
    /// A reading that has begun waits here while it is shut.
    let shut = Mutex(false)

    init(most: Int = .max) { self.most = most }

    var method: String { "width/v1" }
    var read: [Int] { widths.withLock { $0 } }

    func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        var found: (width: Int, height: Int)?
        for picture in pictures where found == nil {
            found = await MediaProbe.imageHeaderSize(picture, limit: .seconds(300))
            if let size = found, size.width > most { found = nil }
        }
        guard let size = found else { return .failed("no picture") }
        widths.withLock { $0.append(size.width) }
        while shut.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(10)) }
        return .done(
            AnalysisResult(
                text: "wide\(size.width)", textMethod: method,
                vector: Data([UInt8(truncatingIfNeeded: size.width)]),
                vectorMethod: method, vectorDimensions: 1, labels: ["label\(size.width)"]))
    }
}

/// An original that another app edits: the new picture is read as a new save is, and takes the place of
/// all that was read of the earlier one, whether Squurl was open or closed.
@Suite(.timeLimit(.minutes(5))) struct ChangedOriginalsTests {
    private func harness(
        _ reader: WidthReader, _ pace: OriginalsPace = .test(), reopening: TempDir? = nil
    ) throws -> Harness {
        try Harness(
            analysis: AnalysisConfiguration(
                analyzer: reader, errorWait: .milliseconds(50), pauseReason: { nil }),
            originals: pace, reopening: reopening)
    }

    private func picture(_ width: Int) -> Data {
        Pictures.png(width: width, height: 40, bands: [(UInt32(width) * 0x010203, 1)])
    }

    private func found(_ text: String, _ app: Session) async throws -> [String] {
        let reply = try await app.send("items.query", ["filter": ["text": text]])
        return (reply.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
    }

    private func eventually(_ holds: () async throws -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(60)
        while ContinuousClock.now < end {
            if try await holds() { return true }
            try await Task.sleep(for: .milliseconds(30))
        }
        return false
    }

    /// Adds pictures of these widths and waits until each is found by its words.
    private func add(_ widths: [Int], _ h: Harness, _ app: Session) async throws -> [String] {
        let ids = try await OriginalsWatcherTests.add(widths.map(picture), h, app)
        for (id, width) in zip(ids, widths) {
            #expect(try await eventually { try await found("wide\(width)", app) == [id] })
        }
        return ids
    }

    private func item(_ id: String, _ app: Session) async throws -> [String: Any] {
        let reply = try await app.send("items.get", ["ids": [id]])
        return try #require((reply.result["items"] as? [[String: Any]])?.first)
    }

    private func thumbnailWidth(_ id: String, _ app: Session) async throws -> Int? {
        let reply = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        return (reply.result["media"] as? [[String: Any]])?.first?["width"] as? Int
    }

    @Test func aPictureEditedInAnotherAppIsReadAnew() async throws {
        let reader = WidthReader()
        let h = try harness(reader)
        try await h.core.start()
        let app = try await h.session()
        let ids = try await add([64, 72], h, app)
        #expect(try await app.send("items.update", ["id": ids[0], "title": "Mine"]).ok)
        let store = h.core.store
        try picture(120).write(to: try await OriginalsWatcherTests.original(ids[0], h))
        #expect(try await eventually { try await found("wide120", app) == [ids[0]] })
        #expect(try await found("wide64", app).isEmpty)
        #expect(try await found("label64", app).isEmpty)
        #expect(try await found("label120", app) == [ids[0]])
        #expect(
            try await store.storedVector(of: ItemID(unchecked: ids[0]))?.bytes == Data([120]))
        #expect(try await thumbnailWidth(ids[0], app) == 120)
        let edited = try await item(ids[0], app)
        #expect(edited["title"] as? String == "Mine" && edited["width"] as? Int == 120)
        #expect(edited["analysis"] as? String == "done")
        #expect(reader.read == [64, 72, 120] || reader.read == [72, 64, 120], "\(reader.read)")
        await h.core.stop()
    }

    /// An editor that saves again and again, some of it half written, then comes to rest.
    @Test func manySavesInARowAreReadAFewTimesAndTheLastOneStays() async throws {
        let reader = WidthReader()
        var pace = OriginalsPace.test()
        // Far longer than a file stays half written here, which would be read again at once.
        (pace.still, pace.apart) = (.milliseconds(500), .seconds(3))
        let h = try harness(reader, pace)
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        let file = try await OriginalsWatcherTests.original(id, h)
        let began = ContinuousClock.now
        for width in 100..<110 {
            let bytes = picture(width)
            try bytes.prefix(bytes.count / 2).write(to: file)
            try await Task.sleep(for: .milliseconds(50))
            try bytes.write(to: file)
            // Still for long enough each time.
            try await Task.sleep(for: .seconds(1))
        }
        #expect(try await eventually { try await found("wide109", app) == [id] })
        // The words can be of the last one before it is noticed, as they are read from the file itself.
        #expect(try await eventually { try await thumbnailWidth(id, app) == 109 })
        #expect(await h.core.waitUntilIngestIdle())
        // The first, one for each stretch of time it took, and one that was due at the end.
        let most = 2 + Int((ContinuousClock.now - began) / pace.apart)
        #expect(reader.read.count <= most, "\(reader.read)")
        await h.core.stop()
    }

    /// Written to again just as its reading ends, before that has been noted down: this too waits for
    /// `apart`, counted from there. On a busy Mac that moment is long enough for an editor's next save.
    @Test func aSaveThatComesAsAReadingEndsWaitsAsEveryOther() async throws {
        var pace = OriginalsPace.test()
        (pace.still, pace.apart) = (.milliseconds(10), .milliseconds(700))
        let settling = SettlingOriginals(pace)
        let id = ItemID.generate()
        let read = Mutex<[(began: ContinuousClock.Instant, ended: ContinuousClock.Instant)]>([])
        settling.start { [weak settling] asked in
            let began = ContinuousClock.now
            if read.withLock({ $0.isEmpty }) { settling?.note(asked) }
            read.withLock { $0.append((began, .now)) }
            return .replaced
        }
        settling.note(id)
        #expect(try await eventually { read.withLock { $0.count } == 2 })
        let both = read.withLock { $0 }
        #expect(both[1].began - both[0].ended >= pace.apart)
        await settling.stop()
    }

    /// What is written half and stays so for a while is no picture. It is shown as a new save would
    /// be, not as the picture that is gone, and is whole again once the rest has come.
    @Test func aFileThatStayedHalfWrittenIsMendedWhenTheRestComes() async throws {
        let reader = WidthReader()
        let h = try harness(reader)
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        let file = try await OriginalsWatcherTests.original(id, h)
        try Data("not a picture yet".utf8).write(to: file)
        #expect(
            try await eventually {
                try await h.core.store.ingestTarget(ItemID(unchecked: id))?.state == .failed
            })
        #expect(try await eventually { try await thumbnailWidth(id, app) == nil })
        #expect(try await eventually { try await found("wide64", app).isEmpty })
        try picture(120).write(to: file)
        // A reading of the half one may open the whole one, so its words can come before it is noticed.
        #expect(try await eventually { try await thumbnailWidth(id, app) == 120 })
        #expect(try await eventually { try await found("wide120", app) == [id] })
        await h.core.stop()
    }

    /// The reading of the earlier picture ends after another has taken its place.
    @Test func aReadingThatWasUnderWayIsNotKept() async throws {
        let reader = WidthReader()
        let h = try harness(reader)
        try await h.core.start()
        let app = try await h.session()
        reader.shut.withLock { $0 = true }
        let id = try await OriginalsWatcherTests.add([picture(64)], h, app)[0]
        #expect(try await eventually { reader.read == [64] })
        try picture(120).write(to: try await OriginalsWatcherTests.original(id, h))
        #expect(
            try await eventually {
                try await h.core.store.ingestTarget(ItemID(unchecked: id))?.turn == 1
            })
        #expect(await h.core.waitUntilIngestIdle())
        reader.shut.withLock { $0 = false }
        #expect(try await eventually { try await found("wide120", app) == [id] })
        #expect(try await found("wide64", app).isEmpty)
        #expect(reader.read == [64, 120])
        await h.core.stop()
    }

    @Test func aPictureEditedWhileSquurlWasClosedIsReadAnewAtTheNextStart() async throws {
        let before = try harness(WidthReader())
        try await before.core.start()
        var app = try await before.session()
        let ids = try await add([64, 72, 80], before, app)
        let files = [
            try await OriginalsWatcherTests.original(ids[0], before),
            try await OriginalsWatcherTests.original(ids[1], before),
        ]
        await before.core.stop()
        try await before.core.store.close()
        try picture(120).write(to: files[0])
        // Touched, by a backup or a copy.
        try FileManager.default.setAttributes(
            [.modificationDate: Date(timeIntervalSinceNow: 90)], ofItemAtPath: files[1].path)

        let reader = WidthReader()
        let h = try harness(reader, .test(launch: .milliseconds(50)), reopening: before.dir)
        try await h.core.start()
        app = try await h.session()
        #expect(try await eventually { try await found("wide120", app) == [ids[0]] })
        #expect(try await found("wide64", app).isEmpty)
        #expect(try await thumbnailWidth(ids[0], app) == 120)
        #expect(try await found("wide72", app) == [ids[1]])
        #expect(
            try await eventually {
                try await h.core.store.lookAtOriginals(after: nil) == .init()
            }, "the new date is noted")
        #expect(reader.read == [120], "nothing else was read: \(reader.read)")
        await h.core.stop()
    }

    /// An earlier version made new previews of it and kept the words of the picture before.
    @Test func wordsThatMayBeOfAnEarlierPictureAreReadAnewOnce() async throws {
        let before = try harness(WidthReader())
        try await before.core.start()
        var app = try await before.session()
        let ids = try await add([64, 72], before, app)
        let store = before.core.store
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    DELETE FROM original_reads;
                    UPDATE item_text SET text = 'wide99' WHERE item_id = ? AND source = 'ocr';
                    """, arguments: [ids[0]])
        }
        try FileManager.default.setAttributes(
            [.modificationDate: Date(timeIntervalSinceNow: 90)],
            ofItemAtPath: try await OriginalsWatcherTests.original(ids[0], before).path)
        await before.core.stop()
        try await store.close()

        let reader = WidthReader()
        let h = try harness(reader, .test(launch: .milliseconds(50)), reopening: before.dir)
        try await h.core.start()
        app = try await h.session()
        #expect(try await eventually { try await found("wide64", app) == [ids[0]] })
        #expect(try await found("wide99", app).isEmpty)
        #expect(reader.read == [64], "\(reader.read)")
        await h.core.stop()
    }

    /// Squurl ended just after the change was noted: the next start makes every preview anew.
    @Test func whatWasNotedIsFinishedWithoutBeingAskedFor() async throws {
        let h = try harness(WidthReader())
        try await h.core.ingest.start()
        let app = try await h.session()
        let id = try await OriginalsWatcherTests.add([picture(64)], h, app)[0]
        try picture(120).write(to: try await OriginalsWatcherTests.original(id, h))
        #expect(
            try await h.core.store.checkOriginal(ItemID(unchecked: id), .whileOpen) == .replaced)
        let locator = MediaLocator(store: h.core.store)
        for variant in [MediaVariant.thumb256, .thumb768, .thumb1536] {
            #expect(
                try await eventually {
                    let file = try #require(await locator.locate(ItemID(unchecked: id), variant))
                    return await MediaProbe.imageHeaderSize(file, limit: .seconds(300))?.width
                        == 120
                }, "\(variant)")
        }
        await h.core.stop()
    }

    /// A copy of a library in which every file has a new date, larger than what is read at once.
    @Test func aLibraryWhoseDatesAllMovedIsComparedInQuietAndKeepsEverything() async throws {
        let before = try harness(WidthReader())
        try await before.core.start()
        var app = try await before.session()
        let widths = Array(30..<54)
        let ids = try await add(widths, before, app)
        for id in ids {
            try FileManager.default.setAttributes(
                [.modificationDate: Date(timeIntervalSinceNow: 90)],
                ofItemAtPath: try await OriginalsWatcherTests.original(id, before).path)
        }
        // As from before the table was there, for half of them.
        try await before.core.store.pool.write { db in
            try db.execute(
                sql: "DELETE FROM original_reads WHERE item_id IN (SELECT id FROM items LIMIT 22)")
        }
        await before.core.stop()
        try await before.core.store.close()

        let reader = WidthReader()
        var pace = OriginalsPace.test(launch: .zero)
        (pace.step, pace.atOnce) = (5, 3)
        let atWork = Sent<Bool>()
        atWork.add(true)
        let h = try Harness(
            analysis: AnalysisConfiguration(
                analyzer: reader, errorWait: .milliseconds(50), pauseReason: { nil }),
            quiet: { atWork.isEmpty }, originals: pace, reopening: before.dir)
        try await h.core.start()
        app = try await h.session()
        let left = {
            let looked = try await h.core.store.lookAtOriginals(after: nil)
            return looked.redated.count + looked.laterThanWords.count
        }
        #expect(try await eventually { try await left() == widths.count - pace.atOnce })
        try await Task.sleep(for: .milliseconds(500))
        #expect(try await left() == widths.count - pace.atOnce, "the rest waits for quiet")
        _ = atWork.take()
        #expect(
            try await eventually {
                try await h.core.store.lookAtOriginals(after: nil) == .init()
            })
        #expect(reader.read.isEmpty, "\(reader.read)")
        for (id, width) in zip(ids, widths) {
            #expect(try await found("wide\(width)", app) == [id])
        }
        await h.core.stop()
    }

    /// iCloud takes the contents of a file off the Mac while Squurl is open, after it was edited on
    /// another one.
    @Test func aFileThatIsInICloudWaitsUntilItIsBack() async throws {
        let reader = WidthReader()
        let h = try harness(reader)
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        let file = try await OriginalsWatcherTests.original(id, h)
        h.core.store.givenAway.withLock { $0 = { $0.hasSuffix(file.lastPathComponent) } }
        try picture(120).write(to: file)
        try await Task.sleep(for: .seconds(2))
        #expect(reader.read == [64])
        #expect(try await found("wide64", app) == [id])
        h.core.store.givenAway.withLock { $0 = nil }
        // Its contents come back: the same file under the same name, told as written to.
        try picture(120).write(to: file)
        #expect(try await eventually { try await found("wide120", app) == [id] })
        await h.core.stop()
    }

    /// All that a person gave a save, and what they can still take back, before and after.
    @Test func whatAPersonDidWithItStaysAsItIs() async throws {
        let h = try harness(WidthReader())
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        func send(_ name: String, _ params: [String: Any]) async throws -> [String: Any] {
            let reply = try await app.send(name, params)
            #expect(reply.ok, "\(name): \(reply.json)")
            return reply.result
        }
        _ = try await send("items.update", ["id": id, "title": "Mine", "note": "By hand"])
        _ = try await send("tags.add", ["name": "kept", "itemIds": [id]])
        let shelf = try await send("collections.create", ["name": "Shelf"])
        let shelfID = try #require((shelf["collection"] as? [String: Any])?["id"] as? String)
        _ = try await send("collections.addItems", ["id": shelfID, "itemIds": [id]])
        _ = try await send("collections.update", ["id": shelfID, "coverItemId": id])
        let board = try await send("boards.create", ["name": "Wall", "itemIds": [id]])
        let boardID = try #require((board["board"] as? [String: Any])?["id"] as? String)
        let nodes = try await send("boards.get", ["id": boardID])["nodes"] as? [[String: Any]]
        let place = try #require(nodes?.first?["id"] as? String)
        let crop: [String: Any] = ["x": 0.25, "y": 0, "w": 0.5, "h": 0.5]
        let cropped = try await send(
            "boards.applyOps",
            [
                "id": boardID,
                "ops": [["op": "set", "id": place, "set": ["x": 40, "item": ["crop": crop]]]],
            ])
        func given() async throws -> [NSObject] {
            let board = try await send("boards.get", ["id": boardID])
            let item = try await item(id, app)
            let collections = try await send("collections.list", [:])
            return [
                try #require(board["nodes"] as? NSArray),
                [item["title"], item["note"], item["tags"], item["collections"]]
                    .map { $0 ?? "none" } as NSArray,
                try #require(collections["collections"] as? NSArray),
            ]
        }
        let before = try await given()
        let activity = try await h.core.store.activity().count
        try picture(120).write(to: try await OriginalsWatcherTests.original(id, h))
        #expect(try await eventually { try await found("wide120", app) == [id] })
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await given() == before)
        #expect(try await h.core.store.activity().count == activity)
        // The crop was given before the picture changed, and is still theirs to take back.
        let last = try #require(cropped["activityId"] as? String)
        _ = try await send("history.undo", ["target": ["kind": "activity", "id": last]])
        let after = try await send("boards.get", ["id": boardID])["nodes"] as? [[String: Any]]
        #expect((after?.first?["item"] as? [String: Any])?["crop"] == nil)
        #expect(try await item(id, app)["title"] as? String == "Mine")
        await h.core.stop()
    }

    /// A picture of too many pixels is read from its large preview, which is made last of all.
    @Test func aPictureTooLargeToBeReadWholeIsReadFromItsOwnPreview() async throws {
        let reader = WidthReader(most: 1600)
        let h = try harness(reader)
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        try Pictures.png(width: 3000, height: 2000).write(
            to: try await OriginalsWatcherTests.original(id, h))
        #expect(try await eventually { reader.read.count > 1 })
        #expect(reader.read == [64, 1536], "\(reader.read)")
        #expect(try await eventually { try await found("wide1536", app) == [id] })
        await h.core.stop()
    }

    /// Low Power Mode when Squurl starts: nothing can be made of a file then, so none is read.
    @Test func whileTheMacSavesPowerNothingIsCompared() async throws {
        let before = try harness(WidthReader())
        try await before.core.start()
        var app = try await before.session()
        let id = try await add([64], before, app)[0]
        let file = try await OriginalsWatcherTests.original(id, before)
        await before.core.stop()
        try await before.core.store.close()
        try picture(120).write(to: file)

        let paused = Sent<Bool>()
        paused.add(true)
        // The folder's events can still tell of the edit, and are not what is asked about here.
        var pace = OriginalsPace.test(launch: .milliseconds(50))
        pace.still = .seconds(3600)
        let h = try pausable(WidthReader(), paused, pace, reopening: before.dir)
        try await h.core.start()
        app = try await h.session()
        try await Task.sleep(for: .seconds(1))
        #expect(try await h.core.store.ingestTarget(ItemID(unchecked: id))?.turn == 0)
        _ = paused.take()
        #expect(try await eventually { try await found("wide120", app) == [id] })
        await h.core.stop()
    }

    // MARK: At a bad moment

    /// Ingest and analysis that stand still while `paused`, as in Low Power Mode.
    private func pausable(
        _ reader: WidthReader, _ paused: Sent<Bool>,
        _ pace: OriginalsPace = .test(launch: .milliseconds(50)), reopening: TempDir? = nil
    ) throws -> Harness {
        let reason: @Sendable () -> IngestPauseReason? = { paused.isEmpty ? nil : .lowPower }
        return try Harness(
            analysis: AnalysisConfiguration(
                analyzer: reader, errorWait: .milliseconds(50), pausedPoll: .milliseconds(50),
                pauseReason: reason),
            pause: reason, originals: pace, reopening: reopening)
    }

    /// Waits until the change is noticed; nothing is read of it yet.
    private func replaced(_ id: String, _ h: Harness) async throws -> Bool {
        try await eventually {
            try await h.core.store.ingestTarget(ItemID(unchecked: id))?.turn == 1
        }
    }

    /// In Low Power Mode nothing is read for hours. A search finds the save all the same.
    @Test func untilTheNewPictureIsReadASearchFindsItByTheOldWords() async throws {
        let paused = Sent<Bool>()
        let h = try pausable(WidthReader(), paused)
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        paused.add(true)
        try picture(120).write(to: try await OriginalsWatcherTests.original(id, h))
        #expect(try await replaced(id, h))
        #expect(try await found("wide64", app) == [id])
        #expect(try await found("label64", app) == [id])
        #expect(try await item(id, app)["analysis"] as? String == "pending")
        _ = paused.take()
        #expect(try await eventually { try await found("wide120", app) == [id] })
        #expect(try await found("wide64", app).isEmpty)
        #expect(try await found("label64", app).isEmpty)
        await h.core.stop()
    }

    /// The file is away in the moment its previews are to be made, and comes back as it was.
    @Test func aFileThatWasAwayWhileItWasToBeReadIsReadWhenItIsBack() async throws {
        let paused = Sent<Bool>()
        let h = try pausable(WidthReader(), paused)
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        let file = try await OriginalsWatcherTests.original(id, h)
        paused.add(true)
        try picture(120).write(to: file)
        #expect(try await replaced(id, h))
        let away = h.dir.url.appending(path: "away.png")
        try FileManager.default.moveItem(at: file, to: away)
        _ = paused.take()
        #expect(
            try await eventually {
                try await h.core.store.ingestTarget(ItemID(unchecked: id))?.state == .failed
            })
        try FileManager.default.moveItem(at: away, to: file)
        #expect(try await eventually { try await found("wide120", app) == [id] })
        // Back before its words were read, it is read at once, and its previews are made once it is still.
        #expect(try await eventually { try await thumbnailWidth(id, app) == 120 })
        #expect(try await found("wide64", app).isEmpty)
        await h.core.stop()
    }

    /// Moved away and back so fast that nobody saw it gone, and without a preview to tell its age by.
    @Test func oneThatWasGivenUpOnIsTriedAgainWheneverItsFileIsNamed() async throws {
        let h = try harness(WidthReader())
        try await h.core.start()
        let app = try await h.session()
        let id = try await add([64], h, app)[0]
        try picture(120).write(to: try await OriginalsWatcherTests.original(id, h))
        #expect(try await eventually { try await thumbnailWidth(id, app) == 120 })
        #expect(await h.core.waitUntilIngestIdle())
        let item = ItemID(unchecked: id)
        try await h.core.store.setIngestState(item, .failed)
        h.core.ingest.removeDerived([item])
        #expect(try await thumbnailWidth(id, app) == nil)
        #expect(await h.core.originalOnDisk(item) == .unchanged)
        #expect(try await eventually { try await h.core.store.ingestTarget(item)?.state == .ready })
        #expect(try await thumbnailWidth(id, app) == 120)
        await h.core.stop()
    }

    /// The file gives no permission for a moment, and nothing tells when it does again.
    @Test func aFileThatCouldNotBeReadIsTriedAgainAtTheNextStart() async throws {
        let paused = Sent<Bool>()
        var h = try pausable(WidthReader(), paused)
        try await h.core.start()
        var app = try await h.session()
        let id = try await add([64], h, app)[0]
        let file = try await OriginalsWatcherTests.original(id, h)
        paused.add(true)
        try picture(120).write(to: file)
        #expect(try await replaced(id, h))
        #expect(chmod(file.path, 0) == 0)
        _ = paused.take()
        #expect(
            try await eventually {
                try await h.core.store.ingestTarget(ItemID(unchecked: id))?.state == .failed
            })
        #expect(
            try await eventually { try await item(id, app)["analysis"] as? String != "pending" })
        #expect(chmod(file.path, 0o644) == 0)
        await h.core.stop()
        try await h.core.store.close()

        h = try pausable(WidthReader(), paused, reopening: h.dir)
        try await h.core.start()
        app = try await h.session()
        #expect(try await eventually { try await found("wide120", app) == [id] })
        #expect(try await found("wide64", app).isEmpty, "not of the preview that was left")
        #expect(try await thumbnailWidth(id, app) == 120)
        await h.core.stop()
    }

    @Test func stoppingDoesNotWaitForTheLook() async throws {
        var pace = OriginalsPace.test(launch: .seconds(3600))
        pace.still = .seconds(3600)
        let h = try harness(WidthReader(), pace)
        try await h.core.start()
        h.core.settling.note(.generate())
        let began = ContinuousClock.now
        await h.core.stop()
        #expect(ContinuousClock.now - began < .seconds(600))
    }
}
