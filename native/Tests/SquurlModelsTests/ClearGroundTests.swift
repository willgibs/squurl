import CoreGraphics
import Foundation
import ImageIO
import Testing

@testable import SquurlModels

/// The tile behind a picture with a clear ground: light where that shows it, else the one that does.
@Suite struct ClearGroundTests {
    static func gray(_ level: CGFloat, _ alpha: CGFloat = 1) -> CGColor {
        CGColor(srgbRed: level, green: level, blue: level, alpha: alpha)
    }

    static func picture(
        _ width: Int = 256, _ height: Int = 256, alpha: CGImageAlphaInfo = .premultipliedLast,
        _ draw: (CGContext) -> Void
    ) throws -> CGImage {
        let context = try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: alpha.rawValue))
        draw(context)
        return try #require(context.makeImage())
    }

    static func ring(_ context: CGContext, _ color: CGColor, line: CGFloat = 26, x: CGFloat = 0) {
        context.setStrokeColor(color)
        context.setLineWidth(line)
        context.strokeEllipse(in: CGRect(x: x + 30, y: 30, width: 196, height: 196))
    }

    /// A photograph's place, filled but for its corners and `hair` px along each edge.
    static func filled(
        _ width: Int, _ height: Int, corners: CGFloat = 0, hair: CGFloat = 0, _ level: CGFloat = 0.5
    ) throws -> CGImage {
        try picture(width, height) {
            let place = CGRect(x: 0, y: 0, width: width, height: height)
                .insetBy(dx: hair, dy: hair)
            $0.setFillColor(gray(level))
            $0.addPath(
                CGPath(
                    roundedRect: place, cornerWidth: corners, cornerHeight: corners, transform: nil)
            )
            $0.fillPath()
        }
    }

    /// The pictures the workbench's stories show, and the tile each stands on there.
    @Test func theDrawnSet() throws {
        let folder = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../apps/workbench/src/shell/media/clear").standardizedFileURL
        let grounds = try JSONDecoder().decode(
            [String: String?].self,
            from: Data(contentsOf: folder.appending(path: "grounds.json")))
        #expect(grounds.count > 10)
        for (name, word) in grounds {
            let ground = try word.map { try #require(ClearGround(rawValue: $0), "\(name)") }
            let source = try #require(
                CGImageSourceCreateWithURL(
                    folder.appending(path: "\(name).png") as CFURL, nil), "\(name)")
            let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil), "\(name)")
            #expect(ClearGround.behind(image) == ground, "\(name)")
            // From a preview as from the file.
            let small = try #require(
                CGImageSourceCreateThumbnailAtIndex(
                    source, 0,
                    [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceThumbnailMaxPixelSize: 256,
                    ] as CFDictionary), "\(name)")
            #expect(ClearGround.behind(small) == ground, "\(name), small")
        }
    }

    @Test(arguments: [
        (1.0, ClearGround.dark), (0.94, .dark), (0.8, .dark), (0.6, .light), (0.3, .light),
        (0, .light),
    ])
    func aLogoOfOneGray(_ level: Double, _ tile: ClearGround) throws {
        #expect(ClearGround.behind(try Self.picture { Self.ring($0, Self.gray(level)) }) == tile)
        // Thin lines, and a small mark on a large ground.
        #expect(
            ClearGround.behind(try Self.picture { Self.ring($0, Self.gray(level), line: 3) })
                == tile)
        #expect(
            ClearGround.behind(
                try Self.picture(1500, 1500) {
                    $0.setFillColor(Self.gray(level))
                    $0.fillEllipse(in: CGRect(x: 700, y: 700, width: 130, height: 130))
                }) == tile)
    }

    @Test(arguments: [(1.0, ClearGround.dark), (0.5, .light), (0, .light)])
    func aLogoThatIsHalfClear(_ level: Double, _ tile: ClearGround) throws {
        #expect(
            ClearGround.behind(try Self.picture { Self.ring($0, Self.gray(level, 0.5)) }) == tile)
    }

    /// By how light a color is, as the eye takes it: yellow is nearly lost on light, blue is not on dark.
    @Test func colors() throws {
        for (r, g, b, tile) in [
            (0.1, 0.3, 0.95, ClearGround.light), (0.9, 0.1, 0.1, .light), (0, 0.6, 0.3, .light),
            (1, 0.42, 0.17, .light), (1, 0.85, 0, .dark), (0, 0.9, 1, .dark),
        ] {
            let color = CGColor(srgbRed: r, green: g, blue: b, alpha: 1)
            #expect(
                ClearGround.behind(try Self.picture { Self.ring($0, color) }) == tile,
                "\(r) \(g) \(b)")
        }
    }

    @Test func aLogoOfTwoInksShowsBoth() throws {
        let blue = CGColor(srgbRed: 0.1, green: 0.3, blue: 0.95, alpha: 1)
        for (ink, tile) in [(Self.gray(0), ClearGround.gray), (blue, .dark)] {
            let mark = try Self.picture(512) {
                Self.ring($0, ink)
                Self.ring($0, Self.gray(1), x: 256)
            }
            #expect(ClearGround.behind(mark) == tile)
        }
    }

    /// A sheet of `level` with round corners and rows of words, `margin` px of nothing round it, and the
    /// shadow macOS cuts out with a window: `shadow` is how dark, how soft and how far down.
    static func window(
        _ level: CGFloat, _ width: CGFloat, _ height: CGFloat, margin: CGFloat = 112,
        shadow: (CGFloat, CGFloat, CGFloat)?
    ) throws -> CGImage {
        try picture(Int(width + 2 * margin), Int(height + 2 * margin)) {
            let place = CGRect(x: margin, y: margin * 1.3, width: width, height: height)
            if let (dark, soft, down) = shadow {
                $0.setShadow(
                    offset: CGSize(width: 0, height: -down), blur: soft, color: gray(0, dark))
            }
            $0.setFillColor(gray(level))
            $0.addPath(
                CGPath(roundedRect: place, cornerWidth: 24, cornerHeight: 24, transform: nil))
            $0.fillPath()
            $0.setShadow(offset: .zero, blur: 0, color: nil)
            $0.setFillColor(gray(level > 0.5 ? 0.3 : 0.8))
            for row in 1..<6 {
                $0.fill(
                    CGRect(
                        x: place.minX + 40, y: place.minY + CGFloat(row) * height / 7,
                        width: width * 0.4, height: 12))
            }
        }
    }

    /// Every picture macOS takes of a window (Shift-Command-4, Space) has its shadow round it, which
    /// draws a white window on light. Without one a white sheet is lost there.
    @Test(arguments: [(1.0, ClearGround.dark), (0.94, .dark), (0.12, .light), (0.17, .light)])
    func aWindowStandsOnItsShadow(_ level: Double, _ without: ClearGround) throws {
        let places = [("large", 1800.0, 1200.0), ("small", 840, 600), ("sheet", 840, 480)]
        for (name, width, height) in places {
            for shadow: (CGFloat, CGFloat, CGFloat) in [
                (0.5, 90, 36), (0.32, 50, 20), (0.25, 60, 24),
            ] {
                #expect(
                    ClearGround.behind(try Self.window(level, width, height, shadow: shadow))
                        == .light, "\(name), \(shadow)")
            }
            #expect(
                ClearGround.behind(try Self.window(level, width, height, shadow: nil))
                    == without, "\(name)")
        }
        let menu = try Self.window(level, 440, 560, margin: 80, shadow: (0.36, 50, 18))
        #expect(ClearGround.behind(menu) == .light)
    }

    /// A soft shadow under a white word does not make it one that is read on light.
    @Test(arguments: [(0.35, 24.0, 6.0), (0.5, 40, 0), (0.5, 16, 8)])
    func aWhiteLogoWithAShadow(_ dark: Double, _ soft: Double, _ down: Double) throws {
        let mark = try Self.picture(512) {
            $0.setShadow(
                offset: CGSize(width: 0, height: -down), blur: soft, color: Self.gray(0, dark))
            Self.ring($0, Self.gray(1))
            Self.ring($0, Self.gray(1), x: 256)
        }
        #expect(ClearGround.behind(mark) == .dark)
    }

    /// Something cut out of a photograph has light and shade of its own.
    @Test func aBroadShape() throws {
        func round(_ from: CGFloat, _ to: CGFloat) throws -> CGImage {
            try Self.picture(420, 620) {
                $0.addEllipse(in: CGRect(x: 70, y: 60, width: 280, height: 500))
                $0.clip()
                let shade = CGGradient(
                    colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
                    colors: [Self.gray(from), Self.gray(1), Self.gray(to)] as CFArray,
                    locations: [0, 0.35, 1])!
                $0.drawLinearGradient(
                    shade, start: CGPoint(x: 70, y: 0), end: CGPoint(x: 350, y: 0), options: [])
            }
        }
        #expect(ClearGround.behind(try round(0.88, 0.7)) == .light)
        #expect(ClearGround.behind(try round(1, 1)) == .dark)
    }

    /// A photograph is one with round corners too, and with a hair of nothing along its edges.
    @Test func whatCoversItsPlaceHasNoTile() throws {
        let fill: (CGContext) -> Void = {
            $0.setFillColor(Self.gray(1))
            $0.fill(CGRect(x: 0, y: 0, width: 600, height: 400))
        }
        #expect(ClearGround.behind(try Self.picture(600, 400, alpha: .noneSkipLast, fill)) == nil)
        #expect(ClearGround.behind(try Self.filled(600, 400)) == nil)
        for corners in [4.0, 12, 40, 90] {
            #expect(
                ClearGround.behind(try Self.filled(600, 400, corners: corners)) == nil,
                "\(corners)")
        }
        #expect(ClearGround.behind(try Self.filled(512, 512, corners: 116)) == nil, "an app’s icon")
        for hair in [0.5, 1, 6] {
            #expect(
                ClearGround.behind(try Self.filled(600, 400, corners: 12, hair: hair)) == nil,
                "\(hair)")
        }
        #expect(ClearGround.behind(try Self.filled(480, 480, corners: 240)) == .light, "a circle")
        #expect(ClearGround.behind(try Self.filled(600, 400, hair: 40, 1)) == .dark)
    }

    @Test func oddSizes() throws {
        #expect(ClearGround.behind(try Self.picture { _ in }) == .light, "nothing at all")
        #expect(ClearGround.behind(try Self.picture(1, 1) { _ in }) == nil)
        let banner = try Self.picture(4000, 60) {
            $0.setFillColor(Self.gray(1))
            for x in stride(from: 40, to: 3900, by: 120) {
                $0.fill(CGRect(x: x, y: 15, width: 60, height: 30))
            }
        }
        #expect(ClearGround.behind(banner) == .dark)
    }

    @Test func theColorIsWhatTheNumberSays() throws {
        for tile in ClearGround.allCases {
            let parts = try #require(tile.color.components).prefix(3)
            let number = parts.reduce(UInt32(0)) { $0 << 8 | UInt32(($1 * 255).rounded()) }
            #expect(number == tile.rgb)
        }
    }
}
