import CoreGraphics
import Foundation
import GRDB
import SquurlModels
import SquurlStore
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlIngest
@testable import SquurlStore

/// The palettes of a library an earlier version filled get their one vivid color in the background:
/// once, only while it is quiet, and nothing else of them changes.
@Suite struct RenewedPalettesTests {
    typealias Drawn = VividColorTests

    static func radio(_ rgb: Int = 0xE0_5A_1E) -> CGImage {
        Drawn.picture(on: 0x15_16_18) {
            Drawn.fill($0, rgb, CGRect(x: 60, y: 300, width: 24, height: 160))
        }
    }

    /// A library with these pictures, their palettes as an earlier version made them.
    static func older(_ h: Harness, _ pictures: [CGImage]) async throws -> [ItemID] {
        var ids: [ItemID] = []
        for (n, picture) in pictures.enumerated() {
            let file = try Fixtures.write(picture, to: h.scratch.file("\(n).png"), type: .png)
            ids.append(try await h.worker.add(file: file).itemID)
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        await h.worker.stop()
        for (id, picture) in zip(ids, pictures) {
            let before = try Drawn.palettes(picture).before
            try await h.store.pool.write { db in
                try LibraryStore.setColors(before, of: id, db)
                try db.execute(sql: "DELETE FROM settings WHERE key = 'pictures.palettes'")
            }
        }
        return ids
    }

    static func worker(
        _ store: LibraryStore, quiet: @escaping @Sendable () -> Bool = { true },
        adjust: (inout IngestConfiguration) -> Void = { _ in }
    ) -> IngestWorker {
        var configuration = IngestConfiguration(pauseReason: { nil })
        configuration.tilesStart = .zero
        configuration.backlogStart = .zero
        configuration.backlogPause = .zero
        configuration.backlogPoll = .milliseconds(10)
        configuration.isQuiet = quiet
        adjust(&configuration)
        return IngestWorker(store: store, configuration: configuration)
    }

    static func isDone(_ store: LibraryStore) async throws -> Bool {
        try await store.palettesRenewed()
            == LibraryStore.PalettesRenewed(rule: IngestWorker.palettesRule, last: nil)
    }

    static func waitUntilDone(_ store: LibraryStore) async throws {
        let end = ContinuousClock.now + .untilStuck
        while try await !isDone(store), ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(try await isDone(store))
    }

    @Test func anOlderLibraryGetsItsVividColorsOnce() async throws {
        let h = try Harness()
        // More than are looked at in one go, so that it takes several.
        let plain = Drawn.picture(300, 200) { _ in }
        let ids = try await Self.older(
            h,
            [Self.radio()]
                + (0..<24).map { n in
                    Drawn.picture(300, 200, on: 0x30_30_30 + n * 0x01_01_01) { _ in }
                } + [plain, Self.radio(0x2B_6C_E0)])
        let (orange, blue) = (ids[0], try #require(ids.last))
        let colors = try await h.store.items([orange]).first?.placeholder
        let others = try await h.store.storedPalettes(before: nil, limit: 100)
            .filter { ![orange, blue].contains($0.id) }
        #expect(others.count == 25)
        #expect(try await !Self.isDone(h.store))
        let feed = try await h.store.pool.read(LibraryStore.latestSeq)

        let first = Self.worker(h.store)
        let log = EventLog(first.events())
        try await first.start()
        try await Self.waitUntilDone(h.store)
        #expect(Drawn.apart(try await h.store.palette(of: orange).last, 0xE0_5A_1E) <= 16)
        #expect(Drawn.apart(try await h.store.palette(of: blue).last, 0x2B_6C_E0) <= 16)
        #expect(try await h.store.items([orange]).first?.placeholder == colors)
        let after = try await h.store.storedPalettes(before: nil, limit: 100)
        #expect(after.filter { ![orange, blue].contains($0.id) } == others)
        #expect(await log.waitFor { $0.contains(.palette(orange)) && $0.contains(.palette(blue)) })
        #expect(
            log.events.filter { if case .palette = $0 { true } else { false } }.count == 2)
        // Nobody's edit: nothing to undo and nothing to sync.
        #expect(try await h.store.pool.read(LibraryStore.latestSeq) == feed)
        await first.stop()

        // Done for good: the next start looks at none.
        let bare = try Drawn.palettes(Self.radio()).before
        try await h.store.pool.write { try LibraryStore.setColors(bare, of: orange, $0) }
        let second = Self.worker(h.store)
        try await second.start()
        try await Task.sleep(for: .milliseconds(200))
        #expect(try await h.store.palette(of: orange).map(\.hex) == bare.map(\.hex))
        await second.stop()
        try? await h.store.close()
    }

    @Test func nothingIsRenewedWhileSomebodyWorks() async throws {
        let h = try Harness()
        let id = try await Self.older(h, [Self.radio()])[0]
        let before = try await h.store.palette(of: id)
        let quiet = Mutex(false)
        let asked = Mutex(0)
        let worker = Self.worker(h.store) {
            asked.withLock { $0 += 1 }
            return quiet.withLock { $0 }
        }
        try await worker.start()
        let end = ContinuousClock.now + .untilStuck
        while asked.withLock({ $0 }) < 5, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(try await h.store.palette(of: id) == before)
        #expect(try await h.store.palettesRenewed().rule == 0)
        quiet.withLock { $0 = true }
        try await Self.waitUntilDone(h.store)
        #expect(try await h.store.palette(of: id).count == before.count + 1)
        await worker.stop()
        try? await h.store.close()
    }

    @Test func itGoesOnWhereItStopped() async throws {
        let h = try Harness()
        let ids = try await Self.older(h, [Self.radio(), Self.radio(0x2B_6C_E0)])
        let before = try await h.store.palette(of: ids[1])
        // The newer one was looked at, and was left as it is.
        try await h.store.renewPalettes([], .init(rule: IngestWorker.palettesRule, last: ids[1]))
        let worker = Self.worker(h.store)
        try await worker.start()
        try await Self.waitUntilDone(h.store)
        #expect(try await h.store.palette(of: ids[0]).count == before.count + 1)
        #expect(try await h.store.palette(of: ids[1]) == before)
        await worker.stop()
        try? await h.store.close()
    }

    /// A newer Squurl had the library, went by a later rule and is not through: it goes on from there
    /// when it has the library again, and this one neither starts over nor writes that down.
    @Test func whatANewerVersionHasBegunIsLeftToIt() async throws {
        let h = try Harness()
        let ids = try await Self.older(h, [Self.radio(), Self.radio(0x2B_6C_E0)])
        let before = try await h.store.storedPalettes(before: nil, limit: 10)
        let theirs = LibraryStore.PalettesRenewed(rule: IngestWorker.palettesRule + 1, last: ids[1])
        try await h.store.renewPalettes([], theirs)
        let asked = Mutex(false)
        let worker = Self.worker(h.store) {
            asked.withLock { $0 = true }
            return true
        }
        try await worker.start()
        try await Task.sleep(for: .milliseconds(300))
        await worker.stop()
        #expect(!asked.withLock { $0 }, "nothing is even waited for")
        #expect(try await h.store.palettesRenewed() == theirs)
        #expect(try await h.store.storedPalettes(before: nil, limit: 10) == before)
        try? await h.store.close()
    }

    @Test func aPreviewThatICloudTookIsNotBroughtBack() async throws {
        let h = try Harness()
        let ids = try await Self.older(h, [Self.radio(), Self.radio(0x2B_6C_E0)])
        let before = try await h.store.storedPalettes(before: nil, limit: 10)
        // All of the first picture's, and of the second the one that is read when it is there.
        h.store.givenAway.withLock {
            $0 = { $0.contains("\(ids[0].rawValue)/") || $0.contains("/thumb768.") }
        }
        let worker = Self.worker(h.store)
        try await worker.start()
        try await Self.waitUntilDone(h.store)
        await worker.stop()
        let after = try await h.store.storedPalettes(before: nil, limit: 10)
        #expect(after.map(\.id) == [ids[1], ids[0]])
        #expect(after.last == before.last, "nothing of it is on this Mac")
        #expect(after.first?.colors.count == (before.first?.colors.count ?? 0) + 1)
        try? await h.store.close()
    }

    @Test func aPaletteThatChangedMeanwhileStays() async throws {
        let h = try Harness()
        let id = try await Self.older(h, [Self.radio()])[0]
        let old = try #require(try await h.store.storedPalettes(before: nil, limit: 1).first)
        #expect(old.id == id)
        let new = [PaletteColor(hex: "#112233", l: 13, a: -1, b: -13, weight: 1)]
        try await h.store.pool.write { try LibraryStore.setColors(new, of: id, $0) }
        let made = VividSpot(color: 0xE0_5A_1E, share: 0.01, vivid: 200).into(old.colors)
        let done = LibraryStore.PalettesRenewed(rule: 1, last: nil)
        #expect(try await h.store.renewPalettes([(old, made)], done).isEmpty)
        #expect(try await h.store.palette(of: id) == new)
        // Nor is one given to other content than it was made from.
        var other = try #require(try await h.store.storedPalettes(before: nil, limit: 1).first)
        other.turn += 1
        #expect(try await h.store.renewPalettes([(other, made)], done).isEmpty)
        #expect(try await h.store.palette(of: id) == new)
        await h.finish()
    }
}
