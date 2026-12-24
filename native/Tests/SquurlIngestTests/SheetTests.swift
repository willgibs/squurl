import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

/// Contact sheets: where things stand on one, and how one is drawn from previews of any kind.
@Suite struct SheetTests {
    /// Nothing over anything else, nothing over an edge, and rows read from left to right.
    static func check(_ layout: SheetLayout, _ count: Int, side: Int, _ why: String) {
        #expect(layout.cells.count == count, "\(why)")
        #expect(layout.size.width <= CGFloat(side) && layout.size.height <= CGFloat(side), "\(why)")
        let sheet = CGRect(origin: .zero, size: layout.size)
        for (index, cell) in layout.cells.enumerated() {
            let withNumber = CGRect(
                x: cell.minX, y: cell.minY, width: cell.width, height: cell.height + layout.strip)
            #expect(sheet.insetBy(dx: -0.01, dy: -0.01).contains(withNumber), "\(why): \(index)")
            guard index > 0 else { continue }
            let before = layout.cells[index - 1]
            let sameRow = cell.minY == before.minY && cell.minX > before.maxX
            let nextRow = cell.minX < before.maxX && cell.minY >= before.maxY + layout.strip
            #expect(sameRow || nextRow, "\(why): \(index) does not follow \(index - 1)")
            if sameRow { #expect(abs(cell.height - before.height) < 0.01, "\(why)") }
        }
    }

    @Test func everySheetHoldsAllOfItsItems() {
        let mixed: [CGFloat] = [1.33, 0.75, 1, 0.1, 3, 1.6, 0.5, 40, 0.8, 1.33, 0.01]
        for side in [256, 512, 1568, 4096] {
            for count in [1, 2, 3, 7, 20, 49, 50] {
                for (name, shapes) in [
                    ("mixed", (0..<count).map { mixed[$0 % mixed.count] }),
                    ("tall", [CGFloat](repeating: 0.02, count: count)),
                    ("wide", [CGFloat](repeating: 50, count: count)),
                    ("square", [CGFloat](repeating: 1, count: count)),
                ] {
                    for numbers in [true, false] {
                        Self.check(
                            SheetLayout(shapes, side: side, numbers: numbers), count, side: side,
                            "\(count) \(name) at \(side), numbers \(numbers)")
                    }
                }
            }
        }
    }

    @Test func fewItemsStandLargerButDoNotFillTheSheet() {
        let few = SheetLayout([1.33, 0.75], side: 1568, numbers: true)
        let many = SheetLayout([CGFloat](repeating: 1.33, count: 50), side: 1568, numbers: true)
        #expect(few.cells[0].height == SheetLayout.tallest)
        #expect(few.size.width < 1568 && few.size.height < 600)
        #expect(many.cells[0].height < 250 && many.cells[0].height > 140)
        #expect(SheetLayout([1], side: 1568, numbers: false).strip == 0)
    }

    private final class Noted: Sendable {
        private let numbers = Mutex<[Int]>([])
        func note(_ number: Int) { numbers.withLock { $0.append(number) } }
        var all: [Int] { numbers.withLock { $0 } }
    }

    private static func place(
        _ number: Int, _ content: SheetPlace.Content, name: String = "", plays: Bool = false
    ) -> SheetPlace {
        SheetPlace(number: number, name: name, kind: "Note", plays: plays, content: content)
    }

    /// The color in the middle of a cell of the sheet.
    private static func color(
        _ sheet: DrawnSheet, _ cell: CGRect, x: CGFloat = 0.5, y: CGFloat = 0.5
    )
        throws -> [Int]
    {
        let source = try #require(CGImageSourceCreateWithData(sheet.jpeg as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        #expect(image.width == sheet.width && image.height == sheet.height)
        let spot = CGRect(
            x: (cell.minX + cell.width * x).rounded(), y: (cell.minY + cell.height * y).rounded(),
            width: 1, height: 1)
        let pixel = try #require(image.cropping(to: spot))
        var bytes = [UInt8](repeating: 0, count: 4)
        let context = try #require(
            CGContext(
                data: &bytes, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.draw(pixel, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return bytes.prefix(3).map(Int.init)
    }

    /// Every way a preview can be bad takes its own place alone, and the others are drawn.
    @Test func aBadPreviewCostsItsOwnPlace() async throws {
        let scratch = try Scratch()
        let red = try Fixtures.write(
            Fixtures.image(width: 256, height: 192, left: (220, 30, 30), right: (220, 30, 30)),
            to: scratch.file("red.png"), type: .png)
        let whole = try Data(contentsOf: red)
        let cut = scratch.file("cut.png")
        try whole.prefix(whole.count / 2).write(to: cut)
        let jpeg = try Fixtures.write(
            Fixtures.image(width: 256, height: 192), to: scratch.file("a.jpg"), type: .jpeg)
        let half = scratch.file("half.jpg")
        let jpegBytes = try Data(contentsOf: jpeg)
        try jpegBytes.prefix(jpegBytes.count / 2).write(to: half)
        let words = scratch.file("words.heic")
        try Data("not a picture".utf8).write(to: words)
        let empty = scratch.file("empty.heic")
        try Data().write(to: empty)
        let folder = scratch.file("folder.heic")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let pipe = scratch.file("pipe.heic")
        #expect(mkfifo(pipe.path, 0o600) == 0)
        let huge = try Fixtures.write(
            Fixtures.image(width: SheetArtist.edgeMax + 1, height: 8),
            to: scratch.file("huge.png"), type: .png)
        let bad = [
            cut, half, words, empty, folder, pipe, huge, scratch.file("gone.heic"),
        ]
        var places = [Self.place(1, .picture([red]))]
        for file in bad { places.append(Self.place(places.count + 1, .picture([file]))) }
        places.append(Self.place(places.count + 1, .picture([red])))
        let began = ContinuousClock.now
        let sheet = try await SheetArtist().draw(places, side: 1568, numbers: true)
        #expect(ContinuousClock.now - began < .seconds(20))
        #expect(
            sheet.shows == [.picture] + bad.map { _ in .unavailable } + [.picture],
            "\(sheet.shows)")
        let layout = SheetLayout(
            [4.0 / 3] + bad.map { _ in 1 } + [4.0 / 3], side: 1568, numbers: true)
        for index in [0, places.count - 1] {
            let color = try Self.color(sheet, layout.cells[index])
            #expect(color[0] > 180 && color[1] < 80, "\(index): \(color)")
        }
    }

    /// Previews that never come back: a sheet gives up on them after a while, begins no more, and
    /// says so of the rest.
    @Test func aStalledPreviewDoesNotHoldTheSheet() async throws {
        let scratch = try Scratch()
        let red = try Fixtures.write(
            Fixtures.image(width: 64, height: 64), to: scratch.file("red.png"), type: .png)
        let free = DispatchSemaphore(value: 0)
        let begun = Noted()
        let count = 30
        var artist = SheetArtist()
        artist.each = .milliseconds(200)
        artist.reads = { _, _ in
            begun.note(1)
            free.wait()
            throw IngestError.unreadable("given up")
        }
        let sheet = try await artist.draw(
            (1...count).map { Self.place($0, .picture([red])) }, side: 1568, numbers: true)
        let tried = begun.all.count
        for _ in 0..<tried { free.signal() }
        #expect(tried < 2 * SheetArtist.stalledMax + 1, "\(tried) threads held")
        #expect(sheet.shows.filter { $0 == .unavailable }.count >= SheetArtist.stalledMax)
        #expect(sheet.shows.contains(.pending))
        #expect(sheet.shows.count == count && !sheet.shows.contains(.picture))
    }

    /// A page far taller than wide shows its top, from a preview large enough for it.
    @Test func aTallPageShowsItsTop() async throws {
        let scratch = try Scratch()
        let context = try #require(
            Rendering.bitmapContext(width: 150, height: 1500, space: Rendering.srgb))
        context.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 150, height: 1500))
        // Core Graphics counts from the bottom: this is the top fifth.
        context.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 1200, width: 150, height: 300))
        let page = try #require(context.makeImage())
        let large = try Fixtures.write(page, to: scratch.file("large.png"), type: .png)
        let small = try Fixtures.write(
            Rendering.scaled(page, longEdge: 256), to: scratch.file("small.png"), type: .png)
        let edges = Noted()
        var artist = SheetArtist()
        artist.reads = { file, edge in
            edges.note(edge)
            return try SheetArtist.preview(file, edge: edge)
        }
        let sheet = try await artist.draw(
            [Self.place(1, .picture([small, large]))], side: 1568, numbers: true)
        let cell = SheetLayout([0.1], side: 1568, numbers: true).cells[0]
        #expect(cell.width == 240 && cell.height == 480)
        #expect(try Self.color(sheet, cell, y: 0.3)[0] > 200)
        #expect(edges.all.max() ?? 0 > 1500, "the large preview was read for it")
    }

    @Test func wordsAndStatesAreDrawnWhateverTheySay() async throws {
        let names = [
            "", "A", String(repeating: "long ", count: 200), String(repeating: "x", count: 1200),
            "هذه ملاحظة عن الضوء", "静かな光と余白について",
            "\u{1F469}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}\u{1F3F3}\u{FE0F}\u{200D}\u{1F308}",
            "line one\nline two\n\nline four",
        ]
        var places: [SheetPlace] = []
        for name in names {
            for content in [SheetPlace.Content.note(name), .named, .pending, .unavailable] {
                places.append(Self.place(places.count + 1, content, name: name, plays: true))
            }
        }
        for side in [256, 1568] {
            let sheet = try await SheetArtist().draw(places, side: side, numbers: true)
            #expect(sheet.shows.count == places.count)
            #expect(Set(sheet.shows) == [.words, .pending, .unavailable])
        }
        // A place without its picture has no paper: it cannot be taken for a note.
        let pair = [Self.place(1, .note("")), Self.place(2, .pending)]
        let sheet = try await SheetArtist().draw(pair, side: 1568, numbers: true)
        let cells = SheetLayout([1, 1], side: 1568, numbers: true).cells
        #expect(try Self.color(sheet, cells[0], y: 0.2)[0] > 250)
        #expect(try Self.color(sheet, cells[1], y: 0.2)[0] < 245)
    }

    /// The heaviest sheet there is still fits in what an agent is sent.
    @Test func aSheetOfNoiseStaysLight() async throws {
        let scratch = try Scratch()
        var bytes = [UInt8](repeating: 0, count: 256 * 256 * 4)
        var random = SystemRandomNumberGenerator()
        for index in bytes.indices { bytes[index] = UInt8.random(in: 0...255, using: &random) }
        let provider = try #require(CGDataProvider(data: Data(bytes) as CFData))
        let noise = try #require(
            CGImage(
                width: 256, height: 256, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: 1024,
                space: Rendering.srgb,
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                provider: provider, decode: nil,
                shouldInterpolate: false, intent: .defaultIntent))
        let file = try Fixtures.write(noise, to: scratch.file("noise.png"), type: .png)
        let sheet = try await SheetArtist().draw(
            (1...50).map { Self.place($0, .picture([file])) }, side: 1568, numbers: true)
        #expect(sheet.jpeg.count <= 1_000_000, "\(sheet.jpeg.count)")
    }
}
