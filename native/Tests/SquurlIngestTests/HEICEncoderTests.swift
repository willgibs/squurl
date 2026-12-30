import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlIngest

/// An encoder that does not answer until it is let go stands in for one that others keep busy.
@Suite struct HEICEncoderTests {
    private final class Held: Sendable {
        private let gate = DispatchSemaphore(value: 0)
        private let calls = Mutex(0)
        var asked: Int { calls.withLock { $0 } }

        /// From now on it answers at once.
        func letGo() { gate.signal() }

        func encoder(
            patience: Duration = .milliseconds(20), rest: Duration = .seconds(3600)
        ) -> HEICEncoder {
            HEICEncoder(patience: patience, rest: rest) { [self] _, _ in
                calls.withLock { $0 += 1 }
                gate.wait()
                gate.signal()
                return Data("a heic".utf8)
            }
        }
    }

    private struct Folder {
        let scratch: Scratch
        let layout: DerivedLayout

        init() throws {
            scratch = try Scratch()
            // Nothing is written where no library lies.
            try FileManager.default.createDirectory(
                at: scratch.libraryURL, withIntermediateDirectories: true)
            layout = DerivedLayout(package: LibraryPackage(root: scratch.libraryURL))
        }

        func write(
            _ heic: HEICEncoder, _ id: ItemID = .generate(),
            _ image: CGImage = Fixtures.image(width: 90, height: 60)
        ) throws -> String {
            try DerivedEncoder.write(
                image, layout: layout, id: id, variant: .thumb256, quality: 0.7, heic: heic)
        }
    }

    private func eventually(_ holds: () throws -> Bool) async throws -> Bool {
        let end = ContinuousClock.now + .untilStuck
        while ContinuousClock.now < end {
            if try holds() { return true }
            try await Task.sleep(for: .milliseconds(5))
        }
        return false
    }

    /// The preview is there all the same, the next one does not ask, and what comes too late changes
    /// nothing. Once it has come back HEIC is written again.
    @Test func aPreviewDoesNotWaitForAnEncoderThatIsBusy() async throws {
        let folder = try Folder()
        let held = Held()
        let heic = held.encoder()
        let first = ItemID.generate()
        #expect(try folder.write(heic, first) == "jpg")
        for _ in 0..<3 { #expect(try folder.write(heic) == "jpg") }
        #expect(heic.isStuck)
        #expect(try await eventually { held.asked > 0 })
        #expect(held.asked == 1)
        let file = try #require(folder.layout.existing(first, .thumb256))
        _ = try Fixtures.pixel(of: file, x: 80, y: 50)
        held.letGo()
        #expect(try await eventually { !heic.isStuck })
        #expect(folder.layout.existing(first, .thumb256) == file)
        #expect(try await eventually { try folder.write(heic) == "heic" })
    }

    /// While one is still stuck the encoder is asked again after its rest, and not without end.
    @Test func aBusyEncoderIsAskedAgainAfterItsRest() async throws {
        let folder = try Folder()
        let held = Held()
        let heic = held.encoder(patience: .milliseconds(1), rest: .zero)
        for _ in 0..<12 { #expect(try folder.write(heic) == "jpg") }
        #expect(heic.isStuck)
        held.letGo()
        #expect(try await eventually { !heic.isStuck && held.asked >= 8 })
        #expect(held.asked == 8)
    }

    /// What is written instead has the picture's colors, wide ones too, and is clear where it is.
    @Test func whatIsWrittenInsteadKeepsColorsAndClearness() throws {
        let folder = try Folder()
        let held = Held()
        defer { held.letGo() }
        let heic = held.encoder()
        for alpha in [false, true] {
            let id = ItemID.generate()
            let picture = ColourTests.picture(Rendering.displayP3, alpha: alpha)
            #expect(try folder.write(heic, id, picture) == (alpha ? "png" : "jpg"))
            let file = try #require(folder.layout.existing(id, .thumb256))
            let facts = try ColourTests.facts(file)
            #expect(facts.profile == "Display P3" && facts.hasAlpha == alpha)
            if alpha {
                #expect(try ColourTests.alpha(of: file, x: 100, y: 10) == 0)
                #expect(try ColourTests.alpha(of: file, x: 10, y: 10) == 255)
            }
        }
    }

    /// The whole way of a picture whose encoder never answers: ready at the first try, and the next
    /// start makes none of it anew.
    @Test func aPictureIsReadyWithoutAnEncoder() async throws {
        let held = Held()
        defer { held.letGo() }
        let h = try Harness(maxAttempts: 1, heic: held.encoder())
        let picture = Fixtures.image(width: 2000, height: 1200)
        let url = try Fixtures.write(picture, to: h.scratch.file("a.png"), type: .png)
        let id = try await h.worker.add(file: url).itemID
        let layout = DerivedLayout(package: h.store.package)
        var made: [URL: Date] = [:]
        for _ in 0..<2 {
            try await h.worker.start()
            #expect(await h.worker.waitUntilIdle())
            #expect(try await h.store.ingestTarget(id)?.state == .ready)
            for variant in MediaVariant.thumbnails {
                let file = try #require(layout.existing(id, variant))
                #expect(file.pathExtension == "jpg")
                let date = try #require(
                    try FileManager.default.attributesOfItem(atPath: file.path)[.modificationDate]
                        as? Date)
                #expect(made[file] == nil || made[file] == date)
                made[file] = date
            }
            await h.worker.stop()
        }
        #expect(held.asked <= 1)
        await h.finish()
    }

    /// Every other test writes JPEG and PNG without saying so.
    @Test func noTestAsksTheMacsEncoderUnlessItSaysSo() {
        #expect(HEICEncoder.standard == nil)
    }

    /// One that comes in its time is what is written.
    @Test func anEncoderThatIsThereIsUsed() throws {
        let held = Held()
        held.letGo()
        #expect(try Folder().write(held.encoder(patience: .seconds(600))) == "heic")
    }
}
