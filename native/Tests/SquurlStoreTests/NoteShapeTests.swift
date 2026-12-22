import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// How much text a note holds: scenario 80 holds the rule's numbers to both cores; here, that the
/// layout read and a record give the same one, and that a note has no size.
@Suite struct NoteShapeTests {
    @Test func layoutReadsAndRecordsAgree() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let sentence = String(repeating: "a warmer red ", count: 40)
        let notes: [(text: String, title: String?)] = [
            ("Warmer red.", nil),
            (String(sentence.prefix(160)), nil),
            (String(sentence.prefix(120)), "A title"),
            // Read to 600 characters: scalars, not UTF-16 units, in the SQL as in the rule.
            (String(repeating: "\u{1F7E5}", count: 700), nil),
            (String(repeating: "e\u{301}", count: 400), nil),
            ("grey card\nloupe\nsheet numbers\nframe sizes\ncrops\nscans", nil),
            ("one\r\ntwo\r\nthree\r\nfour", nil),
            (sentence + "\n\n" + sentence, nil),
            // A null ends nothing: SQLite's own text functions stop at one.
            ("one\0\ntwo\nthree", nil),
            ("\0abc", "A\0 title"),
            // Cut in the middle of a character, past the last one read.
            ("a" + String(repeating: "\u{1F7E5}", count: 700), nil),
            (String(repeating: "\n", count: 700) + "word", nil),
        ]
        var ids: [ItemID] = []
        for note in notes {
            let (outcomes, _) = try await store.addItems([
                NewItem(.note(note.text), details: ItemDetails(title: note.title))
            ])
            guard case .added(let id) = outcomes.first else {
                throw StoreError.invalid("not added")
            }
            ids.append(id)
        }
        let expected = notes.map { NoteShape.amount(note: $0.text, title: $0.title) }
        #expect(expected[0] == 6 && expected[5] == 5025)
        #expect(expected[3] == 780)  // 600 of the 700, 1.3 em each
        #expect(expected[8] == 2006 && expected[9] == 1002)
        let records = try await store.items(ids)
        #expect(records.allSatisfy { $0.width == 0 && $0.height == 0 })
        // The last is stored trimmed.
        #expect(records.map(\.textAmount) == expected.dropLast() + [3])
        // Added in one clock tick, so the layout's order is the ids'; compare by id.
        let rows = try await store.queryLayout(ItemFilter(kinds: [.note])).rows
        #expect(rows.allSatisfy { $0.width == 0 && $0.height == 0 })
        let byID = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0.textAmount) })
        #expect(ids.map { byID[$0] ?? nil } == expected.dropLast() + [3])
        // Nothing but a note says how much text it holds.
        let (added, _) = try await store.addItems([NewItem(.url("https://example.org/grids"))])
        guard case .added(let link) = added.first else { throw StoreError.invalid("not added") }
        #expect(try await store.items([link]).first?.textAmount == nil)
        let linkRow = try await store.queryLayout(ItemFilter(kinds: [.url])).rows.first
        #expect(linkRow != nil && linkRow?.textAmount == nil)
    }

    @Test func wordsAloneCount() {
        func amount(_ note: String?, _ title: String? = nil) -> Int {
            NoteShape.amount(note: note, title: title)
        }
        #expect(amount(nil) == 0)
        #expect(amount(" \n\n ") == 0)
        #expect(amount("Kerning") == amount("\n\n  Kerning\n\n"))
        #expect(amount(nil, "Kerning") == amount("Kerning"))
        #expect(amount("Kerning", "Notes") == amount("Kerning") + NoteShape.lineBreak)
        // A run of white space is one space, whatever it is made of, and none beside a break.
        #expect(amount("Ink      161616") == amount("Ink 161616"))
        #expect(amount("Ink\t\t161616") == amount("Ink 161616"))
        #expect(amount("Ink\u{A0}\u{3000}\u{2003}161616") == amount("Ink 161616"))
        #expect(amount("Ink \t \n \t 161616") == amount("Ink\n161616"))
        // One picture each, whatever they are made of.
        #expect(amount("\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}") == amount("\u{1F468}"))
        #expect(amount("\u{1F44D}\u{1F3FD}") == amount("\u{1F44D}"))
        #expect(amount("cafe\u{301}") == amount("cafe"))
        // A break is told apart from any length of words.
        #expect(amount(String(repeating: "\u{1F7E5}", count: 5000)) < NoteShape.lineBreak)
    }
}
