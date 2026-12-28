import CoreGraphics
import Foundation
import ImageIO
import SquurlIntelligence
import SquurlModels
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// `items.likePicture`: what is like a picture that is not saved, read on this Mac, and that nothing of
/// it stays.
@Suite(.serialized) struct LikePictureTests {
    static let harbor: [(rgb: UInt32, share: Double)] = [(0x2050C0, 0.6), (0xF2EEE4, 0.4)]
    static let orchard: [(rgb: UInt32, share: Double)] = [
        (0xD03020, 0.25), (0x10A040, 0.5), (0xF0D020, 0.25),
    ]

    /// The same picture as another program would write it: smaller, and as a JPEG.
    static func again(_ png: Data, side: Int, as type: UTType = .jpeg) -> Data {
        let source = CGImageSourceCreateWithData(png as CFData, nil)!
        let small = CGImageSourceCreateThumbnailAtIndex(
            source, 0,
            [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: side,
            ] as CFDictionary)!
        let data = NSMutableData()
        let to = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(
            to, small, [kCGImageDestinationLossyCompressionQuality: 0.7] as CFDictionary)
        CGImageDestinationFinalize(to)
        return data as Data
    }

    /// Every file of the library but the database's own, whose pages move by themselves.
    static func files(_ h: Harness) -> Set<String> {
        let all = FileManager.default.enumerator(atPath: h.dir.url.path)?.allObjects ?? []
        return Set(all.compactMap { $0 as? String }.filter { !$0.contains(".sqlite") })
    }

    static func ask(_ session: Session, _ picture: [String: Any], _ more: [String: Any] = [:])
        async throws -> Reply
    {
        try await session.send(
            "items.likePicture", more.merging(["picture": picture]) { $1 })
    }
    static func data(_ bytes: Data) -> [String: Any] {
        ["kind": "data", "base64": bytes.base64EncodedString()]
    }
    static func ids(_ reply: Reply) -> [String] {
        (reply.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
    }

    @Test func findsWhatIsLikeAPictureThatWasNeverSavedAndKeepsNothingOfIt() async throws {
        let h = try Harness(analysis: AnalysisVisionTests.vision())
        try await h.core.start()
        let app = try await h.session()
        let pictures = [
            Pictures.png(width: 600, height: 400, bands: Self.harbor, words: ["HARBOR"]),
            Pictures.png(width: 400, height: 600, bands: Self.orchard, words: ["ORCHARD"]),
        ]
        let add = try await app.send(
            "items.add",
            [
                "inputs": pictures.map {
                    ["kind": "data", "mime": "image/png", "base64": $0.base64EncodedString()]
                }
            ])
        let ids = (add.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        #expect(try await h.waitUntilAnalysed())
        let before = Self.files(h)
        let history = try await app.send("history.list").result["activities"] as? [[String: Any]]

        // Another file of the first picture, from bytes and by its path, which is not in the library.
        let other = Self.again(pictures[0], side: 380)
        let file = h.dir.url.deletingLastPathComponent().appending(path: "\(UUID()).jpg")
        try other.write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        for given in [Self.data(other), ["kind": "file", "path": file.path]] {
            let found = try await Self.ask(app, given)
            #expect(found.ok, "\(found.json)")
            #expect(Self.ids(found) == ids)
            #expect(found.result["state"] as? String == "ready")
            #expect(found.result["same"] == nil)
            let distances = found.result["distances"] as? [Double] ?? []
            print("like a picture that is not saved: \(distances)")
            #expect((distances.first ?? 2) < (distances.last ?? 0) / 2)
            let preview = try #require(found.result["preview"] as? [String: Any])
            #expect([preview["width"] as? Int, preview["height"] as? Int] == [192, 128])
            let small = Data(base64Encoded: preview["base64"] as? String ?? "") ?? Data()
            #expect(MediaProbe.imageSource(small)?.type == UTType.jpeg.identifier)

            // By its look alone: other rows, and the same nearest one.
            let look = try #require(found.result["look"] as? String)
            #expect(look.count <= 8000)
            let again = try await Self.ask(app, ["kind": "look", "look": look], ["limit": 1])
            #expect(Self.ids(again) == [ids[0]] && again.result["preview"] == nil)
            let filtered = try await Self.ask(
                app, ["kind": "look", "look": look], ["filter": ["kinds": ["video"]]])
            #expect(Self.ids(filtered).isEmpty && filtered.result["state"] as? String == "ready")
        }

        // The very file of the second one: named, and first.
        let same = try await Self.ask(app, Self.data(pictures[1]))
        #expect(same.result["same"] as? String == ids[1])
        #expect(Self.ids(same) == [ids[1], ids[0]])

        #expect(Self.files(h) == before)
        #expect(try await app.send("items.query", ["sort": "newest"]).result["total"] as? Int == 2)
        let after = try await app.send("history.list").result["activities"] as? [[String: Any]]
        #expect(
            after?.compactMap { $0["id"] as? String } == history?.compactMap { $0["id"] as? String }
        )
        await h.core.stop()
    }

    /// The item with this very file is named whether or not its picture has been read, and not where
    /// the filter leaves it out.
    @Test func theSameFileIsNamedBeforeItsPictureIsRead() async throws {
        let h = try Harness(
            analysis: AnalysisConfiguration(
                analyzer: OneVector(), errorWait: .milliseconds(50), pauseReason: { .lowPower }))
        let app = try await h.session()
        let bytes = Pictures.png(width: 300, height: 200, bands: Self.harbor)
        let add = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": bytes.base64EncodedString()]
                ]
            ])
        let id = try #require(
            (add.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        let found = try await Self.ask(app, Self.data(bytes))
        #expect(found.result["same"] as? String == id, "\(found.json)")
        #expect(Self.ids(found) == [id])
        #expect(found.result["state"] as? String == "pending")
        let videos = try await Self.ask(app, Self.data(bytes), ["filter": ["kinds": ["video"]]])
        #expect(videos.result["same"] == nil && Self.ids(videos).isEmpty)
        _ = try await app.send("items.trash", ["ids": [id]])
        let gone = try await Self.ask(app, Self.data(bytes))
        #expect(gone.result["same"] == nil && Self.ids(gone).isEmpty)
        await h.core.stop()
    }

    /// Every picture looks alike to it.
    struct OneVector: PictureAnalyzing {
        var method: String { "stub/v1" }
        func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
            .done(AnalysisResult(text: "", textMethod: method))
        }
        func vector(of image: CGImage) async throws -> ImageVector? { SimilarTests.turned(10) }
    }

    /// A PNG that says it is so large, with no pixels to it.
    static func says(_ width: UInt32, _ height: UInt32, interlaced: Bool = false) -> Data {
        var data = Pictures.png(width: 8, height: 8)
        for (at, side) in [(16, width), (20, height)] {
            withUnsafeBytes(of: side.bigEndian) { data.replaceSubrange(at..<at + 4, with: $0) }
        }
        if interlaced { data[28] = 1 }
        // The header's checksum, or it is only a damaged file.
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in data[12..<29] {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = crc & 1 == 1 ? (crc >> 1) ^ 0xEDB8_8320 : crc >> 1 }
        }
        withUnsafeBytes(of: (~crc).bigEndian) { data.replaceSubrange(29..<33, with: $0) }
        return data
    }

    /// Whoever made the file may mean harm: what is no picture, or claims too much, is none.
    @Test func whatIsNoPictureOrClaimsTooMuchFindsNothing() async throws {
        let h = try Harness()
        let app = try await h.session()
        let whole = Pictures.png(width: 300, height: 200, bands: Self.harbor)
        let svg = "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'><rect/></svg>"
        let strange: [(String, Data)] = [
            ("nothing", Data()),
            ("words", Data("hello there".utf8)),
            ("an SVG", Data(svg.utf8)),
            ("an SVG that says what it is", Data("<?xml version='1.0'?>\n\(svg)".utf8)),
            (
                "a PDF",
                Data("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>".utf8)
            ),
            ("a PDF after junk", Data("junk\n%PDF-1.4\n1 0 obj<<>>endobj".utf8)),
            ("a page", Data("<!doctype html><img src=x onerror=alert(1)>".utf8)),
            ("a picture's first bytes", whole.prefix(40)),
            ("a huge picture", Self.says(100_000, 100_000)),
            ("sides whose product is past all numbers", Self.says(0x7FFF_FFFF, 0x7FFF_FFFF)),
            ("one that would be held whole", Self.says(20_000, 20_000, interlaced: true)),
        ]
        for (name, bytes) in strange where !bytes.isEmpty {
            let found = try await Self.ask(app, Self.data(bytes))
            #expect(found.ok, "\(name): \(found.json)")
            #expect(found.result["state"] as? String == "none", "\(name)")
            #expect(Self.ids(found).isEmpty && found.result["look"] == nil, "\(name)")
        }
        // The same guards say it of a file, of whatever name.
        let folder = try TempDir()
        for (index, (name, bytes)) in strange.enumerated() {
            let file = folder.url.appending(path: "\(index).png")
            try bytes.write(to: file)
            let found = try await Self.ask(app, ["kind": "file", "path": file.path])
            #expect(found.result["state"] as? String == "none", "\(name): \(found.json)")
        }
        #expect(try await app.send("items.query", ["sort": "newest"]).result["total"] as? Int == 0)
        await h.core.stop()
    }

    @Test func onlyARegularFileOfABearableSizeIsRead() async throws {
        let h = try Harness()
        let app = try await h.session()
        let folder = try TempDir()
        func ask(_ name: String) async throws -> Reply {
            try await Self.ask(
                app, ["kind": "file", "path": folder.url.appending(path: name).path])
        }
        #expect(mkfifo(folder.url.appending(path: "pipe.png").path, 0o600) == 0)
        try FileManager.default.createDirectory(
            at: folder.url.appending(path: "folder.png"), withIntermediateDirectories: false)
        #expect(try await ask("pipe.png").code == "INVALID")
        #expect(try await ask("folder.png").code == "INVALID")
        #expect(try await ask("gone.png").code == "NOT_FOUND")
        // Larger than is read, and no room on the disk is taken for it.
        let large = folder.url.appending(path: "large.png")
        try Pictures.png(width: 8, height: 8).write(to: large)
        let handle = try FileHandle(forWritingTo: large)
        try handle.truncate(atOffset: UInt64(API.Limits.likeFileMaxBytes) + 1)
        try handle.close()
        #expect(try await ask("large.png").result["state"] as? String == "none")
        await h.core.stop()
    }

    /// One that takes too long to read is no answer, and says that asking again may help.
    @Test func aPictureThatIsNotReadInTimeIsAnError() async throws {
        let h = try Harness(adjust: { $0.decodeLimit = .zero })
        let app = try await h.session()
        let bytes = Pictures.png(width: 3000, height: 3000, bands: Self.orchard)
        let late = try await Self.ask(app, Self.data(bytes))
        #expect(late.code == "INTERNAL", "\(late.json)")
        #expect(late.error["retryable"] as? Bool == true)
        await h.core.stop()
    }

    @Test func aLookIsNothingButWhatWasAnswered() async throws {
        let h = try Harness()
        let app = try await h.session()
        let vector = SimilarTests.turned(10)
        let sha256 = LibraryStore.sha256(of: Data("a".utf8))
        let look = PictureLook(sha256: sha256, vector: vector).sealed
        #expect(PictureLook(look)?.sha256 == sha256)
        #expect(PictureLook(look)?.vector == vector)
        #expect(try await Self.ask(app, ["kind": "look", "look": look]).ok)
        let bytes = Data(base64Encoded: look)!
        for wrong in [bytes.dropLast(), bytes.prefix(64), bytes.dropFirst(), Data(count: 900)] {
            let reply = try await Self.ask(
                app, ["kind": "look", "look": Data(wrong).base64EncodedString()])
            #expect(reply.code == "INVALID", "\(reply.json)")
        }
        await h.core.stop()
    }

    @Test func nobodyButTheAppMayAsk() async throws {
        let h = try Harness()
        for kind in [API.ClientKind.agent, .cli, .extension] {
            let one = try await h.session(kind)
            let reply = try await Self.ask(one, Self.data(Pictures.png(width: 8, height: 8)))
            #expect(reply.code == "SCOPE_DENIED" && reply.reason == "app_only", "\(kind)")
        }
        // The host's own importer is of the app's kind and may name files in its folders alone.
        let importer = try await h.session(options: SessionOptions(fileRoots: [h.dir.url]))
        #expect(
            try await Self.ask(importer, ["kind": "file", "path": "/etc/hosts"]).code
                == "SCOPE_DENIED")
        await h.core.stop()
    }

    /// How near the same picture in another form stays, beside others: SQUURL_LIKE_MEASURE=<folder>.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["SQUURL_LIKE_MEASURE"] != nil))
    func measure() async throws {
        let root = URL(filePath: ProcessInfo.processInfo.environment["SQUURL_LIKE_MEASURE"]!)
        let all =
            FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?
            .allObjects.compactMap { $0 as? URL } ?? []
        let files = all.filter { ["jpg", "jpeg", "png", "webp"].contains($0.pathExtension) }
            .sorted { $0.path < $1.path }.prefix(160)
        let printer = VisionFeaturePrinter()
        func vector(_ bytes: Data) async throws -> ImageVector {
            try await printer.vector(
                for: ImageInput.bounded(try #require(try AskedPicture(bytes)).image))
        }
        var own: [ImageVector] = []
        var forms: [String: [Float]] = [:]
        for file in files {
            let bytes = try Data(contentsOf: file)
            let mine = try await vector(bytes)
            own.append(mine)
            for (name, side, type) in [
                ("png", 1536, UTType.png), ("jpeg", 1536, .jpeg), ("half", 700, .jpeg),
                ("small", 320, .jpeg),
            ] {
                let far = try await vector(Self.again(bytes, side: side, as: type))
                forms[name, default: []].append(mine.distance(to: far) ?? 9)
            }
        }
        for (name, far) in forms {
            let sorted = far.sorted()
            print(
                "MEASURE \(name) middle \(sorted[sorted.count / 2]) p95 \(sorted[sorted.count * 95 / 100]) most \(sorted.last ?? 9)"
            )
        }
        let nearest = own.indices.map { i in
            own.indices.filter { $0 != i }.compactMap { own[i].distance(to: own[$0]) }.min() ?? 9
        }.sorted()
        print(
            "MEASURE others \(files.count): \(nearest.prefix(8)) middle \(nearest[nearest.count / 2]) most \(nearest.last ?? 9)"
        )
    }
}
