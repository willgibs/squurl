import Foundation
import ImageIO
import SquurlIntelligence
import SquurlModels
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore

/// The real, on-device reading through the core, on pictures made in the test.
@Suite(.serialized) struct AnalysisVisionTests {
    /// Reads for real, which takes a busy Mac longer than the app would wait before it reads again.
    static func vision() -> AnalysisConfiguration {
        AnalysisConfiguration(
            analyzer: VisionPictureAnalyzer(
                analyzer: ItemAnalyzer(limits: .init(text: 300, vector: 300, tags: 300))),
            itemLimit: 900, errorWait: .milliseconds(50), pauseReason: { nil })
    }

    static func close(_ a: Int, _ b: Int) -> Bool {
        let channels = [16, 8, 0].map { abs(((a >> $0) & 0xFF) - ((b >> $0) & 0xFF)) }
        return channels.allSatisfy { $0 <= 24 }
    }

    /// Words drawn on three flat bands (60%, 30%, 10%): done, found by a word, its words read
    /// back, and the palette the three colours in that order.
    @Test func aGeneratedPictureIsReadFoundAndItsPaletteKept() async throws {
        let h = try Harness(analysis: Self.vision())
        try await h.core.start()
        let app = try await h.session()
        let data = Pictures.png(
            width: 1200, height: 800,
            bands: [(0xFFFFFF, 0.6), (0x2050C0, 0.3), (0xD03020, 0.1)],
            words: ["QUOKKA", "LANTERN"])
        let add = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": data.base64EncodedString()]
                ]
            ])
        let id = try #require((add.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        #expect(try await h.waitUntilAnalysed())

        let got = try await app.send("items.get", ["ids": [id]])
        let item = try #require((got.result["items"] as? [[String: Any]])?.first)
        #expect(item["analysis"] as? String == "done")
        let palette = try #require(item["palette"] as? [[String: Any]])
        let colors = palette.compactMap { $0["color"] as? Int }
        let shares = palette.compactMap { $0["share"] as? Int }
        #expect(colors.count >= 3)
        #expect(zip(colors, [0xFFFFFF, 0x2050C0, 0xD03020]).allSatisfy { Self.close($0, $1) })
        #expect(zip(shares, [600, 300, 100]).allSatisfy { abs($0 - $1) <= 50 })
        #expect(shares.reduce(0, +) == 1000)
        print(
            "three bands:",
            palette.map { (String(format: "%06X", $0["color"] as? Int ?? 0), $0["share"] ?? 0) })

        let read = try await app.send("items.imageText", ["ids": [id]])
        let text = try #require((read.result["texts"] as? [[String: Any]])?.first)
        #expect(text["text"] as? String == "QUOKKA\nLANTERN")
        // Two invented words are too few to name a language reliably (NaturalLanguage says
        // Swedish), so only the shape is checked here.
        #expect(text["languages"] is [String])
        #expect(item["imageTextLength"] as? Int == 14)
        let search = try await app.send("items.query", ["filter": ["text": "lantern"]])
        #expect((search.result["rows"] as? [[Any]])?.compactMap { $0.first as? String } == [id])
        let methods = try await h.core.store.analysisMethods(of: ItemID(unchecked: id))
        #expect(methods["text"] == VisionTextRecognizer.method)
        #expect(methods["vector"] == VisionFeaturePrinter.method)
        #expect(methods["tags"]?.hasPrefix(VisionImageClassifier.method) == true)
        #expect(VisionLane.statistics.peak == 1)
        await h.core.stop()
    }

    /// The language is a best guess from the words read: two invented words prove nothing, but
    /// an unmistakable English sentence is named English first.
    @Test func anEnglishSentenceIsNamedEnglishFirst() async throws {
        let h = try Harness(analysis: Self.vision())
        try await h.core.start()
        let app = try await h.session()
        let data = Pictures.png(
            width: 1400, height: 400,
            words: ["The weather is lovely this morning,", "so we will walk down to the river."])
        let add = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": data.base64EncodedString()]
                ]
            ])
        let id = try #require((add.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        #expect(try await h.waitUntilAnalysed())

        let read = try await app.send("items.imageText", ["ids": [id]])
        let text = try #require((read.result["texts"] as? [[String: Any]])?.first)
        let words = (text["text"] as? String ?? "").split(whereSeparator: {
            $0 == " " || $0 == "\n"
        })
        #expect(words.count >= 8)
        #expect((text["languages"] as? [String])?.first == "en")
        await h.core.stop()
    }

    /// Odd pictures end as clean outcomes through the real reading: a 1x1, a very long strip,
    /// a two-frame GIF and bytes that are no picture at all. Nothing crashes or hangs; each
    /// leaves pending, and any text returned is within the contract.
    @Test func oddPicturesEndCleanly() async throws {
        let h = try Harness(analysis: Self.vision())
        try await h.core.start()
        let app = try await h.session()
        let strip = Pictures.png(width: 12_000, height: 40, bands: [(0xFFFFFF, 1)])
        let inputs: [(String, Data)] = [
            ("image/png", Pictures.png(width: 1, height: 1, bands: [(0x336699, 1)])),
            ("image/png", strip),
            ("image/gif", Self.gif(Pictures.png(words: ["FRAME"]), frames: 2)),
            ("image/png", Data("not a picture at all".utf8)),
        ]
        let add = try await app.send(
            "items.add",
            [
                "inputs": inputs.map {
                    ["kind": "data", "mime": $0.0, "base64": $0.1.base64EncodedString()]
                }
            ])
        let ids = (add.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
            $0["id"] as? String
        }
        #expect(try await h.waitUntilAnalysed(300))
        let got = try await app.send("items.get", ["ids": ids])
        let items = try #require(got.result["items"] as? [[String: Any]])
        print("odd pictures:", items.map { [$0["kind"], $0["analysis"], $0["imageTextLength"]] })
        #expect(items.allSatisfy { ["done", "failed", nil].contains($0["analysis"] as? String) })
        let read = try await app.send("items.imageText", ["ids": ids])
        #expect(read.ok)
        for text in read.result["texts"] as? [[String: Any]] ?? [] {
            let value = text["text"] as? String ?? ""
            #expect(!value.isEmpty && value.unicodeScalars.count <= 20_000)
            #expect(!value.unicodeScalars.contains { $0.properties.isBidiControl })
        }
        #expect(VisionLane.statistics.peak == 1)
        await h.core.stop()
    }

    static func gif(_ png: Data, frames: Int) -> Data {
        let source = CGImageSourceCreateWithData(png as CFData, nil)!
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(
            data, UTType.gif.identifier as CFString, frames, nil)!
        for _ in 0..<frames { CGImageDestinationAddImage(destination, image, nil) }
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    /// Thirty pictures added at once, all read, never two Vision requests at a time. Slow, so
    /// it runs when SQUURL_ANALYSIS_STRESS is set (the lane ran it five times in fresh
    /// processes); it prints the seconds per picture.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["SQUURL_ANALYSIS_STRESS"] != nil))
    func thirtyPicturesAtOnce() async throws {
        let h = try Harness(analysis: Self.vision())
        try await h.core.start()
        let app = try await h.session()
        let inputs = (0..<30).map { n -> [String: Any] in
            let data = Pictures.png(
                bands: [(0xFFFFFF, 0.7), (UInt32(0x2050C0 + n), 0.3)], words: ["PICTURE \(n)"])
            return ["kind": "data", "mime": "image/png", "base64": data.base64EncodedString()]
        }
        let start = ContinuousClock.now
        let add = try await app.send("items.add", ["inputs": inputs])
        #expect((add.result["outcomes"] as? [[String: Any]])?.count == 30)
        #expect(try await h.waitUntilAnalysed(600))
        let took = ContinuousClock.now - start
        let info = try await app.send("library.info")
        #expect(info.result["analysisPendingCount"] as? Int == 0)
        let read = try await app.send(
            "items.imageText",
            [
                "ids": (add.result["outcomes"] as? [[String: Any]] ?? []).prefix(20).compactMap {
                    $0["id"]
                }
            ])
        #expect((read.result["texts"] as? [[String: Any]])?.count == 20)
        #expect(VisionLane.statistics.peak == 1)
        print(
            "analysis: 30 pictures in \(took), \(took / 30) per picture, Vision peak \(VisionLane.statistics.peak)"
        )
        await h.core.stop()
    }
}
