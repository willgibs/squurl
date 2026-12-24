import CoreGraphics
import Foundation
import ImageIO
import SquurlCore
import SquurlModels
import SquurlShell
import UniformTypeIdentifiers

/// A board's PDF in the real app: the bundled interface lays the pages out, and the library reads the
/// finished file as it reads any saved PDF.
extension ShellSmoke {
    static func checkBoardPDF(
        _ library: LibraryHost, _ check: (String, Bool, String) -> Void
    ) async {
        begin("a board made a PDF")
        do {
            let app = try await library.openAppSession()
            defer { app.close() }
            let (board, photograph) = try await pagesBoard(app)
            guard let id = BoardID(board) else { throw CocoaError(.coderInvalidValue) }
            let (drawn, file) = try await library.core.pdfForApp(
                API.BoardsPdfParams(id: id, background: .dark)
            ) { _ in }
            let bytes = try Data(contentsOf: file)
            try? FileManager.default.removeItem(at: file)
            // The second frame lies further left, so Present shows it first.
            let text = String(decoding: bytes, as: UTF8.self)
            let links = ["https://example.com/card", "https://example.com/words"]
            check(
                "a board’s PDF has a page for each frame, and its links",
                drawn.pages == 2 && drawn.bytes == bytes.count
                    && links.allSatisfy { text.contains("/URI(\($0))") },
                "\(drawn.pages) pages, \(drawn.bytes) bytes")
            // Its crop is 384 by 1200 of the photograph's 1600 by 1200, and its place cuts that to 480.
            let pictures = text.matches(
                of: /<<[^<>]*\/Subtype \/Image[^<>]*\/Width (\d+)[^<>]*\/Height (\d+)[^<>]*>>/)
            let sizes = pictures.filter { !$0.0.contains("DeviceGray") }.map {
                "\($0.1) by \($0.2)"
            }
            check(
                "what a person cropped away is not in the PDF, nor what the camera wrote",
                sizes.contains("384 by 480") && !sizes.contains { $0.hasPrefix("1600") }
                    && !text.contains("SmokeCam") && !text.contains("macOS"),
                "\(sizes)")
            let added = try await ask(
                app, "items.add",
                [
                    "inputs": [
                        [
                            "kind": "data", "mime": "application/pdf",
                            "base64": bytes.base64EncodedString(),
                        ]
                    ]
                ])
            let saved = (added["outcomes"] as? [[String: Any]])?.first?["id"] as? String ?? ""
            var pages: [String: Any] = [:]
            var words: [String] = []
            for _ in 0..<200 {
                pages = try await ask(app, "items.pages", ["id": saved])
                let read = try await ask(
                    app, "items.pageText", ["id": saved, "pages": [1, 2]])
                words = (read["texts"] as? [[String: Any]] ?? []).compactMap {
                    $0["text"] as? String
                }
                if pages["state"] as? String == "ready", words.count == 2 { break }
                try await Task.sleep(for: .milliseconds(100))
            }
            let first = words.first ?? ""
            let last = words.last ?? ""
            check(
                "its words are text, in the order Present goes, each of them once",
                pages["count"] as? Int == 2 && first.contains("Comes first")
                    && last.contains("Over a picture")
                    && last.components(separatedBy: "Over a picture").count == 2,
                "\(words)")
            for (command, params) in [
                ("boards.trash", ["ids": [board]]), ("boards.deleteForever", ["ids": [board]]),
                ("items.trash", ["ids": photograph + [saved]]),
                ("items.deleteForever", ["ids": photograph + [saved]]),
            ] { _ = try await ask(app, command, params) }
        } catch {
            check("a board is made a PDF", false, "\(error)")
        }
    }

    private static let blue: [UInt8] = [0x1B, 0x3C, 0x6E]

    /// Two frames. In the one made first a photograph of which a blue fourth shows, with words over it
    /// and past its edge; in the other, which lies to its left, a link and an address in words.
    private static func pagesBoard(_ app: Session) async throws -> (String, [String]) {
        let added = try await ask(
            app, "items.add",
            [
                "inputs": [
                    [
                        "kind": "data", "mime": "image/jpeg",
                        "base64": photograph().base64EncodedString(),
                    ],
                    ["kind": "url", "url": "https://example.com/card"],
                ]
            ])
        let ids = (added["outcomes"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        guard ids.count == 2 else { throw CocoaError(.coderInvalidValue) }
        let made = try await ask(app, "boards.create", ["name": "Smoke PDF"])
        let board = (made["board"] as? [String: Any])?["id"] as? String ?? ""
        let (right, left) = (NodeID.generate().rawValue, NodeID.generate().rawValue)
        func words(_ text: String) -> [String: Any] {
            ["text": text, "face": "serif", "size": "l", "bold": false, "align": "left"]
        }
        let nodes: [[String: Any]] = [
            ["id": right, "x": 1000, "y": 0, "w": 800, "h": 600, "frame": ["title": "Second"]],
            [
                "frameId": right, "x": 1050, "y": 50, "w": 400, "h": 500,
                "item": ["itemId": ids[0], "crop": ["x": 0, "y": 0, "w": 0.24, "h": 1]],
            ],
            [
                "frameId": right, "x": 1300, "y": 200, "w": 480, "h": 50,
                "text": words("Over a picture and off it"),
            ],
            ["id": left, "x": 0, "y": 20, "w": 700, "h": 500, "frame": ["title": "First"]],
            ["frameId": left, "x": 40, "y": 60, "w": 280, "h": 180, "item": ["itemId": ids[1]]],
            [
                "frameId": left, "x": 40, "y": 300, "w": 600, "h": 100,
                "text": words("Comes first: https://example.com/words."),
            ],
        ]
        _ = try await ask(
            app, "boards.applyOps",
            ["id": board, "ops": nodes.map { ["op": "add", "node": $0] as [String: Any] }])
        return (board, ids)
    }

    /// Blue to a fourth of its width and orange past it, from a camera that signs its pictures.
    private static func photograph() -> Data {
        let context = CGContext(
            data: nil, width: 1600, height: 1200, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        context?.setFillColor(CGColor(srgbRed: 0.784, green: 0.337, blue: 0.184, alpha: 1))
        context?.fill(CGRect(x: 0, y: 0, width: 1600, height: 1200))
        context?.setFillColor(
            CGColor(
                srgbRed: Double(blue[0]) / 255, green: Double(blue[1]) / 255,
                blue: Double(blue[2]) / 255, alpha: 1))
        context?.fill(CGRect(x: 0, y: 0, width: 400, height: 1200))
        let data = NSMutableData()
        guard let image = context?.makeImage(),
            let out = CGImageDestinationCreateWithData(
                data, UTType.jpeg.identifier as CFString, 1, nil)
        else { return Data() }
        let camera = [kCGImagePropertyTIFFModel: "SmokeCam"] as CFDictionary
        CGImageDestinationAddImage(
            out, image, [kCGImagePropertyTIFFDictionary: camera] as CFDictionary)
        CGImageDestinationFinalize(out)
        return data as Data
    }
}
