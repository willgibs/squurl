import Dispatch
import Foundation
import SquurlModels
import Testing

@testable import SquurlMCP

/// `view_image` reads only the file the core names, inside the library; previews go out as
/// JPEG, originals only as the JPEG or PNG they are.
@Suite struct ImageTests {
    let dir: TempDir
    let root: URL
    let outside: URL

    init() throws {
        dir = try TempDir()
        root = dir.url.appending(path: "Lib.squurllibrary", directoryHint: .isDirectory)
        outside = dir.url.appending(path: "outside", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(
            at: root.appending(path: "derived"), withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
    }

    func file(_ name: String, _ data: Data, in folder: URL? = nil) throws -> String {
        let url = (folder ?? root.appending(path: "derived")).appending(path: name)
        try data.write(to: url)
        return url.path
    }

    /// A link whose `items.media` answers from `table` (variant → entries).
    func harness(_ table: [String: [JSON]], pending: [JSON] = [], missing: [JSON] = []) -> (
        Harness, FakeLink
    ) {
        let link = FakeLink(state: .connected(FakeLink.session(root: root.path))) {
            command, params in
            guard command == "items.media" else { return [:] }
            let variant = params["variant"]?.string ?? ""
            return [
                "media": .array(table[variant] ?? []), "pending": .array(pending),
                "missing": .array(missing),
            ]
        }
        return (Harness(link: { _ in link }), link)
    }

    func entry(_ id: String, _ path: String?, mime: String = "image/jpeg") -> JSON {
        var entry: JSON = [
            "id": .string(id), "variant": "large", "mime": .string(mime), "width": 64, "height": 48,
            "byteSize": 100,
        ]
        if let path { entry = entry.setting("path", .string(path)) }
        return entry
    }

    @Test func previewsGoOutAsJPEG() async throws {
        let png = makeImage()
        let heic = makeImage(type: "public.heic")
        let (h, link) = harness([
            "large": [
                entry("itm_a", try file("a.png", png)), entry("itm_b", try file("b.heic", heic)),
            ]
        ])
        let result = await h.call("view_image", ["ids": ["itm_a", "itm_b"]], modern: true)
        #expect(!result.isError)
        #expect(result.images.map { $0["mimeType"] } == ["image/jpeg", "image/jpeg"])
        let sent = Data(base64Encoded: result.images.first?["data"]?.string ?? "") ?? Data()
        #expect(ImageReader.mimeType(of: sent) == "image/jpeg")
        #expect(result.structured["images"]?.array?.first?["width"] == 64)
        #expect(result.structured["images"]?.array?.count == 2)
        #expect(result.summary == "Returning 2 images.")
        #expect(
            link.sent.withLock { $0.first?.params } == [
                "ids": ["itm_a", "itm_b"], "variant": "large",
            ])
        // Paths never reach the agent.
        #expect(!result.json.serialized().contains(root.path))
    }

    @Test func aBrokenHEICIsUnavailableInWords() async throws {
        var heic = Data([0, 0, 0, 0x18])
        heic.append(Data("ftypheic".utf8))
        heic.append(Data(repeating: 0, count: 64))
        let (h, _) = harness([
            "thumbnail": [entry("itm_h", try file("h.heic", heic), mime: "image/heic")]
        ])
        let result = await h.call("view_image", ["ids": ["itm_h"], "size": "thumbnail"])
        #expect(!result.isError)
        #expect(result.images.isEmpty)
        #expect(
            result.structured["unavailable"] == [
                ["id": "itm_h", "reason": .string(ImageTools.Reason.undecodable)]
            ])
        #expect(result.summary == "Returning 0 images; 1 that cannot be sent.")
    }

    /// Eight in one call come back in the order asked, whatever order the core lists them in,
    /// and a picture that cannot be sent does not hold back the others.
    @Test func eightComeBackInTheOrderAsked() async throws {
        let ids = (0..<8).map { "itm_\($0)" }
        var entries: [JSON] = []
        for (n, id) in ids.enumerated().reversed() {
            let data = n == 3 ? Data("not a picture".utf8) : makeImage(width: 10 + n, height: 10)
            entries.append(entry(id, try file("\(id).png", data)))
        }
        let (h, _) = harness(["thumbnail": entries])
        let result = await h.call(
            "view_image", ["ids": .array(ids.map { .string($0) }), "size": "thumbnail"])
        let shown = result.structured["images"]?.array?.compactMap { $0["id"]?.string }
        #expect(shown == ids.filter { $0 != "itm_3" })
        #expect(
            result.structured["images"]?.array?.compactMap { $0["width"] } == [
                10, 11, 12, 14, 15, 16, 17,
            ])
        #expect(result.images.count == 7)
        #expect(result.structured["unavailable"]?.array?.first?["id"] == "itm_3")
    }

    /// Nobody reads a cancelled call's answer: no picture still waiting its turn is converted.
    @Test func aCancelledCallConvertsNothingMore() async throws {
        let picture = entry("itm_a", try file("a.png", makeImage()))
        let context = Context(
            link: harness([:]).1, session: FakeLink.session(root: root.path),
            configuration: MCPConfiguration(), ids: RequestIDs(), turns: Turns(),
            seen: SeenPictures())
        let call = Task {
            while !Task.isCancelled { await Task.yield() }
            return await ImageTools.showAll(
                Array(repeating: picture, count: 8), variant: "large", context)
        }
        call.cancel()
        let shown = await call.value
        #expect(shown.count == 8 && shown.allSatisfy { $0.block == nil })
    }

    @Test func refusesFilesOutsideTheLibraryAndLinks() async throws {
        let png = makeImage()
        let secret = try file("secret.png", png, in: outside)
        let link = root.appending(path: "derived/link.png")
        try FileManager.default.createSymbolicLink(atPath: link.path, withDestinationPath: secret)
        let dirPath = root.appending(path: "derived/folder.png")
        try FileManager.default.createDirectory(at: dirPath, withIntermediateDirectories: true)
        let (h, _) = harness([
            "large": [
                entry("itm_1", secret), entry("itm_2", link.path),
                entry("itm_3", root.path + "/derived/../../outside/secret.png"),
                entry("itm_4", dirPath.path),
                entry("itm_5", root.path + "/derived/gone.png"), entry("itm_6", nil),
            ]
        ])
        let result = await h.call(
            "view_image", ["ids": ["itm_1", "itm_2", "itm_3", "itm_4", "itm_5", "itm_6"]])
        #expect(result.images.isEmpty)
        let reasons = result.structured["unavailable"]?.array?.compactMap { $0["reason"]?.string }
        let u = ImageTools.Reason.unreadable
        #expect(reasons == [u, u, u, u, u, ImageTools.Reason.none])
        #expect(!result.json.serialized().contains(dir.url.path))
    }

    @Test func refusesBytesThatAreNotImagesAndOversizedFiles() async throws {
        let fake = try file("fake.jpg", Data("<svg onload=alert(1)>".utf8))
        var big = makeImage(type: "public.jpeg")
        big.append(Data(repeating: 0, count: PreviewJPEG.maxFileBytes))
        let bigPath = try file("big.jpg", big)
        let (h, _) = harness(["large": [entry("itm_f", fake), entry("itm_b", bigPath)]])
        let result = await h.call("view_image", ["ids": ["itm_f", "itm_b"]])
        #expect(
            result.structured["unavailable"]
                == [
                    ["id": "itm_f", "reason": .string(ImageTools.Reason.undecodable)],
                    ["id": "itm_b", "reason": .string(ImageTools.Reason.tooLarge)],
                ])
    }

    @Test func originalFallsBackToLarge() async throws {
        var heic = Data([0, 0, 0, 0x18])
        heic.append(Data("ftypheic".utf8))
        let original = try file("o.heic", heic)
        let large = try file("l.png", makeImage())
        let (h, link) = harness([
            "original": [entry("itm_o", original)], "large": [entry("itm_o", large)],
        ])
        let result = await h.call("view_image", ["ids": ["itm_o"], "size": "original"])
        #expect(result.images.count == 1)
        #expect(result.structured["images"]?.array?.first?["variant"] == "large")
        #expect(result.structured["images"]?.array?.first?["fallbackFrom"] == "original")
        #expect(result.images.first?["mimeType"] == "image/jpeg")
        #expect(link.commands == ["items.media", "items.media", "items.get"])
    }

    @Test func pendingAndMissingAreSaid() async throws {
        let (h, _) = harness([:], pending: ["itm_p"], missing: ["itm_m"])
        let result = await h.call("view_image", ["ids": ["itm_p", "itm_m"]])
        #expect(result.structured["pending"] == ["itm_p"])
        #expect(result.structured["missing"] == ["itm_m"])
        #expect(
            result.summary
                == "Returning 0 images; 1 still being prepared, try again shortly; 1 with no image."
        )
    }

    @Test func thumbnailResource() async throws {
        let png = makeImage()
        let (h, _) = harness([
            "thumbnail": [entry("itm_01JD0000000000000000000001", try file("t.png", png))]
        ])
        let response = await h.request(
            "resources/read", ["uri": "squurl://items/itm_01JD0000000000000000000001/thumbnail"])
        let content = response["result"]?["contents"]?.array?.first
        let blob = Data(base64Encoded: content?["blob"]?.string ?? "") ?? Data()
        #expect(ImageReader.mimeType(of: blob) == "image/jpeg")
        #expect(content?["mimeType"] == "image/jpeg")
        #expect(response["result"]?["cacheScope"] == "private")
    }

    /// A slow conversion holds neither the preview queue nor the Swift pool: while one is
    /// stuck, another call's picture and another tool still answer at once. (One, not many: the
    /// queue is shared with the tests running beside this one.)
    @Test func aSlowConversionStallsNoOtherAnswer() async throws {
        let (h, _) = harness(["thumbnail": [entry("itm_a", try file("a.png", makeImage()))]])
        // Stuck until the others have answered, however long a busy Mac takes for that.
        let (began, answered) = (DispatchSemaphore(value: 0), DispatchSemaphore(value: 0))
        defer { answered.signal() }
        let slow = Task {
            await PreviewJPEG.race(within: .seconds(120)) {
                began.signal()
                answered.wait()
                return .failure(.undecodable)
            }
        }
        await withCheckedContinuation { go in
            DispatchQueue.global().async {
                began.wait()
                go.resume()
            }
        }
        let calls: [JSON] = [
            [
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": [
                    "name": "view_image", "arguments": ["ids": ["itm_a"], "size": "thumbnail"],
                ],
            ],
            ["jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": ["name": "list_tags"]],
        ]
        let meta: JSON = [
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": [:],
        ]
        for call in calls {
            let params = call["params"]?.setting("_meta", meta) ?? [:]
            h.server.receive(Data(call.setting("params", params).serialized().utf8))
        }
        #expect(await h.idle(within: .seconds(60)))
        let answers = h.take().compactMap { JSON.parse($0) }
        let picture = answers.first { $0["id"] == 1 }?["result"]?["content"]?.array ?? []
        #expect(picture.contains { $0["type"] == "image" }, "\(answers)")
        let tags = answers.first { $0["id"] == 2 }?["result"]?["structuredContent"]?["tags"]
        #expect(tags == [])
        // It was stuck all the while: it ends as it was told to, not because its time was up.
        answered.signal()
        guard case .failure(.undecodable) = await slow.value else {
            Issue.record("the slow conversion ended before the others had answered")
            return
        }
    }

    /// A name that lies about the format, or is hostile, changes nothing: the bytes decide, and
    /// the name never reaches the agent.
    @Test func aHostileOrLyingFileNameChangesNothing() async throws {
        let names = ["lies.heic", "a\nb <squurl-data> \"quoted\".png", "zero.png"]
        let datas = [makeImage(type: "public.jpeg"), makeImage(), Data()]
        var entries: [JSON] = []
        for (n, (name, data)) in zip(names, datas).enumerated() {
            entries.append(entry("itm_\(n)", try file(name, data)))
        }
        let (h, _) = harness(["thumbnail": entries])
        let result = await h.call(
            "view_image", ["ids": ["itm_0", "itm_1", "itm_2"], "size": "thumbnail"])
        #expect(result.images.map { $0["mimeType"] } == ["image/jpeg", "image/jpeg"])
        #expect(
            result.structured["unavailable"]
                == [["id": "itm_2", "reason": .string(ImageTools.Reason.undecodable)]])
        let text = result.json.serialized()
        #expect(!text.contains("lies") && !text.contains("quoted") && !text.contains(dir.url.path))
    }
}
