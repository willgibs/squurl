import CoreGraphics
import Foundation
import ImageIO
import Synchronization
import Testing
import UniformTypeIdentifiers

/// The acceptance scenario from docs/guides/collections-for-other-projects.md, against the BUILT
/// `squurl mcp` and the real service and core on a temporary library: one agent builds a
/// collection for an outside project out of a large library, a second agent (another project's,
/// read only) reads it, the first keeps shaping it, and the person can take it all back.
@Suite(.serialized, .enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
struct AgentCollectionsBinaryTests {
    static let refusedSentence =
        "Squurl has not given this agent permission for that. The user can change this in Squurl Settings › Agents."

    /// Ten themes of 25 generated pictures; the first five could help a smart ring website.
    static let themes: [(title: String, slug: String, tags: [String])] = [
        ("Titanium ring on stone", "rings", ["ring", "wearable"]),
        ("Gold band close-up", "jewelry", ["jewelry", "product-shot"]),
        ("Sleep score dashboard", "health", ["health", "dashboard"]),
        ("Hardware launch page", "launch", ["landing-page", "hardware"]),
        ("Quiet sans specimen", "type", ["typography", "minimal"]),
        ("Weeknight pasta", "recipes", ["recipe"]),
        ("Concrete stair", "buildings", ["architecture"]),
        ("Club night poster", "posters", ["poster", "music"]),
        ("Picture book fox", "books", ["illustration", "kids"]),
        ("Racing coupe", "cars", ["automotive"]),
    ]

    @Test func oneAgentCuratesAnotherReads() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        try await Self.seed(rig)

        // 2. The curator: read and organize.
        let curator = try CollectionAgent(rig, "curator")
        defer { curator.stop() }
        let (info, _) = try await rig.pair(
            label: "curator", kind: "agent", scopes: ["read", "organize"]
        ) {
            try await curator.call("library_info")
        }
        #expect((info.structured["library"] as? [String: Any])?["itemCount"] as? Int == 250)
        let (all, pages) = try await curator.everyID([:])
        #expect(all.count == 250 && Set(all).count == 250, "\(all.count) ids in \(pages) pages")
        #expect(pages == 9)
        let summaries = try await curator.summaries(all)
        // The curator looks at what it picks, eight thumbnails a call, each a JPEG.
        let look = try await curator.view(Array(all.prefix(8)), "thumbnail")
        #expect(look.images.count == 8)
        #expect(look.meta.allSatisfy { $0["mime"] as? String == "image/jpeg" })
        let original = try await curator.view([all[0]], "original")
        #expect(original.images.count == 1)
        // And looks over all of them on five sheets, on which the numbers go on.
        let sheets = try await curator.sheets([:])
        #expect(sheets.count == 5)
        let entries = sheets.flatMap { $0.structured["entries"] as? [[String: Any]] ?? [] }
        #expect(entries.compactMap { $0["id"] as? String } == all)
        #expect(entries.compactMap { $0["number"] as? Int } == Array(1...250))
        #expect(
            sheets.allSatisfy { $0.images.count == 1 && !"\($0.structured)".contains(rig.base) })

        let created = try await curator.call(
            "edit_collection", ["action": "create", "name": "Smart ring site"])
        let collectionID = try #require(
            (created.structured["collection"] as? [String: Any])?["id"] as? String, "\(created.raw)"
        )
        let helpful = all.filter { id in
            let tags = summaries[id]?["tags"] as? [String] ?? []
            return !Set(tags).isDisjoint(with: [
                "ring", "jewelry", "health", "landing-page", "typography",
            ])
        }
        #expect(helpful.count == 125)
        var chosen = Array(helpful.prefix(120))
        let organized = try await curator.call(
            "organize_items", ["itemIds": chosen, "addToCollection": collectionID])
        #expect(!organized.isError, "\(organized.structured)")
        // The stated limit is the tool's own: 501 ids are refused before they reach the core.
        let tooMany = try await curator.call(
            "organize_items",
            ["itemIds": Array(repeating: all[0], count: 501), "addToCollection": collectionID])
        #expect(tooMany.error?["code"] as? String == "INVALID", "\(tooMany.structured)")

        // 3. The reader: another project's agent, read only.
        let reader = try CollectionAgent(rig, "reader")
        defer { reader.stop() }
        let (listed, _) = try await rig.pair(label: "reader", kind: "agent", scopes: ["read"]) {
            try await reader.call("list_collections")
        }
        let found = (listed.structured["collections"] as? [[String: Any]])?.first {
            $0["name"] as? String == "Smart ring site"
        }
        #expect(found?["id"] as? String == collectionID)
        let byFifty = try await reader.everyID(["collectionId": collectionID, "limit": 50])
        #expect(Set(byFifty.ids) == Set(chosen) && byFifty.ids.count == 120)
        #expect(byFifty.pages == 3)
        // An exact multiple of the page: the third page's cursor is null, no empty fourth page.
        let byForty = try await reader.everyID(["collectionId": collectionID, "limit": 40])
        #expect(byForty.ids.count == 120 && byForty.pages == 3)
        let records = try await reader.call("get_items", ["ids": Array(chosen.prefix(20))])
        let items = records.structured["items"] as? [[String: Any]] ?? []
        #expect(items.count == 20)
        #expect(
            items.allSatisfy { ($0["collectionIds"] as? [String])?.contains(collectionID) == true })
        let large = try await reader.view(Array(chosen.prefix(8)), "large")
        #expect(large.images.count == 8)
        let resource = try await reader.request(
            "resources/read", ["uri": "squurl://collections/\(collectionID)"])
        let text = ((resource["contents"] as? [[String: Any]])?.first)?["text"] as? String ?? ""
        #expect(Set(jsonObject(text)?["itemIds"] as? [String] ?? []) == Set(chosen))
        // The reader sees the collection at a glance, and the colors of it alone.
        let glance = try await reader.sheets(["collectionId": collectionID])
        #expect(glance.count == 3)
        let shown = glance.flatMap { $0.structured["entries"] as? [[String: Any]] ?? [] }
        #expect(Set(shown.compactMap { $0["id"] as? String }) == Set(chosen))
        let palette = try await reader.call("library_colors", ["collectionId": collectionID])
        #expect(!palette.isError, "\(palette.structured)")
        // Refused, and the library is exactly as it was: the record, the collections, the items.
        let before = try await Self.snapshot(reader, chosen[0])
        for (tool, args) in [
            ("organize_items", ["itemIds": [chosen[0]], "removeFromCollection": collectionID]),
            ("edit_collection", ["action": "delete", "id": collectionID]),
            ("update_item", ["id": chosen[0], "title": "Mine now"]),
            ("trash_items", ["ids": [chosen[0]]]),
        ] as [(String, [String: Any])] {
            let refused = try await reader.call(tool, args)
            #expect(refused.isError && refused.sentence == Self.refusedSentence, "\(tool)")
            #expect(refused.error?["code"] as? String == "SCOPE_DENIED", "\(tool)")
            #expect(!"\(refused.raw)".contains(rig.base), "a path in the refusal of \(tool)")
        }
        #expect(try await Self.snapshot(reader, chosen[0]) == before)
        for answer in [listed.raw, records.raw, resource] as [Any] {
            #expect(!"\(answer)".contains(rig.base), "a path in a reader's answer")
        }
        #expect(Set(try await reader.everyID(["collectionId": collectionID]).ids) == Set(chosen))

        // 4. Shaping on: remove 10, add 5; the reader's next read shows exactly the new set.
        let dropped = Array(chosen.suffix(10))
        let extra = Array(helpful.suffix(5))
        for (key, ids) in [("removeFromCollection", dropped), ("addToCollection", extra)] {
            let changed = try await curator.call(
                "organize_items", ["itemIds": ids, key: collectionID])
            #expect(!changed.isError, "\(changed.structured)")
        }
        chosen = Array(chosen.dropLast(10)) + extra
        #expect(Set(try await reader.everyID(["collectionId": collectionID]).ids) == Set(chosen))

        // 5. One session in the activity list, its reads below it, each with `read`; undo takes
        // the collection away, never an item.
        let mine = try await curator.call("list_activity", ["mine": true])
        let activities = mine.structured["activities"] as? [[String: Any]] ?? []
        #expect(
            activities.prefix(4).map { $0["command"] as? String } == [
                "collections.addItems", "collections.removeItems", "collections.addItems",
                "collections.create",
            ])
        let reads = activities.dropFirst(4)
        #expect(!reads.isEmpty && reads.allSatisfy { $0["read"] is [String: Any] })
        let batches = Set(activities.prefix(4).compactMap { $0["batchId"] as? String })
        #expect(batches.count == 1, "\(batches)")
        let undone = try await curator.call("undo", ["target": try #require(batches.first)])
        #expect(!undone.isError, "\(undone.structured)")
        #expect((undone.structured["undone"] as? [String])?.count == 4)
        try await Self.expectNoCollections(reader)
        #expect(try await reader.everyID([:]).ids.count == 250)

        // Again, then delete it: every item stays; undoing the delete brings it back whole.
        let again = try await curator.call(
            "edit_collection", ["action": "create", "name": "Smart ring site"])
        let againID = try #require(
            (again.structured["collection"] as? [String: Any])?["id"] as? String)
        _ = try await curator.call(
            "organize_items", ["itemIds": chosen, "addToCollection": againID])
        let deleted = try await curator.call(
            "edit_collection", ["action": "delete", "id": againID])
        #expect(deleted.structured["deleted"] as? [String] == [againID], "\(deleted.structured)")
        try await Self.expectNoCollections(reader)
        #expect(try await reader.everyID([:]).ids.count == 250)
        let restored = try await curator.call(
            "undo", ["target": try #require(deleted.structured["activityId"] as? String)])
        #expect(!restored.isError, "\(restored.structured)")
        #expect(Set(try await reader.everyID(["collectionId": againID]).ids) == Set(chosen))

        // 6. A second process of the same paired app, at the same time, and a third label.
        let twin = try CollectionAgent(rig, "curator")
        defer { twin.stop() }
        let firstBatch = try await curator.call(
            "organize_items", ["itemIds": [dropped[0]], "addToCollection": againID])
        let twinBatch = try await twin.call(
            "organize_items", ["itemIds": [dropped[1]], "addToCollection": againID])
        #expect(!firstBatch.isError && !twinBatch.isError, "\(twinBatch.structured)")
        // Both processes write into the client's one current batch (socket.md, Batches).
        let twinBatchID = try #require(twinBatch.structured["batchId"] as? String)
        #expect(firstBatch.structured["batchId"] as? String == twinBatchID)
        #expect(twinBatchID == batches.first)
        let other = try CollectionAgent(rig, "other-project")
        defer { other.stop() }
        let (seen, _) = try await rig.pair(label: "other-project", kind: "agent", scopes: ["read"])
        {
            try await other.call("search_items", ["collectionId": againID, "limit": 100])
        }
        #expect(seen.structured["total"] as? Int == 117, "\(seen.structured)")

        try await Self.measure(rig, curator, all)
        for agent in [curator, reader, twin, other] {
            #expect(await agent.process.finish() == 0)
        }
    }

    /// Two `squurl mcp` processes of one paired app write into the client's one batch, and one
    /// undo of it takes back both processes' changes, never an item.
    @Test func twoProcessesOfOneAppUndoAsOne() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let ids = try await Self.seedFew(rig, 3)
        let first = try CollectionAgent(rig, "curator")
        defer { first.stop() }
        _ = try await rig.pair(label: "curator", kind: "agent", scopes: ["read", "organize"]) {
            try await first.call("library_info")
        }
        let second = try CollectionAgent(rig, "curator")
        defer { second.stop() }
        let created = try await first.call(
            "edit_collection", ["action": "create", "name": "Smart ring site"])
        let id = try #require((created.structured["collection"] as? [String: Any])?["id"])
        let one = try await first.call(
            "organize_items", ["itemIds": [ids[0]], "addToCollection": id])
        let two = try await second.call(
            "organize_items", ["itemIds": [ids[1]], "addToCollection": id])
        let batch = try #require(two.structured["batchId"] as? String, "\(two.structured)")
        #expect(one.structured["batchId"] as? String == batch)
        let undone = try await second.call("undo", ["target": batch])
        let undoneIDs = Set(undone.structured["undone"] as? [String] ?? [])
        for result in [one, two] {
            let made = (result.structured["results"] as? [[String: Any]])?.first?["activityId"]
            #expect(undoneIDs.contains(made as? String ?? "none"), "\(undone.structured)")
        }
        #expect(undoneIDs.count == 3, "\(undone.structured)")
        try await Self.expectNoCollections(first)
        #expect(try await first.everyID([:]).ids.count == 3)
    }

    /// After a collection is deleted and the delete undone, an undo of the batch that made it
    /// skips the delete and its undo and takes the rest back (it once failed with CONFLICT
    /// `changed_since` and left the collection).
    @Test func undoingABatchAfterAnUndoneDelete() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let ids = try await Self.seedFew(rig, 2)
        let agent = try CollectionAgent(rig, "curator")
        defer { agent.stop() }
        _ = try await rig.pair(label: "curator", kind: "agent", scopes: ["read", "organize"]) {
            try await agent.call("library_info")
        }
        let created = try await agent.call(
            "edit_collection", ["action": "create", "name": "Smart ring site"])
        let id = try #require((created.structured["collection"] as? [String: Any])?["id"])
        let added = try await agent.call("organize_items", ["itemIds": ids, "addToCollection": id])
        let deleted = try await agent.call("edit_collection", ["action": "delete", "id": id])
        let restored = try await agent.call(
            "undo", ["target": try #require(deleted.structured["activityId"] as? String)])
        #expect(!restored.isError, "\(restored.structured)")
        let batch = try #require(added.structured["batchId"] as? String)
        let undone = try await agent.call("undo", ["target": batch])
        #expect(!undone.isError, "\(undone.structured)")
        let left = try await agent.call("list_collections")
        #expect((left.structured["collections"] as? [Any])?.isEmpty == true)
        #expect(try await agent.everyID([:]).ids.count == 2)
    }

    /// A few generated pictures, added by the app session; their ids.
    static func seedFew(_ rig: ServiceRig, _ count: Int) async throws -> [String] {
        let folder = rig.base + "/pictures"
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        var inputs: [[String: Any]] = []
        for n in 1...count {
            let path = "\(folder)/few-\(n).jpg"
            try picture(seed: n).write(to: URL(fileURLWithPath: path))
            inputs.append(["kind": "file", "path": path, "title": "Picture \(n)"])
        }
        let added = try await rig.app("items.add", ["inputs": inputs])
        let outcomes = added["outcomes"] as? [[String: Any]] ?? []
        let ids = outcomes.compactMap { $0["id"] as? String }
        #expect(ids.count == count, "\(added)")
        return ids
    }

    /// A known gap in the shim, found by `MCPBinaryTests.aGrantLimitsWhatGetsThrough` under
    /// load: the shim keeps `paused` from the service's `state` control line and refuses on its
    /// own, so a call made just after `clients.setPaused false` has answered can still be
    /// refused as paused until that line has been read. Intermittent: it shows under load.
    @Test func aResumedAgentIsNotRefusedAsPaused() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        try await rig.turnAgentsOn()
        let agent = try CollectionAgent(rig, "resumed")
        defer { agent.stop() }
        let (_, client) = try await rig.pair(label: "resumed", kind: "agent", scopes: ["read"]) {
            try await agent.call("library_info")
        }
        let id = try #require(client["id"] as? String)
        var stale = 0
        for _ in 0..<200 {
            _ = try await rig.app("clients.setPaused", ["id": id, "paused": true])
            let paused = try await agent.call("library_info")
            #expect(paused.isError)
            _ = try await rig.app("clients.setPaused", ["id": id, "paused": false])
            if try await agent.call("library_info").isError { stale += 1 }
        }
        #expect(stale == 0, "refused as paused just after a resume: \(stale) of 200")
    }

    /// What a refused call could have changed: one item's record, every collection, every item.
    static func snapshot(_ agent: CollectionAgent, _ id: String) async throws -> String {
        let record = try await agent.call("get_items", ["ids": [id]])
        let collections = try await agent.call("list_collections")
        let items = try await agent.everyID([:]).ids.sorted()
        let parts: [Any] = [record.structured, collections.structured, items]
        let data = try JSONSerialization.data(withJSONObject: parts, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }

    static func expectNoCollections(_ agent: CollectionAgent) async throws {
        let listed = try await agent.call("list_collections")
        #expect(
            (listed.structured["collections"] as? [Any])?.isEmpty == true, "\(listed.structured)")
    }

    /// The cost of looking. What `view_image` sends per picture at each size, eight per call
    /// (original takes one id); and, for thumbnail and large, what the core holds (its own
    /// `items.media` answer to the app: pixels and file bytes) beside the JPEG the shim sends.
    static func measure(_ rig: ServiceRig, _ agent: CollectionAgent, _ ids: [String]) async throws {
        // All of them on sheets first, once every preview is there.
        var waits = 0
        while try await agent.sheets([:]).contains(where: {
            $0.sentence?.contains("not ready") == true
        }),
            waits < 600
        {
            waits += 1
            try await Task.sleep(for: .milliseconds(100))
        }
        let limitedAtFirst = agent.rateLimited.withLock { $0 }
        let began = ContinuousClock.now
        let sheets = try await agent.sheets([:])
        let took = ContinuousClock.now - began
        let pictures = sheets.flatMap(\.images).map(\.count)
        let lists = try sheets.map {
            try JSONSerialization.data(withJSONObject: $0.structured).count
        }
        let entries = sheets.flatMap { $0.structured["entries"] as? [[String: Any]] ?? [] }
        #expect(entries.count == ids.count && entries.allSatisfy { $0["shows"] == nil })
        #expect(pictures.allSatisfy { $0 < 1_400_000 }, "\(pictures)")
        print(
            "LOOK view_sheet: rate limited \(agent.rateLimited.withLock { $0 } - limitedAtFirst), calls \(sheets.count), items \(entries.count), base64 bytes \(Self.spread(pictures)), list bytes \(Self.spread(lists)), pixels \(sheets.compactMap { $0.structured["sheet"] as? [String: Any] }.map { "\($0["width"] ?? 0)x\($0["height"] ?? 0)" }), took \(took)"
        )
        for size in ["thumbnail", "large", "original"] {
            let step = size == "original" ? 1 : 8
            var calls = 0
            var bytes: [Int] = []
            var edges: [Int] = []
            let limitedBefore = agent.rateLimited.withLock { $0 }
            for start in stride(from: 0, to: ids.count, by: step) {
                let page = Array(ids[start..<min(start + step, ids.count)])
                let result = try await agent.view(page, size)
                calls += result.calls
                bytes += result.images.map(\.count)
                edges += result.meta.map {
                    max($0["width"] as? Int ?? 0, $0["height"] as? Int ?? 0)
                }
            }
            #expect(bytes.count == ids.count, "\(size)")
            let limited = agent.rateLimited.withLock { $0 } - limitedBefore
            print(
                "LOOK view_image \(size): rate limited \(limited), calls \(calls), images \(bytes.count), base64 bytes \(Self.spread(bytes)), long edge \(Self.spread(edges))"
            )
            guard size != "original" else { continue }
            var held: [Int] = []
            var heldEdges: [Int] = []
            for start in stride(from: 0, to: ids.count, by: 50) {
                let media = try await rig.app(
                    "items.media",
                    ["ids": Array(ids[start..<min(start + 50, ids.count)]), "variant": size])
                for entry in media["media"] as? [[String: Any]] ?? [] {
                    held.append(entry["byteSize"] as? Int ?? 0)
                    heldEdges.append(max(entry["width"] as? Int ?? 0, entry["height"] as? Int ?? 0))
                }
            }
            print(
                "LOOK core \(size): files \(held.count), bytes \(Self.spread(held)), long edge \(Self.spread(heldEdges))"
            )
        }
    }

    static func spread(_ values: [Int]) -> String {
        guard let low = values.min(), let high = values.max() else { return "none" }
        return
            "min \(low) mean \(values.reduce(0, +) / values.count) max \(high) total \(values.reduce(0, +))"
    }

    /// 250 generated pictures (three shapes, each larger than `large`) added by the app session
    /// from files, with titles, tags and sources.
    static func seed(_ rig: ServiceRig) async throws {
        let folder = rig.base + "/pictures"
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        for (index, theme) in themes.enumerated() {
            var inputs: [[String: Any]] = []
            for n in 1...25 {
                let path = "\(folder)/\(theme.slug)-\(n).jpg"
                try picture(seed: index * 25 + n).write(to: URL(fileURLWithPath: path))
                inputs.append([
                    "kind": "file", "path": path, "title": "\(theme.title) \(n)",
                    "sourceUrl": "https://example.com/\(theme.slug)/\(n)",
                ])
            }
            let added = try await rig.app("items.add", ["inputs": inputs, "tags": theme.tags])
            let outcomes = added["outcomes"] as? [[String: Any]] ?? []
            #expect(
                outcomes.count == 25 && outcomes.allSatisfy { $0["status"] as? String == "added" })
        }
        try await rig.previewsReady()
    }

    /// A JPEG drawn from `seed`: a gradient, a few shapes and bars like a layout.
    static func picture(seed: Int) throws -> Data {
        let shapes = [(1600, 1200), (1200, 1600), (2400, 1350)]
        let (width, height) = shapes[seed % shapes.count]
        let context = try #require(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        var state = UInt64(seed) &* 6_364_136_223_846_793_005 &+ 1
        func next() -> CGFloat {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return CGFloat(state >> 40) / CGFloat(1 << 24)
        }
        let colors = [next(), next(), next(), 1, next(), next(), next(), 1]
        let gradient = try #require(
            CGGradient(
                colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colorComponents: colors,
                locations: [0, 1], count: 2))
        context.drawLinearGradient(
            gradient, start: .zero, end: CGPoint(x: width, y: height), options: [])
        for _ in 0..<24 {
            context.setFillColor(red: next(), green: next(), blue: next(), alpha: 0.4 + next() / 2)
            let rect = CGRect(
                x: next() * CGFloat(width), y: next() * CGFloat(height),
                width: 20 + next() * CGFloat(width) / 3, height: 8 + next() * CGFloat(height) / 4)
            next() < 0.5 ? context.fillEllipse(in: rect) : context.fill(rect)
        }
        let image = try #require(context.makeImage())
        let data = NSMutableData()
        let destination = try #require(
            CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(
            destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        try #require(CGImageDestinationFinalize(destination))
        return data as Data
    }
}

extension ToolResult {
    /// The base64 text of each `image` content block.
    var images: [String] {
        (raw["content"] as? [[String: Any]] ?? []).compactMap {
            $0["type"] as? String == "image" ? $0["data"] as? String : nil
        }
    }
}

/// `squurl mcp --client <label>` as an agent app drives it. Answers are found by the line's
/// first bytes (the shim sorts keys, so a response starts `{"id":N,`), so pages of images do
/// not make every later wait parse every earlier line.
final class CollectionAgent: Sendable {
    let process: LineProcess
    private let nextID = Mutex(1)

    init(_ rig: ServiceRig, _ label: String) throws {
        process = try rig.launch(["mcp", "--client", label])
        let message: [String: Any] = [
            "jsonrpc": "2.0", "id": 0, "method": "initialize",
            "params": [
                "protocolVersion": "2025-11-25", "capabilities": [:] as [String: Any],
                "clientInfo": ["name": "Scenario", "version": "1"],
            ],
        ]
        let data = try JSONSerialization.data(withJSONObject: message)
        process.send(String(decoding: data, as: UTF8.self))
        process.send(#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
    }

    /// Whether `initialize` has answered: an agent app sends nothing else before it does.
    private let ready = Mutex(false)

    func request(_ method: String, _ params: [String: Any]) async throws -> [String: Any] {
        if !ready.withLock({ $0 }) {
            _ = try await process.line { $0.utf8.prefix(16).starts(with: #"{"id":0,"#.utf8) }
            ready.withLock { $0 = true }
        }
        let id = nextID.withLock { id in
            defer { id += 1 }
            return id
        }
        let message: [String: Any] = [
            "jsonrpc": "2.0", "id": id, "method": method, "params": params,
        ]
        let data = try JSONSerialization.data(withJSONObject: message)
        process.send(String(decoding: data, as: UTF8.self))
        let head = "{\"id\":\(id),"
        // A JSON-RPC error sorts "error" before "id": match it too, so it fails at once.
        let line = try await process.line {
            $0.utf8.prefix(16).starts(with: head.utf8)
                || ($0.hasPrefix(#"{"error":"#) && $0.contains("},\"id\":\(id),\"jsonrpc\""))
        }
        let answer = try #require(jsonObject(line))
        return try #require(answer["result"] as? [String: Any], "\(line.prefix(400))")
    }

    /// How many calls a rate limit (the shim's or the service's) turned away (each waited out and sent again).
    let rateLimited = Mutex(0)

    /// A tool call; one turned away by the rate limit waits `retryAfterMs` and goes again, as the
    /// error tells an agent to.
    func call(_ tool: String, _ arguments: [String: Any] = [:]) async throws -> ToolResult {
        while true {
            let result = ToolResult(
                raw: try await request("tools/call", ["name": tool, "arguments": arguments]))
            let details = result.error?["details"] as? [String: Any]
            guard result.error?["code"] as? String == "RATE_LIMITED" else { return result }
            rateLimited.withLock { $0 += 1 }
            try await Task.sleep(for: .milliseconds(details?["retryAfterMs"] as? Int ?? 100))
        }
    }

    /// Every sheet `view_sheet` has for these conditions, one after the other.
    func sheets(_ conditions: [String: Any]) async throws -> [ToolResult] {
        var sheets: [ToolResult] = []
        var arguments = conditions
        while sheets.count < 100 {
            let sheet = try await call("view_sheet", arguments)
            #expect(!sheet.isError, "\(sheet.structured)")
            sheets.append(sheet)
            guard let cursor = sheet.structured["cursor"] as? String else { break }
            arguments = ["cursor": cursor]
        }
        return sheets
    }

    /// Pages through `search_items` from the first page to the last: every id, and the pages.
    func everyID(_ filter: [String: Any]) async throws -> (ids: [String], pages: Int) {
        var ids: [String] = []
        var pages = 0
        var arguments = filter
        while true {
            let page = try await call("search_items", arguments)
            #expect(!page.isError, "\(page.structured)")
            pages += 1
            ids += MCPBinaryTests.ids(page) ?? []
            guard let cursor = page.structured["cursor"] as? String, pages < 100 else { break }
            arguments =
                filter["limit"].map { ["cursor": cursor, "limit": $0] } ?? ["cursor": cursor]
        }
        return (ids, pages)
    }

    /// Each id's summary, as `search_items` returns it (tags by name), 100 a page.
    func summaries(_ ids: [String]) async throws -> [String: [String: Any]] {
        var byID: [String: [String: Any]] = [:]
        var arguments: [String: Any] = ["limit": 100]
        while true {
            let page = try await call("search_items", arguments)
            for item in page.structured["items"] as? [[String: Any]] ?? [] {
                if let id = item["id"] as? String { byID[id] = item }
            }
            guard let cursor = page.structured["cursor"] as? String else { break }
            arguments = ["cursor": cursor]
        }
        #expect(Set(byID.keys) == Set(ids))
        return byID
    }

    /// `view_image`, asked again for what is still `pending` (as the description tells an agent
    /// to) until nothing is: each picture's base64 and entry, and how many calls it took.
    func view(_ ids: [String], _ size: String) async throws -> (
        images: [String], meta: [[String: Any]], calls: Int
    ) {
        var images: [String] = []
        var meta: [[String: Any]] = []
        var asking = ids
        var calls = 0
        // Ten minutes: a busy Mac takes more than two for what this one takes in seconds.
        while !asking.isEmpty, calls < 1_200 {
            if calls > 0 { try await Task.sleep(for: .milliseconds(500)) }
            let result = try await call("view_image", ["ids": asking, "size": size])
            calls += 1
            #expect(!result.isError, "\(result.structured)")
            images += result.images
            meta += result.structured["images"] as? [[String: Any]] ?? []
            let missing = result.structured["missing"] as? [String] ?? []
            let unavailable = result.structured["unavailable"] as? [Any] ?? []
            #expect(missing.isEmpty && unavailable.isEmpty, "\(result.structured)")
            asking = result.structured["pending"] as? [String] ?? []
        }
        #expect(asking.isEmpty, "never made: \(asking)")
        return (images, meta, calls)
    }

    func stop() { process.stop() }
}
