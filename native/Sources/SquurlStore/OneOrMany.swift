import Foundation
import SquurlModels

/// A word of a search also finds its plural and its singular (packages/api/README.md, "One or
/// many"). The mock core takes the same steps (`otherNumber`, packages/api/src/text-search.ts), and
/// conformance/text-pairs.json holds the two equal.
enum OneOrMany {
    /// The words that a folded word is the plural or the singular of, itself left out: English, for
    /// words of a to z of three letters or more. It is a rule and not a dictionary, so some of them are
    /// no words ("horse" for "horses", and "hors"); those stand nowhere.
    static func others(of word: some StringProtocol) -> [String] {
        let letters = UInt8(ascii: "a")...UInt8(ascii: "z")
        guard word.utf8.count >= 3, word.utf8.allSatisfy(letters.contains) else { return [] }
        let word = String(word)
        var out = uneven[word].map { [$0] } ?? []
        var many = [word + "s"]
        if takesES(word) { many.append(word + "es") }
        if endsInY(word, "y") { many.append(word.dropLast() + "ies") }
        out += many.filter { !API.Limits.notPlurals.contains($0) }
        if word.hasSuffix("s"), !["ss", "us", "is"].contains(where: word.hasSuffix),
            !API.Limits.notPlurals.contains(word)
        {
            var one = [String(word.dropLast())]
            if word.hasSuffix("es"), takesES(word.dropLast(2)) {
                one.append(String(word.dropLast(2)))
            }
            if endsInY(word, "ies") { one.append(word.dropLast(3) + "y") }
            out += one.filter { $0.utf8.count >= 3 }
        }
        var seen: Set<String> = []
        return out.filter { seen.insert($0).inserted }
    }

    private static let uneven = Dictionary(
        API.Limits.unevenPlurals.flatMap { [($0.one, $0.many), ($0.many, $0.one)] },
        uniquingKeysWith: { first, _ in first })

    /// Whether a word takes "es" in the plural, and not only "s".
    private static func takesES(_ word: some StringProtocol) -> Bool {
        ["s", "x", "z", "ch", "sh", "o"].contains(where: word.hasSuffix)
    }

    /// Whether a word ends in `ending` after a letter that is no vowel.
    private static func endsInY(_ word: String, _ ending: String) -> Bool {
        guard word.hasSuffix(ending), let before = word.dropLast(ending.count).last else {
            return false
        }
        return !"aeiou".contains(before)
    }
}
