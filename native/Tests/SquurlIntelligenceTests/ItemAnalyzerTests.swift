import CoreGraphics
import Foundation
import Testing

@testable import SquurlIntelligence

private struct Broken: Error {}

private struct FailingText: TextRecognizing {
    var method: String { "fake-text" }
    func recognize(_ image: CGImage) async throws -> ImageText { throw Broken() }
}

/// Never finishes and ignores cancellation, like a stuck system call.
private struct StuckVector: ImageVectorizing {
    var method: String { "fake-vector" }
    func vector(for image: CGImage) async throws -> ImageVector {
        await withCheckedContinuation { (_: CheckedContinuation<Void, Never>) in }
        fatalError("unreachable")
    }
}

private struct StuckText: TextRecognizing {
    var method: String { "fake-text" }
    func recognize(_ image: CGImage) async throws -> ImageText {
        await withCheckedContinuation { (_: CheckedContinuation<Void, Never>) in }
        fatalError("unreachable")
    }
}

private struct FixedLabels: ImageClassifying {
    var method: String { "fake-classify" }
    func classify(_ image: CGImage) async throws -> [ClassifierLabel] {
        [ClassifierLabel("map", 0.9)]
    }
}

@Suite struct ItemAnalyzerTests {
    @Test func partsFailOnTheirOwn() async throws {
        let analyzer = ItemAnalyzer(
            textRecognizer: FailingText(), vectorizer: StuckVector(), classifier: FixedLabels(),
            limits: .init(text: 60, vector: 0.5, tags: 60))
        let result = try await analyzer.analyze(image: Fixtures.dots())
        #expect(result.text.failure?.kind == .failed)
        #expect(result.vector.failure?.kind == .timedOut)
        #expect(result.tags.value?.words == ["map"])
        #expect(result.tags.value?.method == "fake-classify/vocab-2/t0.35")
        // The labels come from the same classification.
        #expect(result.labels.value == ["map"])
    }

    @Test func runsOnlyTheRequestedParts() async throws {
        let analyzer = ItemAnalyzer(
            textRecognizer: StuckText(), vectorizer: StuckVector(), classifier: FixedLabels())
        let result = try await analyzer.analyze(image: Fixtures.dots(), parts: .tags)
        #expect(result.text == .skipped)
        #expect(result.vector == .skipped)
        #expect(result.tags.value?.words == ["map"])
    }

    @Test func cancellationEndsTheCall() async throws {
        let analyzer = ItemAnalyzer(
            textRecognizer: StuckText(), vectorizer: StuckVector(), classifier: FixedLabels(),
            limits: .init(text: 3_600, vector: 3_600, tags: 3_600))
        let image = Fixtures.dots()
        let task = Task { try await analyzer.analyze(image: image) }
        task.cancel()
        await #expect(throws: CancellationError.self) { try await task.value }
    }

    @Test func unreadableThumbnailFailsEveryAskedPart() async throws {
        let url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-intelligence-\(UUID().uuidString).png")
        try Data("not an image".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let result = try await ItemAnalyzer().analyze(thumbnailAt: url, parts: [.text, .vector])
        #expect(result.text.failure?.kind == .unreadableImage)
        #expect(result.vector.failure?.kind == .unreadableImage)
        #expect(result.tags == .skipped)
        #expect(result.labels == .skipped)
    }

    @Test func analyzesARealThumbnail() async throws {
        let url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-intelligence-\(UUID().uuidString).png")
        Fixtures.writePNG(
            Fixtures.text([("Squurl poster type", "Helvetica"), ("Second line here", "Helvetica")]),
            to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let analyzer = ItemAnalyzer(limits: .init(text: 300, vector: 300, tags: 300))
        let result = try await analyzer.analyze(thumbnailAt: url)
        let text = try #require(result.text.value)
        #expect(text.text.lowercased().contains("squurl"))
        #expect(text.method == VisionTextRecognizer.method)
        let vector = try #require(result.vector.value)
        #expect(vector.dimension == 768 && vector.method == VisionFeaturePrinter.method)
        let tags = try #require(result.tags.value)
        #expect(tags.words.allSatisfy(TagVocabulary.standard.words.contains))
    }

    @Test func imageInputRefusesHugeDeclaredSizes() throws {
        // A 1x1 PNG header claiming 50000 x 50000 pixels, never decoded.
        var png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        png.append(contentsOf: [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
        png.append(contentsOf: [0x00, 0x00, 0xC3, 0x50, 0x00, 0x00, 0xC3, 0x50, 8, 2, 0, 0, 0])
        png.append(contentsOf: [0, 0, 0, 0])
        let url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-intelligence-\(UUID().uuidString).png")
        try png.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        #expect(throws: AnalysisFailure.self) { try ImageInput.load(url) }
    }

    @Test func imageInputRefusesNonFileURLs() {
        #expect(throws: AnalysisFailure(.unreadableImage, "not a file URL")) {
            try ImageInput.load(URL(string: "https://example.com/a.png")!)
        }
    }

    /// ImageIO opens PDFs too, whatever they are called, and a saved one is a stranger's: only ingest
    /// opens those, behind its door. A picture can be replaced by one at any time.
    @Test func aPDFNamedAsAPictureIsNotOpened() throws {
        let url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: url) }
        var box = CGRect(x: 0, y: 0, width: 200, height: 100)
        let context = try #require(CGContext(url as CFURL, mediaBox: &box, nil))
        context.beginPDFPage(nil)
        context.fill(box)
        context.endPDFPage()
        context.closePDF()
        // ImageIO takes one with a little before it as well.
        let pdf = try Data(contentsOf: url)
        for before in ["", "\n", "\u{FEFF}"] {
            try (Data(before.utf8) + pdf).write(to: url)
            #expect(throws: AnalysisFailure(.unreadableImage, "a PDF")) { try ImageInput.load(url) }
        }
    }

    @Test func boundedDownscalesLargeImages() throws {
        let big = Fixtures.canvas(4_000, 1_000) { _ in }
        let scaled = try ImageInput.bounded(big)
        #expect(scaled.width == ImageInput.maxEdge && scaled.height == 512)
        let small = Fixtures.dots()
        #expect(try ImageInput.bounded(small) === small)
    }
}
