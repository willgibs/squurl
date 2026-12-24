import Foundation
import SquurlCore
import SquurlModels

/// A board as a PDF (BRIDGE.md, "A board's PDF"): the page lays out one of its pages after another, WebKit
/// writes each, and `PDFBinder` makes one file of them.
extension Easel {
    func printPages(
        _ sheet: BoardSheet, title: String, to file: URL,
        drawn: @escaping @Sendable (PagesDrawn) -> Void
    ) async throws -> DrawnPages {
        try await open()
        let board = String(decoding: try APICoders.encoder().encode(sheet), as: UTF8.self)
        let titles = try JSONDecoder().decode(
            [String].self,
            from: try await ask(
                Self.whenLoaded + "return (await window.squurlPicture).pagesOf(board);",
                ["board": board]))
        guard !titles.isEmpty else { throw BoardArtistError.failed("there was nothing to draw") }
        guard titles.count <= API.Limits.boardPdfPagesMax else {
            throw BoardArtistError.tooManyPages(titles.count)
        }
        let binder = try PDFBinder(file: file, title: title)
        for (at, title) in titles.enumerated() {
            wentOn = .now
            drawn(PagesDrawn(done: at, of: titles.count))
            let laid = try JSONDecoder().decode(
                LaidPage.self,
                from: try await ask(
                    "return (await window.squurlPicture).layPage(at);", ["at": at]))
            webView.setFrameSize(NSSize(width: laid.width, height: laid.height))
            let printed = try await printed(
                CGRect(x: 0, y: 0, width: laid.width, height: laid.height))
            let page = PDFBinder.Page(
                printed: printed, width: laid.width, height: laid.height, title: title,
                links: laid.links.compactMap(\.checked))
            try await besides { try await binder.add(page) }
        }
        let bytes = try await besides { try await binder.finish() }
        drawn(PagesDrawn(done: titles.count, of: titles.count))
        return DrawnPages(pages: titles.count, bytes: bytes)
    }

    private struct LaidPage: Decodable {
        struct Link: Decodable {
            var url: String
            var x: Double
            var y: Double
            var w: Double
            var h: Double

            /// By the rule for what Squurl itself opens; nil for an address that breaks it.
            var checked: PDFBinder.Link? {
                guard let url = try? HostInput.address(url) else { return nil }
                return PDFBinder.Link(
                    url: url.absoluteString, box: CGRect(x: x, y: y, width: w, height: h))
            }
        }
        /// In points of the PDF, which are the page's px.
        var width: Int
        var height: Int
        var links: [Link]
    }
}
