import CoreGraphics
import Foundation
import ImageIO
import Testing

/// Details as two agent apps use them, against the BUILT `squurl mcp` and the real service and core on
/// a temporary library: one looks at a picture, tries a frame, corrects it by what it is shown, keeps
/// it and finds the picture again by its words; one that may only read is refused.
@Suite(.serialized, .enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
struct AgentDetailsBinaryTests {
    /// What an agent is to point at: a red sign, in fractions of the picture.
    static let sign = CGRect(x: 0.55, y: 0.2, width: 0.2, height: 0.1)

    @Test func anAgentCorrectsItsFrameByWhatItIsShown() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let path = rig.base + "/street.png"
        try Self.street().write(to: URL(fileURLWithPath: path))
        let added = try await rig.app(
            "items.add", ["inputs": [["kind": "file", "path": path, "title": "A street"]]])
        let id = try #require((added["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        // What the person pointed at.
        try await rig.app(
            "details.add",
            [
                "itemId": id, "place": ["x": 0, "y": 0.5, "width": 0.5, "height": 0.5],
                "words": "The wet pavement",
            ])

        let agent = try CollectionAgent(rig, "pointer")
        defer { agent.stop() }
        _ = try await rig.pair(label: "pointer", kind: "agent", scopes: ["read", "organize"]) {
            try await agent.call("library_info")
        }
        _ = try await agent.view([id], "large")

        // A first guess, which cuts the sign off on two sides.
        let guess = CGRect(x: 0.5, y: 0.15, width: 0.2, height: 0.1)
        let tried = try await agent.call("view_image", ["ids": [id], "place": Self.place(guess)])
        let image = try #require(
            (tried.structured["images"] as? [[String: Any]])?.first, "\(tried.structured)")
        let shown = try Self.rect(image["shown"])
        let red = try Self.red(in: try #require(tried.images.first))
        let corrected = CGRect(
            x: shown.minX + red.minX * shown.width, y: shown.minY + red.minY * shown.height,
            width: red.width * shown.width, height: red.height * shown.height)
        for (mine, real) in [
            (corrected.minX, Self.sign.minX), (corrected.minY, Self.sign.minY),
            (corrected.maxX, Self.sign.maxX), (corrected.maxY, Self.sign.maxY),
        ] {
            #expect(abs(mine - real) < 0.004, "\(corrected)")
        }

        let kept = try await agent.call(
            "edit_details",
            [
                "itemId": id,
                "add": [["place": Self.place(corrected), "words": "Lettering on enamel"]],
            ])
        #expect(!kept.isError, "\(kept.structured)")
        #expect(kept.structured["detailCount"] as? Int == 2)
        let found = try await agent.call("search_items", ["text": "enamel"])
        let match =
            (found.structured["items"] as? [[String: Any]])?.first?["matchedDetail"]
            as? [String: Any]
        #expect(match?["snippet"] as? String == "Lettering on enamel", "\(found.structured)")
        let mine = (kept.structured["added"] as? [[String: Any]])?.first?["id"] as? String
        #expect(match?["id"] as? String == mine)

        // Another that may only read sees both, with who made them, and changes neither.
        let reader = try CollectionAgent(rig, "reader")
        defer { reader.stop() }
        let (read, _) = try await rig.pair(label: "reader", kind: "agent", scopes: ["read"]) {
            try await reader.call("get_items", ["ids": [id]])
        }
        let item = (read.structured["items"] as? [[String: Any]])?.first
        let details = item?["details"] as? [[String: Any]] ?? []
        #expect(
            details.map { ($0["madeBy"] as? [String: Any])?["clientKind"] as? String } == [
                "app", "agent",
            ])
        for target in [id, "itm_01JD3V00000000000000000000"] {
            let refused = try await reader.call(
                "edit_details", ["itemId": target, "remove": [mine ?? ""]])
            #expect(refused.error?["code"] as? String == "SCOPE_DENIED")
            #expect(refused.sentence == AgentCollectionsBinaryTests.refusedSentence)
            #expect(!"\(refused.raw)".contains("det_"), "\(refused.raw)")
        }

        // The session goes back whole, and the person's own stays.
        let undone = try await agent.call("undo", ["target": "last_batch"])
        #expect(!undone.isError, "\(undone.structured)")
        let after = try await reader.call("get_items", ["ids": [id]])
        #expect(
            (after.structured["items"] as? [[String: Any]])?.first?["detailCount"] as? Int == 1)
        for answer in [tried, kept, found, read] {
            #expect(!"\(answer.structured)".contains(rig.base), "a path reached the agent")
        }
    }

    /// Fifty in one call: more commands than the service lets through at once, with those before it.
    @Test func aFullCallComesThrough() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let ids = try await AgentCollectionsBinaryTests.seedFew(rig, 3)
        let agent = try CollectionAgent(rig, "many")
        defer { agent.stop() }
        _ = try await rig.pair(label: "many", kind: "agent", scopes: ["read", "organize"]) {
            try await agent.call("library_info")
        }
        let add = (0..<50).map { n in
            [
                "place": ["x": Double(n) / 100, "y": 0.1, "width": 0.1, "height": 0.1],
                "words": "Part \(n)",
            ] as [String: Any]
        }
        for id in ids {
            let made = try await agent.call("edit_details", ["itemId": id, "add": add])
            #expect(!made.isError, "\(made.structured)")
            #expect((made.structured["added"] as? [Any])?.count == 50)
        }
        let more = try await agent.call(
            "edit_details", ["itemId": ids[0], "add": [add[0]]])
        let details = more.error?["details"] as? [String: Any]
        #expect(details?["reason"] as? String == "details_full", "\(more.structured)")
    }

    static func place(_ rect: CGRect) -> [String: Any] {
        ["x": rect.minX, "y": rect.minY, "width": rect.width, "height": rect.height]
    }

    static func rect(_ place: Any?) throws -> CGRect {
        let place = try #require(place as? [String: Double])
        return CGRect(
            x: try #require(place["x"]), y: try #require(place["y"]),
            width: try #require(place["width"]), height: try #require(place["height"]))
    }

    /// Gray, with the red sign.
    static func street() throws -> Data {
        let (width, height) = (2000.0, 1200.0)
        let context = try canvas(Int(width), Int(height))
        context.setFillColor(red: 0.4, green: 0.42, blue: 0.45, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(red: 0.9, green: 0.05, blue: 0.05, alpha: 1)
        context.fill(
            CGRect(
                x: sign.minX * width, y: (1 - sign.maxY) * height, width: sign.width * width,
                height: sign.height * height))
        let data = NSMutableData()
        let to = try #require(
            CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(to, try #require(context.makeImage()), nil)
        try #require(CGImageDestinationFinalize(to))
        return data as Data
    }

    /// Where the red lies in an image, paler parts of it too, in fractions from its top left.
    static func red(in base64: String) throws -> CGRect {
        let data = try #require(Data(base64Encoded: base64))
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let (width, height) = (image.width, image.height)
        let context = try canvas(width, height)
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let bytes = try #require(context.data).assumingMemoryBound(to: UInt8.self)
        var (left, top, right, bottom) = (width, height, 0, 0)
        for y in 0..<height {
            for x in 0..<width {
                let at = y * context.bytesPerRow + x * 4
                guard Int(bytes[at]) - Int(bytes[at + 1]) > 40 else { continue }
                (left, right) = (min(left, x), max(right, x + 1))
                (top, bottom) = (min(top, y), max(bottom, y + 1))
            }
        }
        try #require(right > left && bottom > top)
        return CGRect(
            x: Double(left) / Double(width), y: Double(top) / Double(height),
            width: Double(right - left) / Double(width),
            height: Double(bottom - top) / Double(height))
    }

    private static func canvas(_ width: Int, _ height: Int) throws -> CGContext {
        try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
    }
}
