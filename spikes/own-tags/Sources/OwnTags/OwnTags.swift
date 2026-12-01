// Spike OT0: runs SquurlIntelligence's classifier and tag mapper over pictures, ONE Vision job at a
// time, and writes one JSON line per picture to stdout. Findings: docs/spikes/own-tags.md.
//
//   own-tags run <folder> <list>   list: one path per line, relative to folder
//   own-tags labels                every classifier label, a tab, and the words it is evidence for
import CoreGraphics
import Foundation
import SquurlIntelligence
import Vision

struct Score: Codable {
    let name: String
    let confidence: Double
}

struct Line: Codable {
    let file: String
    var width = 0
    var height = 0
    var loadMs = 0.0
    var classifyMs = 0.0
    /// Every label at `floor` or more, strongest first.
    var labels: [Score] = []
    /// The standard vocabulary's words for those labels, with its threshold lowered to `floor`
    /// and no cap, so any threshold and cap can be applied afterwards.
    var tags: [Score] = []
    /// The mapper exactly as shipped (`TagVocabulary.standard`).
    var shipped: [Score] = []
    var shippedMethod = ""
    var error: String?
}

@main
struct OwnTags {
    static let floor: Float = 0.1
    static let usage = "usage: own-tags run <folder> <list> | own-tags labels\n"

    static func main() async throws {
        let arguments = CommandLine.arguments
        if arguments.count == 2, arguments[1] == "labels" {
            printLabels()
            return
        }
        guard arguments.count == 4, arguments[1] == "run" else {
            FileHandle.standardError.write(Data(usage.utf8))
            exit(2)
        }
        let folder = URL(fileURLWithPath: arguments[2], isDirectory: true)
        let names = try String(contentsOfFile: arguments[3], encoding: .utf8)
            .split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        let standard = TagVocabulary.standard
        let open = Tagger(
            vocabulary: TagVocabulary(
                version: standard.version, threshold: floor, maxTags: 100,
                evidence: standard.evidence))
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        var failures = 0
        // One picture after another: each classification is awaited before the next starts.
        for (index, name) in names.enumerated() {
            let line = await measure(
                folder.appendingPathComponent(name), as: name, open: open, shipped: Tagger())
            if line.error != nil { failures += 1 }
            print(String(decoding: try encoder.encode(line), as: UTF8.self))
            let note = "\(index + 1)/\(names.count) \(name) \(line.error ?? "")\n"
            FileHandle.standardError.write(Data(note.utf8))
        }
        let summary = "\(names.count) pictures, \(failures) failed\n"
        FileHandle.standardError.write(Data(summary.utf8))
        exit(failures == 0 ? 0 : 1)
    }

    static func measure(_ url: URL, as name: String, open: Tagger, shipped: Tagger) async -> Line {
        var line = Line(file: name)
        let classifier = VisionImageClassifier()
        let clock = ContinuousClock()
        do {
            let start = clock.now
            // The same loader the app uses for an item's thumbnail (bounded, EXIF applied).
            let image = try ImageInput.load(url)
            let loaded = clock.now
            let labels = try await classifier.classify(image)
            line.classifyMs = milliseconds(clock.now - loaded)
            line.loadMs = milliseconds(loaded - start)
            line.width = image.width
            line.height = image.height
            line.labels =
                labels
                .filter { $0.confidence >= floor }
                .sorted { $0.confidence != $1.confidence ? $0.confidence > $1.confidence : $0.identifier < $1.identifier }
                .map { Score(name: $0.identifier, confidence: Double($0.confidence)) }
            line.tags = scores(open.tags(from: labels, classifier: classifier.method))
            let suggested = shipped.tags(from: labels, classifier: classifier.method)
            line.shipped = scores(suggested)
            line.shippedMethod = suggested.method
        } catch {
            line.error = "\(error)"
        }
        return line
    }

    static func scores(_ suggested: SuggestedTags) -> [Score] {
        suggested.tags.map { Score(name: $0.word, confidence: Double($0.confidence)) }
    }

    static func milliseconds(_ duration: Duration) -> Double {
        let parts = duration.components
        return Double(parts.seconds) * 1000 + Double(parts.attoseconds) / 1e15
    }

    static func printLabels() {
        var words: [String: [String]] = [:]
        for (word, labels) in TagVocabulary.standard.evidence {
            for label in labels { words[label, default: []].append(word) }
        }
        for label in ClassifyImageRequest(.revision2).supportedIdentifiers.sorted() {
            print("\(label)\t\((words[label] ?? []).sorted().joined(separator: ","))")
        }
    }
}
