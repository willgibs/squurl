import CoreGraphics
import Foundation

/// What Squurl and the helper that draws SVGs (`SVGReader`, SquurlPDF) say to each other, over the
/// same kind of line as `PDFWire`: a question of eight numbers and the file itself, and an answer of
/// a status, a length and that many bytes. The answers are a stranger's word here as well.
package enum SVGWire {
    /// Raise the number with every change to what is said here (`PDFWire.greeting`).
    package static let greeting = Data("squurl svg 1".utf8)
    /// The first word `squurl` is started with to be this helper, never typed by a person.
    package static let word = "draw-svg"
    /// How it ends when a file kept it, or WebKit's processes, busy for longer than it may...
    package static let tooSlow: Int32 = 13
    /// ...and when they had little of a processor in that time, which says nothing of the file.
    package static let starved: Int32 = 14

    /// The largest file that is drawn. Text of that length takes WebKit half a gigabyte.
    package static let fileMax = 20_000_000
    /// The longest side an SVG can say it has: one that says more is that shape, smaller.
    package static let sideMax = 100_000
}

package enum SVGAsk: Hashable, Sendable {
    /// Its own size, and the whole of it so many pixels long, as bare pixels for the thumbnails.
    case look(longEdge: Int)
    /// What is on screen of it, as a PNG for the web view.
    case page(PageAsk.Shape)
    /// Which processes WebKit runs for it, so that a test can see them end.
    case family

    /// `file`: how many bytes of it follow. `limit`: how long the helper may take.
    package func bytes(file: Int, limit: Duration) -> Data {
        var numbers: [Int]
        switch self {
        case .look(let longEdge): numbers = [1, longEdge]
        case .page(.whole(let width)): numbers = [2, width]
        case .page(.part(let scale, let x, let y, let width, let height)):
            numbers = [3, scale, x, y, width, height]
        case .family: numbers = [4]
        }
        numbers += Array(repeating: 0, count: 6 - numbers.count)
        var data = Data()
        for number in numbers + [Int(limit / .milliseconds(1)), file] { data.add(number) }
        return data
    }

    package static func read(_ data: Data) -> (ask: SVGAsk, file: Int, limit: Duration)? {
        var left = WireBytes(data)
        guard data.count == PDFWire.questionBytes,
            let n = try? (0..<8).map({ _ in try left.number() }),
            (0...SVGWire.fileMax).contains(n[7])
        else { return nil }
        let ask: SVGAsk
        switch n[0] {
        case 1: ask = .look(longEdge: n[1])
        case 2: ask = .page(.whole(width: n[1]))
        case 3: ask = .page(.part(scale: n[1], x: n[2], y: n[3], width: n[4], height: n[5]))
        case 4: ask = .family
        default: return nil
        }
        return (ask, n[7], .milliseconds(n[6]))
    }
}

/// An SVG as its helper saw it.
struct SVGLook: Sendable {
    /// Its own size, in whole pixels.
    var width: Int
    var height: Int
    var image: CGImage
}

struct SVGQuestion<Answer: Sendable>: Sendable {
    let ask: SVGAsk
    let most: Int
    /// The answer in these bytes. Throws when they are none to this question.
    let read: @Sendable (Data) throws -> Answer
}

extension SVGQuestion where Answer == SVGLook {
    static func look(longEdge: Int) -> SVGQuestion {
        SVGQuestion(ask: .look(longEdge: longEdge), most: 16 + longEdge * longEdge * 4) { data in
            var left = WireBytes(data)
            let own = (try left.number(), try left.number())
            let (width, height) = (try left.number(), try left.number())
            guard (1...SVGWire.sideMax).contains(own.0), (1...SVGWire.sideMax).contains(own.1),
                width >= 1, height >= 1, max(width, height) == longEdge
            else { throw PDFNonsense() }
            let pixels = Data(try left.take(width * height * 4))
            guard left.isEmpty, let provider = CGDataProvider(data: pixels as CFData),
                let image = CGImage(
                    width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                    bytesPerRow: width * 4, space: Rendering.srgb,
                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                    provider: provider, decode: nil, shouldInterpolate: true,
                    intent: .defaultIntent)
            else { throw PDFNonsense() }
            return SVGLook(width: own.0, height: own.1, image: image)
        }
    }
}

extension SVGQuestion where Answer == Data {
    /// A PNG, which the app hands to the web view undecoded, as it does a PDF's page
    /// (`PDFQuestion.page`): whole, and of a size that was asked for.
    static func page(_ shape: PageAsk.Shape) -> SVGQuestion {
        let pixels: Int
        switch shape {
        case .whole(let width): pixels = min(width * PageAsk.sideMax, PageAsk.pixelsMax)
        case .part(_, _, _, let width, let height): pixels = width * height
        }
        return SVGQuestion(ask: .page(shape), most: 65_536 + pixels * 5) { data in
            guard let size = SVGWire.sizeOfPNG(data) else { throw PDFNonsense() }
            let fits =
                switch shape {
                case .whole(let width):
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

extension SVGQuestion where Answer == [pid_t] {
    static let family = SVGQuestion(ask: .family, most: 8) { data in
        var left = WireBytes(data)
        return [pid_t(try left.number()), pid_t(try left.number())]
    }
}

extension SVGWire {
    /// The size a PNG says it has, when it begins and ends as one.
    static func sizeOfPNG(_ data: Data) -> (width: Int, height: Int)? {
        let begins: [UInt8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]
        let ends: [UInt8] = [0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]
        var left = WireBytes(data)
        guard (try? left.take(12))?.elementsEqual(begins) == true,
            (try? left.take(4))?.elementsEqual(Data("IHDR".utf8)) == true,
            data.suffix(12).elementsEqual(ends),
            let w = try? left.take(4), let h = try? left.take(4)
        else { return nil }
        let (width, height) = (w.reduce(0) { $0 << 8 | Int($1) }, h.reduce(0) { $0 << 8 | Int($1) })
        return width > 0 && height > 0 ? (width, height) : nil
    }
}
