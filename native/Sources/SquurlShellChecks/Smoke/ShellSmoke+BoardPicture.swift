import AppKit
import ImageIO
import SquurlCore
import SquurlModels
import SquurlService
import SquurlShell
import Synchronization

/// A board's picture in the real app: the bundled interface lays it out in a web view of no window,
/// with the library's own files, while the main window is closed. The painter's own tests have a page
/// of their own; the interface's is only here.
extension ShellSmoke {
    static func checkBoardPicture(
        _ host: ShellHost, _ library: LibraryHost, _ check: (String, Bool, String) -> Void
    ) async {
        begin("a board drawn as a picture")
        let window = host.window
        window?.orderOut(nil)
        defer { if let window { UnseenWindow.orderIn(window) } }
        do {
            let app = try await library.openAppSession()
            defer { app.close() }
            let (board, frame, item) = try await pictureBoard(app)
            let light = try await sample(library, API.BoardsPictureParams(id: board))
            // The four colors of the picture, each in the middle of its stripe, and the ground.
            let stripes = (0..<4).map { light.at(64 + 100 + $0 * 200, 64 + 266) }
            let shown = zip(stripes, stripeColors).allSatisfy { near($0, $1) }
            let ground = light.at(8, 8)
            check(
                "a board is drawn as a picture while the window is closed, from the library’s files",
                light.width == 928 && light.height == 661 && shown
                    && near(ground, [246, 246, 245]),
                "\(light.width) by \(light.height), stripes \(stripes), ground \(ground)")
            // Down the dark stripe, in a picture that is light: the board's own ink is lost there.
            let arrow = light.at(64 + 100, 64 + 130)
            check(
                "an arrow on a dark picture is light in the board’s picture",
                arrow.count == 4 && arrow[0..<3].allSatisfy { $0 > 220 }, "\(arrow)")
            // Written out: on an optional, `.none` is no background asked for, which is light.
            let nothing = API.BoardBackground.none
            let bare = try await sample(
                library,
                API.BoardsPictureParams(id: board, frameId: frame, scale: 2, background: nothing))
            let dark = try await sample(
                library, API.BoardsPictureParams(id: board, frameId: frame, background: .dark))
            check(
                "one frame is a page of its own size, and stands on nothing when asked to",
                bare.width == 600 && bare.height == 400 && bare.at(300, 380) == [0, 0, 0, 0]
                    && dark.width == 300 && dark.at(150, 190)[3] == 255
                    && dark.at(150, 190)[0] < 60,
                "\(bare.width) by \(bare.height), \(bare.at(300, 380)); dark \(dark.at(150, 190))")
            // Beside words across its dark and its light stripes the light one is darker; below the
            // picture, under them, it is as it is where there are no words.
            let clear = try await sample(
                library, API.BoardsPictureParams(id: board, background: nothing))
            let beside = (0..<90 * 48).map { clear.at(64 + 402 + $0 % 90, 64 + 482 + $0 / 90)[0] }
            let below = (2..<40).filter { y in
                (0..<34).contains { x in
                    clear.at(64 + 150 + x * 10, 64 + 533 + y) != clear.at(64 + 700, 64 + 533 + y)
                }
            }
            check(
                "words on a busy picture keep their soft shade, which ends where the picture does",
                (beside.min() ?? 255) < stripeColors[2][0] - 25 && below.isEmpty,
                "darkest beside them \(beside.min() ?? 255) of \(stripeColors[2][0]); rows below \(below)"
            )
            // One line of 18, 8 under the picture, which is the lowest thing on the board.
            let place = try await library.store.board(board)?.nodes.first { $0.item != nil }
            let take: [String: Any] = ["kinds": ["color"], "words": "the sea beside the cream"]
            _ = try await ask(
                app, "boards.applyOps",
                [
                    "id": board.rawValue,
                    "ops": [
                        [
                            "op": "set", "id": place?.id.rawValue ?? "",
                            "set": ["item": ["take": take]],
                        ] as [String: Any]
                    ],
                ])
            let said = try await sample(library, API.BoardsPictureParams(id: board))
            let line = (0..<200 * 18).map { said.at(64 + $0 % 200, 64 + 541 + $0 / 200) }
            let darkest = line.compactMap(\.first).min() ?? 255
            check(
                "what a picture is there for stands under it in the board’s picture",
                said.width == 928 && said.height == light.height + 26 && darkest < 150
                    && near(said.at(64 + 700, 64 + 550), ground),
                "\(said.width) by \(said.height), darkest \(darkest)")
            let folder = library.url.appending(path: "tmp/pictures")
            let left = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
            check("a picture taken away leaves nothing behind", left.isEmpty, "\(left)")
            for (command, params) in [
                ("boards.trash", ["ids": [board.rawValue]]),
                ("boards.deleteForever", ["ids": [board.rawValue]]),
                ("items.trash", ["ids": [item]]), ("items.deleteForever", ["ids": [item]]),
            ] { _ = try await ask(app, command, params) }
        } catch {
            check("a board is drawn as a picture", false, "\(error)")
        }
    }

    private static let stripeColors: [[UInt8]] = [
        [0x1B, 0x3C, 0x6E], [0x40, 0x73, 0x96], [0xD7, 0xD3, 0xC0], [0xC8, 0x56, 0x2F],
    ]

    /// An 800 by 533 picture in four stripes with words along its lower edge and an arrow down its
    /// first stripe, and under it a frame of 300 by 200 with a word in it:
    /// the frame is not below the picture's end, so the picture says how high the board is.
    private static func pictureBoard(_ app: Session) async throws -> (BoardID, NodeID, String) {
        let picture = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: 1600, pixelsHigh: 1066, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0)
        if let picture, let context = NSGraphicsContext(bitmapImageRep: picture) {
            for (i, color) in stripeColors.enumerated() {
                context.cgContext.setFillColor(
                    CGColor(
                        srgbRed: Double(color[0]) / 255, green: Double(color[1]) / 255,
                        blue: Double(color[2]) / 255, alpha: 1))
                context.cgContext.fill(CGRect(x: i * 400, y: 0, width: 400, height: 1066))
            }
        }
        let png = picture?.representation(using: .png, properties: [:]) ?? Data()
        let added = try await ask(
            app, "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": png.base64EncodedString()]
                ]
            ])
        let item = (added["outcomes"] as? [[String: Any]])?.first?["id"] as? String ?? ""
        let made = try await ask(app, "boards.create", ["name": "Smoke picture"])
        let id = (made["board"] as? [String: Any])?["id"] as? String ?? ""
        let frame = NodeID.generate()
        let nodes: [[String: Any]] = [
            ["x": 0, "y": 0, "w": 800, "h": 533, "z": 1, "item": ["itemId": item]],
            [
                "id": frame.rawValue, "x": 0, "y": 300, "w": 300, "h": 200, "z": 0,
                "frame": ["title": ""],
            ],
            [
                "x": 20, "y": 320, "w": 200, "h": 33, "z": 1, "frameId": frame.rawValue,
                "text": [
                    "text": "Smoke", "face": "sans", "size": "m", "bold": false, "align": "left",
                ],
            ],
            [
                "x": 140, "y": 480, "w": 360, "h": 50, "z": 2,
                "text": [
                    "text": "Blue, sea, cream.", "face": "sans", "size": "l", "bold": true,
                    "align": "left",
                ],
            ],
            [
                "x": 95, "y": 60, "w": 10, "h": 140, "z": 3,
                "arrow": ["start": "top_left", "bend": 0],
            ],
        ]
        _ = try await ask(
            app, "boards.applyOps",
            ["id": id, "ops": nodes.map { ["op": "add", "node": $0] as [String: Any] }])
        guard let board = BoardID(id) else { throw CocoaError(.coderInvalidValue) }
        return (board, frame, item)
    }

    static func ask(_ app: Session, _ command: String, _ params: [String: Any]) async throws
        -> [String: Any]
    {
        let body = try JSONSerialization.data(withJSONObject: [
            "v": 1, "id": "smoke-picture", "command": command, "params": params,
        ])
        let reply =
            try JSONSerialization.jsonObject(with: await app.handle(body)) as? [String: Any] ?? [:]
        guard let result = reply["result"] as? [String: Any] else {
            throw NSError(
                domain: "smoke", code: 1,
                userInfo: [
                    NSLocalizedDescriptionKey: "\(command): \(reply["error"] ?? "no answer")"
                ])
        }
        return result
    }

    /// A picture's pixels, its file taken away.
    struct Sample {
        var width = 0
        var height = 0
        var bytes: [UInt8] = []

        func at(_ x: Int, _ y: Int) -> [UInt8] {
            guard (0..<width).contains(x), (0..<height).contains(y) else { return [] }
            return Array(bytes[((y * width + x) * 4)..<((y * width + x) * 4 + 4)])
        }
    }

    static func sample(_ library: LibraryHost, _ params: API.BoardsPictureParams)
        async throws -> Sample
    {
        let made = Mutex<Swift.Result<(drawn: DrawnBoard, file: URL), any Error>?>(nil)
        _ = await endsWithin(.seconds(onePictureSeconds)) {
            do {
                let picture = try await library.core.pictureForApp(params)
                made.withLock { $0 = .success(picture) }
            } catch { made.withLock { $0 = .failure(error) } }
        }
        guard let (drawn, file) = try made.withLock({ $0 })?.get() else {
            throw BoardArtistError.tookTooLong
        }
        defer { try? FileManager.default.removeItem(at: file) }
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
            let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
            image.width == drawn.width, image.height == drawn.height,
            let space = CGColorSpace(name: CGColorSpace.sRGB)
        else { return Sample() }
        var sample = Sample(
            width: image.width, height: image.height,
            bytes: [UInt8](repeating: 0, count: image.width * image.height * 4))
        let context = CGContext(
            data: &sample.bytes, width: image.width, height: image.height, bitsPerComponent: 8,
            bytesPerRow: image.width * 4, space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        context?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        return sample
    }

    static func near(_ pixel: [UInt8], _ color: [UInt8]) -> Bool {
        pixel.count == 4 && zip(pixel, color).allSatisfy { abs(Int($0) - Int($1)) <= 6 }
    }
}
