import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// A note's layout size by its length (lane NS1): the SQL every layout read uses and the rule an
/// item record uses give the same answer, whatever the text holds.
@Suite struct NoteShapeTests {
    @Test func layoutReadsAndRecordsAgree() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let sentence = String(repeating: "a warmer red ", count: 40)
        let notes: [(text: String, title: String?)] = [
            ("Warmer red.", nil),
            (String(sentence.prefix(159)) + ".", nil),
            (String(repeating: "x", count: 160), nil),
            (String(repeating: "x", count: 161), nil),
            (String(repeating: "x", count: 121), "A title"),
            // Scalars, not characters or UTF-16 units: 150 emoji, and 100 letters with accents.
            (String(repeating: "\u{1F7E5}", count: 150), nil),
            (String(repeating: "e\u{301}", count: 100), nil),
            ("grey card\nloupe\nsheet numbers\nframe sizes\ncrops\nscans", nil),
            ("one\r\ntwo\r\nthree\r\nfour", nil),
            (String(repeating: "y", count: 260), nil),
            (String(repeating: "y", count: 261), nil),
            // Breaks count: 212 characters and two breaks are past the middle step.
            (String(repeating: "w", count: 200) + "\n\n" + String(repeating: "w", count: 10), nil),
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
        let expected = notes.map { NoteShape.size(note: $0.text, title: $0.title) }
        let sized = { (w: Int, h: Int) in "\(w)x\(h)" }
        #expect(
            expected.map(sized) == [
                "0x0", "0x0", "0x0", "800x480", "800x480", "0x0", "800x480", "800x480", "0x0",
                "800x480", "800x600", "800x600",
            ])
        let records = try await store.items(ids)
        #expect(records.map { sized($0.width, $0.height) } == expected.map(sized))
        // Added in one clock tick, so the layout's order is the ids'; compare by id.
        let rows = try await store.queryLayout(ItemFilter(kinds: [.note])).rows
        let byID = Dictionary(
            uniqueKeysWithValues: rows.map { ($0.id, sized($0.width, $0.height)) })
        #expect(ids.map { byID[$0] ?? "none" } == expected.map(sized))
    }
}
