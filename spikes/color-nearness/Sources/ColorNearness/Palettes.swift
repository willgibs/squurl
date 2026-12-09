import CoreGraphics
import Foundation
import ImageIO
import SquurlCore
import SquurlIngest
import SquurlModels
import SquurlStore

/// One stored palette row, as ingest writes it to `item_colors`.
struct Row: Codable, Sendable { var hex: String, l: Double, a: Double, b: Double, weight: Double }

/// One sample picture: its file, the rows ingest stores, and the contract's palette.
struct Picture: Codable, Sendable {
    var position: Int
    var file: String
    var rows: [Row]
    var entries: [[Int]]  // [color, share]

    /// The contract reading: `share` (thousandths of the six kept colors). Lab from the stored
    /// row of that hex, as the Swift core would read it; OKLab from the hex.
    var byShare: [Entry] {
        entries.map { pair in
            let row = rows.first { ColorMath.parse($0.hex) == pair[0] }!
            return Entry(
                color: pair[0], share: Double(pair[1]), lab: Lab(l: row.l, a: row.a, b: row.b),
                ok: ColorMath.oklab(pair[0]))
        }
    }

    /// The stored reading: `weight`, the cluster's part of the colors the extractor kept.
    var byWeight: [Entry] {
        rows.map { row in
            let c = ColorMath.parse(row.hex)!
            return Entry(
                color: c, share: row.weight * 1000, lab: Lab(l: row.l, a: row.a, b: row.b),
                ok: ColorMath.oklab(c))
        }
    }
}

enum Sample {
    struct Item: Decodable { var position: Int, number: Int }

    /// The curated set in `position` order: `thumbs/<number>.jpg` or `thumbs-3/<number>.jpg`.
    static func files(_ folder: URL) throws -> [(Int, String)] {
        let data = try Data(contentsOf: folder.appending(path: "sample-set.json"))
        return try JSONDecoder().decode([Item].self, from: data).sorted { $0.position < $1.position }
            .map { item in
                let name = ["thumbs", "thumbs-3"].map { "\($0)/\(item.number).jpg" }
                    .first { FileManager.default.fileExists(atPath: folder.appending(path: $0).path) }
                guard let name else { fatalError("no picture for number \(item.number)") }
                return (item.position, name)
            }
    }

    /// Ingest's 256 px thumbnail (SquurlIngest `Rendering.thumbnail`, internal, reproduced
    /// without its pixel budget check): ImageIO, orientation applied, never upscaled.
    static func image(_ url: URL, maxPixel: Int) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
            let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(maxPixel, max(w, h)),
            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceShouldCache: false,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    /// SquurlCore `Palette.entries` (internal), reproduced: equal colors merged, the six
    /// largest kept, renormalized to 1000 by largest remainders, largest first.
    static func entries(_ rows: [Row]) -> [[Int]] {
        var weights: [(color: Int, weight: Double)] = []
        for row in rows {
            guard let c = ColorMath.parse(row.hex), row.weight.isFinite, row.weight > 0 else { continue }
            if let i = weights.firstIndex(where: { $0.color == c }) { weights[i].weight += row.weight } else {
                weights.append((c, row.weight))
            }
        }
        let kept = weights.enumerated().sorted {
            $0.element.weight != $1.element.weight ? $0.element.weight > $1.element.weight : $0.offset < $1.offset
        }.prefix(6).map(\.element)
        let total = kept.reduce(0) { $0 + $1.weight }
        guard total > 0 else { return [] }
        let exact = kept.map { $0.weight / total * 1000 }
        var shares = exact.map { Int($0.rounded(.down)) }
        let order = exact.indices.sorted {
            let (a, b) = (exact[$0] - Double(shares[$0]), exact[$1] - Double(shares[$1]))
            return a != b ? a > b : $0 < $1
        }
        for i in order.prefix(1000 - shares.reduce(0, +)) { shares[i] += 1 }
        return zip(kept, shares).filter { $0.1 > 0 }.map { [$0.0.color, $0.1] }.sorted { $0[1] > $1[1] }
    }

    static func palettes(_ folder: URL) throws -> [Picture] {
        try files(folder).map { position, file in
            guard let thumb = image(folder.appending(path: file), maxPixel: 256) else {
                fatalError("cannot read \(file)")
            }
            let rows = AppearanceExtractor.extract(from: thumb).palette.map {
                Row(hex: $0.hex, l: $0.l, a: $0.a, b: $0.b, weight: $0.weight)
            }
            return Picture(position: position, file: file, rows: rows, entries: entries(rows))
        }
    }
}

/// Marks every picture read, with no text: the palette is ingest's, analysis only gates it.
struct NoTextAnalyzer: PictureAnalyzing {
    var method: String { "spike/none" }
    func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        .done(AnalysisResult(text: "", textMethod: method))
    }
}

/// Imports pictures into a throwaway library in a temporary folder through the real core
/// (`items.add` as data, real ingest) and returns each `items.get` palette as [color, share].
func corePalettes(_ files: [URL]) async throws -> [[[Int]]] {
    let dir = FileManager.default.temporaryDirectory.appending(path: "co0-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = try LibraryStore.create(at: dir.appending(path: "Spike.squurllibrary"), name: "Spike")
    let core = Core(
        store: store, ingest: IngestConfiguration(headerProbeLimit: .seconds(120), pauseReason: { nil }),
        analysis: AnalysisConfiguration(analyzer: NoTextAnalyzer(), idlePoll: .milliseconds(50), pauseReason: { nil }))
    try await core.start()
    let session = try await core.openSession(
        id: store.appClientID, name: "spike", kind: .app, scopes: [.read, .add])
    func send(_ command: String, _ params: [String: Any]) async throws -> [String: Any] {
        let envelope: [String: Any] = ["v": 1, "id": "s", "command": command, "params": params]
        let reply = await session.handle(try JSONSerialization.data(withJSONObject: envelope))
        let json = try JSONSerialization.jsonObject(with: reply) as? [String: Any] ?? [:]
        guard let result = json["result"] as? [String: Any] else { fatalError("\(command): \(json)") }
        return result
    }
    var ids: [String] = []
    for file in files {
        let data = try Data(contentsOf: file)
        let add = try await send(
            "items.add", ["inputs": [["kind": "data", "mime": "image/jpeg", "base64": data.base64EncodedString()]]])
        ids.append(((add["outcomes"] as? [[String: Any]])?.first?["id"] as? String)!)
    }
    let end = ContinuousClock.now + .seconds(300)
    var items: [[String: Any]] = []
    while ContinuousClock.now < end {
        items = (try await send("items.get", ["ids": ids])["items"] as? [[String: Any]]) ?? []
        if items.count == ids.count, items.allSatisfy({ ($0["analysis"] as? String) == "done" }) { break }
        try await Task.sleep(for: .milliseconds(100))
    }
    session.close()
    await core.stop()
    try? store.close()
    return ids.map { id in
        let item = items.first { $0["id"] as? String == id }
        return ((item?["palette"] as? [[String: Any]]) ?? []).map { [$0["color"] as! Int, $0["share"] as! Int] }
    }
}
