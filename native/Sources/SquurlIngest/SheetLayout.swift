import CoreGraphics

/// Where things stand on a contact sheet: rows, read like text, the pictures of a row all of one
/// height and together as wide as the sheet. Each picture has its number beneath it, never on it.
/// Measured from the top left.
struct SheetLayout: Equatable, Sendable {
    /// The shapes (width by height) a place takes. A taller picture shows its top, where a page has
    /// its headline; a wider one its middle.
    static let shapes: ClosedRange<CGFloat> = 0.5...3
    /// The sheet the measures below are for; they grow and shrink with it.
    static let plainSide: CGFloat = 1568
    /// The tallest a row gets, on a sheet of the plain size: a few items do not fill a sheet.
    static let tallest: CGFloat = 480

    private(set) var size = CGSize.zero
    private(set) var cells: [CGRect] = []
    /// What the measures were multiplied by.
    let unit: CGFloat
    /// The room beneath a picture for its number; 0 without numbers.
    let strip: CGFloat

    init(_ shapes: [CGFloat], side: Int, numbers: Bool) {
        let side = CGFloat(side)
        unit = side / Self.plainSide
        strip = numbers ? max(12, (17 * unit).rounded()) : 0
        let shapes = shapes.map { min(Self.shapes.upperBound, max(Self.shapes.lowerBound, $0)) }
        // The tallest rows with which everything fits. A step is a pixel, or as much on a large one.
        var height = Self.tallest * unit
        let step = max(1, unit)
        repeat {
            lay(shapes, side: side, height: height)
            height -= step
        } while size.height > side && height > step
    }

    private mutating func lay(_ shapes: [CGFloat], side: CGFloat, height: CGFloat) {
        let gap = max(2, (8 * unit).rounded())
        let margin = max(2, (10 * unit).rounded())
        let room = side - 2 * margin
        /// The height at which these stand side by side from edge to edge.
        func filling(_ row: ArraySlice<CGFloat>) -> CGFloat {
            (room - CGFloat(row.count - 1) * gap) / row.reduce(0, +)
        }
        cells = []
        var (top, right) = (margin, margin)
        var start = 0
        while start < shapes.count {
            var end = start + 1
            while end < shapes.count, filling(shapes[start..<end]) > height { end += 1 }
            // The one too many may bring the row further from the height than going without it.
            if end - start > 1 {
                let (with, without) = (
                    filling(shapes[start..<end]), filling(shapes[start..<(end - 1)])
                )
                if with < height, without - height < height - with { end -= 1 }
            }
            let row = shapes[start..<end]
            // The last row, or a sheet of a few, stands at the height instead of filling the width.
            let tall = min(filling(row), end == shapes.count ? height : height * 1.25)
            var left = margin
            for shape in row {
                cells.append(CGRect(x: left, y: top, width: shape * tall, height: tall))
                left += shape * tall + gap
            }
            right = max(right, left - gap)
            top += tall + strip + gap
            start = end
        }
        size = CGSize(
            width: min(side, (right + margin).rounded(.up)),
            height: (top - gap + (strip > 0 ? 0 : margin)).rounded(.up))
    }

    /// How large a whole picture is drawn that fills a cell, of which the cell may cut some off.
    static func whole(_ picture: CGSize, filling cell: CGSize) -> CGSize {
        let scale = max(cell.width / picture.width, cell.height / picture.height)
        return CGSize(width: picture.width * scale, height: picture.height * scale)
    }
}
