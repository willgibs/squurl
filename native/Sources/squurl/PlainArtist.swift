#if DEBUG
    import CoreGraphics
    import Foundation
    import ImageIO
    import SquurlCore
    import SquurlModels

    /// Draws boards for `squurl rpc`, which has no interface to draw them with: each thing as a plain
    /// box, in a picture of the size the contract gives it. The app draws them with the interface's
    /// own code (`BoardPainter`).
    struct PlainArtist: BoardArtist {
        func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard {
            let frame = sheet.frameId.flatMap { id in sheet.nodes.first { $0.id == id } }
            let shown = sheet.nodes.filter { sheet.frameId == nil || $0.frameId == sheet.frameId }
            let all = (frame.map { [$0] } ?? shown).map(Self.box)
            guard let first = all.first else { throw BoardArtistError.failed("an empty board") }
            let things = all.dropFirst().reduce(first) { $0.union($1) }
            let page = frame == nil ? things.insetBy(dx: -64, dy: -64) : things
            let scale = min(sheet.scale, Double(sheet.maxSide) / max(page.width, page.height))
            let side = { (v: Double) in min(sheet.maxSide, max(1, Int((v * scale).rounded()))) }
            let (width, height) = (side(page.width), side(page.height))
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                let context = CGContext(
                    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                    space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { throw BoardArtistError.failed("no room for the picture") }
            if sheet.background != .none {
                context.setFillColor(gray: sheet.background == .dark ? 0.05 : 0.96, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            }
            context.translateBy(x: 0, y: Double(height))
            context.scaleBy(x: scale, y: -scale)
            context.translateBy(x: -page.minX, y: -page.minY)
            context.setFillColor(gray: 0.5, alpha: 1)
            for node in shown { context.fill(Self.box(node)) }
            guard let image = context.makeImage(),
                let out = CGImageDestinationCreateWithURL(
                    file as CFURL, "public.png" as CFString, 1, nil)
            else { throw BoardArtistError.failed("no picture") }
            CGImageDestinationAddImage(out, image, nil)
            guard CGImageDestinationFinalize(out) else {
                throw BoardArtistError.failed("the file could not be written")
            }
            return DrawnBoard(width: width, height: height, scale: scale)
        }

        /// A page for each frame that holds something, by what names it or lies in it, else one of all.
        func drawPages(
            _ sheet: BoardSheet, title: String, to file: URL,
            drawn: @escaping @Sendable (PagesDrawn) -> Void
        ) async throws -> DrawnPages {
            let things = sheet.nodes.filter { $0.frame == nil }
            let frames = sheet.nodes.filter { frame in
                frame.frame != nil
                    && things.contains { Self.holds(frame, $0) }
            }
            var pages = frames.isEmpty ? [sheet.nodes.map(Self.box)] : frames.map { [Self.box($0)] }
            let shown = things.filter { thing in
                frames.isEmpty || frames.contains { Self.holds($0, thing) }
            }
            if sheet.credits, Self.isCredited(shown, sheet.records) {
                pages.append([CGRect(x: 0, y: 0, width: 400, height: 300)])
            }
            guard pages.count <= API.Limits.boardPdfPagesMax else {
                throw BoardArtistError.tooManyPages(pages.count)
            }
            guard let context = CGContext(file as CFURL, mediaBox: nil, nil) else {
                throw BoardArtistError.failed("no room for the PDF")
            }
            for boxes in pages {
                var page = boxes.dropFirst().reduce(boxes[0]) { $0.union($1) }
                context.beginPage(mediaBox: &page)
                context.fill(page.insetBy(dx: page.width / 4, dy: page.height / 4))
                context.endPage()
            }
            context.closePDF()
            let size = try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int
            return DrawnPages(pages: pages.count, bytes: size ?? 0)
        }

        /// Four seconds for each frame, or for all of a board without any; in the file only their number.
        func drawMovie(
            _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
        ) async throws -> DrawnMovie {
            let things = sheet.nodes.filter { $0.frame == nil }
            guard !things.isEmpty, let size = sheet.size else { throw BoardArtistError.nothing }
            let frames = sheet.nodes.count {
                frame in frame.frame != nil && things.contains { Self.holds(frame, $0) }
            }
            let seconds = Double(max(1, frames)) * (sheet.pace == .quick ? 2 : 4)
            guard seconds <= Double(API.Limits.boardMovieSecondsMax) else {
                throw BoardArtistError.tooLong(seconds)
            }
            let made = Data("\(seconds)".utf8)
            try made.write(to: file)
            return DrawnMovie(
                width: size.w, height: size.h, seconds: seconds, bytes: made.count)
        }

        private static func holds(_ frame: API.BoardNode, _ thing: API.BoardNode) -> Bool {
            guard thing.frameId == nil else { return thing.frameId == frame.id }
            let box = box(thing)
            return Self.box(frame).contains(CGPoint(x: box.midX, y: box.midY))
        }

        /// Whether any of these is an item that says who made it or where it is from.
        private static func isCredited(_ things: [API.BoardNode], _ records: [API.Item]) -> Bool {
            let shown = Set(things.compactMap { $0.item?.itemId })
            return records.contains {
                shown.contains($0.id) && ($0.author ?? $0.sourceUrl ?? $0.url) != nil
            }
        }

        private static func box(_ node: API.BoardNode) -> CGRect {
            CGRect(x: node.x, y: node.y, width: node.w, height: node.h)
        }
    }
#endif
