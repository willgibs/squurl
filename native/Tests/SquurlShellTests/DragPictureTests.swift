import AppKit
import Foundation
import Testing

@testable import SquurlShell

@MainActor @Suite struct DragPictureTests {
    /// A plain picture of a size, made here: no image is committed for this test.
    func picture(_ w: CGFloat, _ h: CGFloat, _ hex: UInt32) -> NSImage {
        let image = NSImage(size: CGSize(width: w, height: h))
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: Int(w), pixelsHigh: Int(h), bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        DragPicture.color(hex).setFill()
        CGRect(x: 0, y: 0, width: w, height: h).fill()
        DragPicture.color(0xFFFFFF).withAlphaComponent(0.35).setFill()
        CGRect(x: w * 0.15, y: h * 0.15, width: w * 0.4, height: h * 0.3).fill()
        NSGraphicsContext.restoreGraphicsState()
        image.addRepresentation(rep)
        return image
    }

    var pieces: [DragPicture.Piece] {
        [
            DragPicture.Piece(thumbnail: picture(600, 800, 0x8A6F5A)),
            DragPicture.Piece(thumbnail: picture(800, 600, 0x3E5C76)),
            DragPicture.Piece(thumbnail: picture(640, 960, 0xC9A227)),
        ]
    }

    @Test func theTopPictureIs150WideInItsOwnRatio() {
        #expect(DragPicture.size(of: pieces[2]) == CGSize(width: 150, height: 225))
        #expect(DragPicture.size(of: pieces[1]) == CGSize(width: 150, height: 113))
        let icon = DragPicture.Piece(icon: NSWorkspace.shared.icon(for: .plainText))
        #expect(DragPicture.size(of: icon) == CGSize(width: 150, height: 150))
    }

    @Test func thePointHeldStaysUnderThePointer() {
        let one = DragPicture.draw(
            [pieces[2]], count: 1, grab: CGPoint(x: 0.25, y: 0.5), dark: false)
        // The top picture's left edge is 0.25 of 150 px left of the pointer, its top half of 225
        // above it; the picture's box leaves 22 px for the shadow at the side and 10 above.
        #expect(one.origin == CGPoint(x: -37.5 - 22, y: -112.5 - 10).rounded)
        #expect(one.image.size == CGSize(width: 195, height: 225 + 45))
    }

    @Test func drawsOneTwoThreeAndTwelveSavesLightAndDark() throws {
        let out = ProcessInfo.processInfo.environment["SQUURL_DRAG_PICTURES"].map {
            URL(filePath: $0, directoryHint: .isDirectory)
        }
        if let out {
            try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        }
        var widths: [Int: CGFloat] = [:]
        for (count, zoom) in [(1, 1), (2, 1), (3, 1), (12, 1), (3, 1.25), (12, 1.5)]
            as [(Int, CGFloat)]
        {
            for dark in [false, true] {
                let shown = Array(pieces.suffix(min(count, 3)))
                let drawn = DragPicture.draw(
                    shown, count: count, grab: CGPoint(x: 0.45, y: 0.4), dark: dark, zoom: zoom)
                let rep = try #require(drawn.image.representations.first as? NSBitmapImageRep)
                #expect(rep.pixelsWide == Int(drawn.image.size.width * 2))
                if zoom == 1 { widths[count] = drawn.image.size.width }
                if let out {
                    let name = "drag-\(count)-\(dark ? "dark" : "light")-\(Int(zoom * 100)).png"
                    try rep.representation(using: .png, properties: [:])?.write(
                        to: out.appending(path: name))
                }
            }
        }
        // The badge shows from two saves on and widens the picture's box.
        #expect(widths[2]! > widths[1]!)
    }

    /// A white logo on nothing: on its tile, as on its card.
    @Test func aLogoKeepsItsTile() throws {
        let logo = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../apps/workbench/src/shell/media/clear/logo-white.png")
        let piece = DragPicture.Piece(thumbnail: NSImage(contentsOf: logo.standardizedFileURL))
        let drawn = DragPicture.draw([piece], count: 1, grab: .zero, dark: false)
        let rep = try #require(drawn.image.representations.first as? NSBitmapImageRep)
        // At the top left of the picture, past the shadow's room, where the logo is clear.
        let place = try #require(rep.colorAt(x: 2 * (22 + 12), y: 2 * (10 + 12)))
        #expect(place.alphaComponent == 1)
        #expect(abs(place.redComponent - 0x2C / 255) < 0.03, "\(place)")
    }
}

/// The badge's colors are the tokens' own: tokens.css is the one source.
@Suite struct DragPictureTokenTests {
    @Test func theBadgeColorsMatchTokensCSS() throws {
        let css = try String(
            contentsOf: URL(filePath: #filePath).deletingLastPathComponent()
                .appending(path: "../../../packages/tokens/src/tokens.css"), encoding: .utf8)
        func value(_ name: String, after marker: String) throws -> UInt32 {
            let block = try #require(css.range(of: marker))
            let rest = css[block.upperBound...]
            let line = try #require(rest.range(of: "\(name):"))
            var text = rest[line.upperBound...].prefix(while: { $0 != ";" })
                .trimmingCharacters(in: .whitespaces)
            if text.hasPrefix("var(") {
                let ref = String(text.dropFirst(4).dropLast())
                let def = try #require(css.range(of: "\(ref):"))
                text = css[def.upperBound...].prefix(while: { $0 != ";" })
                    .trimmingCharacters(in: .whitespaces)
            }
            return try #require(UInt32(text.dropFirst(), radix: 16))
        }
        let light = #"[data-scheme="light"] {"#
        let dark = #"[data-scheme="dark"] {"#
        #expect(try value("--sq-button-ink", after: light) == DragPicture.Token.buttonInkLight)
        #expect(
            try value("--sq-button-ink-text", after: light) == DragPicture.Token.buttonInkTextLight)
        #expect(try value("--sq-button-ink", after: dark) == DragPicture.Token.buttonInkDark)
        #expect(
            try value("--sq-button-ink-text", after: dark) == DragPicture.Token.buttonInkTextDark)
    }
}

extension CGPoint {
    fileprivate var rounded: CGPoint { CGPoint(x: x.rounded(.down), y: y.rounded(.down)) }
}
