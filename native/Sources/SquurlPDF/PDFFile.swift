import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import SquurlIngest
import SquurlStore
import UniformTypeIdentifiers

/// What macOS reads from the one PDF this process was given. No view of PDFKit's is ever made, so
/// nothing in the file acts: a link, a form's script or a sound is at most drawn.
final class PDFFile {
    /// A US Letter page, for a page whose box says nothing usable.
    private static let letter = CGSize(width: 612, height: 792)

    private let bytes: Data
    /// Opened when it is first needed: the count and the sizes come without PDFKit, which takes as
    /// long to load as all else a small PDF needs.
    private lazy var document = PDFDocument(data: bytes)
    /// The one words are read from, and how many pages of it were.
    private var reading: (document: PDFDocument, pages: Int)?
    private static let pagesOfOne = 5

    init(_ bytes: Data) { self.bytes = bytes }

    /// The answer to a question; nil when there is none: no such page, or no PDF.
    func answer(_ ask: PDFAsk) -> Data? {
        switch ask {
        case .facts: facts().bytes
        case .words(let pages): words(pages)
        case .page(let number, let shape): jpeg(number, shape)
        case .first(let longEdge): pixels(longEdge: longEdge)
        }
    }

    /// Whether what every PDF needs is there: a small one made here is counted, read and drawn.
    static func readsItsOwn() -> Bool {
        let content = "BT /A 24 Tf 20 40 Td (Squurl) Tj ET"
        let objects = [
            "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 120 80]/Contents 4 0 R"
                + "/Resources<</Font<</A 5 0 R>>>>>>",
            "<</Length \(content.utf8.count)>>stream\n\(content)\nendstream",
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        ]
        var text = "%PDF-1.4\n"
        var places = ""
        for (index, object) in objects.enumerated() {
            let place = String(text.utf8.count)
            places += String(repeating: "0", count: 10 - place.count) + place + " 00000 n \n"
            text += "\(index + 1) 0 obj\(object)endobj\n"
        }
        let start = text.utf8.count
        text += "xref\n0 \(objects.count + 1)\n0000000000 65535 f \n\(places)"
        text += "trailer<</Size \(objects.count + 1)/Root 1 0 R>>\nstartxref\n\(start)\n%%EOF\n"
        let pdf = PDFFile(Data(text.utf8))
        guard case .ready(count: 1, _) = pdf.facts() else { return false }
        return pdf.document?.page(at: 0)?.string?.contains("Squurl") == true
            && pdf.jpeg(1, .whole(width: 120)) != nil
    }

    private func page(_ number: Int) -> (page: PDFPage, size: CGSize)? {
        guard let document, !document.isLocked, let page = document.page(at: number - 1),
            let size = page.pageRef.map(Self.size(of:))
        else { return nil }
        return (page, size)
    }

    private func facts() -> PDFFacts {
        guard let provider = CGDataProvider(data: bytes as CFData),
            let document = CGPDFDocument(provider)
        else { return .unreadable }
        guard !document.isEncrypted || document.unlockWithPassword("") else { return .locked }
        let count = min(document.numberOfPages, LibraryStore.pdfPagesMax)
        guard count > 0, document.page(at: 1) != nil else { return .unreadable }
        var runs: [PageSizeRun] = []
        for number in 1...count {
            autoreleasepool {
                let size = document.page(at: number).map(Self.size(of:)) ?? Self.letter
                if let last = runs.last, last.width == size.width, last.height == size.height {
                    return
                }
                runs.append(PageSizeRun(page: number, width: size.width, height: size.height))
            }
        }
        return .ready(count: count, sizes: runs)
    }

    /// The page as it is looked at, in points to the hundredth: cropped, and turned if it is turned.
    private static func size(of page: CGPDFPage) -> CGSize {
        let box = page.getBoxRect(.cropBox)
        let sides = [box.width, box.height].map { ($0 * 100).rounded() / 100 }
        guard sides.allSatisfy({ $0.isFinite && (1...1_000_000).contains($0) }) else {
            return letter
        }
        return page.rotationAngle % 180 != 0
            ? CGSize(width: sides[1], height: sides[0]) : CGSize(width: sides[0], height: sides[1])
    }

    /// The words the pages themselves hold, one entry for each page. PDFKit keeps all it has read of
    /// a page for as long as its document is open, 20 MB and more of a dense one, so the document is
    /// opened anew every few pages, also when they are asked for one by one: a book of such pages is
    /// not to end at the memory limit.
    private func words(_ pages: ClosedRange<Int>) -> Data? {
        var all = Data()
        for number in pages {
            let isRead = autoreleasepool {
                if reading.map({ $0.pages >= Self.pagesOfOne }) ?? true {
                    reading = nil
                    reading = PDFDocument(data: bytes).map { ($0, 0) }
                }
                guard let document = reading?.document, !document.isLocked else { return false }
                all += PageWords.cleaned(document.page(at: number - 1)?.string ?? "").bytes
                reading?.pages += 1
                return true
            }
            guard isRead else { return nil }
        }
        return all
    }

    /// The first page as bare pixels, after its width and its height.
    private func pixels(longEdge: Int) -> Data? {
        guard longEdge > 0, let (page, size) = page(1) else { return nil }
        let scale = Double(longEdge) / max(size.width, size.height)
        let part = CGRect(
            x: 0, y: 0, width: max(1, (size.width * scale).rounded()),
            height: max(1, (size.height * scale).rounded()))
        guard let context = Self.draw(page, size, scale: scale, part: part),
            let pixels = context.data
        else { return nil }
        var answer = Data()
        answer.add(context.width, context.height)
        answer.append(
            pixels.assumingMemoryBound(to: UInt8.self),
            count: context.bytesPerRow * context.height)
        return answer
    }

    private func jpeg(_ number: Int, _ shape: PageAsk.Shape) -> Data? {
        guard let (page, size) = page(number) else { return nil }
        let scale: Double
        let part: CGRect
        switch shape {
        case .whole(let width):
            // Not more pixels than one picture may have, however long the page is.
            let full = Double(width) / size.width
            let most = min(
                Double(PageAsk.sideMax) / max(size.width, size.height),
                (Double(PageAsk.pixelsMax) / (size.width * size.height)).squareRoot())
            scale = min(full, most)
            part = CGRect(
                x: 0, y: 0, width: max(1, (size.width * scale).rounded()),
                height: max(1, (size.height * scale).rounded()))
        case .part(let thousandths, let x, let y, let width, let height):
            scale = Double(thousandths) / 1000
            part = CGRect(x: x, y: y, width: width, height: height)
        }
        let data = NSMutableData()
        guard let image = Self.draw(page, size, scale: scale, part: part)?.makeImage(),
            let jpeg = CGImageDestinationCreateWithData(
                data, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(
            jpeg, image, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
        return CGImageDestinationFinalize(jpeg) ? data as Data : nil
    }

    /// `part` of the page on white, in pixels from its top left, with the whole page `scale` pixels
    /// to the point. With what was filled into its forms and marked on it, as Preview shows it.
    private static func draw(_ page: PDFPage, _ size: CGSize, scale: Double, part: CGRect)
        -> CGContext?
    {
        let (width, height) = (Int(part.width), Int(part.height))
        guard
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.interpolationQuality = .high
        // From the part's own corner, with the page's up being up.
        context.translateBy(x: -part.minX, y: part.maxY - size.height * scale)
        context.scaleBy(x: scale, y: scale)
        page.draw(with: .cropBox, to: context)
        return context
    }
}
