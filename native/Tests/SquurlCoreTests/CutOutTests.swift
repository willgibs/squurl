import CoreGraphics
import Foundation
import ImageIO
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

/// Finds a disc in the middle of each half of whatever it is shown, the left one larger: what Vision
/// finds is another matter, and not to be had on every Mac.
private struct TwoDiscs: SubjectFinding {
    var none = false

    func subjects(in image: CGImage) async throws -> [Subject] {
        guard !none else { return [] }
        let (w, h) = (image.width, image.height)
        return [(0.25, 0.2), (0.75, 0.1)].compactMap { middle, radius in
            var coverage: [Float] = []
            for y in 0..<h {
                for x in 0..<w {
                    let (dx, dy) = (
                        (Double(x) + 0.5) / Double(w) - middle, (Double(y) + 0.5) / Double(h) - 0.5
                    )
                    coverage.append(hypot(dx, dy) < radius ? 1 : 0)
                }
            }
            return Subject(width: w, height: h, coverage: coverage)
        }
    }
}

/// `items.subjects`, `items.cutout` and the pictures a board with a lifted thing asks for.
@Suite struct CutOutTests {
    private func harness(none: Bool = false) throws -> Harness {
        var analysis = AnalysisConfiguration(
            analyzer: StubAnalyzer(), errorWait: .milliseconds(50), pauseReason: { nil })
        analysis.subjects = TwoDiscs(none: none)
        return try Harness(analysis: analysis)
    }

    private func picture(_ h: Harness, _ app: Session) async throws -> ItemID {
        let bytes = Pictures.png(bands: [(0xB8432F, 0.5), (0x1F6B52, 0.5)])
        let added = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": bytes.base64EncodedString()]
                ]
            ])
        let outcome = try #require((added.result["outcomes"] as? [[String: Any]])?.first)
        try await h.core.ingest.start()
        #expect(await h.core.ingest.waitUntilIdle())
        return try #require(ItemID(outcome["id"] as? String ?? ""))
    }

    private func subjects(_ session: Session, _ params: [String: Any]) async throws
        -> API.ItemsSubjectsResult
    {
        let reply = try await session.send("items.subjects", params)
        #expect(reply.ok, "\(reply.json)")
        let data = try JSONSerialization.data(withJSONObject: reply.result)
        return try APICoders.decoder().decode(API.ItemsSubjectsResult.self, from: data)
    }

    /// How solid a picture is at a share of its width and height, from 0 to 255.
    private func solid(_ file: URL, _ x: Double, _ y: Double) throws -> UInt8 {
        let source = try #require(CGImageSourceCreateWithURL(file as CFURL, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(
            data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        let (w, h) = (Double(image.width), Double(image.height))
        context?.interpolationQuality = .none
        context?.draw(
            image,
            in: CGRect(
                x: -(x * w).rounded(.down), y: -((1 - y) * h).rounded(.down), width: w, height: h))
        return pixel[3]
    }

    /// Places are of the whole picture, whichever part was looked at.
    @Test func thingsAreFoundInAPictureAndInAPartOfIt() async throws {
        let h = try harness()
        let app = try await h.session()
        let id = try await picture(h, app)
        let all = try await subjects(app, ["id": id.rawValue])
        #expect(all.state == .ready && all.subjects.count == 2)
        #expect(abs(all.subjects[0].at.x - 0.25) < 0.02 && abs(all.subjects[1].at.x - 0.75) < 0.02)
        #expect(all.subjects[0].outline.hasPrefix("M") && all.subjects[0].outline.hasSuffix("Z"))
        let half = try await subjects(
            app, ["id": id.rawValue, "crop": ["x": 0.5, "y": 0, "w": 0.5, "h": 1]])
        #expect(half.subjects.count == 2)
        #expect(abs(half.subjects[0].at.x - 0.625) < 0.02)
        #expect(abs(half.subjects[0].crop.w - 0.2) < 0.04)
    }

    @Test func aThingIsCutOutAndItsFileIsAsItWas() async throws {
        let h = try harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read], name: "Reader")
        let id = try await picture(h, app)
        let original = try #require(try await h.core.store.originalFileURL(for: id))
        let before = try Data(contentsOf: original)
        let one: [String: Any] = ["id": id.rawValue, "at": [["x": 0.75, "y": 0.5]]]
        let mine = try await app.send("items.cutout", one)
        #expect(mine.ok && mine.result["path"] == nil, "\(mine.json)")
        let answer = try await agent.send("items.cutout", one)
        let file = URL(filePath: try #require(answer.result["path"] as? String))
        let crop = try #require(answer.result["crop"] as? [String: Double])
        #expect(abs((crop["x"] ?? 0) - 0.65) < 0.04 && abs((crop["w"] ?? 0) - 0.2) < 0.06)
        #expect(try solid(file, 0.5, 0.5) > 250)
        #expect(try solid(file, 0.02, 0.02) < 5)
        #expect(try Data(contentsOf: original) == before)
        let beside = try await app.send(
            "items.cutout", ["id": id.rawValue, "at": [["x": 0.5, "y": 0.02]]])
        #expect((beside.error["details"] as? [String: Any])?["reason"] as? String == "no_subject")
    }

    /// What a board shows is made when it is asked for, once, and again when it has gone.
    @Test func aBoardsCutOutIsMadeAgainWhenItIsMissing() async throws {
        let h = try harness()
        let app = try await h.session()
        let id = try await picture(h, app)
        let ask = try #require(CutOutAsk(variant: "cutout.512.0.25005000"))
        let file = try #require(await h.core.cutouts.picture(id, ask))
        #expect(file.path.contains("/derived/"))
        // As large as the picture, so that it lies where the picture did.
        #expect(try solid(file, 0.25, 0.5) > 250)
        #expect(try solid(file, 0.75, 0.5) < 5)
        let made = try file.resourceValues(forKeys: [.contentModificationDateKey])
        let again = try #require(await h.core.cutouts.picture(id, ask))
        #expect(again == file)
        #expect(
            try again.resourceValues(forKeys: [.contentModificationDateKey])
                .contentModificationDate == made.contentModificationDate)
        try FileManager.default.removeItem(at: file)
        #expect(await h.core.cutouts.picture(id, ask) != nil)
        let nowhere = try #require(CutOutAsk(variant: "cutout.512.0.50000100"))
        #expect(await h.core.cutouts.picture(id, nowhere) == nil)
    }

    @Test func nothingToLiftIsSaidAndIsNoFault() async throws {
        let h = try harness(none: true)
        let app = try await h.session()
        let id = try await picture(h, app)
        let found = try await subjects(app, ["id": id.rawValue])
        #expect(found.state == .ready && found.subjects.isEmpty)
    }

    /// A lifted place is in the library's file, and is still lifted when that is opened again.
    @Test func whatIsLiftedStaysLifted() async throws {
        let h = try harness()
        let app = try await h.session()
        let id = try await picture(h, app)
        let made = try await app.send("boards.create", ["name": "Lamps", "itemIds": [id.rawValue]])
        let board = try #require((made.result["board"] as? [String: Any])?["id"] as? String)
        let node = try #require((made.result["nodes"] as? [[String: Any]])?.first?["id"] as? String)
        let lift: [String: Any] = [
            "at": [["x": 0.25, "y": 0.5]], "from": ["x": 0, "y": 0, "w": 0.5, "h": 1],
        ]
        let crop = ["x": 0.05, "y": 0.3, "w": 0.4, "h": 0.4]
        let set =
            ["op": "set", "id": node, "set": ["item": ["crop": crop, "lift": lift]]]
            as [String: Any]
        #expect(try await app.send("boards.applyOps", ["id": board, "ops": [set]]).ok)
        await h.core.stop()
        try await h.core.store.close()
        let later = try Harness(reopening: h.dir)
        let reply = try await later.session().send("boards.get", ["id": board])
        let item = (reply.result["nodes"] as? [[String: Any]])?.first?["item"] as? [String: Any]
        #expect(item?["lift"] as? NSDictionary == lift as NSDictionary)
        #expect(item?["crop"] as? NSDictionary == crop as NSDictionary)
    }

    @Test(arguments: [
        "cutout.512", "cutout.0.0", "cutout.9999.0", "cutout.512.0.2500", "cutout.512.0.2500500",
        "cutout.512.1", "cutout.512.0.25005000.", "cutout.512.0.2500+000", "thumb256",
    ])
    func anAddressThatSaysNothingIsNone(_ variant: String) {
        #expect(CutOutAsk(variant: variant) == nil)
    }
}
