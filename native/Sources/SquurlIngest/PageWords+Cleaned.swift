import SquurlStore

extension PageWords {
    /// The words of a page as they are kept. Characters no reader sees go (the index marks what it
    /// found with two of them), and lines are joined by "\n". At most `LibraryStore.pageTextMax`
    /// code points: cut at the end of the last whole line that fits, or inside the first when that
    /// alone is longer.
    package static func cleaned(_ text: String) -> PageWords {
        var scalars: [Unicode.Scalar] = []
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\n", "\u{2028}", "\u{2029}", "\u{85}", "\u{c}": scalars.append("\n")
            case "\r": continue
            default:
                scalars.append(scalar.properties.generalCategory == .control ? " " : scalar)
            }
            // Far more than is kept: enough to know that it was cut.
            if scalars.count > LibraryStore.pageTextMax * 2 { break }
        }
        let space = { (scalar: Unicode.Scalar) in scalar.properties.isWhitespace }
        let from = scalars.firstIndex { !space($0) } ?? scalars.endIndex
        let to = scalars.lastIndex { !space($0) }.map { $0 + 1 } ?? from
        var kept = scalars[from..<to]
        let truncated = kept.count > LibraryStore.pageTextMax
        if truncated {
            let end = kept.startIndex + LibraryStore.pageTextMax
            let line = kept[kept.startIndex...end].lastIndex(of: "\n") ?? kept.startIndex
            kept = kept[..<(line > kept.startIndex ? line : end)]
        }
        return PageWords(text: String(String.UnicodeScalarView(kept)), truncated: truncated)
    }
}
