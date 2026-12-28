import Foundation

// What a picture on a board is for, as it is kept, and how long its caption is: the steps of
// packages/api/src/board-take.ts, held with the layout by conformance/layout-pairs.json.

extension API.BoardTakeKind {
    /// The word a caption has for it.
    public var word: String {
        switch self {
        case .color: "Color"
        case .type: "Type"
        case .layout: "Layout"
        case .mood: "Mood"
        case .detail: "Detail"
        case .notThis: "Not This"
        }
    }
}

extension API.BoardTake {
    /// What a browser's `\s` takes for white space.
    private static let white: Set<Unicode.Scalar> = Set(
        ([0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF] + Array(0x9...0xD)
            + Array(0x2000...0x200A))
            .compactMap { (value: UInt32) in Unicode.Scalar(value) })

    /// Each kind once, in one order, and the words in one line; nil when it says nothing.
    public var kept: API.BoardTake? {
        let kinds = API.BoardTakeKind.allCases.filter(self.kinds.contains)
        let words = (self.words ?? "").unicodeScalars
            .split(whereSeparator: Self.white.contains).map(String.init).joined(separator: " ")
        if kinds.isEmpty, words.isEmpty { return nil }
        return API.BoardTake(kinds: kinds, words: words.isEmpty ? nil : words)
    }

    /// The whole caption.
    public var caption: String {
        let said = API.BoardTakeKind.allCases.filter { $0 != .notThis && kinds.contains($0) }
            .map(\.word).joined(separator: ", ")
        let not = API.BoardTakeKind.notThis.word
        let lead = !kinds.contains(.notThis) ? said : said.isEmpty ? not : "\(not): \(said)"
        return [lead, words ?? ""].filter { !$0.isEmpty }.joined(separator: " \u{B7} ")
    }

    /// How long the caption is, in letters: Chinese, Japanese, Korean and emoji are two wide, and the
    /// mark before "Not This" is three.
    public var captionLength: Int {
        caption.unicodeScalars.reduce(kinds.contains(.notThis) ? 3 : 0) {
            $0 + ($1.value >= 0x2E80 ? 2 : 1)
        }
    }
}

/// The room a caption takes under its picture.
public enum BoardCaption {
    /// Under a picture `width` wide, for a caption of so many letters, none for 0. An estimate, since
    /// nothing here sets type: a letter is taken to be 7 wide, a line is 18 high and at least 120 long,
    /// and one that wraps leaves three letters' room.
    public static func room(_ letters: Int, width: Double) -> Double {
        if letters == 0 { return 0 }
        // A little more, so that a width in whole px is not on the edge of one letter more or less.
        let across = ((max(width, 120) + 0.3) / 7).rounded(.down)
        let long = Double(letters)
        let lines = long <= across ? 1 : (long / (across - 3)).rounded(.up)
        return 8 + lines * 18
    }
}
