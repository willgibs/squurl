import CoreGraphics
import Darwin
import Foundation
import SquurlStore

/// What Squurl and the helper that reads PDFs (`PDFReader`, SquurlPDF) say to each other over a
/// socket of their own: a question of eight numbers, and an answer of a status, a length and that
/// many bytes.
///
/// The answers are a stranger's word. The PDF may have taken the helper over, so nothing in one is
/// believed: `PDFQuestion` says how long an answer can be and checks every number in it against
/// what was asked, and nobody makes room for more than has arrived.
package enum PDFWire {
    /// Said by the helper as it starts, with whether it stands behind its wall as the status. An
    /// app that runs on after its bundle was replaced meets another helper than its own: raise the
    /// number with every change to what is said here.
    package static let greeting = Data("squurl pdf 1".utf8)

    /// The first word `squurl` is started with to be the helper, never typed by a person.
    package static let word = "read-pdf"
    #if DEBUG
        /// The same helper with nobody looking at its memory while it is at work: only tests ask for
        /// it, to see that what was missed is found before it answers.
        package static let unwatchedWord = "read-pdf-unwatched"
    #endif
    /// The second: what it is there for.
    package enum Role: String {
        /// Pages a person waits for.
        case awaited
        /// Work in the background.
        case calm
        /// Is given no PDF, and greets only when it could read a small one of its own.
        case trial
    }
    /// The descriptors it finds: what it is asked and answers on, and the PDF.
    package static let line: Int32 = 0
    package static let file: Int32 = 3
    /// How it ends when a PDF takes more memory than it may, and when one brings it down.
    package static let outOfMemory: Int32 = 9
    package static let broughtDown: Int32 = 11
    /// How it ends when it cannot get at the bytes of its file, which says nothing of them.
    package static let noFile: Int32 = 12
    /// What macOS sends a program that falls over.
    package static let ownSignals = [
        SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGABRT, SIGFPE, SIGSYS,
    ]

    package enum Status {
        package static let answered: Int32 = 0
        /// There is no such page, or macOS cannot read the PDF.
        package static let unreadable: Int32 = 1
    }

    /// Bytes of a question, and of what comes before an answer's own.
    package static let questionBytes = 32
    static let headBytes = 8
}

/// What the helper is asked.
package enum PDFAsk: Hashable, Sendable {
    /// Whether the PDF opens, how many pages it has and how large each is.
    case facts
    /// The words of these pages, `IngestPipeline.pagesAtOnce` at most.
    case words(ClosedRange<Int>)
    /// A page, whole or in part, as a JPEG for the web view.
    case page(Int, PageAsk.Shape)
    /// The first page, this many pixels long, as bare pixels for the thumbnails.
    case first(longEdge: Int)

    package var bytes: Data {
        let numbers: [Int]
        switch self {
        case .facts: numbers = [1]
        case .words(let pages): numbers = [2, pages.lowerBound, pages.upperBound]
        case .page(let page, .whole(let width)): numbers = [3, page, width]
        case .page(let page, .part(let scale, let x, let y, let width, let height)):
            numbers = [4, page, scale, x, y, width, height]
        case .first(let longEdge): numbers = [5, longEdge]
        }
        var data = Data()
        for at in 0..<8 { data.add(at < numbers.count ? numbers[at] : 0) }
        return data
    }

    package init?(_ data: Data) {
        var left = WireBytes(data)
        guard data.count == PDFWire.questionBytes,
            let n = try? (0..<8).map({ _ in try left.number() })
        else { return nil }
        switch n[0] {
        case 1: self = .facts
        case 2 where n[1] >= 1 && n[1] <= n[2]: self = .words(n[1]...n[2])
        case 3: self = .page(n[1], .whole(width: n[2]))
        case 4:
            self = .page(n[1], .part(scale: n[2], x: n[3], y: n[4], width: n[5], height: n[6]))
        case 5: self = .first(longEdge: n[1])
        default: return nil
        }
    }
}

/// A question, with what an answer to it may be.
struct PDFQuestion<Answer: Sendable>: Sendable {
    let ask: PDFAsk
    /// The longest answer there is. One that is longer is cut off, and the helper ended.
    let most: Int
    /// The answer in these bytes. Throws when they are none to this question.
    let read: @Sendable (Data) throws -> Answer
}

/// An answer that is none to what was asked.
struct PDFNonsense: Error {}

extension PDFQuestion where Answer == PDFFacts {
    static let facts = PDFQuestion(ask: .facts, most: 8 + LibraryStore.pdfPagesMax * 20) { data in
        var left = WireBytes(data)
        let (state, count) = (try left.number(), try left.number())
        switch state {
        case 1 where left.isEmpty: return .locked
        case 2 where left.isEmpty: return .unreadable
        case 0 where (1...LibraryStore.pdfPagesMax).contains(count): break
        default: throw PDFNonsense()
        }
        var sizes: [PageSizeRun] = []
        while !left.isEmpty {
            let run = PageSizeRun(
                page: try left.number(), width: try left.fraction(), height: try left.fraction())
            // From page 1 on, each later than the one before.
            guard run.page == 1 || !sizes.isEmpty, run.page > sizes.last?.page ?? 0,
                run.page <= count,
                [run.width, run.height].allSatisfy({ (1...1_000_000).contains($0) })
            else { throw PDFNonsense() }
            sizes.append(run)
        }
        guard !sizes.isEmpty else { throw PDFNonsense() }
        return .ready(count: count, sizes: sizes)
    }
}

extension PDFFacts {
    package var bytes: Data {
        var data = Data()
        switch self {
        case .locked: data.add(1, 0)
        case .unreadable: data.add(2, 0)
        case .ready(let count, let sizes):
            data.add(0, count)
            for run in sizes {
                data.add(run.page)
                data.add(run.width)
                data.add(run.height)
            }
        }
        return data
    }
}

extension PDFQuestion where Answer == [PageWords] {
    static func words(_ pages: ClosedRange<Int>) -> PDFQuestion {
        PDFQuestion(
            ask: .words(pages), most: pages.count * (8 + LibraryStore.pageTextMax * 4)
        ) { data in
            var left = WireBytes(data)
            let words = try pages.map { _ in
                let truncated = try left.number() != 0
                // Cleaned once more: what is kept has no character the index marks words with, and
                // is no longer than a page may be, whoever sent it.
                let kept = PageWords.cleaned(
                    String(decoding: try left.take(try left.number()), as: UTF8.self))
                return PageWords(text: kept.text, truncated: truncated || kept.truncated)
            }
            guard left.isEmpty else { throw PDFNonsense() }
            return words
        }
    }
}

extension PageWords {
    package var bytes: Data {
        let text = Data(text.utf8)
        var data = Data()
        data.add(truncated ? 1 : 0, text.count)
        return data + text
    }
}

extension PDFQuestion where Answer == Data {
    /// A page comes as a JPEG: the app does not decode it, it hands the bytes to the web view under
    /// the type and the rules a saved JPEG has (`MediaSchemeHandler`), whose own process, behind a
    /// wall of macOS's, does. A saved JPEG is a stranger's too, so this opens no door that was
    /// closed. What is looked at here is only that it says it is one, whole, of a size that was
    /// asked for.
    static func page(_ page: Int, _ shape: PageAsk.Shape) -> PDFQuestion {
        let pixels: Int
        switch shape {
        case .whole(let width): pixels = min(width * PageAsk.sideMax, PageAsk.pixelsMax)
        case .part(_, _, _, let width, let height): pixels = width * height
        }
        return PDFQuestion(ask: .page(page, shape), most: 65_536 + pixels * 4) { data in
            // One that stops short would be shown with its lower part missing.
            guard let size = PDFWire.sizeOfJPEG(data), data.suffix(2).elementsEqual([0xFF, 0xD9])
            else { throw PDFNonsense() }
            let fits =
                switch shape {
                case .whole(let width):
                    // How long the page is was read from the same file, and is no better known.
                    size.width <= width && size.height <= PageAsk.sideMax
                        && size.width * size.height <= PageAsk.pixelsMax
                case .part(_, _, _, let width, let height):
                    size.width == width && size.height == height
                }
            guard fits else { throw PDFNonsense() }
            return data
        }
    }
}

extension PDFQuestion where Answer == CGImage {
    /// The first page comes as bare pixels, since the app itself makes the thumbnails and the
    /// colors from it: there is no format to read, only a width, a height and four bytes for each.
    static func firstPage(longEdge: Int) -> PDFQuestion {
        PDFQuestion(ask: .first(longEdge: longEdge), most: 8 + longEdge * longEdge * 4) { data in
            var left = WireBytes(data)
            let (width, height) = (try left.number(), try left.number())
            guard width >= 1, height >= 1, max(width, height) == longEdge else {
                throw PDFNonsense()
            }
            let pixels = Data(try left.take(width * height * 4))
            guard left.isEmpty, let provider = CGDataProvider(data: pixels as CFData),
                let image = CGImage(
                    width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                    bytesPerRow: width * 4, space: Rendering.srgb,
                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                    provider: provider, decode: nil, shouldInterpolate: true,
                    intent: .defaultIntent)
            else { throw PDFNonsense() }
            return image
        }
    }
}

extension PDFWire {
    /// The size a JPEG says it has; nil for what is none. It goes from mark to mark up to the frame
    /// that holds the size, and decodes nothing.
    static func sizeOfJPEG(_ data: Data) -> (width: Int, height: Int)? {
        var left = WireBytes(data)
        guard (try? left.take(2))?.elementsEqual([0xFF, 0xD8]) == true else { return nil }
        while let mark = try? left.take(2), mark.first == 0xFF, let kind = mark.last,
            let long = try? left.short(), long >= 2
        {
            // Tables, notes and what programs add. A decoder reads other marks in ways of its own,
            // and would find another frame than the one found here.
            if [0xC4, 0xDB, 0xDD, 0xFE].contains(kind) || (0xE0...0xEF).contains(kind) {
                guard (try? left.take(long - 2)) != nil else { return nil }
                continue
            }
            // The frames, which are all of C0 to CF but the tables C4 and CC and the reserved C8.
            guard (0xC0...0xCF).contains(kind), ![0xC8, 0xCC].contains(kind) else { return nil }
            guard (try? left.take(1)) != nil, let height = try? left.short(),
                let width = try? left.short(), width > 0, height > 0
            else { return nil }
            return (width, height)
        }
        return nil
    }
}

/// Bytes read from the front. Asking for more than are left throws.
struct WireBytes {
    private var left: Data

    init(_ data: Data) { left = data }

    var isEmpty: Bool { left.isEmpty }

    mutating func take(_ count: Int) throws -> Data {
        guard count >= 0, count <= left.count else { throw PDFNonsense() }
        defer { left = left.dropFirst(count) }
        return left.prefix(count)
    }

    mutating func number() throws -> Int {
        Int(Int32(truncatingIfNeeded: try take(4).reversed().reduce(0) { $0 << 8 | Int($1) }))
    }

    /// Two bytes, the high one first, as a JPEG writes them.
    mutating func short() throws -> Int { try take(2).reduce(0) { $0 << 8 | Int($1) } }

    mutating func fraction() throws -> Double {
        Double(bitPattern: try take(8).reversed().reduce(0) { $0 << 8 | UInt64($1) })
    }
}

extension Data {
    /// Numbers past 32 bits are cut to them: none that is asked for or answered is so large.
    package mutating func add(_ numbers: Int...) {
        for number in numbers {
            Swift.withUnsafeBytes(of: Int32(clamping: number).littleEndian) {
                append(contentsOf: $0)
            }
        }
    }

    package mutating func add(_ fraction: Double) {
        Swift.withUnsafeBytes(of: fraction.bitPattern.littleEndian) { append(contentsOf: $0) }
    }
}
