import SquurlModels
import Testing

@testable import SquurlStore

/// The cuts of the activity record's sentences; the mock has the same tests by the same names
/// (packages/core-mock/src/sentences.test.ts).
@Suite("a name in a sentence is cut by characters") struct ActivityNameCutTests {
    let a58 = String(repeating: "a", count: 58)
    let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
    let flag = "\u{1F1E8}\u{1F1ED}"
    let accented = "e\u{0301}"

    @Test("a family emoji at the cut stays whole") func familyEmoji() {
        let cut = ActivitySentence.createdCollection(a58 + family + "xyz")
        #expect(
            cut.unicodeScalars.elementsEqual(
                ("Created collection " + a58 + family + "…").unicodeScalars))
    }

    @Test("a flag at the cut stays whole") func flagAtTheCut() {
        let cut = ActivitySentence.createdCollection(a58 + flag + "xyz")
        #expect(
            cut.unicodeScalars.elementsEqual(
                ("Created collection " + a58 + flag + "…").unicodeScalars))
    }

    @Test("a letter with a combining accent at the cut stays whole") func combiningAccent() {
        let cut = ActivitySentence.createdCollection(a58 + accented + "xyz")
        #expect(
            cut.unicodeScalars.elementsEqual(
                ("Created collection " + a58 + accented + "…").unicodeScalars))
    }

    @Test("sixty characters, joined ones included, are not cut") func sixtyCharacters() {
        let name = a58 + family + flag
        #expect(
            ActivitySentence.createdCollection(name).unicodeScalars.elementsEqual(
                ("Created collection " + name).unicodeScalars))
    }
}

@Suite("an undo's sentence keeps the contract's 500 UTF-16 code units")
struct ActivitySentenceCutTests {
    @Test("a sentence of astral characters longer than the limit") func astral() throws {
        let undid = try #require(ActivitySentence.undid(String(repeating: "\u{1F3A8}", count: 300)))
        #expect(undid.utf16.count <= 500)
        #expect(undid == "Undid: " + String(repeating: "\u{1F3A8}", count: 246) + "…")
    }

    @Test("a joined emoji at the limit is left out whole") func joinedEmoji() throws {
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        let undid = try #require(ActivitySentence.undid(String(repeating: family, count: 70)))
        #expect(
            undid.unicodeScalars.elementsEqual(
                ("Undid: " + String(repeating: family, count: 61) + "…").unicodeScalars))
    }

    @Test("a sentence of 500 code units is not cut") func notCut() {
        let undone = String(repeating: "b", count: 493)
        #expect(ActivitySentence.undid(undone) == "Undid: " + undone)
    }
}

@Test("every recorded read has its sentence, one call and several") func readSentences() {
    func said(_ command: String) -> [String] {
        [
            ActivitySentence.read(command, API.ActivityRead(calls: 1, items: 1)),
            ActivitySentence.read(command, API.ActivityRead(calls: 3, items: 8)),
        ]
    }
    #expect(said("items.query") == ["Searched the library", "Searched the library 3 times"])
    #expect(
        said("items.similar") == [
            "Looked for similar pictures", "Looked for similar pictures 3 times",
        ])
    #expect(
        said("sync.changes") == [
            "Read changes to the library", "Read changes to the library 3 times",
        ])
    #expect(said("items.get") == ["Read 1 item", "Read 8 items"])
    #expect(said("items.media") == ["Looked at 1 picture", "Looked at 8 pictures"])
    #expect(
        said("items.imageText") == ["Read the text in 1 picture", "Read the text in 8 pictures"])
    #expect(
        said("items.matches") == [
            "Checked what matched in 1 item", "Checked what matched in 8 items",
        ])
}
