import Foundation

/// One phrase of a search (`SearchWords.phrases`), as the full-text indexes are asked for it.
struct PhraseQuery: Hashable, Sendable {
    /// In an item's texts: its last word a prefix, or the plural or the singular of a word
    /// (`OneOrMany`).
    var text: String
    /// In its description, which is prose: there "car" would find "carved", so only a word that is
    /// long enough (`beginsInProse`) counts as a prefix (packages/api/README.md, "Descriptions").
    var told: String

    /// From five letters on. Korean is read as the parts of its syllables, and joins a particle to the
    /// end of a word: there from three parts on.
    private static func beginsInProse(_ word: Substring) -> Bool {
        let isKorean = word.unicodeScalars.allSatisfy { (0x1100...0x11FF).contains($0.value) }
        return word.unicodeScalars.count >= (isKorean ? 3 : 5)
    }

    /// `whole`: the phrase as it is and nothing else, in either.
    init(_ phrase: String, whole: Bool = false) {
        guard !whole else {
            text = "\"\(phrase)\""
            told = text
            return
        }
        let last = phrase.split(separator: " ").last ?? ""
        let others = OneOrMany.others(of: last)
        // Those that begin with the word are found by the prefix.
        text = Self.query(phrase, last, prefix: true, others.filter { !$0.hasPrefix(last) })
        let begins = Self.beginsInProse(last)
        told = Self.query(
            phrase, last, prefix: begins, begins ? others.filter { !$0.hasPrefix(last) } : others)
    }

    private static func query(
        _ phrase: String, _ last: Substring, prefix: Bool, _ others: [String]
    ) -> String {
        let first = "\"\(phrase)\"\(prefix ? "*" : "")"
        guard !others.isEmpty else { return first }
        let before = phrase.dropLast(last.count)
        return "(\(([first] + others.map { "\"\(before)\($0)\"" }).joined(separator: " OR ")))"
    }
}
