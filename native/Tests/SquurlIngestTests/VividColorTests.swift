import CoreGraphics
import Foundation
import SquurlStore
import Testing

@testable import SquurlIngest

/// The palette's place for the one vivid color a picture was saved for, however little of it, and
/// what is no such color.
@Suite struct VividColorTests {
    /// A picture drawn on a ground of one color, or of gray from light to dark.
    static func picture(
        _ width: Int = 1200, _ height: Int = 900, on ground: Int? = nil,
        _ draw: (CGContext) -> Void
    ) -> CGImage {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: Rendering.srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        if let ground {
            context.setFillColor(color(ground))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        } else {
            let gray = CGGradient(
                colorsSpace: Rendering.srgb, colors: [color(0xD8D8D8), color(0x3A3A3A)] as CFArray,
                locations: nil)!
            context.drawLinearGradient(
                gray, start: .zero, end: CGPoint(x: width, y: height), options: [])
        }
        draw(context)
        return context.makeImage()!
    }

    static func color(_ rgb: Int) -> CGColor {
        CGColor(
            srgbRed: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255,
            blue: Double(rgb & 255) / 255, alpha: 1)
    }

    static func fill(_ context: CGContext, _ rgb: Int, _ rect: CGRect) {
        context.setFillColor(color(rgb))
        context.fill(rect)
    }

    /// The palette with nothing added, and as it is.
    static func palettes(_ image: CGImage) throws -> (before: [PaletteColor], after: [PaletteColor])
    {
        // As ingest has it: from the smallest preview.
        let thumb = try Rendering.scaled(image, longEdge: 256)
        let sample = AppearanceExtractor.samplePixels(thumb, edge: AppearanceExtractor.sampleEdge)
        return (
            AppearanceExtractor.extract(pixels: sample.pixels).palette,
            AppearanceExtractor.extract(from: thumb).palette
        )
    }

    /// How far apart two colors are, by their largest channel.
    static func apart(_ entry: PaletteColor?, _ rgb: Int) -> Int {
        guard let own = entry.flatMap({ Int($0.hex.dropFirst(), radix: 16) }) else { return 255 }
        return [16, 8, 0].map { abs((own >> $0 & 255) - (rgb >> $0 & 255)) }.max() ?? 255
    }

    @Test func aSmallVividThingHasAPlaceAtItsTrueShare() throws {
        let image = Self.picture(on: 0x15_16_18) {
            Self.fill($0, 0xE0_5A_1E, CGRect(x: 60, y: 300, width: 24, height: 160))
        }
        let (before, after) = try Self.palettes(image)
        #expect(!before.contains { Self.apart($0, 0xE0_5A_1E) < 40 }, "too little of it to be kept")
        let orange = try #require(after.last)
        #expect(Self.apart(orange, 0xE0_5A_1E) <= 8)
        #expect(abs(orange.weight - 24.0 * 160 / (1200 * 900)) < 0.002)
        #expect(Array(after.dropLast().map(\.hex)) == before.map(\.hex), "the rest is as it was")
        #expect(abs(after.reduce(0) { $0 + $1.weight } - 1) < 1e-9)
    }

    @Test func aThinLineIsNoSpeck() throws {
        let image = Self.picture(1500, 1000, on: 0x10_11_14) { context in
            context.setStrokeColor(Self.color(0x00_E0_8A))
            context.setLineWidth(4)
            context.move(to: CGPoint(x: 0, y: 500))
            for x in stride(from: 0.0, to: 1500, by: 5) {
                context.addLine(to: CGPoint(x: x, y: 500 + 200 * sin(x / 120)))
            }
            context.strokePath()
        }
        let green = try #require(try Self.palettes(image).after.last)
        let name = NamedColor(Int(green.hex.dropFirst(), radix: 16)!).name
        #expect(name == NamedColor(0x00_E0_8A).name)
    }

    @Test func specksNoiseAndFringesAreNoColor() throws {
        var random = SystemRandomNumberGenerator()
        let specks = Self.picture(200, 150) { context in
            for _ in 0..<60 {
                Self.fill(
                    context, 0xFF_20_20,
                    CGRect(
                        x: Int.random(in: 0..<200, using: &random),
                        y: Int.random(in: 0..<150, using: &random), width: 1, height: 1))
            }
        }
        let noise = Self.picture(220, 160) { context in
            for x in 0..<220 {
                for y in 0..<160 {
                    let rgb = [16, 8, 0].reduce(0) {
                        $0 | Int.random(in: 20...60, using: &random) << $1
                    }
                    Self.fill(context, rgb, CGRect(x: x, y: y, width: 1, height: 1))
                }
            }
        }
        let dot = Self.picture {
            Self.fill($0, 0xFF_20_20, CGRect(x: 700, y: 500, width: 12, height: 12))
        }
        for (name, image) in [("specks", specks), ("noise", noise), ("a dot", dot)] {
            let (before, after) = try Self.palettes(image)
            #expect(after == before, "\(name)")
        }
    }

    @Test(arguments: [
        [0xF0C9B0, 0xE0AB8C, 0xB98468], [0xD9A47C, 0xC68863, 0x94603F],
        [0xA06A43, 0x7D4B2C, 0x4D2C18],
    ])
    func skinInAGrayPortraitIsNoColor(_ skin: [Int]) throws {
        let portrait = Self.picture(800, 1000) { context in
            let face = CGGradient(
                colorsSpace: Rendering.srgb, colors: skin.map(Self.color) as CFArray,
                locations: nil)!
            context.addEllipse(in: CGRect(x: 260, y: 380, width: 280, height: 380))
            context.clip()
            context.drawRadialGradient(
                face, startCenter: CGPoint(x: 360, y: 600), startRadius: 20,
                endCenter: CGPoint(x: 400, y: 570), endRadius: 220,
                options: .drawsAfterEndLocation)
        }
        let (before, after) = try Self.palettes(portrait)
        #expect(after == before)
    }

    @Test func aPictureThatHasItAlreadyIsAsItWas() throws {
        let red = Self.picture(on: 0xF4_F1_EA) {
            Self.fill($0, 0xD4_20_2A, CGRect(x: 200, y: 200, width: 500, height: 400))
            // Another, small and no more vivid.
            Self.fill($0, 0x2A_5F_C8, CGRect(x: 900, y: 700, width: 60, height: 60))
        }
        let (before, after) = try Self.palettes(red)
        #expect(after == before)
    }

    @Test func aBlendOfItGivesUpItsPlaceAndAFullPaletteItsLeastColored() {
        func palette(_ entries: [(Int, Double)]) -> [PaletteColor] {
            entries.map {
                let lab = AppearanceExtractor.lab(
                    r: $0.0 >> 16 & 255, g: $0.0 >> 8 & 255, b: $0.0 & 255)
                return PaletteColor(
                    hex: String(format: "#%06X", $0.0), l: lab.l, a: lab.a, b: lab.b, weight: $0.1)
            }
        }
        let blue = VividSpot(color: 0x2C_54_D3, share: 0.011, vivid: 260)
        // Blue lines, washed out where they were made small.
        let washed = blue.into(palette([(0xDD_F0_EA, 0.986), (0x6F_98_D8, 0.014)]))
        #expect(washed.map(\.hex) == ["#DDF0EA", "#2C54D3"])
        #expect(washed.map(\.weight) == [0.986, 0.014])

        let full = blue.into(
            palette([
                (0xF1_F3_F1, 0.86), (0x74_BF_A6, 0.05), (0xF6_C7_D7, 0.03), (0xD8_B0_3C, 0.025),
                (0x5F_6F_6A, 0.02), (0xF2_D2_7D, 0.015),
            ]))
        #expect(
            full.map(\.hex) == ["#F1F3F1", "#74BFA6", "#F6C7D7", "#D8B03C", "#F2D27D", "#2C54D3"])
        #expect(abs(full.reduce(0) { $0 + $1.weight } - 1) < 1e-9)

        // A faint one is left out, except where nothing else has any color.
        let faint = VividSpot(color: 0x14_41_31, share: 0.009, vivid: 14)
        let brown = palette([(0x25_26_29, 0.9), (0x5A_40_28, 0.1)])
        #expect(faint.into(brown) == brown)
        let gray = palette([(0x1B_1C_1E, 0.6), (0xC6_C6_C4, 0.4)])
        #expect(faint.into(gray).map(\.hex) == ["#1B1C1E", "#C6C6C4", "#144131"])
        #expect(faint.into([]).isEmpty)
    }

    @Test func smallAndClearPicturesAreRead() throws {
        // Every size a picture can have, down to one pixel.
        for (width, height) in [(1, 1), (1, 400), (24, 24), (4000, 2)] {
            let image = Self.picture(width, height, on: 0xE0_5A_1E) { _ in }
            #expect(
                Self.apart(AppearanceExtractor.extract(from: image).palette.first, 0xE05A1E) <= 2)
        }
        let line = Self.picture(512, 512) { context in
            context.clear(CGRect(x: 0, y: 0, width: 512, height: 512))
            context.setStrokeColor(Self.color(0x2B_6C_E0))
            context.setLineWidth(1)
            context.strokeEllipse(in: CGRect(x: 60, y: 60, width: 390, height: 390))
        }
        #expect(try Self.palettes(line).after.count == 1)
        let clear = Self.picture(64, 64) { $0.clear(CGRect(x: 0, y: 0, width: 64, height: 64)) }
        #expect(AppearanceExtractor.extract(from: clear).palette.isEmpty)
    }
}
