import Testing

@testable import SquurlIntelligence

/// What a picture shows, from injected classifier labels (no Vision here).
@Suite struct PictureLabelsTests {
    @Test func keepsConfidentSpecificLabelsAsWords() {
        let words = PictureLabels.words(from: [
            ClassifierLabel("stained_glass", 0.9), ClassifierLabel("polka_dots", 0.5),
            ClassifierLabel("cat", 0.49), ClassifierLabel("dog", .nan),
            ClassifierLabel("board_game", 0.7),
        ])
        #expect(words == ["stained glass", "board game", "polka dots"])
    }

    @Test func dropsEachOfTheElevenGeneralLabels() {
        let general = [
            "art", "container", "material", "outdoor", "structure", "document", "machine", "sky",
            "cloudy", "frame", "decoration",
        ]
        #expect(PictureLabels.general == Set(general))
        let words = PictureLabels.words(
            from: general.map { ClassifierLabel($0, 0.99) } + [ClassifierLabel("vase", 0.6)])
        #expect(words == ["vase"])
    }

    @Test func keepsTwelveMostConfidentFirstAndEqualOnesByName() {
        // Fourteen labels: `m` (thirteenth, last of the ties by name) and `a` (weakest) drop.
        let names = ["m", "l", "k", "j", "i", "h", "g", "f", "e", "d", "c", "b"]
        var labels = names.map { ClassifierLabel($0, 0.8) }
        labels.append(ClassifierLabel("strongest", 0.95))
        labels.append(ClassifierLabel("a", 0.6))
        let words = PictureLabels.words(from: labels)
        #expect(words.count == 12)
        #expect(words.first == "strongest")
        #expect(words.dropFirst() == ["b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"])
        #expect(!words.contains("m") && !words.contains("a"))
    }

    @Test func nothingConfidentGivesNoWords() {
        #expect(PictureLabels.words(from: []) == [])
        #expect(PictureLabels.words(from: [ClassifierLabel("document", 0.35)]) == [])
    }

    /// Whatever the classifier names, every word is 1 to 64 code points with no line break (the
    /// store joins the words by line feeds), and only finite confidences of 0.5 or more count.
    @Test func oddIdentifiersAndConfidencesStillGiveWordsTheContractAllows() {
        let long = String(repeating: "\u{1F600}", count: 70)
        let words = PictureLabels.words(from: [
            ClassifierLabel("", 0.9), ClassifierLabel("x\r", 0.95), ClassifierLabel("a\nb", 0.9),
            ClassifierLabel(long, 0.8), ClassifierLabel("Vase-2", 1.5),
            ClassifierLabel("inf", .infinity),
            ClassifierLabel("low", -1), ClassifierLabel("art", 0.99), ClassifierLabel("sky_", 0.6),
        ])
        #expect(words == ["Vase-2", "x ", "a b", String(long.unicodeScalars.prefix(64)), "sky "])
        #expect(words.allSatisfy { (1...64).contains($0.unicodeScalars.count) })
        #expect(words.joined(separator: "\n").split(separator: "\n").map(String.init) == words)
    }
}
