import AppKit
import CoreGraphics
import PDFKit
import QuickLookThumbnailing
import SquurlModels
import Testing

@testable import SquurlShell

/// Pages macOS wrote, bound into one file and read back with PDFKit, which only tests open.
@Suite struct PDFBinderTests {
    let dir: TempDir
    init() throws { dir = try TempDir() }

    static func space(_ name: CFString) -> CGColorSpace {
        CGColorSpace(name: name) ?? CGColorSpaceCreateDeviceRGB()
    }

    /// A page as macOS writes one, `draw`n from its bottom left.
    static func printed(
        _ width: Int = 400, _ height: Int = 300, _ draw: (CGContext) -> Void = { _ in }
    ) throws -> Data {
        let data = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: width, height: height)
        let to = try #require(CGDataConsumer(data: data))
        let context = try #require(CGContext(consumer: to, mediaBox: &box, nil))
        context.beginPDFPage(nil)
        draw(context)
        context.endPDFPage()
        context.closePDF()
        return data as Data
    }

    static func say(_ words: String, in context: CGContext) {
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(
                string: words, attributes: [.font: NSFont.systemFont(ofSize: 24)]))
        context.textPosition = CGPoint(x: 20, y: 200)
        CTLineDraw(line, context)
    }

    /// A picture that is hard to pack, as a photograph is, all clear past `solid`.
    static func photograph(
        _ side: Int, space: CFString = CGColorSpace.sRGB, solid: Int? = nil
    ) throws -> CGImage {
        let context = try #require(
            CGContext(
                data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                space: Self.space(space),
                bitmapInfo: (solid == nil
                    ? CGImageAlphaInfo.noneSkipLast : .premultipliedLast).rawValue))
        let pixels = try #require(context.data?.assumingMemoryBound(to: UInt8.self))
        var seed: UInt32 = 7
        for y in 0..<side {
            for x in 0..<side {
                seed = seed &* 1_664_525 &+ 1_013_904_223
                let at = (y * side + x) * 4
                let clear = x >= solid ?? side
                for i in 0..<3 { pixels[at + i] = clear ? 0 : 180 + UInt8(seed >> 28) }
                pixels[at + 3] = clear ? 0 : 255
            }
        }
        return try #require(context.makeImage())
    }

    func bound(_ pages: [PDFBinder.Page], title: String = "Kitchen") async throws -> URL {
        let file = dir.url.appending(path: "\(UUID().uuidString).pdf")
        let binder = try PDFBinder(file: file, title: title)
        for page in pages { try await binder.add(page) }
        let bytes = try await binder.finish()
        #expect(try Data(contentsOf: file).count == bytes)
        return file
    }

    @Test func thePagesComeInTheirOrderWithTheirWordsAndTitles() async throws {
        let names = ["Cover", "", "Größe (2) 日本"]
        let pages = try names.enumerated().map { at, name in
            PDFBinder.Page(
                printed: try Self.printed(400 + at, 300) { Self.say("Page \(at) says", in: $0) },
                width: 400 + at, height: 300, title: name)
        }
        let file = try await bound(pages, title: "Küche \\ (one)")
        let pdf = try #require(PDFDocument(url: file))
        #expect(pdf.pageCount == 3)
        for at in 0..<3 {
            let page = try #require(pdf.page(at: at))
            #expect(page.bounds(for: .mediaBox) == CGRect(x: 0, y: 0, width: 400 + at, height: 300))
            #expect(page.string?.contains("Page \(at) says") == true)
        }
        let outline = try #require(pdf.outlineRoot)
        #expect(
            (0..<outline.numberOfChildren).map { outline.child(at: $0)?.label } == [
                "Cover", "Frame 2", "Größe (2) 日本",
            ])
        let second = try #require(outline.child(at: 1)?.destination?.page)
        #expect(pdf.index(for: second) == 1)
        #expect(
            pdf.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String
                == "Küche \\ (one)")
    }

    @Test func aBoardOfOnePageWithoutATitleHasNoOutline() async throws {
        let file = try await bound([.init(printed: try Self.printed(), width: 400, height: 300)])
        #expect(PDFDocument(url: file)?.outlineRoot == nil)
    }

    @Test func aLinkOpensWhatItSays() async throws {
        let url = "https://example.com/a_(b)?c=d&e=%C3%A9"
        let link = PDFBinder.Link(url: url, box: CGRect(x: 20, y: 30, width: 100, height: 24.5))
        let file = try await bound([
            .init(printed: try Self.printed(), width: 400, height: 300, links: [link])
        ])
        let found = try #require(PDFDocument(url: file)?.page(at: 0)?.annotations)
        #expect(found.count == 1)
        #expect(found.first?.url?.absoluteString == url)
        #expect(found.first?.bounds == CGRect(x: 20, y: 245.5, width: 100, height: 24.5))
    }

    /// Neither which macOS made it nor whose Mac it was.
    @Test func theFileSaysNothingOfThisMac() async throws {
        let file = try await bound([
            .init(
                printed: try Self.printed { Self.say("Words", in: $0) }, width: 400, height: 300)
        ])
        let facts = try #require(PDFDocument(url: file)?.documentAttributes)
        #expect(facts[PDFDocumentAttribute.producerAttribute] as? String == "Squurl")
        #expect(facts[PDFDocumentAttribute.creatorAttribute] as? String == "Squurl")
        #expect(facts[PDFDocumentAttribute.authorAttribute] == nil)
        let text = String(decoding: try Data(contentsOf: file), as: UTF8.self)
        for word in ["macOS", "Quartz", "Build", NSUserName(), dir.url.lastPathComponent] {
            #expect(!text.contains(word), "it says \(word)")
        }
    }

    @Test func aPhotographIsPackedInItsOwnColors() async throws {
        let picture = try Self.photograph(600, space: CGColorSpace.displayP3)
        let page = try Self.printed {
            $0.draw(picture, in: CGRect(x: 0, y: 0, width: 300, height: 300))
        }
        let file = try await bound([.init(printed: page, width: 400, height: 300)])
        let bytes = try Data(contentsOf: file)
        #expect(bytes.count < page.count / 2, "\(bytes.count) of \(page.count)")
        #expect(bytes.range(of: Data("/DCTDecode".utf8)) != nil)
        // The profile is the picture's: a wide red stays one.
        #expect(bytes.range(of: Data("/ICCBased".utf8)) != nil)
        #expect(try Self.farthest(page, bytes) < 24)
    }

    /// PDFKit's own way to pack pictures fills what is clear with gray.
    @Test func whatIsClearInAPictureStaysClear() async throws {
        let picture = try Self.photograph(600, solid: 290)
        let page = try Self.printed {
            $0.setFillColor(CGColor(red: 0.1, green: 0.1, blue: 0.4, alpha: 1))
            $0.fill(CGRect(x: 0, y: 0, width: 400, height: 300))
            $0.draw(picture, in: CGRect(x: 0, y: 0, width: 300, height: 300))
        }
        let file = try await bound([.init(printed: page, width: 400, height: 300)])
        let bytes = try Data(contentsOf: file)
        #expect(bytes.range(of: Data("/DCTDecode".utf8)) != nil)
        #expect(try Self.farthest(page, bytes) < 24)
    }

    @Test func aDrawingOfFewColorsStaysWithoutLoss() async throws {
        let context = try #require(
            CGContext(
                data: nil, width: 2000, height: 2000, bitsPerComponent: 8, bytesPerRow: 0,
                space: Self.space(CGColorSpace.sRGB),
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        for i in 0..<40 {
            context.setFillColor(CGColor(gray: Double(i % 3) / 2, alpha: 1))
            context.fillEllipse(in: CGRect(x: i * 40, y: i * 31, width: 300, height: 300))
        }
        let picture = try #require(context.makeImage())
        let page = try Self.printed {
            $0.draw(picture, in: CGRect(x: 0, y: 0, width: 300, height: 300))
        }
        let file = try await bound([.init(printed: page, width: 400, height: 300)])
        #expect(try Data(contentsOf: file).range(of: Data("/DCTDecode".utf8)) == nil)
    }

    @Test func whatSeveralPagesHaveIsThereOnce() async throws {
        let picture = try Self.photograph(400)
        let page = try Self.printed {
            $0.draw(picture, in: CGRect(x: 0, y: 0, width: 300, height: 300))
            Self.say("The same words", in: $0)
        }
        let one = PDFBinder.Page(printed: page, width: 400, height: 300, title: "A")
        let single = try Data(contentsOf: try await bound([one])).count
        let five = try await bound(Array(repeating: one, count: 5))
        #expect(try Data(contentsOf: five).count < single + 5_000)
        #expect(PDFDocument(url: five)?.pageCount == 5)
    }

    /// Of a page macOS wrote otherwise than until now nothing is guessed, and nothing falls over.
    @Test func whatIsNoPageIsRefused() async throws {
        let page = try Self.printed { Self.say("Words", in: $0) }
        var broken: [Data] = [Data(), Data("no PDF".utf8), Data("startxref".utf8)]
        for length in stride(from: 0, to: page.count, by: 97) { broken.append(page.prefix(length)) }
        var seed: UInt32 = 3
        for _ in 0..<300 {
            var other = page
            for _ in 0..<6 {
                seed = seed &* 1_664_525 &+ 1_013_904_223
                other[Int(seed >> 8) % other.count] = UInt8(truncatingIfNeeded: seed >> 3)
            }
            broken.append(other)
        }
        for data in broken {
            let binder = try PDFBinder(file: dir.url.appending(path: "x.pdf"), title: "")
            _ = try? await binder.add(.init(printed: data, width: 10, height: 10))
        }
        let binder = try PDFBinder(file: dir.url.appending(path: "x.pdf"), title: "")
        await #expect(throws: PrintedPDF.Trouble.self) {
            try await binder.add(.init(printed: Data("no PDF".utf8), width: 10, height: 10))
        }
    }

    /// Objects numbered from 1, the first of which is the catalog; the third is the page.
    static func written(_ page: String, _ more: [String] = [], table: String? = nil) -> Data {
        let pages = ["<</Pages 2 0 R>>", "<</Kids[3 0 R]>>", "<</Type/Page\(page)>>"]
        var text = "%PDF-1.4\n"
        var places = ""
        for (at, object) in (pages + more).enumerated() {
            places += "\(text.utf8.count) 00000 n \n"
            text += "\(at + 1) 0 obj\n\(object)\nendobj\n"
        }
        let start = text.utf8.count
        text += table ?? "xref\n1 \(3 + more.count)\n\(places)"
        return Data((text + "trailer\n<</Root 1 0 R>>\nstartxref\n\(start)\n").utf8)
    }

    /// Each of these once ended the app instead: a number past every number, a stack without an end.
    @Test(arguments: [
        ("a table that begins past every number", written("", table: "xref\n\(Int.max) 2\n")),
        (
            "two streams as long as each other says",
            written(
                "/Resources<<>>/Contents 4 0 R",
                ["<</Length 5 0 R>>\nstream\n", "<</Length 4 0 R>>\nstream\n"])
        ),
        (
            "thousands of objects, each in the one before",
            written(
                "/Resources<<>>/Contents 4 0 R", (5..<20_000).map { "<</Next \($0) 0 R>>" } + ["1"])
        ),
    ]) func aBrokenFileIsAnErrorAndNotTheEnd(_ what: String, _ file: Data) async throws {
        let binder = try PDFBinder(file: dir.url.appending(path: "x.pdf"), title: "")
        await #expect(throws: PrintedPDF.Trouble.self, "\(what)") {
            try await binder.add(.init(printed: file, width: 10, height: 10))
        }
    }

    /// What Mail or a full disk cuts off in the middle of a value.
    @Test(arguments: ["<abc", "<<>", "(abc\\", "[<a", "<</A<b"])
    func aValueCutOffIsAnError(_ value: String) {
        let bytes = Data(value.utf8)
        #expect(throws: PrintedPDF.Trouble.self) {
            var reader = PDFReading(bytes, at: 0)
            _ = try reader.value()
        }
        var past = PDFReading(bytes, at: bytes.count + 1)
        #expect(past.word().isEmpty)
    }

    /// As deep as a page may go, it goes over whole.
    @Test func aDeepPageIsBound() async throws {
        let printed = Self.written(
            "/Resources<<>>/Contents 4 0 R", (5..<30).map { "<</Next \($0) 0 R>>" } + ["(last)"])
        let binder = try PDFBinder(file: dir.url.appending(path: "deep.pdf"), title: "")
        try await binder.add(.init(printed: printed, width: 10, height: 10))
        _ = try await binder.finish()
        let bytes = try Data(contentsOf: dir.url.appending(path: "deep.pdf"))
        #expect(bytes.range(of: Data("(last)".utf8)) != nil)
    }

    /// What Finder and Mail show of the file: its first page, drawn by Quick Look, on no screen.
    @Test func quickLookDrawsTheFirstPage() async throws {
        let page = try Self.printed {
            $0.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
            $0.fill(CGRect(x: 0, y: 0, width: 400, height: 300))
        }
        let file = try await bound([
            .init(printed: page, width: 400, height: 300, title: "Red"),
            .init(printed: try Self.printed(), width: 400, height: 300, title: "White"),
        ])
        let request = QLThumbnailGenerator.Request(
            fileAt: file, size: CGSize(width: 200, height: 150), scale: 1,
            representationTypes: .thumbnail)
        let drawn = try await QLThumbnailGenerator.shared.generateBestRepresentation(for: request)
        let bitmap = NSBitmapImageRep(cgImage: drawn.cgImage)
        let color = try #require(
            bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)?
                .usingColorSpace(.sRGB))
        #expect(color.redComponent > 0.9 && color.greenComponent < 0.25)
    }

    /// The most any channel of any pixel differs between the first pages of two PDFs.
    static func farthest(_ a: Data, _ b: Data) throws -> Int {
        let pixels = try [a, b].map { data -> [UInt8] in
            let page = try #require(PDFDocument(data: data)?.page(at: 0))
            var bytes = [UInt8](repeating: 0, count: 400 * 300 * 4)
            let context = try #require(
                CGContext(
                    data: &bytes, width: 400, height: 300, bitsPerComponent: 8, bytesPerRow: 1600,
                    space: Self.space(CGColorSpace.displayP3),
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            page.draw(with: .mediaBox, to: context)
            return bytes
        }
        return zip(pixels[0], pixels[1]).map { abs(Int($0) - Int($1)) }.max() ?? 0
    }
}
