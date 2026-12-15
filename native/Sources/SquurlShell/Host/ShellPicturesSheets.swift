import AppKit

/// The PNGs `ShellPictures` writes: one per state, and contact sheets of twelve labelled pictures.
@MainActor
enum ContactSheets {
    /// A snapshot at one pixel per point, over the window's own ground where the page is clear.
    static func png(of image: NSImage, size: NSSize, ground window: NSWindow) throws -> Data {
        try draw(size: size) {
            window.effectiveAppearance.performAsCurrentDrawingAppearance {
                (window.backgroundColor ?? .windowBackgroundColor).setFill()
                NSRect(origin: .zero, size: size).fill()
            }
            image.draw(in: NSRect(origin: .zero, size: size))
        }
    }

    static let perSheet = 12
    static let columns = 4
    static let tileWidth: CGFloat = 520
    static let label: CGFloat = 26
    static let gap: CGFloat = 14

    /// Sheets of `perSheet`: the default width first, then narrow and wide; each state's Light and
    /// Dark side by side. Returns how many were written.
    static func write(_ taken: [(name: String, file: URL)], to folder: URL) -> Int {
        let widthOrder = ["default", "narrow", "wide"]
        var stateOrder: [String: Int] = [:]
        let parsed = taken.map { entry -> (key: (Int, Int, Int), name: String, file: URL) in
            let parts = entry.name.split(separator: "-").map(String.init)
            let width = parts.last ?? ""
            let look = parts.count > 1 ? parts[parts.count - 2] : ""
            let state = parts.dropLast(2).joined(separator: "-")
            let index = stateOrder[state] ?? stateOrder.count
            stateOrder[state] = index
            return (
                (widthOrder.firstIndex(of: width) ?? 9, index, look == "light" ? 0 : 1),
                entry.name, entry.file
            )
        }
        let sorted = parsed.sorted { $0.key < $1.key }
        var count = 0
        for start in stride(from: 0, to: sorted.count, by: perSheet) {
            let page = Array(sorted[start..<min(start + perSheet, sorted.count)])
            let tiles = page.compactMap { entry -> (String, NSImage)? in
                NSImage(contentsOf: entry.file).map { (entry.name, $0) }
            }
            let rows = (tiles.count + columns - 1) / columns
            let heights = (0..<rows).map { row in
                tiles[(row * columns)..<min((row + 1) * columns, tiles.count)].map {
                    tileWidth * $0.1.size.height / max($0.1.size.width, 1)
                }.max() ?? 0
            }
            let size = NSSize(
                width: gap + CGFloat(columns) * (tileWidth + gap),
                height: gap + heights.reduce(0) { $0 + $1 + label + gap })
            count += 1
            let file = folder.appending(path: String(format: "sheet-%02d.png", count))
            let data = try? draw(size: size) {
                NSColor(white: 0.5, alpha: 1).setFill()
                NSRect(origin: .zero, size: size).fill()
                var top = size.height - gap
                for row in 0..<rows {
                    for column in 0..<columns {
                        let index = row * columns + column
                        guard index < tiles.count else { break }
                        let (name, image) = tiles[index]
                        let x = gap + CGFloat(column) * (tileWidth + gap)
                        let height = tileWidth * image.size.height / max(image.size.width, 1)
                        NSString(string: name).draw(
                            at: NSPoint(x: x, y: top - label + 6),
                            withAttributes: [
                                .font: NSFont.monospacedSystemFont(ofSize: 13, weight: .medium),
                                .foregroundColor: NSColor.white,
                            ])
                        image.draw(
                            in: NSRect(
                                x: x, y: top - label - height, width: tileWidth, height: height))
                    }
                    top -= heights[row] + label + gap
                }
            }
            try? data?.write(to: file)
        }
        return count
    }

    private struct Unwritable: Error {}

    private static func draw(size: NSSize, _ body: () -> Void) throws -> Data {
        guard
            let rep = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        else { throw Unwritable() }
        rep.size = size
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        body()
        NSGraphicsContext.restoreGraphicsState()
        guard let data = rep.representation(using: .png, properties: [:]) else {
            throw Unwritable()
        }
        return data
    }
}
