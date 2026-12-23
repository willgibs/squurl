import CoreGraphics
import Foundation
import PDFKit
import SquurlStore

/// What macOS reads from a PDF. Always inside `PDFDoor.open`. No view of PDFKit's is ever made, so
/// nothing in the file acts: a link, a form's script or a sound is at most drawn.
enum PDFFile {
    /// A US Letter page, for a page whose box says nothing usable.
    private static let letter = CGSize(width: 612, height: 792)

    /// Whether it opens, how many pages it has and how large each is.
    static func facts(of url: URL) -> PDFFacts {
        guard let document = CGPDFDocument(url as CFURL) else { return .unreadable }
        guard !document.isEncrypted || document.unlockWithPassword("") else { return .locked }
        let count = min(document.numberOfPages, LibraryStore.pdfPagesMax)
        guard count > 0, document.page(at: 1) != nil else { return .unreadable }
        var runs: [PageSizeRun] = []
        for number in 1...count {
            autoreleasepool {
                let size = document.page(at: number).map(size(of:)) ?? letter
                if let last = runs.last, last.width == size.width, last.height == size.height {
                    return
                }
                runs.append(PageSizeRun(page: number, width: size.width, height: size.height))
            }
        }
        return .ready(count: count, sizes: runs)
    }

    /// The page as it is looked at, in points to the hundredth: cropped, and turned if it is turned.
    static func size(of page: CGPDFPage) -> CGSize {
        let box = page.getBoxRect(.cropBox)
        let sides = [box.width, box.height].map { ($0 * 100).rounded() / 100 }
        guard sides.allSatisfy({ $0.isFinite && (1...1_000_000).contains($0) }) else {
            return letter
        }
        return page.rotationAngle % 180 != 0
            ? CGSize(width: sides[1], height: sides[0]) : CGSize(width: sides[0], height: sides[1])
    }

    /// The words the pages themselves hold, one entry for each page.
    static func words(of url: URL, pages: ClosedRange<Int>) throws -> [PageWords] {
        guard let document = PDFDocument(url: url), !document.isLocked else {
            throw IngestError.unreadable("not a valid PDF")
        }
        return pages.map { number in
            autoreleasepool { clean(document.page(at: number - 1)?.string ?? "") }
        }
    }

    /// Characters no reader sees go (the index marks what it found with two of them), and lines are
    /// joined by "\n". At most `LibraryStore.pageTextMax` code points: cut at the end of the last
    /// whole line that fits, or inside the first when that alone is longer.
    static func clean(_ text: String) -> PageWords {
        var scalars: [Unicode.Scalar] = []
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\n", "\u{2028}", "\u{2029}", "\u{85}", "\u{c}": scalars.append("\n")
            case "\r": continue
            default:
                scalars.append(scalar.properties.generalCategory == .control ? " " : scalar)
            }
            // Far more than is kept: enough to know that it was cut.
            if scalars.count > LibraryStore.pageTextMax * 2 { break }
        }
        let space = { (scalar: Unicode.Scalar) in scalar.properties.isWhitespace }
        let from = scalars.firstIndex { !space($0) } ?? scalars.endIndex
        let to = scalars.lastIndex { !space($0) }.map { $0 + 1 } ?? from
        var kept = scalars[from..<to]
        let truncated = kept.count > LibraryStore.pageTextMax
        if truncated {
            let end = kept.startIndex + LibraryStore.pageTextMax
            let line = kept[kept.startIndex...end].lastIndex(of: "\n") ?? kept.startIndex
            kept = kept[..<(line > kept.startIndex ? line : end)]
        }
        return PageWords(
            text: String(String.UnicodeScalarView(kept)), truncated: truncated)
    }

    /// The first page, `longEdge` pixels long, for the thumbnails.
    static func firstPage(of url: URL, longEdge: Int) throws -> CGImage {
        guard let document = PDFDocument(url: url), !document.isLocked,
            let page = document.page(at: 0), let size = page.pageRef.map(size(of:))
        else { throw IngestError.unreadable("not a valid PDF") }
        let scale = Double(longEdge) / max(size.width, size.height)
        return try withExtendedLifetime(document) {
            try draw(
                page, size, scale: scale,
                part: CGRect(
                    x: 0, y: 0, width: max(1, (size.width * scale).rounded()),
                    height: max(1, (size.height * scale).rounded())))
        }
    }

    /// `part` of the page on white, in pixels from its top left, with the whole page `scale` pixels
    /// to the point. With what was filled into its forms and marked on it, as Preview shows it.
    static func draw(_ page: PDFPage, _ size: CGSize, scale: Double, part: CGRect) throws -> CGImage
    {
        let (width, height) = (Int(part.width), Int(part.height))
        guard
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: Rendering.srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw IngestError.encodeFailed("cannot allocate \(width)x\(height) bitmap") }
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.interpolationQuality = .high
        // From the part's own corner, with the page's up being up.
        context.translateBy(x: -part.minX, y: part.maxY - size.height * scale)
        context.scaleBy(x: scale, y: scale)
        page.draw(with: .cropBox, to: context)
        guard let image = context.makeImage() else {
            throw IngestError.encodeFailed("PDF render failed")
        }
        return image
    }
}
