import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import Testing

@testable import SquurlMCP

/// `view_image` with a `place`: the part an agent asks for, cut from the preview, and what is said of
/// it. It goes through the same door as every picture.
@Suite struct PicturePartTests {
    let dir: TempDir
    let root: URL

    init() throws {
        dir = try TempDir()
        root = dir.url.appending(path: "Lib.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(
            at: root.appending(path: "derived"), withIntermediateDirectories: true)
    }

    /// Red at the top left, green at the top right, blue at the bottom left, black at the bottom right.
    static func quarters(_ width: Int, _ height: Int) -> Data {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        let (w, h) = (Double(width) / 2, Double(height) / 2)
        for (x, y, r, g, b) in [
            (0.0, h, 1.0, 0.0, 0.0), (w, h, 0, 1, 0), (0, 0, 0, 0, 1), (w, 0, 0, 0, 0),
        ] {
            context.setFillColor(CGColor(srgbRed: r, green: g, blue: b, alpha: 1))
            context.fill(CGRect(x: x, y: y, width: w, height: h))
        }
        let data = NSMutableData()
        let to = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(to, context.makeImage()!, nil)
        CGImageDestinationFinalize(to)
        return data as Data
    }

    /// The pixel at fractions of an image, from its top left.
    static func pixel(_ jpeg: Data, _ x: Double, _ y: Double) throws -> [Int] {
        let source = try #require(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        var bytes = [UInt8](repeating: 0, count: 4)
        try bytes.withUnsafeMutableBytes { raw in
            let context = try #require(
                CGContext(
                    data: raw.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
            let (w, h) = (Double(image.width), Double(image.height))
            context.draw(
                image,
                in: CGRect(
                    x: -(x * w).rounded(.down), y: (y * h).rounded(.down) - h + 1, width: w,
                    height: h))
        }
        return bytes.prefix(3).map { Int($0) }
    }

    private func harness(
        _ data: Data, item: JSON = ["id": "itm_a", "kind": "image", "title": "Quarters"],
        at path: String? = nil, size: (Int, Int) = (400, 200)
    ) throws -> (Harness, FakeLink) {
        let url = root.appending(path: "derived/a.png")
        try data.write(to: url)
        let entry: JSON = [
            "id": "itm_a", "variant": "large", "mime": "image/png", "width": .int(size.0),
            "height": .int(size.1), "byteSize": 10, "path": .string(path ?? url.path),
        ]
        let link = FakeLink(state: .connected(FakeLink.session(root: root.path))) { command, _ in
            command == "items.media"
                ? ["media": [entry], "missing": [], "pending": []]
                : ["items": [item], "missing": []]
        }
        return (Harness(link: { _ in link }), link)
    }

    private func look(_ h: Harness, _ place: JSON) async throws -> (ToolResult, Data, JSON) {
        let result = await h.call("view_image", ["ids": ["itm_a"], "place": place])
        #expect(!result.isError && result.images.count == 1, "\(result.json.serialized())")
        #expect(result.schemaIssues.isEmpty, "\(result.schemaIssues)")
        let jpeg = Data(base64Encoded: result.images.first?["data"]?.string ?? "") ?? Data()
        return (result, jpeg, result.structured["images"]?.array?.first ?? .null)
    }

    /// The green quarter: whole inside its frame, with its neighbors around it, paler.
    @Test func aPartIsShownWithWhatLiesAroundIt() async throws {
        let (h, link) = try harness(Self.quarters(400, 200))
        let (result, jpeg, image) = try await look(
            h, ["x": 0.5, "y": 0, "width": 0.5, "height": 0.5])
        #expect(link.commands == ["items.media", "items.get"])
        #expect(link.sent.withLock { $0.first?.params["variant"] } == "large")
        // 200 by 100 pixels at the top right, and 50 more to the left and below.
        #expect(image["shown"] == ["x": 0.375, "y": 0, "width": 0.625, "height": 0.75])
        #expect(image["pixels"] == ["width": 250, "height": 150])
        #expect(image["width"] == 768 && image["height"] == 461)
        #expect(image["name"] == "Quarters")
        let inside = try Self.pixel(jpeg, 0.6, 0.3)
        #expect(inside[1] > 240 && inside[0] < 15 && inside[2] < 15, "\(inside)")
        let left = try Self.pixel(jpeg, 0.08, 0.3)
        #expect(left[0] > 240 && (130...175).contains(left[1]), "red, paler: \(left)")
        let below = try Self.pixel(jpeg, 0.6, 0.9)
        #expect(below.allSatisfy { (130...175).contains($0) }, "black, paler: \(below)")
        #expect(
            result.summary
                == "Returning 1 image: the frame, and around it, paler, what it leaves out; shown is that part of the picture, in the form of place. Squurl’s preview has 250 by 150 pixels here, enlarged 3.1 times."
        )
    }

    /// The whole picture has nothing around it, and a hair of one is enlarged no more than four times.
    @Test func theLargestAndTheSmallest() async throws {
        let (h, _) = try harness(Self.quarters(1200, 600), size: (1200, 600))
        let (whole, jpeg, image) = try await look(h, ["x": 0, "y": 0, "width": 1, "height": 1])
        #expect(image["shown"] == ["x": 0, "y": 0, "width": 1, "height": 1])
        #expect(image["width"] == 1200 && image["pixels"]?["width"] == 1200)
        #expect(whole.summary.hasSuffix("in the form of place."))
        #expect(try Self.pixel(jpeg, 0.01, 0.01)[0] > 240)
        let (_, _, dot) = try await look(
            h, ["x": 0.999_999, "y": 0.999_999, "width": 0.000_001, "height": 0.000_001])
        #expect(dot["pixels"] == ["width": 9, "height": 9])
        #expect(dot["width"] == 36)
    }

    /// A page of 9,000 pixels is 246 wide in its preview: the blur is not the picture's.
    @Test func aSmallPreviewIsSaidToBeOne() async throws {
        let (h, _) = try harness(
            Self.quarters(246, 1536), item: ["id": "itm_a", "width": 1440, "height": 9000],
            size: (246, 1536))
        let (result, _, _) = try await look(
            h, ["x": 0.25, "y": 0.5, "width": 0.5, "height": 0.02])
        #expect(
            result.summary.hasSuffix(
                " Squurl’s preview has 186 by 93 pixels here, enlarged 4 times; the picture itself has 5.9 times as many each way, so blur here is not the picture’s: give the frame a little room."
            ), "\(result.summary)")
        let (pdf, _) = try harness(
            Self.quarters(1200, 1536), item: ["id": "itm_a", "mime": "application/pdf"],
            size: (1200, 1536))
        let (page, _, _) = try await look(
            pdf, ["x": 0, "y": 0, "width": 1, "height": 1, "page": 1])
        #expect(page.summary.contains("the page itself is sharper, so blur"))
    }

    @Test(
        arguments: [
            (["place": ["x": 0.5, "y": 0, "width": 0.6, "height": 1]], "$.place.width"),
            (["place": ["x": 0, "y": 0, "width": 1, "height": 1, "page": 2]], "$.place.page"),
            (["place": ["x": 0, "y": 0, "width": 1, "height": 1, "at": 2]], "$.place.at"),
            (["place": ["x": 0, "y": 0, "width": 0, "height": 1]], "$.place.width"),
            (["place": ["left": 0, "y": 0, "width": 1, "height": 1]], "$.place.left"),
            (
                ["place": ["x": 0, "y": 0, "width": 1, "height": 1], "size": "original"], "$.size"
            ),
            (
                ["place": ["x": 0, "y": 0, "width": 1, "height": 1], "ids": ["itm_a", "itm_b"]],
                "$.ids"
            ),
        ] as [([String: JSON], String)])
    func aPartThatCannotBeShownIsRefused(_ args: [String: JSON], _ path: String) async throws {
        let (h, link) = try harness(makeImage())
        let result = await h.call(
            "view_image", .object(args.merging(["ids": ["itm_a"]]) { given, _ in given }))
        #expect(result.errorCode == "INVALID", "\(result.json.serialized())")
        #expect(
            result.structured["error"]?["issues"]?.array?.contains { $0["path"]?.string == path }
                == true, "\(result.json.serialized())")
        #expect(link.commands.isEmpty)
    }

    /// Neither a file outside the library nor bytes that are no picture come any further than before.
    @Test func aPartGoesThroughTheSameDoor() async throws {
        let outside = dir.url.appending(path: "secret.png")
        try makeImage().write(to: outside)
        let place: JSON = ["x": 0, "y": 0, "width": 0.5, "height": 0.5]
        for (data, path) in [(makeImage(), outside.path), (Data("%PDF-1.4".utf8), nil)] {
            let (h, _) = try harness(data, at: path)
            let result = await h.call("view_image", ["ids": ["itm_a"], "place": place])
            #expect(result.images.isEmpty)
            #expect(result.structured["unavailable"]?.array?.count == 1)
            #expect(result.summary == "Returning 0 images; 1 that cannot be sent.")
            #expect(!result.json.serialized().contains(dir.url.path))
        }
    }
}
