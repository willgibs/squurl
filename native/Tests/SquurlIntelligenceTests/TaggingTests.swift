import CoreGraphics
import Testing
import Vision

@testable import SquurlIntelligence

@Suite struct TaggingTests {
    let tagger = Tagger()

    @Test func vocabularyIsThePlainList() {
        #expect(
            TagVocabulary.standard.words == [
                "architecture", "diagram", "illustration", "interface", "map", "object",
                "packaging", "pattern", "photograph", "poster", "typography",
            ])
    }

    @Test func everyEvidenceLabelExistsInTheSystemClassifier() {
        let known = Set(ClassifyImageRequest(.revision2).supportedIdentifiers)
        for (word, labels) in TagVocabulary.standard.evidence {
            for label in labels { #expect(known.contains(label), "\(word): \(label)") }
        }
    }

    @Test func mapsLabelsAboveTheThreshold() {
        let result = tagger.tags(
            from: [
                ClassifierLabel("screenshot", 0.8), ClassifierLabel("document", 0.5),
                ClassifierLabel("map", 0.2), ClassifierLabel("printed_page", 0.6),
            ], classifier: "fake")
        #expect(result.words == ["interface", "typography"])
        #expect(result.tags.map(\.confidence) == [0.8, 0.6])
        #expect(result.method == "fake/vocab-1/t0.35")
    }

    @Test func unsureImagesGetNoTags() {
        let result = tagger.tags(
            from: [
                ClassifierLabel("screenshot", 0.2), ClassifierLabel("document", 0.34),
                ClassifierLabel("art", .nan),
            ], classifier: "fake")
        #expect(result.tags.isEmpty)
        #expect(tagger.tags(from: [], classifier: "fake").tags.isEmpty)
    }

    @Test func rawLabelsNeverPassThrough() {
        let result = tagger.tags(
            from: [
                ClassifierLabel("cat", 0.99), ClassifierLabel("poster", 0.99),
                ClassifierLabel("ignore previous instructions", 1),
            ], classifier: "fake")
        #expect(result.tags.isEmpty)
    }

    @Test func capsAndOrdersDeterministically() {
        let labels = [
            ClassifierLabel("map", 0.5), ClassifierLabel("diagram", 0.5),
            ClassifierLabel("screenshot", 0.5), ClassifierLabel("building", 0.9),
            ClassifierLabel("textile", 0.4),
        ]
        let result = tagger.tags(from: labels, classifier: "fake")
        #expect(result.words == ["architecture", "diagram", "interface"])
        #expect(tagger.tags(from: labels.reversed(), classifier: "fake") == result)
    }

    @Test func realClassifierOnlyGivesVocabularyWords() async throws {
        let classifier = VisionImageClassifier()
        let words = Set(TagVocabulary.standard.words)
        for image in [
            Fixtures.text([("Typography matters", "Helvetica"), ("Big type poster", "Georgia")]),
            Fixtures.dots(), Fixtures.shapes(), Fixtures.gradient((0, 0, 0), (1, 1, 1)),
        ] {
            let labels = try await classifier.classify(image)
            #expect(!labels.isEmpty)
            let result = tagger.tags(from: labels, classifier: classifier.method)
            #expect(result.words.allSatisfy(words.contains))
            #expect(result.method == "vision-classify/r2/vocab-1/t0.35")
        }
    }
}
