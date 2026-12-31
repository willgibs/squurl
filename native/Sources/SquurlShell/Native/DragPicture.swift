import AppKit
import SquurlModels

/// The system's drag picture for saves dragged out of the window, drawn as the page's stack
/// (packages/app/src/grid/DragStack.tsx and its rules in shell.css), so nothing the person holds
/// changes at the hand-off. Coordinates are CSS px from the pointer, running down; `zoom` is how many
/// points one of them is (`TextSize`).
@MainActor
enum DragPicture {
    /// DragStack `WIDE`: the top picture's width.
    static let wide: CGFloat = 150
    /// The longer side of a thing that stands free, the size of a picture as tall as it is wide or so.
    static let free: CGFloat = 200
    /// DragStack `TURN`: degrees for the top picture and the two under it.
    static let turn: [CGFloat] = [0, 4, -6]
    /// `--sq-radius-row`.
    static let radius: CGFloat = 8
    /// layout.ts `MAX_CARD_ASPECT`.
    static let maxAspect: CGFloat = 100

    /// The count badge's colors, named after their tokens (tokens.css; a test holds them to it).
    enum Token {
        static let buttonInkLight: UInt32 = 0x161616  // --sq-button-ink, light
        static let buttonInkTextLight: UInt32 = 0xFFFFFF  // --sq-button-ink-text, light
        static let buttonInkDark: UInt32 = 0xF2F2F3  // --sq-button-ink, dark
        static let buttonInkTextDark: UInt32 = 0x0F0F10  // --sq-button-ink-text, dark
    }

    /// One place in the stack: a save's thumbnail, else an icon for what it is.
    struct Piece {
        var thumbnail: NSImage?
        var icon: NSImage?
        /// A thing on a clear ground: held as itself, with no card behind it.
        var standsFree = false
    }

    struct Drawn {
        var image: NSImage
        /// The image's top left, from the pointer.
        var origin: CGPoint
    }

    /// The picture at a width, in its own ratio as its card shows it (`cardHeight`); an icon
    /// takes a square.
    static func size(of piece: Piece, width: CGFloat = wide) -> CGSize {
        guard let size = piece.thumbnail?.size, size.width > 0, size.height > 0 else {
            return CGSize(width: width, height: width)
        }
        if piece.standsFree {
            let k = free / max(size.width, size.height)
            return CGSize(width: size.width * k, height: size.height * k)
        }
        let h = max(1, min(width * maxAspect, (width * size.height / size.width).rounded()))
        return CGSize(width: width, height: h)
    }

    static func color(_ hex: UInt32) -> NSColor {
        NSColor(
            srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }

    /// Draws up to the last three pieces (bottom first, the top last), with the count badge when
    /// more than one save is held. `grab` is where the pointer holds the top picture, as
    /// fractions of its width and height.
    static func draw(
        _ all: [Piece], count: Int, grab: CGPoint, dark: Bool, zoom: CGFloat = 1
    ) -> Drawn {
        let pieces = Array(all.suffix(3))
        let top = size(of: pieces.last ?? Piece())
        let left = -min(max(grab.x, 0), 1) * top.width
        let up = -min(max(grab.y, 0), 1) * top.height
        let lift = CGFloat(2 * (pieces.count - 1))

        // Each place: its rectangle and its turn (CSS `rotate`, about its middle).
        let places = pieces.enumerated().map { i, piece in
            let k = pieces.count - 1 - i
            let s = size(of: piece)
            let rect = CGRect(
                x: left - CGFloat(2 * k), y: up - CGFloat(2 * k), width: s.width, height: s.height)
            return (piece, rect, turn[min(k, turn.count - 1)])
        }
        var badge: (rect: CGRect, text: NSAttributedString)?
        if count > 1 {
            let ink = dark ? Token.buttonInkTextDark : Token.buttonInkTextLight
            let text = NSAttributedString(
                string: count.formatted(.number.locale(Locale(identifier: "en_US"))),
                attributes: [
                    .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold),
                    .foregroundColor: color(ink),
                ])
            let w = max(24, ceil(text.size().width) + 14)
            badge = (
                CGRect(x: left + top.width - 14 - lift, y: up - 8 - lift, width: w, height: 24),
                text
            )
        }

        var bounds = places.reduce(CGRect.null) { $0.union(turned($1.1, by: $1.2)) }
        if let badge { bounds = bounds.union(badge.rect) }
        // Room for the drag shadow (0 12px 28px -6px): 22 px each side, 10 above, 34 below.
        let minX = floor(bounds.minX - 22)
        let minY = floor(bounds.minY - 10)
        bounds = CGRect(
            x: minX, y: minY, width: ceil(bounds.maxX + 22) - minX,
            height: ceil(bounds.maxY + 34) - minY)

        // Drawn now, at twice the size for Retina screens, in a context that runs down as CSS does.
        let scale = 2 * zoom
        let image = NSImage(
            size: CGSize(width: bounds.width * zoom, height: bounds.height * zoom))
        let origin = CGPoint(x: bounds.minX * zoom, y: bounds.minY * zoom)
        guard
            let rep = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: Int(bounds.width * scale),
                pixelsHigh: Int(bounds.height * scale), bitsPerSample: 8, samplesPerPixel: 4,
                hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0,
                bitsPerPixel: 0),
            let base = NSGraphicsContext(bitmapImageRep: rep)
        else { return Drawn(image: image, origin: origin) }
        rep.size = image.size
        let cg = base.cgContext
        cg.scaleBy(x: scale, y: -scale)
        cg.translateBy(x: -bounds.minX, y: -bounds.minY - bounds.height)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: true)
        do {
            for (piece, rect, degrees) in places {
                cg.saveGState()
                cg.translateBy(x: rect.midX, y: rect.midY)
                cg.rotate(by: degrees * .pi / 180)
                let r = CGRect(
                    x: -rect.width / 2, y: -rect.height / 2, width: rect.width, height: rect.height)
                if piece.standsFree, let thumbnail = piece.thumbnail {
                    cg.setShadow(
                        offset: CGSize(width: 0, height: -12 * zoom), blur: 22 * zoom,
                        color: NSColor.black.withAlphaComponent(0.35).cgColor)
                    thumbnail.draw(
                        in: r, from: .zero, operation: .sourceOver, fraction: 1,
                        respectFlipped: true,
                        hints: [.interpolation: NSImageInterpolation.high.rawValue])
                } else if let thumbnail = piece.thumbnail {
                    drawPicture(thumbnail, in: r, zoom: zoom, cg)
                } else {
                    piece.icon?.draw(
                        in: r, from: .zero, operation: .sourceOver, fraction: 1,
                        respectFlipped: true, hints: nil)
                }
                cg.restoreGState()
            }
            if let badge {
                let fill = dark ? Token.buttonInkDark : Token.buttonInkLight
                color(fill).setFill()
                NSBezierPath(roundedRect: badge.rect, xRadius: 12, yRadius: 12).fill()
                let s = badge.text.size()
                badge.text.draw(
                    at: CGPoint(
                        x: badge.rect.midX - s.width / 2, y: badge.rect.midY - s.height / 2))
            }
        }
        NSGraphicsContext.restoreGraphicsState()
        image.addRepresentation(rep)
        return Drawn(image: image, origin: origin)
    }

    /// A thumbnail filling its rounded place (`object-fit: cover`), with the drag shadow
    /// (`--sq-drag-shadow`: a 0.5 px ring and a soft shadow below).
    private static func drawPicture(
        _ image: NSImage, in r: CGRect, zoom: CGFloat, _ cg: CGContext
    ) {
        let path = CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil)
        cg.saveGState()
        // The shadow's offset is in the bitmap's own space, where y runs up.
        cg.setShadow(
            offset: CGSize(width: 0, height: -12 * zoom), blur: 22 * zoom,
            color: NSColor.black.withAlphaComponent(0.45).cgColor)
        cg.addPath(path)
        cg.setFillColor(NSColor.black.cgColor)
        cg.fillPath()
        cg.restoreGState()
        cg.saveGState()
        cg.addPath(path)
        cg.clip()
        let size = image.size
        let scale = max(r.width / size.width, r.height / size.height)
        let crop = CGSize(width: r.width / scale, height: r.height / scale)
        let from = CGRect(
            x: (size.width - crop.width) / 2, y: (size.height - crop.height) / 2,
            width: crop.width, height: crop.height)
        // A logo as on its card: on its tile, with some room around it (packages/app/src/grid/tile.ts).
        let tile = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
            .flatMap(ClearGround.behind)
        if let tile {
            cg.setFillColor(tile.color)
            cg.fill(r)
        }
        image.draw(
            in: tile == nil ? r : r.insetBy(dx: r.width * 0.06, dy: r.height * 0.06), from: from,
            operation: tile == nil ? .copy : .sourceOver, fraction: 1, respectFlipped: true,
            hints: nil)
        cg.restoreGState()
        cg.saveGState()
        cg.addPath(path)
        cg.setStrokeColor(NSColor.black.withAlphaComponent(0.2).cgColor)
        cg.setLineWidth(1)
        cg.strokePath()
        cg.restoreGState()
    }

    /// The box around a rectangle turned about its middle.
    private static func turned(_ r: CGRect, by degrees: CGFloat) -> CGRect {
        let t = CGAffineTransform(translationX: r.midX, y: r.midY)
            .rotated(by: degrees * .pi / 180)
            .translatedBy(x: -r.midX, y: -r.midY)
        return r.applying(t)
    }
}
