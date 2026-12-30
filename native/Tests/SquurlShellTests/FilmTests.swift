import AVFoundation
import CoreGraphics
import Foundation
import SquurlCore
import SquurlModels
import Synchronization
import Testing

@testable import SquurlShell

/// Movies made in a web view of no window (`Easel.film`), on a page of the test's own that says what
/// is seen when and lays out the pieces: that the file has every frame, in the place and the color the
/// page has it, that what plays plays, and that nothing stays of one that ended early. What the
/// interface says and lays out is for smoke.
@MainActor @Suite(.serialized, .timeLimit(.minutes(5))) struct FilmTests {
    let dir: TempDir
    var file: URL { dir.url.appending(path: "out/movie.mp4") }

    init() throws {
        dir = try TempDir()
        try dir.write("out/here", Data())
    }

    private struct Media: MediaResolver {
        var files: [String: URL]
        func resolve(_ ref: MediaRef) async -> URL? {
            ref.variant == "original" ? files[ref.id] : nil
        }
    }

    /// `film` as the page answers it, and what `layPiece(at)` does.
    private func painter(
        _ film: String, _ lay: String, files: [String: URL] = [:], limit: Duration = .seconds(240)
    ) throws -> BoardPainter {
        let folder = dir.url.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try """
        <!doctype html><meta charset="utf-8"><style>body { margin: 0 }</style>
        <body><script type="module" src="page.js"></script>
        """.write(to: folder.appending(path: "index.html"), atomically: true, encoding: .utf8)
        try """
        const box = (x, y, w, h, color) =>
          `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;` +
          `background:${color}"></div>`;
        window.squurlPicture = Promise.resolve({
          filmOf: () => JSON.stringify(\(film)),
          layPiece: async (at) => { \(lay); return "true"; },
        });
        """.write(to: folder.appending(path: "page.js"), atomically: true, encoding: .utf8)
        return BoardPainter(
            interfaceRoot: folder, resolver: Media(files: files), limit: limit)
    }

    private static let item = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
    private func sheet(playing: Bool = false) throws -> BoardSheet {
        let node = """
            {"id":"nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4F","x":0,"y":0,"w":10,"h":10,"z":0,
             "item":{"itemId":"\(Self.item)"}}
            """
        let nodes = [try JSONDecoder().decode(API.BoardNode.self, from: Data(node.utf8))]
        var sheet = BoardSheet(nodes: nodes, items: [], records: [])
        sheet.size = BoardSheet.Size(w: 640, h: 360)
        sheet.loops = playing ? [Self.item: 1] : [:]
        return sheet
    }

    /// Two places of 640 by 360 beside each other, red and blue, 40 frames of rest at each and 20 on
    /// the way, over which the second closes.
    private static let two = """
        (() => {
          const piece = (x, from, to) => ({ width: 640, height: 360, zoom: 1, x, y: 0, clear: false,
            frames: [from, to] });
          const layer = (ground, pieces) => ({ ground, pieces, players: [] });
          const still = (at, x) => ({ frames: 40, views: [1, x, 0], over: [0], closed: [1],
            layers: { under: null, over: [layer([255, 255, 255], [at])] } });
          const way = [...Array(20).keys()];
          return { w: 640, h: 360, rate: 60, ratio: devicePixelRatio, frames: 100,
            pieces: [piece(0, 0, 59), piece(-640, 40, 99)],
            legs: [still(0, 0),
              { frames: 20, views: way.flatMap((i) => [1, -640 * (i + 1) / 21, 0]),
                over: way.map(() => -1), closed: way.map(() => 0),
                layers: { under: layer([0, 0, 0], [0, 1]), over: [] } },
              still(1, -640)] };
        })()
        """
    private static let twoLaid = """
        document.body.innerHTML = box(0, 0, 640, 360, ["#ff5a36", "#1f4fd8"][at]) +
          box(40, 30, 100, 50, "#ffffff")
        """

    // MARK: Reading it

    private struct Shot: Sendable {
        var width: Int
        var height: Int
        /// Blue, green, red and nothing.
        var bytes: Data

        func at(_ x: Int, _ y: Int) -> [Int] {
            (0..<3).map { Int(bytes[(y * width + x) * 4 + 2 - $0]) }
        }
    }
    /// Every frame of a movie, as whoever plays it gets it, in sRGB. Not on the main thread, where the
    /// pages of other tests are laid out meanwhile and are given up when they take too long.
    @concurrent nonisolated private func frames(of file: URL) async throws -> [Shot] {
        let asset = AVURLAsset(url: file)
        let track = try #require(try await asset.loadTracks(withMediaType: .video).first)
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(
            track: track,
            outputSettings: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
            ])
        reader.add(output)
        #expect(reader.startReading())
        var shots: [Shot] = []
        while let sample = output.copyNextSampleBuffer() {
            guard let buffer = CMSampleBufferGetImageBuffer(sample) else { continue }
            CVPixelBufferLockBaseAddress(buffer, .readOnly)
            defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
            let (w, h) = (CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer))
            let row = CVPixelBufferGetBytesPerRow(buffer)
            let base = try #require(CVPixelBufferGetBaseAddress(buffer))
            var bytes = Data(capacity: w * h * 4)
            for y in 0..<h { bytes.append(Data(bytes: base + y * row, count: w * 4)) }
            shots.append(Shot(width: w, height: h, bytes: bytes))
        }
        #expect(reader.status == .completed)
        return shots
    }
    private func near(_ a: [Int], _ b: [Int], _ most: Int = 3) -> Bool {
        zip(a, b).allSatisfy { abs($0 - $1) <= most }
    }
    private var left: [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: dir.url.path + "/out")) ?? []
    }

    // MARK: Tests

    @Test func everyFrameIsThereInItsPlaceAndItsColor() async throws {
        let heard = Mutex<[Double]>([])
        let made = try await painter(Self.two, Self.twoLaid).drawMovie(try sheet(), to: file) {
            drawn in heard.withLock { $0.append(drawn.done / drawn.of) }
        }
        #expect(made.width == 640 && made.height == 360 && made.stands.isEmpty)
        #expect(abs(made.seconds - 100.0 / 60) < 0.0001)
        #expect(made.bytes == (try Data(contentsOf: file)).count)
        #expect(!heard.withLock { $0.isEmpty } && heard.withLock { $0 == $0.sorted() })
        let shots = try await frames(of: file)
        #expect(shots.count == 100)
        // A brand's color comes out as it was put in, from the first frame to the last.
        for at in [0, 20, 39] { #expect(near(shots[at].at(400, 200), [255, 90, 54]), "\(at)") }
        for at in [60, 80, 99] { #expect(near(shots[at].at(400, 200), [31, 79, 216]), "\(at)") }
        #expect(near(shots[20].at(90, 55), [255, 255, 255]))
        // Halfway the edge between the two is in the middle.
        let edge = try #require((0..<640).first { shots[49].at($0, 300)[2] > 130 })
        #expect(abs(edge - (640 - 640 * 10 / 21)) <= 2, "\(edge)")
    }

    @Test func theFileSaysItsColorsAndNothingOfWhereItIsFrom() async throws {
        _ = try await painter(Self.two, Self.twoLaid).drawMovie(try sheet(), to: file) { _ in }
        let asset = AVURLAsset(url: file)
        let tracks = try await asset.load(.tracks)
        #expect(tracks.map(\.mediaType) == [.video])
        let track = try #require(tracks.first)
        #expect(try await track.load(.naturalSize) == CGSize(width: 640, height: 360))
        #expect(try await track.load(.nominalFrameRate) == 60)
        let format = try #require(try await track.load(.formatDescriptions).first)
        #expect(CMFormatDescriptionGetMediaSubType(format) == kCMVideoCodecType_H264)
        func said(_ key: CFString) -> String? {
            CMFormatDescriptionGetExtension(format, extensionKey: key) as? String
        }
        #expect(
            said(kCMFormatDescriptionExtension_ColorPrimaries)
                == kCMFormatDescriptionColorPrimaries_ITU_R_709_2 as String)
        #expect(
            said(kCMFormatDescriptionExtension_TransferFunction)
                == kCMFormatDescriptionTransferFunction_sRGB as String)
        #expect(
            said(kCMFormatDescriptionExtension_YCbCrMatrix)
                == kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2 as String)
        #expect(try await asset.load(.metadata).isEmpty)
        let bytes = try Data(contentsOf: file)
        for word in ["Squurl", "squurl", NSUserName(), "/Users"] {
            #expect(bytes.range(of: Data(word.utf8)) == nil, "\(word)")
        }
        #expect(left.sorted() == ["here", "movie.mp4"])
    }

    /// One place whose middle plays: a video with a square corner on top left, and a clear piece over
    /// its lower half.
    private static let playing = """
        ({ w: 640, h: 360, rate: 60, ratio: devicePixelRatio, frames: 90,
          pieces: [
            { width: 640, height: 360, zoom: 2, x: 0, y: 0, clear: false, frames: [0, 89] },
            { width: 400, height: 200, zoom: 2, x: -100, y: -60, clear: true, frames: [0, 89] }],
          legs: [{ frames: 90, views: [2, 0, 0], over: [0], closed: [1], layers: { under: null, over: [
            { ground: [255, 255, 255], pieces: [0], players: [{ item: "\(item)",
              box: { x: 50, y: 30, w: 200, h: 100 }, crop: { x: 0, y: 0, w: 1, h: 1 },
              corners: [0, 20, 20, 20], begins: 0, across: 400, over: 1 }] }] } }] })
        """
    private static let playingLaid = """
        document.documentElement.style.background = at ? "transparent" : "#101010";
        document.body.innerHTML = at ? box(150, 120, 100, 40, "#00aa44") : ""
        """

    /// A clip of 400 by 200 that is dark in its first half and light in its second.
    private func clip(_ name: String, frames: Int = 60) async throws -> URL {
        let url = dir.url.appending(path: name)
        let writer = try FilmWriter(url, width: 400, height: 200, rate: 60)
        for at in 0..<frames {
            let buffer = try writer.buffer()
            CVPixelBufferLockBaseAddress(buffer, [])
            let size = CVPixelBufferGetBytesPerRow(buffer) * 200
            memset(CVPixelBufferGetBaseAddress(buffer), at < frames / 2 ? 60 : 200, size)
            CVPixelBufferUnlockBaseAddress(buffer, [])
            try await writer.add(buffer, at: at)
        }
        try await writer.finish()
        return url
    }

    @Test func whatPlaysRunsRoundInItsPlaceUnderWhatLiesOverIt() async throws {
        let video = try await clip("clip.mp4")
        let made = try await painter(
            Self.playing, Self.playingLaid, files: [Self.item: video]
        ).drawMovie(try sheet(playing: true), to: file) { _ in }
        #expect(made.stands.isEmpty)
        let shots = try await frames(of: file)
        #expect(shots.count == 90)
        // Dark, light, and dark again as it begins anew after 60 frames.
        for (at, light) in [(2, 60), (28, 60), (32, 200), (58, 200), (62, 60), (88, 60)] {
            #expect(near(shots[at].at(200, 80), [light, light, light], 6), "\(at)")
        }
        // Around it is the page, over it what lies there.
        #expect(near(shots[40].at(90, 200), [16, 16, 16]))
        #expect(near(shots[40].at(300, 200), [0, 170, 68], 6))
        // Three round corners and a square one.
        #expect(near(shots[40].at(103, 63), [200, 200, 200], 12))
        for (x, y) in [(496, 63), (103, 256), (496, 256)] {
            #expect(near(shots[40].at(x, y), [16, 16, 16], 12), "\(x), \(y)")
        }
    }

    @Test func aVideoThatCannotBeReadStandsAsItsPicture() async throws {
        let broken = dir.url.appending(path: "broken.mp4")
        try (try Data(contentsOf: try await clip("clip.mp4"))).prefix(700).write(to: broken)
        let made = try await painter(
            Self.playing, Self.playingLaid, files: [Self.item: broken]
        ).drawMovie(try sheet(playing: true), to: file) { _ in }
        #expect(made.stands.map(\.rawValue) == [Self.item])
        let shots = try await frames(of: file)
        #expect(shots.count == 90 && near(shots[40].at(200, 80), [16, 16, 16]))
    }

    @Test func oneThatWouldBeTooLongIsRefusedBeforeAnythingIsDrawn() async throws {
        let long = "({ w: 640, h: 360, rate: 60, ratio: 1, frames: 10801, pieces: [], legs: [] })"
        let painter = try painter(long, "throw new Error('laid out')")
        await #expect(throws: BoardArtistError.tooLong(10801.0 / 60)) {
            _ = try await painter.drawMovie(try sheet(), to: file) { _ in }
        }
        let nothing = try self.painter("null", "throw new Error('laid out')")
        await #expect(throws: BoardArtistError.nothing) {
            _ = try await nothing.drawMovie(try sheet(), to: file) { _ in }
        }
        #expect(left == ["here"])
    }

    /// The pieces of the second place never come: the movie waits for them, and is given up there.
    @Test func stoppedInTheMiddleNothingStays() async throws {
        let painter = try painter(
            Self.two, "if (at === 1) await new Promise(() => {}); \(Self.twoLaid)")
        let heard = Mutex(0)
        let over = Mutex(false)
        let making = Task {
            defer { over.withLock { $0 = true } }
            try await painter.drawMovie(try sheet(), to: file) { _ in heard.withLock { $0 += 1 } }
        }
        while heard.withLock({ $0 }) == 0, !over.withLock({ $0 }) {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(!over.withLock { $0 })
        making.cancel()
        await #expect(throws: (any Error).self) { _ = try await making.value }
        for _ in 0..<200 where left != ["here"] { try await Task.sleep(for: .milliseconds(10)) }
        #expect(left == ["here"])
        // And the next one is made, in a file of its own as each has in the app: the one that was
        // stopped removes its file once more when its page has answered, however late.
        let again = try self.painter(Self.two, Self.twoLaid)
        let next = file.deletingLastPathComponent().appending(path: "next.mp4")
        #expect(try await again.drawMovie(try sheet(), to: next) { _ in }.bytes > 0)
    }

    @Test func aPieceThatFailsEndsIt() async throws {
        let painter = try painter(Self.two, "if (at === 1) throw new Error('no'); \(Self.twoLaid)")
        await #expect(throws: (any Error).self) {
            _ = try await painter.drawMovie(try sheet(), to: file) { _ in }
        }
        for _ in 0..<200 where left != ["here"] { try await Task.sleep(for: .milliseconds(10)) }
        #expect(left == ["here"])
    }

    @Test func aFullDiskIsKnownForOne() {
        let deep = NSError(
            domain: AVFoundationErrorDomain, code: -11800,
            userInfo: [NSUnderlyingErrorKey: NSError(domain: NSPOSIXErrorDomain, code: 28)])
        #expect(FilmWriter.trouble(deep) == .noRoom)
        #expect(
            FilmWriter.trouble(
                NSError(domain: AVFoundationErrorDomain, code: AVError.diskFull.rawValue))
                == .noRoom)
        #expect(FilmWriter.trouble(NSError(domain: NSPOSIXErrorDomain, code: 13)) != .noRoom)
        #expect(FilmWriter.trouble(nil) != .noRoom)
    }
}
