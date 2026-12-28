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
            let known = try await ask(app, "items.get", ["ids": [photograph[0]]])
            let maker = (known["items"] as? [[String: Any]])?.first?["author"] as? String
            check(
                "a picture has the maker its file names", maker == photographer, maker ?? "nobody")
            guard let id = BoardID(board) else { throw CocoaError(.coderInvalidValue) }
            let (drawn, file) = try await library.core.pdfForApp(
                API.BoardsPdfParams(id: id, background: .dark, credits: true)
            ) { _ in }
            let bytes = try Data(contentsOf: file)
            try? FileManager.default.removeItem(at: file)
            // The second frame lies further left, so Present shows it first.
            let text = String(decoding: bytes, as: UTF8.self)
            let links = ["https://example.com/card", "https://example.com/words"]
            check(
                "a board’s PDF has a page for each frame and one of credits, and its links",
                drawn.pages == 4 && drawn.bytes == bytes.count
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
            // Looked for as it was written, and by the reader anyone would use on a picture taken out.
            let before = details(of: photographed)
            let jpegs = jpegs(in: bytes)
            let after = jpegs.map { details(of: $0) }
            check(
                "where a picture was taken is not in the PDF",
                before.place && before.camera && photographed.range(of: datum) != nil
                    && !jpegs.isEmpty && jpegs.count == text.matches(of: /\/DCTDecode/).count
                    && after.allSatisfy { $0.isPicture && !$0.place && !$0.camera }
                    && bytes.range(of: datum) == nil,
                "before \(before), after \(after)")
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
                    app, "items.pageText", ["id": saved, "pages": [1, 2, 3, 4]])
                words = (read["texts"] as? [[String: Any]] ?? []).compactMap {
                    $0["text"] as? String
                }
                if pages["state"] as? String == "ready", words.count == 4 { break }
                try await Task.sleep(for: .milliseconds(100))
            }
            let first = words.first ?? ""
            let second = words.dropFirst().first ?? ""
            check(
                "its words are text, in the order Present goes, each of them once",
                pages["count"] as? Int == 4 && first.contains("Comes first")
                    && second.contains("Over a picture")
                    && second.components(separatedBy: "Over a picture").count == 2,
                "\(words)")
            check(
                "what a picture is there for is text on its page",
                second.contains("Mood") && second.contains("how coarse the grain is"), second)
            // 1000 by 20000 on the board, and no page is longer than 14400.
            check(
                "a frame longer than a page can be is one page, drawn smaller, with its words",
                text.contains("[0 0 720 14400]")
                    && words.dropFirst(2).first?.contains("At the very end") == true,
                "\(words.dropFirst(2).first ?? "no words")")
            let credits = words.count == 4 ? words[3] : ""
            check(
                "the last page says who made what, once each, and where it is from",
                credits.components(separatedBy: photographer).count == 2
                    && credits.contains("example.com") && credits.contains("Credits"),
                credits)
            for (command, params) in [
                ("boards.trash", ["ids": [board]]), ("boards.deleteForever", ["ids": [board]]),
                ("items.trash", ["ids": photograph + [saved]]),
                ("items.deleteForever", ["ids": photograph + [saved]]),
            ] { _ = try await ask(app, command, params) }
        } catch {
            check("a board is made a PDF", false, "\(error)")
        }
    }

    /// The words a picture's place is found by among the bytes of a file.
    private static let datum = Data("SmokePlace".utf8)
    private static let photographed = photograph()
    private static let photographer = "Lena Orsund"

    /// Every JPEG in the PDF, as anyone could take it out.
    private static func jpegs(in bytes: Data) -> [Data] {
        var (found, from) = ([Data](), bytes.startIndex)
        let end = Data("\nendstream".utf8)
        while let start = bytes.range(of: Data([0xFF, 0xD8, 0xFF]), in: from..<bytes.endIndex),
            let stop = bytes.range(of: end, in: start.upperBound..<bytes.endIndex)
        {
            found.append(bytes.subdata(in: start.lowerBound..<stop.lowerBound))
            from = stop.upperBound
        }
        return found
    }

    private static func details(
        of picture: Data
    ) -> (isPicture: Bool, camera: Bool, place: Bool) {
        guard let source = CGImageSourceCreateWithData(picture as CFData, nil),
            let all = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        else { return (false, false, false) }
        let camera = all[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        return (
            all[kCGImagePropertyPixelWidth] != nil, camera?[kCGImagePropertyTIFFModel] != nil,
            all[kCGImagePropertyGPSDictionary] != nil
        )
    }

    /// Three frames. In the one made first a photograph of which a fourth shows, with words over it
    /// and past its edge; in the second, which lies to its left, a link and an address in words; in
    /// the last, far longer than a page can be, all of the photograph, and words at its foot.
    private static func pagesBoard(_ app: Session) async throws -> (String, [String]) {
        let added = try await ask(
            app, "items.add",
            [
                "inputs": [
                    [
                        "kind": "data", "mime": "image/jpeg",
                        "base64": photographed.base64EncodedString(),
                    ],
                    ["kind": "url", "url": "https://example.com/card"],
                ]
            ])
        let ids = (added["outcomes"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        guard ids.count == 2 else { throw CocoaError(.coderInvalidValue) }
        let made = try await ask(app, "boards.create", ["name": "Smoke PDF"])
        let board = (made["board"] as? [String: Any])?["id"] as? String ?? ""
        let (right, left) = (NodeID.generate().rawValue, NodeID.generate().rawValue)
        let long = NodeID.generate().rawValue
        func words(_ text: String) -> [String: Any] {
            ["text": text, "face": "serif", "size": "l", "bold": false, "align": "left"]
        }
        let nodes: [[String: Any]] = [
            ["id": right, "x": 1000, "y": 0, "w": 800, "h": 600, "frame": ["title": "Second"]],
            [
                "frameId": right, "x": 1050, "y": 50, "w": 400, "h": 500,
                "item": [
                    "itemId": ids[0], "crop": ["x": 0, "y": 0, "w": 0.24, "h": 1],
                    "take": ["kinds": ["mood"], "words": "how coarse the grain is"],
                ] as [String: Any],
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
            ["id": long, "x": 3000, "y": 0, "w": 1000, "h": 20000, "frame": ["title": "Long"]],
            [
                "frameId": long, "x": 3100, "y": 100, "w": 600, "h": 450,
                "item": ["itemId": ids[0]],
            ],
            [
                "frameId": long, "x": 3100, "y": 19800, "w": 700, "h": 60,
                "text": words("At the very end"),
            ],
        ]
        _ = try await ask(
            app, "boards.applyOps",
            ["id": board, "ops": nodes.map { ["op": "add", "node": $0] as [String: Any] }])
        return (board, ids)
    }

    /// Grain, which is packed as a photograph is, from a camera that says its name, whose it is and where it was.
    private static func photograph() -> Data {
        let (width, height) = (1600, 1200)
        guard
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
            let pixels = context.data?.assumingMemoryBound(to: UInt8.self)
        else { return Data() }
        var seed: UInt32 = 7
        for at in 0..<width * height * 4 {
            seed = seed &* 1_664_525 &+ 1_013_904_223
            pixels[at] = 150 + UInt8(seed >> 27)
        }
        let data = NSMutableData()
        guard let image = context.makeImage(),
            let out = CGImageDestinationCreateWithData(
                data, UTType.jpeg.identifier as CFString, 1, nil)
        else { return Data() }
        let details: [CFString: Any] = [
            kCGImagePropertyTIFFDictionary: [
                kCGImagePropertyTIFFModel: "SmokeCam", kCGImagePropertyTIFFArtist: photographer,
            ],
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 10.5, kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 20.25, kCGImagePropertyGPSLongitudeRef: "E",
                kCGImagePropertyGPSMapDatum: "SmokePlace",
            ] as [CFString: Any],
        ]
        CGImageDestinationAddImage(out, image, details as CFDictionary)
        CGImageDestinationFinalize(out)
        return data as Data
    }
}
