import CoreGraphics
import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

@Suite struct AppearanceTests {
    @Test func paletteAndPlaceholderAreDeterministic() throws {
        let picture = Fixtures.image(
            width: 300, height: 200, left: (200, 40, 40), right: (30, 60, 200), seed: 5)
        let first = AppearanceExtractor.extract(from: picture)
        for _ in 0..<5 {
            #expect(AppearanceExtractor.extract(from: picture) == first)
        }
        // Two flat halves: two strong colours, red and blue, about half each.
        #expect(first.palette.count >= 2 && first.palette.count <= 8)
        let top = Array(first.palette.prefix(2))
        #expect(top.allSatisfy { abs($0.weight - 0.5) < 0.1 })
        #expect(top.contains { $0.a > 30 }, "a red-ish colour (positive a*)")
        #expect(top.contains { $0.b < -30 }, "a blue-ish colour (negative b*)")
        #expect(abs(first.palette.reduce(0) { $0 + $1.weight } - 1) < 1e-9)
        let red = first.placeholder >> 16 & 255
        let blue = first.placeholder & 255
        #expect(red > 90 && blue > 90, "the average of red and blue is purple")
    }

    @Test func paletteHasAtMostEightColoursAndLabMatchesHex() throws {
        // A rainbow ramp has many distinct colours.
        let context = CGContext(
            data: nil, width: 256, height: 32, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        for x in 0..<256 {
            let hue = Double(x) / 256 * 6
            let f = hue - hue.rounded(.down)
            let (r, g, b): (Double, Double, Double) =
                switch Int(hue) % 6 {
                case 0: (1, f, 0)
                case 1: (1 - f, 1, 0)
                case 2: (0, 1, f)
                case 3: (0, 1 - f, 1)
                case 4: (f, 0, 1)
                default: (1, 0, 1 - f)
                }
            context.setFillColor(CGColor(red: r, green: g, blue: b, alpha: 1))
            context.fill(CGRect(x: x, y: 0, width: 1, height: 32))
        }
        let appearance = AppearanceExtractor.extract(from: context.makeImage()!)
        #expect(appearance.palette.count == 8 || appearance.palette.count > 4)
        #expect(appearance.palette.count <= 8)
        for color in appearance.palette {
            let rgb = AppearanceExtractor.srgb(l: color.l, a: color.a, b: color.b)
            #expect(color.hex == String(format: "#%02X%02X%02X", rgb.r, rgb.g, rgb.b))
        }
    }

    @Test func transparentImageIgnoresClearPixels() throws {
        let context = CGContext(
            data: nil, width: 40, height: 40, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(red: 0, green: 1, blue: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 10, height: 40))
        let appearance = AppearanceExtractor.extract(from: context.makeImage()!)
        // By its palette it is green alone; what is clear is no black in it. It stands on its tile.
        let green = try #require(appearance.palette.first?.hex.dropFirst())
        #expect(Int(green, radix: 16)! >> 8 & 255 > 200)
        #expect(appearance.palette.count == 1)
        #expect(appearance.placeholder == ClearGround.light.rgb)
    }

    @Test func layoutRowsCarryThePlaceholder() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 120, height: 80, left: (255, 0, 0), right: (255, 0, 0)),
            to: h.scratch.file("p.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        var page = try await h.store.queryLayout()
        #expect(page.rows.first?.placeholder == nil, "before ingest")
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        page = try await h.store.queryLayout()
        let row = try #require(page.rows.first)
        #expect(row.id == id && row.width == 120 && row.height == 80)
        let placeholder = try #require(row.placeholder)
        #expect(placeholder >> 16 & 255 > 240 && placeholder & 255 < 15)
        // The same bytes again give the same colour.
        let before = placeholder
        try await h.worker.regenerate([id])
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.queryLayout().rows.first?.placeholder == before)
    }
}

@Suite struct LocatorTests {
    @Test func refusesTraversalAndUnknownVariants() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 60, height: 40), to: h.scratch.file("l.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let locator = MediaLocator(store: h.store)
        #expect(await locator.locate(item: id.rawValue, variant: "thumb256") != nil)
        #expect(await locator.locate(item: id.rawValue, variant: "original") != nil)
        for bad in ["../original", "thumb256/../../squurl.db", "..", "", "THUMB256", "thumb999"] {
            #expect(await locator.locate(item: id.rawValue, variant: bad) == nil, "\(bad)")
        }
        for bad in [
            "../../etc/passwd", "itm_../..", "", id.rawValue + "/..",
            "itm_" + String(repeating: "Z", count: 26),
        ] {
            #expect(await locator.locate(item: bad, variant: "original") == nil, "\(bad)")
        }
        // A well-formed id nobody added.
        let ghost = ItemID.generate()
        #expect(await locator.locate(ghost, .original) == nil)
        #expect(await locator.locate(ghost, .thumb256) == nil)
    }

    @Test func symlinksLeadingOutAreRefused() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 60, height: 40), to: h.scratch.file("s.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let locator = MediaLocator(store: h.store)
        let secret = h.scratch.file("secret.txt")
        try Data("secret".utf8).write(to: secret)
        // A derived file replaced by a link to a file outside the package.
        let derived = try #require(await locator.locate(id, .thumb256))
        try FileManager.default.removeItem(at: derived)
        try FileManager.default.createSymbolicLink(at: derived, withDestinationURL: secret)
        #expect(await locator.locate(id, .thumb256) == nil)
        // The original replaced by a link out.
        let original = try #require(await locator.locate(id, .original))
        try FileManager.default.removeItem(at: original)
        try FileManager.default.createSymbolicLink(at: original, withDestinationURL: secret)
        #expect(await locator.locate(id, .original) == nil)
    }

    @Test func aTamperedDatabasePathIsRefused() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        #expect(LibraryStore.insidePackage("../outside.png", h.store.package) == nil)
        #expect(LibraryStore.insidePackage("/etc/passwd", h.store.package) == nil)
        #expect(LibraryStore.insidePackage("originals/../../x", h.store.package) == nil)
        #expect(LibraryStore.insidePackage("originals/2026/11/a.png", h.store.package) != nil)
    }
}

@Suite struct WorkerTests {
    @Test func resumesAfterASimulatedCrash() async throws {
        let scratch = try Scratch()
        var store = try LibraryStore.create(at: scratch.libraryURL, name: "Crash")
        var worker = IngestWorker(store: store)
        var ids: [ItemID] = []
        for index in 0..<6 {
            let url = try Fixtures.write(
                Fixtures.image(width: 300 + index, height: 200, seed: index),
                to: scratch.file("c\(index).jpg"), type: .jpeg)
            ids.append(try await worker.add(file: url).itemID)
        }
        // Two jobs were claimed (running) when the process died; one item (added straight
        // through the store) never got its jobs.
        let claimed = try await store.claimJobs(prefix: "ingest.", limit: 2)
        #expect(claimed.count == 2)
        let lost = try await store.addItem(
            fromFile: try Fixtures.write(
                Fixtures.image(width: 90, height: 90, seed: 99), to: scratch.file("lost.png"),
                type: .png)
        ).itemID
        #expect(try await store.jobCounts(prefix: "ingest.").running == 2)
        try await store.close()

        // Relaunch.
        store = try LibraryStore.open(at: scratch.libraryURL)
        worker = IngestWorker(
            store: store,
            configuration: IngestConfiguration(
                concurrency: 2, errorWait: .milliseconds(20), reconcileInterval: .milliseconds(200),
                pauseReason: { nil }))
        try await worker.start()
        #expect(await worker.waitUntilIdle())
        let locator = MediaLocator(store: store)
        for id in ids + [lost] {
            #expect(try await store.ingestTarget(id)?.state == .ready, "\(id)")
            #expect(await locator.locate(id, .thumb1536) != nil)
        }
        #expect(try await store.jobCounts(prefix: "ingest.") == JobCounts())
        await worker.stop()
        try await store.close()
    }

    @Test func aJobThatKeepsKillingTheAppIsParkedNotLooped() async throws {
        let h = try Harness(maxAttempts: 2)
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 50, height: 50), to: h.scratch.file("k.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        for _ in 0..<2 {  // two runs that never finished
            _ = try await h.store.claimJobs(prefix: "ingest.", limit: 1)
            try await h.store.recoverRunningJobs(prefix: "ingest.", maxAttempts: 5)
        }
        let again = try await h.store.claimJobs(prefix: "ingest.", limit: 1)
        #expect(again.first?.attempts == 3)
        let recovered = try await h.store.recoverRunningJobs(prefix: "ingest.", maxAttempts: 2)
        #expect(recovered == 0)
        #expect(try await h.store.jobCounts(prefix: "ingest.").failed == 1)
        _ = id
    }

    @Test func pausesUnderPressureAndResumes() async throws {
        let pressure = Mutex<IngestPauseReason?>(.thermalPressure)
        let h = try Harness(pause: { pressure.withLock { $0 } })
        defer { Task { await h.finish() } }
        let log = EventLog(h.worker.events())
        let url = try Fixtures.write(
            Fixtures.image(width: 200, height: 100), to: h.scratch.file("t.png"), type: .png)
        try await h.worker.start()
        // Adding is not held up by the pause, and the item is there at once.
        let id = try await h.worker.add(file: url).itemID
        #expect(try await h.store.items([id]).count == 1)
        try await Task.sleep(for: .milliseconds(300))
        #expect(try await h.store.ingestTarget(id)?.state == .pending)
        #expect(try await h.worker.status().pause == .thermalPressure)
        #expect(try await h.worker.status().queued == 1)
        #expect(await MediaLocator(store: h.store).locate(id, .thumb256) == nil)

        pressure.withLock { $0 = nil }
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        #expect(await log.waitFor { $0.contains(.idle) })
        let events = log.events
        #expect(events.contains(.paused(.thermalPressure)))
        #expect(events.contains(.resumed))
        #expect(events.contains(.variant(id, .thumb256)))
        #expect(events.contains(.idle))
        // Low Power Mode pauses the same way.
        pressure.withLock { $0 = .lowPower }
        let second = try await h.worker.add(
            file: try Fixtures.write(
                Fixtures.image(width: 33, height: 33, seed: 3), to: h.scratch.file("t2.png"),
                type: .png)
        ).itemID
        try await Task.sleep(for: .milliseconds(200))
        #expect(try await h.store.ingestTarget(second)?.state == .pending)
        #expect(try await h.worker.status().pause == .lowPower)
    }

    @Test func variantsAppearAsTheyFinish() async throws {
        let h = try Harness(concurrency: 1)
        defer { Task { await h.finish() } }
        let log = EventLog(h.worker.events())
        let url = try Fixtures.write(
            Fixtures.image(width: 1600, height: 900), to: h.scratch.file("v.jpg"), type: .jpeg)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(await log.waitFor { $0.contains(.variant(id, .thumb1536)) })
        let order = log.events.filter {
            switch $0 {
            case .metadata(id), .variant(id, _), .appearance(id): true
            default: false
            }
        }
        #expect(
            order == [
                .metadata(id), .variant(id, .thumb256), .appearance(id), .variant(id, .thumb768),
                .variant(id, .thumb1536),
            ])
    }

    /// The large step of a move waits for the small one of all it brings (`Step.priority(behind:)`),
    /// and a card shows the 768: it is made first, and once.
    @Test func whatAMoveBringsHasTheSizeOfItsCardWithItsFirstPreview() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let log = EventLog(h.worker.events())
        var added: [ItemID] = []
        for n in 0..<6 {
            let url = try Fixtures.write(
                Fixtures.image(width: 1600 + n, height: 900), to: h.scratch.file("m\(n).jpg"),
                type: .jpeg)
            added.append(try await h.store.addItem(fromFile: url).itemID)
        }
        let ids = added
        try await h.worker.enqueue(ids, behind: 0)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(
            await log.waitFor { events in
                ids.allSatisfy { events.contains(.variant($0, .thumb1536)) }
            })
        let events = log.events
        for id in ids {
            let card = try #require(events.firstIndex(of: .variant(id, .thumb768)))
            let color = try #require(events.firstIndex(of: .appearance(id)))
            #expect(card < color)
            #expect(events.filter { $0 == .variant(id, .thumb768) }.count == 1)
        }
    }

    /// Somebody looks at the place where they will be, on a Mac that may be busy: they are made apart
    /// from all else, above it, to their first thumbnails and no further.
    @Test func theFirstScreenfulOfAMoveIsMadeByWorkersOfItsOwn() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        var added: [ItemID] = []
        for n in 0..<52 {
            let url = try Fixtures.write(
                Fixtures.image(width: 40 + n, height: 30), to: h.scratch.file("s\(n).png"),
                type: .png)
            added.append(try await h.store.addItem(fromFile: url).itemID)
        }
        let (move, later, byHand) = (added[0..<50], added[50], added[51])
        try await h.worker.enqueue(Array(move), behind: 0)
        try await h.worker.enqueue([later], behind: 1, after: move.count)
        try await h.worker.enqueue([byHand])

        let first = IngestPipeline.Step.firstScreen
        let watched = try await h.store.claimJobs(
            prefix: "ingest.", limit: 99, priorities: first..<Int.max)
        #expect(watched.compactMap(\.itemID) == Array(move.prefix(48)))
        let rest = try await h.store.claimJobs(
            prefix: "ingest.", limit: 99, priorities: Int.min..<first)
        #expect(rest.compactMap(\.itemID) == [byHand] + move.suffix(2) + [later])

        // Its small step is still of the first screenful; what follows is work like any other.
        let small = try #require(try await h.pipeline.run(watched[0]).next.first)
        #expect(small.kind == "ingest.small" && small.priority > first)
        try await h.store.finishJob(watched[0].id, enqueueing: [small])
        let claimed = try #require(
            try await h.store.claimJobs(prefix: "ingest.", limit: 1, priorities: first..<Int.max)
                .first)
        let large = try #require(try await h.pipeline.run(claimed).next.first)
        #expect(large.kind == "ingest.large" && large.priority < 0)
    }

    @Test func whatIsWatchedRunsAboveAllElse() async throws {
        func quality(_ isWatched: Bool) async throws -> qos_class_t {
            try await IngestExecutor.$isWatched.withValue(isWatched) {
                try await IngestExecutor.run { qos_class_self() }
            }
        }
        #expect(try await quality(true) == QOS_CLASS_USER_INITIATED)
        #expect(try await quality(false) == QOS_CLASS_UTILITY)
    }

    /// Else the cards under it move once it is read, which is after every picture.
    @Test func whatAMoveBringsIsMeasuredBeforeItStandsInTheGridPDFsToo() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let page = try Fixtures.pdf(to: h.scratch.file("page.pdf"), width: 310, height: 420)
        let picture = try Fixtures.write(
            Fixtures.image(width: 700, height: 500), to: h.scratch.file("p.jpg"), type: .jpeg)
        let broken = h.scratch.file("broken.pdf")
        try Data("%PDF-1.4 and no more".utf8).write(to: broken)
        let measure = h.worker.measureAhead(makers: true)
        #expect(await measure(page) == MediaHeader(width: 310, height: 420))
        #expect(await measure(picture) == MediaHeader(width: 700, height: 500))
        #expect(await measure(broken) == nil)
    }

    @Test func derivedFilesLiveUnderDerivedAndOriginalsAreUntouched() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 700, height: 500), to: h.scratch.file("d.jpg"), type: .jpeg)
        let before = try Data(contentsOf: url)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let locator = MediaLocator(store: h.store)
        let derived = h.store.package.derivedURL.resolvingSymlinksInPath().path
        for variant in MediaVariant.thumbnails {
            let file = try #require(await locator.locate(id, variant))
            #expect(file.resolvingSymlinksInPath().path.hasPrefix(derived))
        }
        let original = try #require(await locator.locate(id, .original))
        #expect(try Data(contentsOf: original) == before)
        // No temporary files left behind.
        let leftovers =
            FileManager.default.enumerator(
                at: h.store.package.derivedURL, includingPropertiesForKeys: nil)?
            .compactMap { ($0 as? URL)?.lastPathComponent }.filter { $0.hasPrefix(".tmp-") } ?? []
        #expect(leftovers.isEmpty)
    }
}

@Suite struct DerivedPathTests {
    @Test func malformedIdsHaveNoDerivedFolder() throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let layout = DerivedLayout(package: h.store.package)
        for bad in ["../../outside", "itm_../../x", "itm_" + String(repeating: "Z", count: 26)] {
            let id = ItemID(unchecked: bad)
            #expect(layout.folder(for: id) == nil, "\(bad)")
            #expect(throws: IngestError.self) { try layout.prepareFolder(for: id) }
        }
        #expect(layout.file(ItemID.generate(), .original, ext: "heic") == nil)
        #expect(layout.file(ItemID.generate(), .thumb256, ext: "../x") == nil)
    }

    /// Its disk went, or it was moved in Finder while it is open. No folder is made in its place, and
    /// nothing is said against the picture.
    @Test func whereNoLibraryLiesNothingIsMadeAndItIsTriedLater() throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let package = h.store.package
        let layout = DerivedLayout(package: package)
        let moved = h.scratch.file("Moved.squurllibrary")
        try FileManager.default.moveItem(at: package.root, to: moved)
        for prepare in [
            { try layout.prepareFolder(for: .generate()) }, { try layout.prepareTemporaryFolder() },
        ] {
            do {
                _ = try prepare()
                Issue.record("a folder was made")
            } catch let error as IngestError {
                #expect(error.hadNoTime && !error.isPermanent)
            }
        }
        #expect(!FileManager.default.fileExists(atPath: package.root.path))
        try FileManager.default.moveItem(at: moved, to: package.root)
        _ = try layout.prepareFolder(for: .generate())
    }

    @Test func aShardLinkedOutsideIsNeverWrittenThrough() throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let layout = DerivedLayout(package: h.store.package)
        let id = ItemID.generate()
        let outside = h.scratch.file("outside")
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        let shard = h.store.package.derivedURL.appending(path: String(id.rawValue.suffix(2)))
        try FileManager.default.createSymbolicLink(at: shard, withDestinationURL: outside)
        #expect(throws: IngestError.self) {
            try DerivedEncoder.write(
                Fixtures.image(width: 8, height: 8), layout: layout, id: id, variant: .thumb256,
                quality: 0.7)
        }
        let written = try FileManager.default.subpathsOfDirectory(atPath: outside.path)
        #expect(written.filter { $0.contains(".") }.isEmpty, "\(written)")
    }

    @Test func locatorServesOriginalsOnlyFromOriginalsAndDerivedOnlyFromDerived() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 60, height: 40), to: h.scratch.file("r.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let locator = MediaLocator(store: h.store)
        let original = try #require(await locator.locate(id, .original))
        // A derived file swapped for a link to a file elsewhere in the package.
        let thumb = try #require(await locator.locate(id, .thumb256))
        try FileManager.default.removeItem(at: thumb)
        try FileManager.default.createSymbolicLink(at: thumb, withDestinationURL: original)
        #expect(await locator.locate(id, .thumb256) == nil)
        // A tampered row pointing the original at the database.
        try await h.store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = 'squurl.db' WHERE id = ?",
                arguments: [id.rawValue])
        }
        #expect(await locator.locate(id, .original) == nil)
    }

    @Test func temporariesLeftByAKillAreClearedAndDerivedFilesCanBeRemoved() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let layout = DerivedLayout(package: h.store.package)
        let leftover = try layout.prepareTemporaryFolder().appending(path: "dead.heic")
        try Data([1, 2, 3]).write(to: leftover)
        let url = try Fixtures.write(
            Fixtures.image(width: 60, height: 40), to: h.scratch.file("t.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(!FileManager.default.fileExists(atPath: leftover.path))
        let folder = try #require(layout.folder(for: id))
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        #expect(names.allSatisfy { !$0.hasPrefix(".") }, "\(names)")
        #expect(await MediaLocator(store: h.store).locate(id, .thumb256) != nil)
        h.worker.removeDerived([id])
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        #expect(await MediaLocator(store: h.store).locate(id, .thumb256) == nil)
        #expect(await MediaLocator(store: h.store).locate(id, .original) != nil)
    }
}

@Suite struct QueueTests {
    @Test func newestItemsAreNotStuckBehindABacklog() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        var ids: [ItemID] = []
        for index in 0..<12 {
            let url = try Fixtures.write(
                Fixtures.image(width: 20, height: 20, seed: index + 1),
                to: h.scratch.file("b\(index).png"), type: .png)
            ids.append(try await h.store.addItem(fromFile: url).itemID)
        }
        // A backlog of grid thumbnails for every item, then one more item arrives.
        try await h.store.enqueue(ids.dropLast().map { IngestPipeline.spec(.small, $0) })
        try await h.store.enqueue([IngestPipeline.spec(.small, ids.last!)])
        let first = try await h.store.claimJobs(prefix: "ingest.", limit: 1)
        #expect(first.first?.itemID == ids.last)
        // Priority still comes first: a probe outranks any thumbnail.
        try await h.store.enqueue([IngestPipeline.spec(.probe, ids[0])])
        #expect(
            try await h.store.claimJobs(prefix: "ingest.", limit: 1).first?.kind == "ingest.probe")
        let plan = try await h.store.pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    EXPLAIN QUERY PLAN SELECT id FROM jobs
                    WHERE state = 'queued' AND run_after <= 0 AND kind LIKE 'ingest.%'
                    ORDER BY priority DESC, id DESC LIMIT 1
                    """
            ).map { $0["detail"] as String }.joined(separator: "; ")
        }
        #expect(!plan.contains("TEMP B-TREE"), "claiming must not sort the whole queue: \(plan)")
    }

    @Test func anOriginalOutsideTheLibraryFailsOnceInsteadOfLooping() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try Fixtures.write(
            Fixtures.image(width: 20, height: 20), to: h.scratch.file("o.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        try await h.store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = '../elsewhere.png' WHERE id = ?",
                arguments: [id.rawValue])
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        #expect(try await h.store.itemsAwaitingIngest().isEmpty)
    }

    @Test func concurrentStartsRunOneSetOfWorkers() async throws {
        let h = try Harness(concurrency: 2)
        defer { Task { await h.finish() } }
        async let a: Void = h.worker.start()
        async let b: Void = h.worker.start()
        _ = try await (a, b)
        // Two workers and two for a move's first screenful, those for drawings, the look for items left
        // without a job, the one that tries again later, and those for older PDFs and pictures.
        #expect(await h.worker.taskCount == 11)
    }

    @Test func stopReturnsPromptlyEvenWhilePaused() async throws {
        let h = try Harness(pause: { .lowPower }, pausedPoll: .seconds(3600))
        defer { Task { await h.finish() } }
        try await h.worker.start()
        try await Task.sleep(for: .milliseconds(50))
        let worker = h.worker
        await #expect(throws: Never.self) {
            try await IngestExecutor.deadline(limit: .seconds(30)) { await worker.stop() }
        }
        #expect(await worker.isRunning == false)
    }

    @Test func stopAndStartTogetherNeverProcessAJobTwice() async throws {
        let h = try Harness(concurrency: 3)
        defer { Task { await h.finish() } }
        let log = EventLog(h.worker.events())
        var ids: [ItemID] = []
        for index in 0..<6 {
            let url = try Fixtures.write(
                Fixtures.image(width: 400, height: 300, seed: index + 1),
                to: h.scratch.file("s\(index).jpg"), type: .jpeg)
            ids.append(try await h.worker.add(file: url).itemID)
        }
        try await h.worker.start()
        async let stopped: Void = h.worker.stop()
        async let started: Void = h.worker.start()
        _ = try await (stopped, started)
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let all = ids
        #expect(
            await log.waitFor { events in
                all.allSatisfy { id in events.contains(.variant(id, .thumb1536)) }
            })
        for id in ids {
            #expect(try await h.store.ingestTarget(id)?.state == .ready)
            let appearances = log.events.filter { $0 == .appearance(id) }.count
            #expect(appearances == 1, "\(id) got \(appearances) appearances")
        }
    }
}
