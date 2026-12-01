import CoreGraphics
import CoreText
import Foundation
import ImageIO
import Testing

@testable import SquurlMCP

/// `get_items` with `withImageText` adds the text read in each picture, as library text.
@Suite struct ImageTextToolTests {
    static func link() -> FakeLink {
        FakeLink { command, params in
            switch command {
            case "items.get":
                let ids = params["ids"]?.array ?? []
                return ["items": .array(ids.map { ["id": $0, "kind": "image"] }), "missing": []]
            case "items.imageText":
                let ids = params["ids"]?.array?.compactMap(\.string) ?? []
                let texts: [JSON] = ids.filter { $0.hasSuffix("1") }.map {
                    [
                        "id": .string($0), "text": "OPEN STUDIO\nDoors at ten", "truncated": false,
                        "languages": ["en"],
                    ]
                }
                return ["texts": .array(texts), "pending": [], "none": [], "missing": []]
            default: return [:]
            }
        }
    }

    @Test func withImageTextAddsTheTextInBatchesOfTwenty() async throws {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let ids: [JSON] = (0..<25).map { .string("itm_\($0)") }
        let result = await h.call("get_items", ["ids": .array(ids), "withImageText": true])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty)
        let items = result.structured["items"]?.array ?? []
        #expect(items.count == 25)
        let withText = items.filter { $0["imageText"] != nil }.compactMap { $0["id"]?.string }
        #expect(withText == ["itm_1", "itm_11", "itm_21"])
        #expect(items[1]["imageText"] == "OPEN STUDIO\nDoors at ten")
        #expect(items[1]["imageTextTruncated"] == false)
        #expect(items[0]["imageText"] == nil)
        #expect(link.commands == ["items.get", "items.imageText", "items.imageText"])
        #expect(try #require(result.parsedDataBlock) == result.structured)
    }

    @Test func withoutTheOptionNoTextIsAsked() async throws {
        let link = Self.link()
        let h = Harness(link: { _ in link })
        let result = await h.call("get_items", ["ids": ["itm_1"]])
        #expect(result.structured["items"]?.array?.first?["imageText"] == nil)
        #expect(link.commands == ["items.get"])
    }

    @Test func aCoreWithoutTheCommandStillReturnsTheRecords() async throws {
        let link = FakeLink { command, params in
            command == "items.get"
                ? ["items": [["id": "itm_1"]], "missing": []]
                : [
                    "$error": [
                        "code": "UNKNOWN_COMMAND", "message": "unknown command items.imageText",
                    ]
                ]
        }
        let h = Harness(link: { _ in link })
        let result = await h.call("get_items", ["ids": ["itm_1"], "withImageText": true])
        #expect(!result.isError)
        #expect(result.structured["items"]?.array?.count == 1)
        #expect(result.summary.contains("not available"))
    }

    /// The real Swift core reads the picture on this Mac, and `get_items` returns its text.
    @Test func theRealCoreReturnsTheTextReadInThePicture() async throws {
        let fixture = try CoreFixture()
        try await fixture.core.start()
        let (h, _) = try await fixture.harness()
        let added = await h.call(
            "add_items",
            [
                "inputs": [
                    [
                        "kind": "image", "mime": "image/png",
                        "base64": .string(Self.words("KILN OPEN").base64EncodedString()),
                    ]
                ]
            ])
        #expect(!added.isError, "\(added.json.serialized())")
        let id = try #require(added.structured["outcomes"]?.array?.first?["id"])
        let end = ContinuousClock.now + .seconds(120)
        while try await fixture.core.store.analysisPendingCount() > 0, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(50))
        }
        let result = await h.call("get_items", ["ids": [id], "withImageText": true])
        #expect(!result.isError, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        #expect(try #require(result.parsedDataBlock) == result.structured)
        let items = result.structured["items"]?.array ?? []
        #expect(items.count == 1)
        #expect(items.first?["imageText"]?.string == "KILN OPEN")
        #expect(items.first?["analysis"]?.string == "done")
        #expect(!result.summary.contains("not available"))
        await fixture.core.stop()
    }

    /// Black words on white, made in the test.
    static func words(_ text: String) -> Data {
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(
            data: nil, width: 640, height: 200, bitsPerComponent: 8, bytesPerRow: 0, space: space,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 640, height: 200))
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 56, nil)
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(
                string: text,
                attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]))
        context.textPosition = CGPoint(x: 30, y: 80)
        CTLineDraw(line, context)
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }
}
