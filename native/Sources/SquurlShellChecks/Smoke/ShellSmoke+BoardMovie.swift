import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import SquurlCore
import SquurlModels
import SquurlShell
import UniformTypeIdentifiers

/// A board's movie in the real app: the bundled interface computes the way and lays out what is seen on
/// it, the shell films it, and the finished file is looked at as whoever gets it would.
extension ShellSmoke {
    static func checkBoardMovie(
        _ library: LibraryHost, _ check: (String, Bool, String) -> Void
    ) async {
        begin("a board made a movie")
        do {
            let app = try await library.openAppSession()
            defer { app.close() }
            let board = try await movieBoard(app)
            guard let id = BoardID(board.id) else { throw CocoaError(.coderInvalidValue) }
            // Each frame is as wide to its height as the movie, so its picture is one of the movie's.
            var pictures: [Sample] = []
            for frame in board.frames {
                pictures.append(
                    try await sample(
                        library,
                        API.BoardsPictureParams(id: id, frameId: NodeID(frame), scale: 1.2)))
            }
            // The last frame's photograph: hidden in the library, it is still on the board.
            _ = try await ask(app, "items.hide", ["ids": [board.items[0]]])
            let (drawn, file) = try await library.core.movieForApp(
                API.BoardsMovieParams(id: id, pace: .quick)
            ) { _ in }
            defer { try? FileManager.default.removeItem(at: file) }
            let asset = AVURLAsset(url: file)
            let track = try await asset.loadTracks(withMediaType: .video).first
            let tracks = try await asset.load(.tracks)
            let size = try await track?.load(.naturalSize) ?? .zero
            let rate = try await track?.load(.nominalFrameRate) ?? 0
            let long = try await asset.load(.duration).seconds
            check(
                "a board’s movie is as long and as large as it says, with 60 pictures a second",
                tracks.count == 1 && size == CGSize(width: 1920, height: 1080)
                    && drawn.width == 1920 && drawn.height == 1080 && abs(rate - 60) < 0.1
                    && abs(long - drawn.seconds) < 0.02 && long > 4 && long < 30,
                "\(tracks.count) tracks, \(size), \(rate) a second, \(long) of \(drawn.seconds) s")
            check(
                "what cannot be played stands, and is named",
                drawn.stands.map(\.rawValue) == [board.items[3]], "\(drawn.stands)")

            let film = Film(asset)
            // Where the animated picture lies, which is another at every moment.
            let runs = CGRect(x: 120, y: 120, width: 720, height: 540)
            var closest = 255.0
            var (blue, orange, other) = (0, 0, 0)
            var magenta = false
            for tick in 0..<Int(long * 10) {
                let shot = try await film.at(Double(tick) / 10)
                let off = difference(shot, pictures[1], without: runs)
                closest = min(closest, off)
                magenta = magenta || shows(shot, [0xFF, 0x00, 0xFF])
                guard off < 2 else { continue }
                let now = shot.at(480, 390)
                if near(now, runColors[0]) {
                    blue += 1
                } else if near(now, runColors[1]) {
                    orange += 1
                } else {
                    other += 1
                }
            }
            let first = try await film.at(0)
            let last = try await film.at(long - 1 / 120)
            let ends = [difference(first, pictures[0]), difference(last, pictures[2])]
            check(
                "it begins and ends at rest, and each stop is the picture of its frame",
                ends.allSatisfy { $0 < 1.5 } && closest < 1.5,
                "first \(ends[0]), in the middle \(closest), last \(ends[1])")
            check(
                "a brand’s color is that color",
                near(first.at(1500, 200), brand) && near(pictures[0].at(1500, 200), brand),
                "\(first.at(1500, 200)), in the picture \(pictures[0].at(1500, 200))")
            check(
                "an animated picture runs while the movie stands there",
                blue > 1 && orange > 1 && other == 0,
                "\(blue) blue, \(orange) orange, \(other) other"
            )
            check("what lies between the frames is not seen on the way", !magenta, "\(magenta)")
            let bytes = try Data(contentsOf: file)
            let told = ["SmokeCam", "SmokePlace", "Smoke movie", "Lena Orsund", library.url.path]
                .filter { bytes.range(of: Data($0.utf8)) != nil }
            let about = try await asset.load(.metadata)
            check(
                "nothing of the library or a camera is in it",
                told.isEmpty && about.isEmpty && drawn.bytes == bytes.count,
                "\(told), \(about.count) notes, \(drawn.bytes) of \(bytes.count) bytes")

            let folder = library.url.appending(path: "tmp/pictures")
            try? FileManager.default.removeItem(at: file)
            let left = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
            check("a movie taken away leaves nothing behind", left.isEmpty, "\(left)")
            for (command, params) in [
                ("boards.trash", ["ids": [board.id]]),
                ("boards.deleteForever", ["ids": [board.id]]),
                ("items.trash", ["ids": board.items]),
                ("items.deleteForever", ["ids": board.items]),
            ] { _ = try await ask(app, command, params) }
        } catch {
            check("a board is made a movie", false, "\(error)")
        }
    }

    private static let brand: [UInt8] = [0xE4, 0x00, 0x2B]
    private static let runColors: [[UInt8]] = [[0x1B, 0x3C, 0x9E], [0xE8, 0x86, 0x2F]]

    /// Single frames of a movie, in sRGB.
    private struct Film {
        private let maker: AVAssetImageGenerator

        init(_ asset: AVAsset) {
            maker = AVAssetImageGenerator(asset: asset)
            maker.requestedTimeToleranceBefore = .zero
            maker.requestedTimeToleranceAfter = .zero
        }

        func at(_ seconds: Double) async throws -> Sample {
            let image = try await maker.image(
                at: CMTime(seconds: seconds, preferredTimescale: 6000)
            ).image
            let (width, height) = (image.width, image.height)
            var shot = Sample(
                width: width, height: height,
                bytes: [UInt8](repeating: 0, count: width * height * 4))
            let context = CGContext(
                data: &shot.bytes, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            context?.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return shot
        }
    }

    /// How far two pictures of one size are from each other: the mean of every fifth pixel, of 255.
    private static func difference(_ a: Sample, _ b: Sample, without: CGRect = .null) -> Double {
        guard a.width == b.width, a.height == b.height, a.width > 0 else { return 255 }
        var (sum, count) = (0, 0)
        for y in stride(from: 0, to: a.height, by: 5) {
            for x in stride(from: 0, to: a.width, by: 5)
            where !without.contains(CGPoint(x: x, y: y)) {
                let at = (y * a.width + x) * 4
                for part in 0..<3 { sum += abs(Int(a.bytes[at + part]) - Int(b.bytes[at + part])) }
                count += 3
            }
        }
        return Double(sum) / Double(max(1, count))
    }

    private static func shows(_ shot: Sample, _ color: [UInt8]) -> Bool {
        for y in stride(from: 0, to: shot.height, by: 20) {
            for x in stride(from: 0, to: shot.width, by: 20) {
                let at = (y * shot.width + x) * 4
                let off = (0..<3).map { abs(Int(shot.bytes[at + $0]) - Int(color[$0])) }
                if off.allSatisfy({ $0 < 40 }) { return true }
            }
        }
        return false
    }

    private struct MovieBoard {
        var id: String
        /// In the order Present goes.
        var frames: [String]
        /// The photograph, the animated picture, the one between the frames, the video nobody can read,
        /// the brand's color.
        var items: [String]
    }

    /// Three frames of 1600 by 900: a brand's color beside words; an animated picture and the color again,
    /// smaller and lower; a photograph and a video that is none. Between the first two lies a picture that is
    /// on neither.
    private static func movieBoard(_ app: Session) async throws -> MovieBoard {
        func input(_ mime: String, _ bytes: Data) -> [String: Any] {
            ["kind": "data", "mime": mime, "base64": bytes.base64EncodedString()]
        }
        let added = try await ask(
            app, "items.add",
            [
                "inputs": [
                    input("image/jpeg", photographed),
                    input("image/gif", picture(runColors, type: .gif)),
                    input("image/png", picture([[0xFF, 0x00, 0xFF]], type: .png)),
                    input("video/mp4", Data("nothing that anyone could play".utf8)),
                    input("image/png", picture([brand], type: .png)),
                ]
            ])
        let ids = (added["outcomes"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        guard ids.count == 5 else { throw CocoaError(.coderInvalidValue) }
        let made = try await ask(app, "boards.create", ["name": "Smoke movie"])
        let board = (made["board"] as? [String: Any])?["id"] as? String ?? ""
        let frames = (0..<3).map { _ in NodeID.generate().rawValue }
        var nodes: [[String: Any]] = frames.enumerated().map { at, id in
            ["id": id, "x": at * 2000, "y": 0, "w": 1600, "h": 900, "frame": ["title": ""]]
        }
        func put(_ frame: Int, _ x: Int, _ item: Int) -> [String: Any] {
            [
                "frameId": frames[frame], "x": frame * 2000 + x, "y": 100, "w": 600, "h": 450,
                "item": ["itemId": ids[item]],
            ]
        }
        nodes += [
            put(0, 900, 4), put(1, 100, 1), put(2, 100, 0), put(2, 900, 3),
            ["x": 1650, "y": 100, "w": 300, "h": 225, "item": ["itemId": ids[2]]],
            // Where no other frame has anything, so that the second is known by what stands still in it.
            [
                "frameId": frames[1], "x": 3000, "y": 550, "w": 400, "h": 300,
                "item": ["itemId": ids[4]],
            ],
            [
                "frameId": frames[0], "x": 100, "y": 200, "w": 600, "h": 100,
                "text": [
                    "text": "Red, and nothing else", "face": "serif", "size": "l", "bold": false,
                    "align": "left",
                ] as [String: Any],
            ],
        ]
        _ = try await ask(
            app, "boards.applyOps",
            ["id": board, "ops": nodes.map { ["op": "add", "node": $0] as [String: Any] }])
        return MovieBoard(id: board, frames: frames, items: ids)
    }

    /// 800 by 600 of one color, or of each in turn for half a second.
    private static func picture(_ colors: [[UInt8]], type: UTType) -> Data {
        let data = NSMutableData()
        guard
            let out = CGImageDestinationCreateWithData(
                data, type.identifier as CFString, colors.count, nil)
        else { return Data() }
        let forever = [kCGImagePropertyGIFLoopCount: 0]
        CGImageDestinationSetProperties(
            out, [kCGImagePropertyGIFDictionary: forever] as CFDictionary)
        for color in colors {
            guard
                let context = CGContext(
                    data: nil, width: 800, height: 600, bitsPerComponent: 8, bytesPerRow: 3200,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
            else { continue }
            let parts = color.map { Double($0) / 255 }
            context.setFillColor(
                CGColor(srgbRed: parts[0], green: parts[1], blue: parts[2], alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: 800, height: 600))
            guard let image = context.makeImage() else { continue }
            let time = [kCGImagePropertyGIFDelayTime: 0.5]
            CGImageDestinationAddImage(
                out, image, [kCGImagePropertyGIFDictionary: time] as CFDictionary)
        }
        CGImageDestinationFinalize(out)
        return data as Data
    }
}
