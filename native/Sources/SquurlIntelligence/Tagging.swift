import CoreGraphics
import Vision

/// One classifier label and its confidence, as plain data.
public struct ClassifierLabel: Sendable, Equatable {
    public let identifier: String
    public let confidence: Float

    public init(_ identifier: String, _ confidence: Float) {
        self.identifier = identifier
        self.confidence = confidence
    }
}

/// Tags suggested for an image. Empty when the classifier is unsure.
public struct SuggestedTags: Sendable, Equatable, Codable {
    public struct Tag: Sendable, Equatable, Codable {
        /// A word from the vocabulary.
        public let word: String
        /// The strongest supporting label's confidence.
        public let confidence: Float
    }

    public let method: String
    public let tags: [Tag]

    public var words: [String] { tags.map(\.word) }
}

/// Anything that classifies an image. The Vision one is the default; tests inject others.
public protocol ImageClassifying: Sendable {
    var method: String { get }
    func classify(_ image: CGImage) async throws -> [ClassifierLabel]
}

/// Vision's built-in image classifier (`ClassifyImageRequest`, revision 2).
public struct VisionImageClassifier: ImageClassifying {
    public static let method = "vision-classify/r2"
    public var method: String { Self.method }

    public init() {}

    public func classify(_ image: CGImage) async throws -> [ClassifierLabel] {
        let image = try ImageInput.bounded(image)
        let observations = try await VisionLane.run {
            try await ClassifyImageRequest(.revision2).perform(on: image)
        }
        return observations.map { ClassifierLabel($0.identifier, $0.confidence) }
    }
}

/// Maps classifier labels onto the vocabulary. Pure: the same labels give the same tags.
public struct Tagger: Sendable {
    public let vocabulary: TagVocabulary
    /// Label to tag words, inverted from the vocabulary once.
    private let wordsForLabel: [String: [String]]

    public init(vocabulary: TagVocabulary = .standard) {
        self.vocabulary = vocabulary
        var inverted: [String: [String]] = [:]
        for word in vocabulary.words {
            for label in vocabulary.evidence[word] ?? [] {
                inverted[label, default: []].append(word)
            }
        }
        wordsForLabel = inverted
    }

    /// The method tag for tags from a given classifier: classifier, vocabulary version and
    /// threshold.
    public func method(classifier: String) -> String {
        "\(classifier)/vocab-\(vocabulary.version)/t\(vocabulary.threshold)"
    }

    public func tags(from labels: [ClassifierLabel], classifier: String) -> SuggestedTags {
        var strongest: [String: Float] = [:]
        for label in labels
        where label.confidence.isFinite && label.confidence >= vocabulary.threshold {
            for word in wordsForLabel[label.identifier] ?? [] {
                strongest[word] = max(strongest[word] ?? 0, label.confidence)
            }
        }
        let tags =
            strongest
            .sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }
            .prefix(vocabulary.maxTags)
            .map { SuggestedTags.Tag(word: $0.key, confidence: $0.value) }
        return SuggestedTags(method: method(classifier: classifier), tags: tags)
    }
}

/// What a picture shows, as words: the classifier's own labels at confidence 0.5 or more,
/// without eleven labels too general to help, at most 12, the most confident first (equal
/// confidences by name), each underscore read as a space (`stained_glass` is "stained glass").
/// Pure: the same labels give the same words. They are searchable text, never tags.
public enum PictureLabels {
    public static let threshold: Float = 0.5
    public static let maxCount = 12
    /// The longest word kept, in code points (the contract's limit).
    public static let maxLength = 64
    /// Labels that fire on almost every picture (docs/spikes/own-tags.md, option 3).
    public static let general: Set<String> = [
        "art", "container", "material", "outdoor", "structure", "document", "machine", "sky",
        "cloudy", "frame", "decoration",
    ]

    /// What a page of text gets whatever is on it. On a picture it says something; on the first page of
    /// a PDF it says that it is one, and a search for "page" would find every letter and report.
    public static let ofAnyPage: Set<String> = ["printed page"]

    /// The labels that say something of the first page of a PDF.
    public static func ofPage(_ words: [String]) -> [String] {
        words.filter { !ofAnyPage.contains($0) }
    }

    public static func words(from labels: [ClassifierLabel]) -> [String] {
        var strongest: [String: Float] = [:]
        for label in labels
        where label.confidence.isFinite && label.confidence >= threshold
            && !general.contains(label.identifier)
        {
            // A line break is read as a space too: the store joins the words by line feeds.
            let word = String(
                String.UnicodeScalarView(
                    label.identifier.unicodeScalars.map {
                        "_\n\r".unicodeScalars.contains($0) ? " " : $0
                    }
                    .prefix(maxLength)))
            guard !word.isEmpty else { continue }
            strongest[word] = max(strongest[word] ?? 0, label.confidence)
        }
        return
            strongest
            .sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }
            .prefix(maxCount)
            .map(\.key)
    }
}
