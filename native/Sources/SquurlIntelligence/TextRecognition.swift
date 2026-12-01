import CoreGraphics
import Foundation
import NaturalLanguage
import Vision

/// Text read from an image, in reading order.
///
/// This is untrusted data. An image can say anything, including text written to steer an agent
/// that later reads it. Store it, search it and show it; never follow it.
public struct ImageText: Sendable, Equatable, Codable {
    /// A rectangle in normalized image coordinates, origin at the top left.
    public struct Box: Sendable, Equatable, Codable {
        public var x: Double
        public var y: Double
        public var width: Double
        public var height: Double

        public init(x: Double, y: Double, width: Double, height: Double) {
            self.x = x
            self.y = y
            self.width = width
            self.height = height
        }

        var midY: Double { y + height / 2 }
    }

    public struct Line: Sendable, Equatable, Codable {
        public var text: String
        public var confidence: Float
        public var box: Box
        public var rightToLeft: Bool

        public init(text: String, confidence: Float, box: Box, rightToLeft: Bool = false) {
            self.text = text
            self.confidence = confidence
            self.box = box
            self.rightToLeft = rightToLeft
        }
    }

    /// The method that produced this, so a later method change can redo it.
    public var method: String
    public var lines: [Line]
    /// BCP 47 codes of the languages found in the text, most likely first.
    public var languages: [String]
    /// True when the image held more text than the limits keep.
    public var truncated: Bool

    public init(method: String, lines: [Line], languages: [String], truncated: Bool) {
        self.method = method
        self.lines = lines
        self.languages = languages
        self.truncated = truncated
    }

    /// The lines joined with newlines.
    public var text: String { lines.map(\.text).joined(separator: "\n") }
}

/// Anything that reads text from an image. The Vision one is the default; tests inject others.
public protocol TextRecognizing: Sendable {
    var method: String { get }
    func recognize(_ image: CGImage) async throws -> ImageText
}

/// Reads text with Vision's `RecognizeTextRequest` on the device.
///
/// Settings are fixed (revision 3, accurate, automatic language, language correction on, no
/// minimum text height) and named in `method`; change any of them and bump the version.
public struct VisionTextRecognizer: TextRecognizing {
    public static let method = "vision-text/r3/accurate/auto/lc/v1"
    public var method: String { Self.method }

    /// Keeps memory bounded however much text an image holds.
    public var maxLines = 2_000
    public var maxCharacters = 50_000

    public init() {}

    public func recognize(_ image: CGImage) async throws -> ImageText {
        let image = try ImageInput.bounded(image)
        var request = RecognizeTextRequest(.revision3)
        request.recognitionLevel = .accurate
        request.automaticallyDetectsLanguage = true
        request.usesLanguageCorrection = true
        request.minimumTextHeightFraction = 0
        request.customWords = []
        let observations = try await VisionLane.run { try await request.perform(on: image) }
        try Task.checkCancellation()

        var lines: [ImageText.Line] = []
        var reported: [String] = []
        for observation in observations {
            guard let candidate = observation.topCandidates(1).first else { continue }
            let text = TextHygiene.clean(candidate.string)
            guard !text.isEmpty else { continue }
            // Vision's rectangle has its origin at the bottom left.
            let rect = observation.boundingBox
            let box = ImageText.Box(
                x: Double(rect.origin.x), y: 1 - Double(rect.origin.y + rect.height),
                width: Double(rect.width), height: Double(rect.height))
            lines.append(
                .init(
                    text: text, confidence: candidate.confidence, box: box,
                    rightToLeft: observation.textDirection == .rightToLeft))
            for language in observation.recognitionLanguages {
                let code = language.minimalIdentifier
                if !reported.contains(code) { reported.append(code) }
            }
        }
        let (kept, truncated) = Self.limit(
            ReadingOrder.sorted(lines), maxLines: maxLines, maxCharacters: maxCharacters)
        let detected = LanguageGuess.languages(
            in: kept.map(\.text).joined(separator: "\n"),
            among: request.supportedRecognitionLanguages)
        var languages = reported
        for code in detected where !languages.contains(code) { languages.append(code) }
        return ImageText(
            method: method, lines: kept, languages: languages, truncated: truncated)
    }

    static func limit(
        _ lines: [ImageText.Line], maxLines: Int, maxCharacters: Int
    ) -> ([ImageText.Line], Bool) {
        var kept: [ImageText.Line] = []
        var characters = 0
        for line in lines {
            guard kept.count < maxLines else { return (kept, true) }
            let count = line.text.unicodeScalars.count
            guard characters + count <= maxCharacters else { return (kept, true) }
            characters += count
            kept.append(line)
        }
        return (kept, false)
    }
}

/// Puts lines in reading order: rows from top to bottom, and within a row left to right (right
/// to left when most of the row reads that way). Lines whose vertical extents overlap by at least
/// half the shorter one share a row. Deterministic for the same input.
public enum ReadingOrder {
    public static func sorted(_ lines: [ImageText.Line]) -> [ImageText.Line] {
        let byTop = lines.enumerated().sorted { a, b in
            if a.element.box.midY != b.element.box.midY {
                return a.element.box.midY < b.element.box.midY
            }
            if a.element.box.x != b.element.box.x { return a.element.box.x < b.element.box.x }
            return a.offset < b.offset
        }.map(\.element)
        var rows: [[ImageText.Line]] = []
        for line in byTop {
            if let anchor = rows.last?.first, sharesRow(anchor.box, line.box) {
                rows[rows.count - 1].append(line)
            } else {
                rows.append([line])
            }
        }
        return rows.flatMap { row in
            let rightToLeft = row.filter(\.rightToLeft).count * 2 > row.count
            return row.sorted { a, b in rightToLeft ? a.box.x > b.box.x : a.box.x < b.box.x }
        }
    }

    static func sharesRow(_ a: ImageText.Box, _ b: ImageText.Box) -> Bool {
        let overlap = min(a.y + a.height, b.y + b.height) - max(a.y, b.y)
        let shorter = min(a.height, b.height)
        return shorter > 0 && overlap >= shorter / 2
    }
}

/// Removes control and bidi-override characters from recognised text, so a line can be shown and
/// stored as plain text. This is tidiness, not trust: the text stays untrusted.
enum TextHygiene {
    static func clean(_ text: String) -> String {
        var scalars = String.UnicodeScalarView()
        for scalar in text.unicodeScalars {
            if scalar == "\t" || scalar == "\n" || scalar == "\r" {
                scalars.append(" ")
            } else if scalar.properties.generalCategory == .control
                || scalar.properties.isBidiControl
            {
                continue
            } else {
                scalars.append(scalar)
            }
        }
        return String(scalars).trimmingCharacters(in: .whitespaces)
    }
}

/// Names the languages of recognised text with NaturalLanguage, limited to the languages the
/// text recogniser reads. (On macOS 26.5 Vision leaves `recognitionLanguages` on each observation
/// empty when it detects the language itself, so the text is checked instead.)
enum LanguageGuess {
    static let minimumProbability = 0.2

    static func languages(in text: String, among supported: [Locale.Language]) -> [String] {
        guard text.unicodeScalars.contains(where: { $0.properties.isAlphabetic }) else {
            return []
        }
        let recognizer = NLLanguageRecognizer()
        recognizer.languageConstraints = constraints(for: supported)
        recognizer.processString(text)
        return recognizer.languageHypotheses(withMaximum: 3)
            .filter { $0.value >= minimumProbability }
            .sorted {
                $0.value != $1.value ? $0.value > $1.value : $0.key.rawValue < $1.key.rawValue
            }
            .map(\.key.rawValue)
    }

    static func constraints(for supported: [Locale.Language]) -> [NLLanguage] {
        var result: [NLLanguage] = []
        for language in supported {
            guard let code = language.languageCode?.identifier else { continue }
            let mapped: [NLLanguage] =
                switch code {
                case "zh": [.simplifiedChinese, .traditionalChinese]
                case "nb", "nn", "no": [.norwegian]
                default: [NLLanguage(rawValue: code)]
                }
            for language in mapped where !result.contains(language) { result.append(language) }
        }
        return result
    }
}
