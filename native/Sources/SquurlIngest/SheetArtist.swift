import CoreGraphics
import CoreText
import Foundation
import ImageIO
import SquurlModels
import UniformTypeIdentifiers

/// One item's place on a contact sheet: what is to stand there, and beneath it the number.
public struct SheetPlace: Sendable {
    public enum Content: Sendable {
        /// The item's previews, the smallest first.
        case picture([URL])
        /// A note's own words.
        case note(String)
        /// A link or a file that has no picture: what it is called.
        case named
        /// Its picture is still being made.
        case pending
        /// It has a picture that cannot be shown.
        case unavailable
    }

    public var number: Int
    /// What the item is called, as one clean line; empty when nothing names it.
    public var name: String
    /// What kind of thing it is, in a word, said on a place without a picture.
    public var kind: String
    public var plays: Bool
    public var content: Content

    public init(number: Int, name: String, kind: String, plays: Bool, content: Content) {
        self.number = number
        self.name = name
        self.kind = kind
        self.plays = plays
        self.content = content
    }
}

/// A contact sheet as it was drawn: a JPEG.
public struct DrawnSheet: Sendable {
    public var jpeg: Data
    public var width: Int
    public var height: Int
    /// What came to stand in each place: a picture that could not be read is not there.
    public var shows: [API.SheetShows]
}

/// Draws many items on one picture, from their previews. It holds a small copy of each at most, takes
/// a bounded time whatever the files hold, and a file that cannot be read costs its own place alone.
public struct SheetArtist: Sendable {
    /// How many previews are read at once. As for an agent's pictures: without a hardware decoder
    /// more at a time only make each other late.
    static let atOnce = 4
    /// The time one preview has, and all of them together; what is not begun by then is `pending`.
    var each: Duration = .seconds(2)
    var all: Duration = .seconds(10)
    /// After so many that did not come back in time no more are begun: each still holds a thread.
    static let stalledMax = 4
    /// The preview read first, for a picture's shape, and enough for a full sheet's places.
    static let smallEdge = 256
    /// Reads one preview, no larger than the edge given. Tests put a slow one in its place.
    var reads: @Sendable (URL, Int) throws -> CGImage
    var threads = SheetThreads.shared

    /// `folder`: where the previews lie. Nothing outside it is read.
    public init(previewsIn folder: URL) {
        reads = { try SheetArtist.preview($0, in: folder, edge: $1) }
    }

    public func draw(_ places: [SheetPlace], side: Int, numbers: Bool) async throws -> DrawnSheet {
        let end = ContinuousClock.now + all
        let small = try await read(
            places.map { place in
                guard case .picture(let files) = place.content, let first = files.first else {
                    return nil
                }
                return Wanted(file: first, edge: Self.smallEdge)
            }, until: end)
        var pictures = small.map(\.image)
        let layout = SheetLayout(
            pictures.map { $0.map { CGFloat($0.width) / CGFloat($0.height) } ?? 1 },
            side: side, numbers: numbers)
        // Where the small one would show its pixels, the next that is large enough.
        let larger = try await read(
            places.indices.map { index in
                guard let picture = pictures[index],
                    case .picture(let files) = places[index].content,
                    files.count > 1
                else { return nil }
                let whole = SheetLayout.whole(
                    CGSize(width: picture.width, height: picture.height),
                    filling: layout.cells[index].size)
                let edge = Int(max(whole.width, whole.height).rounded(.up))
                guard edge > max(picture.width, picture.height) * 9 / 8 else { return nil }
                return Wanted(file: files[edge > 768 ? files.count - 1 : 1], edge: edge)
            }, until: end)
        for index in pictures.indices {
            if let image = larger[index].image { pictures[index] = image }
        }
        let shows = zip(places, small).map { place, read -> API.SheetShows in
            switch place.content {
            case .picture: read.shows
            case .note, .named: .words
            case .pending: .pending
            case .unavailable: .unavailable
            }
        }
        let drawing = SheetDrawing(
            places: places, pictures: pictures, shows: shows, layout: layout, numbers: numbers)
        let jpeg = try await threads.run(nil, limit: all) { try drawing.jpeg() }
        return DrawnSheet(
            jpeg: jpeg, width: Int(layout.size.width), height: Int(layout.size.height), shows: shows
        )
    }

    // MARK: Reading the previews

    private struct Wanted: Sendable {
        var file: URL
        var edge: Int
    }

    private enum Preview: Sendable {
        case image(CGImage)
        case broken
        /// Not come to, or not done, in the time there is.
        case notYet

        var image: CGImage? { if case .image(let image) = self { image } else { nil } }
        var shows: API.SheetShows {
            switch self {
            case .image: .picture
            case .broken: .unavailable
            case .notYet: .pending
            }
        }
    }

    private func read(_ wanted: [Wanted?], until end: ContinuousClock.Instant) async throws
        -> [Preview]
    {
        var read = [Preview](repeating: .notYet, count: wanted.count)
        var stalled = 0
        try await withThrowingTaskGroup(of: (Int, Preview, late: Bool).self) { group in
            var waiting = wanted.enumerated().makeIterator()
            func beginNext() {
                while stalled < Self.stalledMax, ContinuousClock.now < end,
                    let (index, next) = waiting.next()
                {
                    guard let next else { continue }
                    let (each, reads, threads) = (each, reads, threads)
                    group.addTask {
                        do {
                            let image = try await threads.run(next.file, limit: each) {
                                try reads(next.file, next.edge)
                            }
                            return (index, .image(image), late: false)
                        } catch let error as CancellationError {
                            throw error
                        } catch IngestError.timedOut {
                            // A busy Mac may be all it is. Asked for again long after while this
                            // one is still out, it is `stillHeld`, and so `broken`.
                            return (index, .notYet, late: true)
                        } catch SheetThreads.Refusal.tooManyLost {
                            return (index, .notYet, late: false)
                        } catch SheetThreads.Refusal.heldForNow {
                            return (index, .notYet, late: false)
                        } catch {
                            return (index, .broken, late: false)
                        }
                    }
                    return
                }
            }
            for _ in 0..<Self.atOnce { beginNext() }
            while let (index, preview, late) = try await group.next() {
                read[index] = preview
                if late { stalled += 1 }
                beginNext()
            }
        }
        return read
    }

    /// The most a preview's file weighs, and the longest edge it may claim: Squurl's own are far below
    /// both, so whatever is above them is not one.
    static let fileMax = 8 * 1024 * 1024
    static let edgeMax = 4096

    /// Reads a whole preview, no larger than `edge`, from the bytes of one opening of its file.
    static func preview(_ file: URL, in folder: URL, edge: Int) throws -> CGImage {
        guard
            case .data(let bytes) = PlainFile.read(
                file.path(percentEncoded: false), inside: folder.path(percentEncoded: false),
                limit: fileMax),
            let (source, type) = MediaProbe.imageSource(bytes),
            WholePicture.holds(bytes, type: type),
            let claims = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let width = claims[kCGImagePropertyPixelWidth] as? Int,
            let height = claims[kCGImagePropertyPixelHeight] as? Int,
            max(width, height) <= edgeMax
        else { throw IngestError.unreadable("not a whole preview") }
        return try Rendering.thumbnail(source, type: type, maxPixel: edge)
    }
}

/// A sheet with everything it needs, to be drawn in one go.
private struct SheetDrawing: Sendable {
    let places: [SheetPlace]
    let pictures: [CGImage?]
    let shows: [API.SheetShows]
    let layout: SheetLayout
    let numbers: Bool

    static func gray(_ level: CGFloat) -> CGColor {
        CGColor(srgbRed: level, green: level, blue: level, alpha: 1)
    }
    static let ground = gray(0.93)
    static let paper = gray(1)
    static let ink = gray(0.07)
    static let quiet = gray(0.42)
    static let line = gray(0.74)

    func jpeg() throws -> Data {
        let (width, height) = (Int(layout.size.width), Int(layout.size.height))
        guard width > 0, height > 0,
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: Rendering.srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw IngestError.encodeFailed("cannot allocate \(width)x\(height) bitmap") }
        context.setFillColor(Self.ground)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.interpolationQuality = .high
        for index in places.indices {
            let cell = layout.cells[index]
            // Core Graphics counts from the bottom. Whole pixels keep the edges sharp.
            let place = CGRect(
                x: cell.minX, y: CGFloat(height) - cell.maxY, width: cell.width, height: cell.height
            ).integral
            draw(index, in: place, context)
            if numbers { number(places[index], under: place, context) }
        }
        guard let image = context.makeImage() else {
            throw IngestError.encodeFailed("the sheet could not be made")
        }
        return try encode(image)
    }

    private func draw(_ index: Int, in cell: CGRect, _ context: CGContext) {
        context.saveGState()
        defer { context.restoreGState() }
        context.clip(to: cell)
        let place = places[index]
        switch shows[index] {
        case .picture:
            guard let picture = pictures[index] else { return }
            context.setFillColor(ClearGround.tile(behind: picture))
            context.fill(cell)
            let size = CGSize(width: picture.width, height: picture.height)
            var whole = SheetLayout.whole(size, filling: cell.size)
            // One that is small in itself stands in the middle at its own size.
            if whole.width > size.width,
                max(size.width, size.height) < CGFloat(SheetArtist.smallEdge)
            {
                whole = size
            }
            // One that is cut shows its top.
            let y =
                whole.height > cell.height ? cell.maxY - whole.height : cell.midY - whole.height / 2
            context.draw(
                picture,
                in: CGRect(
                    x: cell.midX - whole.width / 2, y: y, width: whole.width, height: whole.height))
        case .words:
            context.setFillColor(Self.paper)
            context.fill(cell)
            words(place, in: cell, context)
        case .pending: state("Not ready yet", place, in: cell, context)
        case .unavailable: state("Cannot be shown", place, in: cell, context)
        }
    }

    // MARK: Words

    /// The size words are set in: as large in its cell on every sheet, within reason.
    private func type(in cell: CGRect) -> CGFloat {
        max(8, min(24 * layout.unit, max(14 * layout.unit, cell.height / 14)))
    }

    /// A note's words, or what a link or a file is called, and at the foot what it is.
    private func words(_ place: SheetPlace, in cell: CGRect, _ context: CGContext) {
        let size = type(in: cell)
        let inside = cell.insetBy(dx: size * 0.75, dy: size * 0.75)
        let foot = size * 1.5
        var text = place.name
        var bold = true
        if case .note(let words) = place.content { (text, bold) = (words, false) }
        set(
            text, size: size, bold: bold, Self.ink,
            in: CGRect(
                x: inside.minX, y: inside.minY + foot, width: inside.width,
                height: inside.height - foot), context)
        set(
            place.kind, size: size * 0.85, Self.quiet,
            in: CGRect(
                x: inside.minX, y: inside.minY - size * 0.3, width: inside.width, height: foot),
            context)
    }

    /// A place whose picture is not there: no paper, a thin outline, quiet words in the middle. It
    /// cannot be taken for a note or a link.
    private func state(
        _ words: String, _ place: SheetPlace, in cell: CGRect, _ context: CGContext
    ) {
        let width = max(1, layout.unit.rounded())
        context.setStrokeColor(Self.line)
        context.setLineWidth(width)
        context.setLineDash(phase: 0, lengths: [width * 5, width * 4])
        context.stroke(cell.insetBy(dx: width / 2, dy: width / 2))
        let size = type(in: cell) * 0.9
        let inside = cell.insetBy(dx: size, dy: size)
        set(
            words, size: size, bold: true, Self.quiet,
            in: CGRect(x: inside.minX, y: cell.midY, width: inside.width, height: size * 1.4),
            centered: true, context)
        set(
            place.name, size: size, Self.quiet,
            in: CGRect(
                x: inside.minX, y: cell.midY - size * 2.8, width: inside.width, height: size * 2.7),
            centered: true, context)
    }

    private func number(_ place: SheetPlace, under cell: CGRect, _ context: CGContext) {
        let size = layout.strip * 0.88
        let line = CTLineCreateWithAttributedString(
            attributed(String(place.number), size: size, bold: true, Self.ink))
        let y = cell.minY - layout.strip * 0.84
        context.textPosition = CGPoint(x: cell.minX, y: y)
        CTLineDraw(line, context)
        guard place.plays else { return }
        // What plays says so as a player does.
        let left = cell.minX + CTLineGetTypographicBounds(line, nil, nil, nil) + size * 0.4
        context.move(to: CGPoint(x: left, y: y))
        context.addLine(to: CGPoint(x: left, y: y + size * 0.7))
        context.addLine(to: CGPoint(x: left + size * 0.6, y: y + size * 0.35))
        context.closePath()
        context.setFillColor(Self.ink)
        context.fillPath()
    }

    private func attributed(
        _ text: String, size: CGFloat, bold: Bool, _ color: CGColor, centered: Bool = false
    ) -> CFAttributedString {
        let font =
            CTFontCreateUIFontForLanguage(bold ? .emphasizedSystem : .system, size, nil)
            ?? CTFontCreateWithName("Helvetica" as CFString, size, nil)
        var alignment = centered ? CTTextAlignment.center : .natural
        let paragraph = withUnsafeBytes(of: &alignment) { bytes in
            var setting = CTParagraphStyleSetting(
                spec: .alignment, valueSize: bytes.count, value: bytes.baseAddress!)
            return CTParagraphStyleCreate(&setting, 1)
        }
        return CFAttributedStringCreate(
            nil, text as CFString,
            [
                kCTFontAttributeName: font, kCTForegroundColorAttributeName: color,
                kCTParagraphStyleAttributeName: paragraph,
            ] as CFDictionary)
    }

    /// Sets text from the top of a box, as many lines as fit, the last with "…" when there is more.
    private func set(
        _ text: String, size: CGFloat, bold: Bool = false, _ color: CGColor, in box: CGRect,
        centered: Bool = false, _ context: CGContext
    ) {
        guard !text.isEmpty, box.width > size, box.height > 0 else { return }
        let string = attributed(text, size: size, bold: bold, color, centered: centered)
        let length = CFAttributedStringGetLength(string)
        let frame = CTFramesetterCreateFrame(
            CTFramesetterCreateWithAttributedString(string), CFRange(),
            CGPath(rect: box, transform: nil), nil)
        let lines = CTFrameGetLines(frame) as? [CTLine] ?? []
        let shown = CTFrameGetVisibleStringRange(frame).length
        guard shown < length, let last = lines.last else { return CTFrameDraw(frame, context) }
        var origins = [CGPoint](repeating: .zero, count: lines.count)
        CTFrameGetLineOrigins(frame, CFRange(), &origins)
        for (line, origin) in zip(lines.dropLast(), origins) {
            context.textPosition = CGPoint(x: box.minX + origin.x, y: box.minY + origin.y)
            CTLineDraw(line, context)
        }
        let from = CTLineGetStringRange(last).location
        let rest = CFAttributedStringCreateWithSubstring(
            nil, string, CFRange(location: from, length: length - from))
        let more = CTLineCreateWithAttributedString(
            attributed("…", size: size, bold: bold, color))
        let cut =
            rest.map(CTLineCreateWithAttributedString).flatMap {
                CTLineCreateTruncatedLine($0, Double(box.width), .end, more)
            } ?? last
        // Cut it is another width than it was: words that keep to the right still do.
        let origin = origins[lines.count - 1]
        let side: CGFloat = centered ? 0.5 : origin.x > 0.5 ? 1 : 0
        context.textPosition = CGPoint(
            x: box.minX + CTLineGetPenOffsetForFlush(cut, side, box.width), y: box.minY + origin.y)
        CTLineDraw(cut, context)
    }

    // MARK: The file

    /// The most a sheet of the plain size weighs, so that it can be sent to an agent in one piece; a
    /// larger one in proportion.
    static let mostBytes = 1_000_000.0
    /// The first quality a sheet fits with is the one: headlines read the same in all of them.
    static let qualities = [0.7, 0.55, 0.4, 0.25, 0.1]

    private func encode(_ image: CGImage) throws -> Data {
        let room = Self.mostBytes * max(1, Double(layout.unit * layout.unit))
        var data = Data()
        for quality in Self.qualities {
            let out = NSMutableData()
            guard
                let destination = CGImageDestinationCreateWithData(
                    out, UTType.jpeg.identifier as CFString, 1, nil)
            else { throw IngestError.encodeFailed("no jpeg encoder") }
            CGImageDestinationAddImage(
                destination, image,
                [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
            guard CGImageDestinationFinalize(destination) else {
                throw IngestError.encodeFailed("jpeg encoding failed")
            }
            data = out as Data
            if Double(data.count) <= room { break }
        }
        return data
    }
}
