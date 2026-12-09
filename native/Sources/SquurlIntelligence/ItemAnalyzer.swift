import CoreGraphics
import Foundation

/// The outcome of one part of an analysis.
public enum PartOutcome<Value: Sendable & Equatable>: Sendable, Equatable {
    case done(Value)
    case failed(AnalysisFailure)
    /// Not asked for.
    case skipped

    public var value: Value? {
        if case .done(let value) = self { value } else { nil }
    }

    public var failure: AnalysisFailure? {
        if case .failed(let failure) = self { failure } else { nil }
    }

    func map<Other: Sendable & Equatable>(_ transform: (Value) -> Other) -> PartOutcome<Other> {
        switch self {
        case .done(let value): .done(transform(value))
        case .failed(let failure): .failed(failure)
        case .skipped: .skipped
        }
    }
}

/// Everything tier 0 works out about one image. Each part carries its own method tag and fails on
/// its own.
public struct ItemAnalysis: Sendable, Equatable {
    public var text: PartOutcome<ImageText>
    public var vector: PartOutcome<ImageVector>
    public var tags: PartOutcome<SuggestedTags>
    /// What the picture shows (`PictureLabels`), from the same classification as `tags`.
    public var labels: PartOutcome<[String]>
}

/// Which parts to run.
public struct AnalysisParts: OptionSet, Sendable, Hashable {
    public let rawValue: Int
    public init(rawValue: Int) { self.rawValue = rawValue }

    public static let text = AnalysisParts(rawValue: 1 << 0)
    public static let vector = AnalysisParts(rawValue: 1 << 1)
    public static let tags = AnalysisParts(rawValue: 1 << 2)
    public static let all: AnalysisParts = [.text, .vector, .tags]
}

/// One call per item: given a thumbnail, runs the parts asked for, one after another, each under its
/// own time limit. This code opens no connection, loads no model of its own and writes nothing; the
/// system frameworks it calls were seen to give the same results with the process's network
/// denied, which does not cover what system services do on their own.
public struct ItemAnalyzer: Sendable {
    public struct Limits: Sendable {
        public var text: Double
        public var vector: Double
        public var tags: Double

        public init(text: Double = 30, vector: Double = 15, tags: Double = 15) {
            self.text = text
            self.vector = vector
            self.tags = tags
        }
    }

    public let textRecognizer: any TextRecognizing
    public let vectorizer: any ImageVectorizing
    public let classifier: any ImageClassifying
    public let tagger: Tagger
    public let limits: Limits

    public init(
        textRecognizer: any TextRecognizing = VisionTextRecognizer(),
        vectorizer: any ImageVectorizing = VisionFeaturePrinter(),
        classifier: any ImageClassifying = VisionImageClassifier(),
        tagger: Tagger = Tagger(), limits: Limits = Limits()
    ) {
        self.textRecognizer = textRecognizer
        self.vectorizer = vectorizer
        self.classifier = classifier
        self.tagger = tagger
        self.limits = limits
    }

    /// Analyzes a thumbnail file made by ingest. Throws only `CancellationError`; every other
    /// problem is a failed part.
    public func analyze(thumbnailAt url: URL, parts: AnalysisParts = .all) async throws
        -> ItemAnalysis
    {
        try Task.checkCancellation()
        let image: CGImage
        do {
            image = try ImageInput.load(url)
        } catch {
            return Self.allFailed(error, parts: parts)
        }
        return try await analyze(image: image, parts: parts)
    }

    /// Analyzes an already decoded image. Throws only `CancellationError`.
    public func analyze(image original: CGImage, parts: AnalysisParts = .all) async throws
        -> ItemAnalysis
    {
        try Task.checkCancellation()
        let image: CGImage
        do {
            image = try ImageInput.bounded(original)
        } catch {
            return Self.allFailed(error, parts: parts)
        }
        let textRecognizer = self.textRecognizer
        let vectorizer = self.vectorizer
        let classifier = self.classifier
        let tagger = self.tagger

        // One part after another: Vision runs one request at a time in the process
        // (`VisionLane`), so side by side the later parts' limits would run out while waiting.
        let text: PartOutcome<ImageText> = await Self.part(parts.contains(.text), limits.text) {
            try await textRecognizer.recognize(image)
        }
        let vector: PartOutcome<ImageVector> = await Self.part(
            parts.contains(.vector), limits.vector
        ) {
            try await vectorizer.vector(for: image)
        }
        // One classification gives both the suggested tags and the labels.
        let classified: PartOutcome<Classified> = await Self.part(
            parts.contains(.tags), limits.tags
        ) {
            let found = try await classifier.classify(image)
            return Classified(
                tags: tagger.tags(from: found, classifier: classifier.method),
                labels: PictureLabels.words(from: found))
        }
        let result = ItemAnalysis(
            text: text, vector: vector, tags: classified.map(\.tags),
            labels: classified.map(\.labels))
        try Task.checkCancellation()
        return result
    }

    private static func part<Value: Sendable & Equatable>(
        _ wanted: Bool, _ seconds: Double, _ work: @escaping @Sendable () async throws -> Value
    ) async -> PartOutcome<Value> {
        guard wanted else { return .skipped }
        do {
            return .done(try await Bounded.run(within: seconds, work))
        } catch let failure as AnalysisFailure {
            return .failed(failure)
        } catch is CancellationError {
            return .failed(AnalysisFailure(.failed, "cancelled"))
        } catch {
            return .failed(AnalysisFailure(.failed, String(describing: error)))
        }
    }

    private static func allFailed(_ error: AnalysisFailure, parts: AnalysisParts) -> ItemAnalysis {
        ItemAnalysis(
            text: parts.contains(.text) ? .failed(error) : .skipped,
            vector: parts.contains(.vector) ? .failed(error) : .skipped,
            tags: parts.contains(.tags) ? .failed(error) : .skipped,
            labels: parts.contains(.tags) ? .failed(error) : .skipped)
    }

    private struct Classified: Sendable, Equatable {
        var tags: SuggestedTags
        var labels: [String]
    }
}
