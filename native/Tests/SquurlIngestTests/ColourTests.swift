import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

/// Thumbnails keep transparency and carry a colour profile, whatever the source.
@Suite struct ColourTests {
    /// A picture drawn in `space`: left half a saturated colour, right half clear (if `alpha`)
    /// or white.
    static func picture(
        _ space: CGColorSpace, width: Int = 120, height: Int = 80, alpha: Bool = false,
        bits: Int = 8
    ) -> CGImage {
        let info: CGImageAlphaInfo =
            space.model == .rgb ? (alpha ? .premultipliedLast : .noneSkipLast) : .none
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: bits, bytesPerRow: 0,
            space: space, bitmapInfo: info.rawValue)!
        if !alpha {
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
        let components: [CGFloat] =
            switch space.model {
            case .cmyk: [0, 1, 1, 0, 1]
            case .monochrome: [0.3, 1]
            default: [1, 0, 0, 1]
            }
        context.setFillColor(CGColor(colorSpace: space, components: components)!)
        context.fill(CGRect(x: 0, y: 0, width: width / 2, height: height))
        return context.makeImage()!
    }

    struct Facts {
        var model: String?
        var profile: String?
        var depth: Int?
        var hasAlpha: Bool
    }

    static func facts(_ url: URL) throws -> Facts {
        let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
        let properties = try #require(
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        return Facts(
            model: properties[kCGImagePropertyColorModel] as? String,
            profile: properties[kCGImagePropertyProfileName] as? String,
            depth: properties[kCGImagePropertyDepth] as? Int,
            hasAlpha: properties[kCGImagePropertyHasAlpha] as? Bool ?? false)
    }

    /// Alpha of the decoded pixel at (x, y).
    static func alpha(of url: URL, x: Int, y: Int) throws -> Int {
        let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let context = CGContext(
            data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
            bytesPerRow: 0, space: Rendering.srgb,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let data = context.data!.assumingMemoryBound(to: UInt8.self)
        return Int(data[y * context.bytesPerRow + x * 4 + 3])
    }

    func thumbnails(_ files: [URL]) async throws -> (Harness, [URL]) {
        let h = try Harness(heic: .patient)
        var ids: [ItemID] = []
        for file in files { ids.append(try await h.worker.add(file: file).itemID) }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        var thumbs: [URL] = []
        for id in ids {
            thumbs.append(try #require(await MediaLocator(store: h.store).locate(id, .thumb256)))
        }
        return (h, thumbs)
    }

    @Test func profilesAreKeptOrConverted() async throws {
        let scratch = try Scratch()
        let p3 = try Fixtures.write(
            Self.picture(Rendering.displayP3), to: scratch.file("p3.png"), type: .png)
        let cmyk = try Fixtures.write(
            Self.picture(CGColorSpace(name: CGColorSpace.genericCMYK)!),
            to: scratch.file("cmyk.jpg"), type: .jpeg)
        let grey = try Fixtures.write(
            Self.picture(CGColorSpace(name: CGColorSpace.linearGray)!),
            to: scratch.file("grey.png"), type: .png)
        let deep = try Fixtures.write(
            Self.picture(Rendering.displayP3, bits: 16),
            to: scratch.file("deep.png"), type: .png)
        let (h, thumbs) = try await thumbnails([p3, cmyk, grey, deep])
        defer { Task { await h.finish() } }
        let facts = try thumbs.map(Self.facts)
        #expect(facts[0].profile == "Display P3", "wide gamut is kept")
        #expect(facts[1].model == "RGB" && facts[1].profile == "sRGB IEC61966-2.1", "CMYK")
        #expect(facts[2].model == "RGB" && facts[2].profile == "sRGB IEC61966-2.1", "grey")
        #expect(facts[3].profile == "Display P3" && facts[3].depth == 8, "16-bit wide")
        for fact in facts { #expect(fact.profile != nil) }
        // CMYK red converts to a red, not to inverted or washed-out colours.
        let (r, g, b) = try Fixtures.pixel(of: thumbs[1], x: 10, y: 10)
        #expect(r > 180 && g < 90 && b < 90, "\(r) \(g) \(b)")
    }

    @Test func transparencyIsKept() async throws {
        let scratch = try Scratch()
        let clear = try Fixtures.write(
            Self.picture(Rendering.srgb, alpha: true), to: scratch.file("clear.png"), type: .png)
        let (h, thumbs) = try await thumbnails([clear])
        defer { Task { await h.finish() } }
        #expect(try Self.facts(thumbs[0]).hasAlpha)
        #expect(try Self.alpha(of: thumbs[0], x: 100, y: 10) == 0, "right half stays clear")
        #expect(try Self.alpha(of: thumbs[0], x: 10, y: 10) == 255)
    }

    @Test func theFallbackKeepsTransparencyAsPNG() throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let layout = DerivedLayout(package: h.store.package)
        let id = ItemID.generate()
        let clear = Self.picture(Rendering.displayP3, alpha: true)
        #expect(
            try DerivedEncoder.write(
                clear, layout: layout, id: id, variant: .thumb256, quality: 0.7,
                heic: nil) == "png")
        let png = try #require(layout.existing(id, .thumb256))
        #expect(png.pathExtension == "png")
        #expect(try Self.alpha(of: png, x: 100, y: 10) == 0)
        #expect(try Self.facts(png).profile == "Display P3")
        let opaque = Self.picture(Rendering.srgb)
        #expect(
            try DerivedEncoder.write(
                opaque, layout: layout, id: id, variant: .thumb768, quality: 0.7,
                heic: nil) == "jpg")
    }
}
