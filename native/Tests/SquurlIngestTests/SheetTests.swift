import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

/// Contact sheets: where things stand on one, and how one is drawn from previews of any kind.
@Suite(.timeLimit(.minutes(5))) struct SheetTests {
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

    private final class Flag: Sendable {
        private let raised: Mutex<Bool>
        init(_ raised: Bool) { self.raised = Mutex(raised) }
        var isUp: Bool { raised.withLock { $0 } }
        func lower() { raised.withLock { $0 = false } }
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
        let sheet = try await SheetArtist(previewsIn: scratch.url).draw(
            places, side: 1568, numbers: true)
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
        let free = DispatchSemaphore(value: 0)
        let begun = Noted()
        let count = 30
        var artist = SheetArtist(previewsIn: scratch.url)
        artist.each = .milliseconds(200)
        artist.threads = SheetThreads()
        artist.reads = { _, _ in
            begun.note(1)
            free.wait()
            throw IngestError.unreadable("given up")
        }
        let sheet = try await artist.draw(
            (1...count).map { Self.place($0, .picture([scratch.file("\($0).heic")])) }, side: 1568,
            numbers: true)
        let tried = begun.all.count
        for _ in 0..<tried { free.signal() }
        #expect(tried < 2 * SheetArtist.stalledMax + 1, "\(tried) threads held")
        // Not said to be broken: another time the Mac may have been busy, and an agent would pass
        // over what it is told cannot be shown.
        #expect(sheet.shows == [API.SheetShows](repeating: .pending, count: count))
    }

    /// Asked again and again for previews that never come back, sheets take a few threads and no more:
    /// saving a picture needs them too. What is not a preview is still drawn, and once they come back
    /// so are they.
    @Test func stuckPreviewsLeaveThreadsForEverythingElse() async throws {
        let scratch = try Scratch()
        let red = Fixtures.image(width: 64, height: 64)
        let free = DispatchSemaphore(value: 0)
        let begun = Noted()
        let stuck = Flag(true)
        var artist = SheetArtist(previewsIn: scratch.url)
        artist.each = .milliseconds(50)
        artist.threads = SheetThreads()
        artist.reads = { _, _ in
            guard stuck.isUp else { return red }
            begun.note(1)
            free.wait()
            return red
        }
        func ask(_ sheet: Int) async throws -> [API.SheetShows] {
            let places =
                [Self.place(1, .note("words"))]
                + (2...20).map {
                    Self.place($0, .picture([scratch.file("\(sheet)-\($0).heic")]))
                }
            return try await artist.draw(places, side: 512, numbers: true).shows
        }
        for sheet in 1...20 {
            let shows = try await ask(sheet)
            #expect(shows == [.words] + [API.SheetShows](repeating: .pending, count: 19))
        }
        #expect(begun.all.count < SheetThreads.lostMax + SheetArtist.atOnce)
        #expect(artist.threads.lost >= SheetThreads.lostMax)
        #expect(try await IngestExecutor.run(limit: .seconds(30)) { 7 } == 7)
        stuck.lower()
        for _ in begun.all { free.signal() }
        while artist.threads.lost > 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(try await ask(1) == [.words] + [API.SheetShows](repeating: .picture, count: 19))
    }

    /// One preview that does not come back is read once, not once for each sheet it is on. For a while
    /// it may be the Mac that is slow, and only then is it said that it cannot be shown.
    @Test func aStuckPreviewIsNotReadAgain() async throws {
        let scratch = try Scratch()
        let red = Fixtures.image(width: 64, height: 64)
        let free = DispatchSemaphore(value: 0)
        let begun = Noted()
        var artist = SheetArtist(previewsIn: scratch.url)
        // Waited out once, by the stuck one; a good one takes long on a busy Mac.
        artist.each = .seconds(2)
        artist.threads = SheetThreads(patience: .seconds(5))
        artist.reads = { file, _ in
            guard file.lastPathComponent == "stuck.heic", begun.all.isEmpty else { return red }
            begun.note(1)
            free.wait()
            return red
        }
        let places = [
            Self.place(1, .picture([scratch.file("stuck.heic")])),
            Self.place(2, .picture([scratch.file("good.heic")])),
        ]
        func shows() async throws -> [API.SheetShows] {
            try await artist.draw(places, side: 512, numbers: true).shows
        }
        for _ in 0..<3 { #expect(try await shows() == [.pending, .picture]) }
        try await Task.sleep(for: .seconds(5.5))
        for _ in 0..<10 { #expect(try await shows() == [.unavailable, .picture]) }
        #expect(begun.all.count == 1)
        free.signal()
        while artist.threads.lost > 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(try await shows() == [.picture, .picture])
    }

    /// Work whose caller has gone before there was a thread for it is not done after all.
    @Test func whatNobodyWaitsForIsNotBegun() async throws {
        let queue = DispatchQueue(label: "test.once")
        let once = Once<Int>()
        #expect(!once.isDecided)
        await #expect(throws: CancellationError.self) {
            try await withCheckedThrowingContinuation { continuation in
                #expect(once.arm(continuation) && !once.isDecided)
                queue.async { once.resume(with: .failure(CancellationError())) }
            }
        }
        #expect(once.isDecided)
    }

    /// A preview changed for a pipe between the look at it and the reading: whoever reads a pipe that
    /// nobody writes to waits without end.
    @Test func aPreviewSwappedWhileItIsReadIsRefused() async throws {
        let scratch = try Scratch()
        let path = scratch.file("thumb256.png")
        try Fixtures.write(Fixtures.image(width: 64, height: 48), to: path, type: .png)
        let bytes = try Data(contentsOf: path)
        let going = Flag(true)
        let swapped = Task.detached {
            var number = 0
            while going.isUp {
                number += 1
                let next = scratch.file("next-\(number)")
                if number % 2 == 0 {
                    mkfifo(next.path, 0o600)
                } else {
                    try bytes.write(to: next)
                }
                rename(next.path, path.path)
            }
        }
        for _ in 0..<300 {
            do {
                _ = try await IngestExecutor.run(limit: .seconds(20)) {
                    try SheetArtist.preview(path, in: scratch.url, edge: 256)
                }
            } catch IngestError.unreadable {}
        }
        going.lower()
        try await swapped.value
    }

    /// A logo without a ground of its own stands on one that shows it.
    @Test func aWhiteLogoOnNothingCanBeSeen() async throws {
        let scratch = try Scratch()
        func logo(_ level: CGFloat) throws -> URL {
            let context = try #require(
                Rendering.bitmapContext(width: 256, height: 256, space: Rendering.srgb))
            context.setFillColor(CGColor(srgbRed: level, green: level, blue: level, alpha: 1))
            context.fillEllipse(in: CGRect(x: 64, y: 64, width: 128, height: 128))
            return try Fixtures.write(
                #require(context.makeImage()), to: scratch.file("\(level).png"), type: .png)
        }
        let sheet = try await SheetArtist(previewsIn: scratch.url).draw(
            [
                Self.place(1, .picture([try logo(1)])), Self.place(2, .picture([try logo(0)])),
            ], side: 1568, numbers: true)
        let cells = SheetLayout([1, 1], side: 1568, numbers: true).cells
        #expect(try Self.color(sheet, cells[0])[0] > 250)
        #expect(try Self.color(sheet, cells[0], x: 0.05, y: 0.05)[0] < 60)
        #expect(try Self.color(sheet, cells[1])[0] < 10)
        #expect(try Self.color(sheet, cells[1], x: 0.05, y: 0.05)[0] > 250)
    }

    /// Words from right to left that are cut short keep to the right edge, the cut line too.
    @Test func aCutLineKeepsToItsSide() async throws {
        let scratch = try Scratch()
        let long = String(
            repeating:
                "هذه ملاحظة عن الضوء على النحاس، وعن الخاتم الذي يجب أن يبدو كأنه كان هناك. ",
            count: 14)
        let sheet = try await SheetArtist(previewsIn: scratch.url).draw(
            (1...9).map { Self.place($0, .note(String(long.dropFirst($0 * 3)))) }, side: 1568,
            numbers: true)
        let layout = SheetLayout([CGFloat](repeating: 1, count: 9), side: 1568, numbers: true)
        let source = try #require(CGImageSourceCreateWithData(sheet.jpeg as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        for (index, cell) in layout.cells.enumerated() {
            // The margin at the right of the words, but for what a letter may lean over.
            let margin = CGRect(
                x: cell.maxX - 13, y: cell.minY + 4, width: 10, height: cell.height - 8)
            let strip = try #require(image.cropping(to: margin.integral))
            var bytes = [UInt8](repeating: 0, count: strip.width * strip.height)
            let context = try #require(
                CGContext(
                    data: &bytes, width: strip.width, height: strip.height, bitsPerComponent: 8,
                    bytesPerRow: strip.width, space: CGColorSpaceCreateDeviceGray(),
                    bitmapInfo: CGImageAlphaInfo.none.rawValue))
            context.draw(strip, in: CGRect(x: 0, y: 0, width: strip.width, height: strip.height))
            #expect(bytes.allSatisfy { $0 > 200 }, "\(index + 1): words reach into the margin")
        }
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
        var artist = SheetArtist(previewsIn: scratch.url)
        artist.reads = { file, edge in
            edges.note(edge)
            return try SheetArtist.preview(file, in: scratch.url, edge: edge)
        }
        let sheet = try await artist.draw(
            [Self.place(1, .picture([small, large]))], side: 1568, numbers: true)
        let cell = SheetLayout([0.1], side: 1568, numbers: true).cells[0]
        #expect(cell.width == 240 && cell.height == 480)
        #expect(try Self.color(sheet, cell, y: 0.3)[0] > 200)
        #expect(edges.all.max() ?? 0 > 1500, "the large preview was read for it")
    }

    @Test func wordsAndStatesAreDrawnWhateverTheySay() async throws {
        let scratch = try Scratch()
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
            let sheet = try await SheetArtist(previewsIn: scratch.url).draw(
                places, side: side, numbers: true)
            #expect(sheet.shows.count == places.count)
            #expect(Set(sheet.shows) == [.words, .pending, .unavailable])
        }
        // A place without its picture has no paper: it cannot be taken for a note.
        let pair = [Self.place(1, .note("")), Self.place(2, .pending)]
        let sheet = try await SheetArtist(previewsIn: scratch.url).draw(
            pair, side: 1568, numbers: true)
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
        let sheet = try await SheetArtist(previewsIn: scratch.url).draw(
            (1...50).map { Self.place($0, .picture([file])) }, side: 1568, numbers: true)
        #expect(sheet.jpeg.count <= 1_000_000, "\(sheet.jpeg.count)")
    }
}
