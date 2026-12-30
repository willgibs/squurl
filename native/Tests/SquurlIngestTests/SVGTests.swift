import CoreGraphics
import Darwin
import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import SquurlTestKit
import Testing

@testable import SquurlIngest

/// A saved SVG is a picture like any other, drawn by a helper, and a harmful one can do nothing.
/// The harmful ones here are small: they show that a limit holds, not how far one could go.
@Suite(.serialized) struct SVGTests {
    let scratch = try! Scratch()

    enum Drawing {
        static func svg(_ body: String, _ size: String = #"width="200" height="100""#) -> String {
            #"<svg xmlns="http://www.w3.org/2000/svg" \#(size)>\#(body)</svg>"#
        }
        static let logo = svg(##"<circle cx="50" cy="50" r="40" fill="#fff"/>"##)
        /// Keeps the process for the graphics card busy, and the page's own at rest.
        static let slow = svg(
            #"<filter id="f">"#
                + String(repeating: #"<feMorphology radius="90"/>"#, count: 60)
                + ##"</filter><rect width="200" height="200" filter="url(#f)"/>"##)
        /// Uses itself twice, thirteen times over: 8192 squares, in 200 MB.
        static let heavy = svg(
            ##"<g id="u0"><rect width="9" height="9"/></g>"##
                + (1...13).map {
                    ##"<g id="u\##($0)"><use href="#u\##($0 - 1)"/><use href="#u\##($0 - 1)" x="1"/></g>"##
                }.joined() + ##"<use href="#u13"/>"##)
    }

    private func file(_ name: String, _ text: String) throws -> URL {
        let url = scratch.file(name)
        try Data(text.utf8).write(to: url)
        return url
    }

    private func isGone(_ process: pid_t) async -> Bool {
        for _ in 0..<200 {
            if kill(process, 0) != 0 { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    // MARK: A picture

    @Test func anSVGHasASizeAColorAndEveryPreview() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await h.worker.add(file: try file("logo.svg", Drawing.logo)).itemID
        #expect(await h.worker.waitUntilIdle())
        let item = try #require(try await h.store.items([id]).first)
        #expect((item.width, item.height) == (200, 100))
        #expect(item.kind == .image)
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        // White on nothing stands on a dark tile, as a PNG does.
        #expect(item.placeholder == ClearGround.dark.rgb)
        #expect(try await !h.store.palette(of: id).isEmpty)
        for variant in [MediaVariant.thumb256, .thumb768, .thumb1536] {
            let url = try #require(h.pipeline.layout.existing(id, variant))
            let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
            let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
            #expect(max(image.width, image.height) == Int(variant.rawValue.dropFirst(5)))
            #expect(image.width == image.height * 2)
        }
        await h.finish()
    }

    /// As Figma, Illustrator and icon sets write them. What each looks like is for the eye; here every
    /// one is drawn, and by one helper.
    @Test func ordinaryOnesAreAllDrawnByOneHelper() async throws {
        let folder = URL(filePath: #filePath).appending(
            path: "../../../../apps/workbench/src/shell/media/svg"
        ).standardizedFileURL
        let files = try FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: nil)
        #expect(files.count == 52)
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(30))
        defer { reader.close() }
        var helpers = Set<pid_t>()
        for file in files {
            let look = try await reader.ask(.look(longEdge: 256), of: file, limit: .seconds(20))
            #expect(max(look.image.width, look.image.height) == 256, "\(file.lastPathComponent)")
            if let helper = reader.helper { helpers.insert(helper.pid) }
        }
        #expect(helpers.count == 1)
    }

    @Test func oneThatSaysNothingOfItsSizeIsDrawnAsLargeAsAnyOther() async throws {
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(5))
        defer { reader.close() }
        let url = try file(
            "unsized.svg", Drawing.svg(##"<rect x="150" y="75" width="150" height="75"/>"##, ""))
        let look = try await reader.ask(.look(longEdge: 1200), of: url, limit: .seconds(20))
        #expect((look.width, look.height) == (300, 150))
        let pixels = try #require(look.image.dataProvider?.data as Data?)
        func alpha(_ x: Int, _ y: Int) -> UInt8 { pixels[(y * 1200 + x) * 4 + 3] }
        #expect(alpha(610, 310) == 255 && alpha(1190, 590) == 255)
        #expect(alpha(590, 310) == 0 && alpha(610, 290) == 0)
        let part = try await reader.ask(
            .page(.part(scale: 8000, x: 1100, y: 500, width: 200, height: 200)), of: url,
            limit: .seconds(20))
        let source = try #require(CGImageSourceCreateWithData(part as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let corner = try #require(image.cropping(to: CGRect(x: 110, y: 110, width: 80, height: 80)))
        // Its corner stands in the middle of the part: a quarter is ink.
        #expect(AppearanceExtractor.extract(from: corner).palette.first.map { $0.l < 5 } == true)
    }

    /// Its size in whole pixels is not quite its shape, and yet no row of the tile shows at an edge.
    @Test(arguments: ["0 0 30 20", "0 0 24 17", "0 0 1000 333", "0 0 17 24"])
    func aFullGroundReachesBothSides(_ box: String) async throws {
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(5))
        defer { reader.close() }
        let ground = Drawing.svg(
            ##"<rect width="100%" height="100%" fill="#123"/>"##, #"viewBox="\#(box)""#)
        let look = try await reader.ask(
            .look(longEdge: 1536), of: try file("ground.svg", ground), limit: .seconds(20))
        let image = look.image
        let pixels = try #require(image.dataProvider?.data) as Data
        let (w, h) = (image.width, image.height)
        func alpha(_ x: Int, _ y: Int) -> UInt8 { pixels[y * image.bytesPerRow + x * 4 + 3] }
        for (x, y) in [(0, h / 2), (w - 1, h / 2), (w / 2, 0), (w / 2, h - 1)] {
            #expect(alpha(x, y) > 127, "\(x), \(y) of \(w) by \(h)")
        }
    }

    @Test func oneThatBeginsWithNothingIsShownWhenThereIsSomething() async throws {
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(5))
        defer { reader.close() }
        let fades = [
            ##"<rect width="200" height="100" fill="#07c" opacity="0"><animate attributeName="opacity" to="1" dur=".6s" fill="freeze"/></rect>"##,
            ##"<style>@keyframes in{from{opacity:0}}circle{animation:in .6s both}</style><rect width="200" height="100" fill="#fff"/><circle cx="50" cy="50" r="40"/>"##,
        ]
        for (i, body) in fades.enumerated() {
            let url = try file("fades-\(i).svg", Drawing.svg(body))
            let look = try await reader.ask(.look(longEdge: 200), of: url, limit: .seconds(20))
            let colors = AppearanceExtractor.extract(from: look.image)
            #expect(colors.palette.contains { $0.l < 60 }, "\(i)")
            // Its parts would each show another moment.
            await #expect(throws: IngestError.self) {
                try await reader.ask(.page(.whole(width: 100)), of: url, limit: .seconds(20))
            }
        }
        let nothing = try file("nothing.svg", Drawing.svg(""))
        await #expect(throws: IngestError.self) {
            try await reader.ask(.look(longEdge: 200), of: nothing, limit: .seconds(20))
        }
    }

    @Test func whatIsOnScreenIsDrawnAtItsOwnPixels() async throws {
        let h = try Harness()
        try await h.worker.start()
        let id = try await h.worker.add(file: try file("logo.svg", Drawing.logo)).itemID
        #expect(await h.worker.waitUntilIdle())
        let artist = PageArtist(store: h.store)
        func picture(_ variant: String) async throws -> CGImage? {
            let ask = try #require(PageAsk(item: id.rawValue, variant: variant))
            guard case .drawn(let data) = await artist.picture(ask),
                let source = CGImageSourceCreateWithData(data as CFData, nil)
            else { return nil }
            #expect(CGImageSourceGetType(source) as String? == "public.png")
            return CGImageSourceCreateImageAtIndex(source, 0, nil)
        }
        let whole = try #require(try await picture("page.1.w640"))
        #expect((whole.width, whole.height) == (640, 320))
        // Sixteen pixels to its own one: the circle's left edge is at 160 across, 800 down.
        let part = try #require(try await picture("page.1.z16000.101.703.333.187"))
        #expect((part.width, part.height) == (333, 187))
        let pixels = try #require(
            CGContext(
                data: nil, width: 333, height: 187, bitsPerComponent: 8, bytesPerRow: 333 * 4,
                space: Rendering.srgb,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        pixels.draw(part, in: CGRect(x: 0, y: 0, width: 333, height: 187))
        let data = try #require(pixels.data).assumingMemoryBound(to: UInt8.self)
        let row = (0..<333).map { data[97 * 333 * 4 + $0 * 4 + 3] }
        #expect(row.firstIndex { $0 > 127 } == 59)
        #expect(try await picture("page.2.w640") == nil)
        await artist.close()
        await h.finish()
    }

    // MARK: A harmful one

    @Test func aBusyHelperTakesWebKitsProcessesWithIt() async throws {
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(30))
        let (logo, slow) = (
            try file("logo.svg", Drawing.logo), try file("slow.svg", Drawing.slow)
        )
        _ = try await reader.ask(.look(longEdge: 200), of: logo, limit: .seconds(20))
        let helper = try #require(reader.helper?.pid)
        // On a virtual Mac WebKit has no process for the graphics card, and says 0.
        let family = try await reader.ask(.family, of: logo, limit: .seconds(20)).filter { $0 > 0 }
        #expect(!family.isEmpty && family.allSatisfy { kill($0, 0) == 0 })
        let asked = Task {
            try await reader.ask(.look(longEdge: 1536), of: slow, limit: .seconds(20))
        }
        try await Task.sleep(for: .seconds(1))
        try signal(helper, SIGKILL)
        for process in [helper] + family { #expect(await isGone(process)) }
        asked.cancel()
        _ = await asked.result
        reader.close()
    }

    @Test func oneThatKeepsItBusyCostsItsOwnPictureAndNoOther() async throws {
        let h = try Harness(drawingLimit: .seconds(4))
        try await h.worker.start()
        let slow = try await h.worker.add(file: try file("slow.svg", Drawing.slow)).itemID
        let logo = try await h.worker.add(file: try file("logo.svg", Drawing.logo)).itemID
        // Nothing else waits meanwhile.
        let began = ContinuousClock.now
        let png = try await h.worker.add(
            file: try Fixtures.write(
                Fixtures.image(width: 60, height: 40), to: scratch.file("a.png"), type: .png)
        ).itemID
        while try await h.store.ingestTarget(png)?.state != .ready {
            try await Task.sleep(for: .milliseconds(10))
            try #require(ContinuousClock.now - began < .seconds(20))
        }
        #expect(try await h.store.ingestTarget(slow)?.state == .pending)
        // Another SVG waits for one try of it, and not for the second.
        while try await h.store.ingestTarget(logo)?.state != .ready {
            try await Task.sleep(for: .milliseconds(10))
            try #require(ContinuousClock.now - began < .seconds(60))
        }
        #expect(try await h.store.ingestTarget(slow)?.state == .pending)
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(slow)?.state == .failed)
        #expect(try await h.store.ingestTarget(logo)?.state == .ready)
        // It is remembered: the next start leaves it alone.
        await h.worker.stop()
        try await h.store.tryWaitingOnce()
        #expect(try await !h.store.hasJobsLeft(prefix: SquurlIngest.jobPrefix))
        // The person who opens it has it tried once more, and once only.
        try await h.worker.makeOnceMore(slow)
        #expect(try await h.store.hasJobsLeft(prefix: SquurlIngest.jobPrefix))
        await h.finish()
    }

    @Test func oneThatTakesTooMuchMemoryIsEnded() async throws {
        let reader = SVGReader(.drawing, calm: false, limit: 120, rest: .seconds(5))
        defer { reader.close() }
        let heavy = try file("heavy.svg", Drawing.heavy)
        await #expect(throws: PDFTrouble.ended(memory: true)) {
            try await reader.ask(.look(longEdge: 1536), of: heavy, limit: .seconds(20))
        }
        #expect(reader.helper == nil)
        let logo = try file("logo.svg", Drawing.logo)
        _ = try await reader.ask(.look(longEdge: 200), of: logo, limit: .seconds(20))
    }

    /// `kill` takes 0 and less for whole groups of processes, this test run among them.
    private func signal(_ process: pid_t, _ signal: Int32) throws {
        try #require(process > 0, "a signal to \(process) would stop the tests themselves")
        kill(process, signal)
    }

    /// The process that draws: WebKit's for the graphics card or, on a virtual Mac, which has none, the
    /// helper.
    private func whoDraws(_ reader: SVGReader, _ url: URL) async throws -> pid_t {
        let graphics = try await reader.ask(.family, of: url, limit: .seconds(20)).last ?? 0
        return graphics > 0 ? graphics : try #require(reader.helper?.pid)
    }

    /// A process that stands still is what a Mac with too much to do looks like from here.
    @Test func aBusyMacWritesNothingOff() async throws {
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(30))
        let logo = try file("logo.svg", Drawing.logo)
        _ = try await reader.ask(.look(longEdge: 200), of: logo, limit: .seconds(20))
        let still = try await whoDraws(reader, logo)
        try signal(still, SIGSTOP)
        let other = try file("other.svg", Drawing.svg(#"<rect width="50" height="50"/>"#))
        // The helper that stood still is let go of, and a fresh one draws it.
        let look = try await reader.ask(.look(longEdge: 200), of: other, limit: .seconds(8))
        #expect(look.width == 200)
        #expect(await isGone(still))
        let fresh = try await whoDraws(reader, other)
        try signal(fresh, SIGSTOP)
        reader.close()
        #expect(await isGone(fresh))
    }

    @Test func withoutAHelperItIsTriedAgainAtTheNextStart() async throws {
        let none = PDFTool(helper: nil, word: SVGWire.word, greeting: SVGWire.greeting)
        let h = try Harness(drawings: none)
        try await h.worker.start()
        let id = try await h.worker.add(file: try file("logo.svg", Drawing.logo)).itemID
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .failed)
        await h.worker.stop()
        let again = Harness(scratch: h.scratch, store: h.store)
        try await again.worker.start()
        #expect(await again.worker.waitUntilIdle())
        #expect(try await again.store.ingestTarget(id)?.state == .ready)
        await again.finish()
    }

    @Test func aFileThatIsTooLargeOrNoneIsLeftAlone() async throws {
        let reader = SVGReader(.drawing, calm: false, rest: .seconds(5))
        defer { reader.close() }
        let large = try file(
            "large.svg", Drawing.svg("<!--\(String(repeating: "x", count: SVGWire.fileMax))-->"))
        let broken = try file("broken.svg", String(Drawing.logo.dropLast(12)))
        for url in [large, broken, try file("empty.svg", "")] {
            await #expect(throws: IngestError.self, "\(url.lastPathComponent)") {
                try await reader.ask(.look(longEdge: 200), of: url, limit: .seconds(20))
            }
        }
    }

    // MARK: Older ones

    @Test func thoseAnEarlierVersionKeptGetTheirPicture() async throws {
        let h = try Harness()
        let id = try await h.worker.add(file: try file("logo.svg", Drawing.logo)).itemID
        // As that version left it.
        let path = try await h.store.ingestTarget(id)?.originalPath
        try await h.store.recordMediaFacts(
            id,
            MediaFacts(
                mime: "image/svg+xml", byteSize: 100, width: 0, height: 0, duration: nil),
            state: .noPreview, of: path)
        for job in try await h.store.claimJobs(prefix: SquurlIngest.jobPrefix, limit: 9) {
            try await h.store.finishJob(job.id)
        }
        #expect(try await h.store.undrawnSVGs() == [id])
        try await h.worker.start()
        while try await !h.store.undrawnSVGs().isEmpty {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.ingestTarget(id)?.state == .ready)
        await h.finish()
    }
}
