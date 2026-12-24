import CoreGraphics
import CoreText
import Foundation
import Testing

@testable import SquurlIntelligence

private func squashed(_ text: String) -> String {
    text.lowercased().unicodeScalars.filter { !$0.properties.isWhitespace }.map(String.init)
        .joined()
}

@Suite struct TextRecognitionTests {
    @Test func readsLatinLinesInOrder() async throws {
        let image = Fixtures.text([
            ("Squurl collects posters", "Helvetica"),
            ("Design inspiration daily", "Helvetica"),
        ])
        let result = try await VisionTextRecognizer().recognize(image)
        #expect(result.method == VisionTextRecognizer.method)
        let text = squashed(result.text)
        let first = try #require(text.range(of: "squurlcollectsposters"))
        let second = try #require(text.range(of: "designinspirationdaily"))
        #expect(first.lowerBound < second.lowerBound)
        #expect(result.languages.first == "en")
        #expect(!result.truncated)
    }

    @Test func readsJapanese() async throws {
        let image = Fixtures.text([("こんにちは世界", "Hiragino Sans")])
        let result = try await VisionTextRecognizer().recognize(image)
        #expect(squashed(result.text).contains("こんにちは世界"))
        #expect(result.languages.contains("ja"))
    }

    @Test func readsCyrillic() async throws {
        let image = Fixtures.text([("Съешь ещё этих мягких булок", "Helvetica")])
        let result = try await VisionTextRecognizer().recognize(image)
        #expect(squashed(result.text).contains("мягких"))
        #expect(result.languages.contains("ru"))
    }

    /// A wordmark cut out of its ground, in black as in white: Vision takes what is clear for black.
    @Test(arguments: [0.05, 1.0]) func readsAWordOnNothing(_ level: Double) async throws {
        let context = try #require(
            CGContext(
                data: nil, width: 900, height: 300, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let ink = CGColor(srgbRed: level, green: level, blue: level, alpha: 1)
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 110, nil)
        let word = CFAttributedStringCreate(
            nil, "Harbor Coffee" as CFString,
            [kCTFontAttributeName: font, kCTForegroundColorAttributeName: ink] as CFDictionary)
        context.textPosition = CGPoint(x: 70, y: 110)
        CTLineDraw(CTLineCreateWithAttributedString(try #require(word)), context)
        let image = try #require(context.makeImage())
        let result = try await VisionTextRecognizer().recognize(image)
        #expect(squashed(result.text) == "harborcoffee")
    }

    @Test func blankImageHasNoText() async throws {
        let result = try await VisionTextRecognizer().recognize(
            Fixtures.gradient((0.9, 0.9, 0.9), (0.8, 0.8, 0.85)))
        #expect(result.lines.isEmpty)
        #expect(result.languages.isEmpty)
    }

    @Test func readingOrderGroupsRowsAndHonoursDirection() {
        func line(_ text: String, _ x: Double, _ y: Double, rtl: Bool = false) -> ImageText.Line {
            .init(
                text: text, confidence: 1, box: .init(x: x, y: y, width: 0.2, height: 0.05),
                rightToLeft: rtl)
        }
        let shuffled = [
            line("row2-right", 0.6, 0.31),
            line("row1-left", 0.1, 0.10),
            line("rtl-first", 0.6, 0.52, rtl: true),
            line("row2-left", 0.1, 0.30),
            line("row1-right", 0.6, 0.11),
            line("rtl-second", 0.1, 0.50, rtl: true),
        ]
        #expect(
            ReadingOrder.sorted(shuffled).map(\.text) == [
                "row1-left", "row1-right", "row2-left", "row2-right", "rtl-first", "rtl-second",
            ])
        #expect(ReadingOrder.sorted(shuffled.reversed()) == ReadingOrder.sorted(shuffled))
    }

    @Test func limitsTruncate() {
        let lines = (0..<10).map {
            ImageText.Line(
                text: "line \($0)", confidence: 1, box: .init(x: 0, y: 0, width: 0, height: 0))
        }
        let (byCount, cut) = VisionTextRecognizer.limit(lines, maxLines: 3, maxCharacters: 1_000)
        #expect(byCount.count == 3 && cut)
        let (byLength, cut2) = VisionTextRecognizer.limit(lines, maxLines: 100, maxCharacters: 13)
        #expect(byLength.count == 2 && cut2)
        let (all, cut3) = VisionTextRecognizer.limit(lines, maxLines: 100, maxCharacters: 1_000)
        #expect(all.count == 10 && !cut3)
    }

    @Test func hygieneDropsControlAndBidiCharacters() {
        #expect(TextHygiene.clean("  a\u{0}b\u{202E}c\u{7}\td  ") == "abc d")
        #expect(TextHygiene.clean("👩\u{200D}💻 ok") == "👩\u{200D}💻 ok")
    }
}
