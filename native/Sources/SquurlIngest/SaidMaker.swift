import Foundation
import ImageIO
import SquurlModels

/// Who made a picture, as its own file says it. Only the fields that name the maker are read: not whose
/// camera it was, who holds the rights or who wrote the caption. What is found is a stranger's text.
enum SaidMaker {
    /// The longest name an item keeps, in code points.
    static let most = 200
    /// Names in one field that are looked at.
    private static let mostNames = 32

    /// The name within `limit`; nil where the file names nobody, or is no picture.
    static func read(_ url: URL, limit: Duration) async -> String? {
        let found = try? await IngestExecutor.run(limit: limit, qos: .userInitiated) {
            () -> String? in
            guard let (source, _) = MediaProbe.imageSource(url) else { return nil }
            return read(source)
        }
        return found ?? nil
    }

    private static func read(_ source: CGImageSource) -> String? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        if let metadata = CGImageSourceCopyMetadataAtIndex(source, 0, options),
            let tag = CGImageMetadataCopyTagWithPath(metadata, nil, "dc:creator" as CFString),
            let name = name(of: strings(CGImageMetadataTagCopyValue(tag)))
        {
            return name
        }
        guard
            let all = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any]
        else { return nil }
        for (table, field) in [
            (kCGImagePropertyIPTCDictionary, kCGImagePropertyIPTCByline),
            (kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFArtist),
            (kCGImagePropertyPNGDictionary, kCGImagePropertyPNGAuthor),
        ] {
            let said = (all[table] as? [CFString: Any])?[field]
            if let name = name(of: strings(said)) { return name }
        }
        return nil
    }

    /// The text of a field that has one or a list of them.
    private static func strings(_ value: Any?) -> [String] {
        if let text = value as? String { return [text] }
        guard let list = value as? [Any] else { return [] }
        return list.prefix(mostNames).compactMap { one in
            if let text = one as? String { return text }
            let one = one as CFTypeRef
            guard CFGetTypeID(one) == CGImageMetadataTagGetTypeID() else { return nil }
            return CGImageMetadataTagCopyValue(unsafeDowncast(one, to: CGImageMetadataTag.self))
                as? String
        }
    }

    /// One name out of all that a field says: several makers with commas between them, each once, as
    /// many as there is room for. The extension reads pages by the same rule; both are held to
    /// `conformance/maker-names.json`.
    static func name(of said: [String]) -> String? {
        var names: [String] = []
        var length = 0
        // Where a field has room for one text, several names stand in it with semicolons between them.
        for part in said.flatMap({ $0.prefix(10_000).split(separator: ";").prefix(mostNames) }) {
            let name = plain(part)
            guard isName(name), !names.contains(name) else { continue }
            let size = name.unicodeScalars.count + (names.isEmpty ? 0 : 2)
            guard length + size <= most else {
                if names.isEmpty { names = [cut(name)] }
                break
            }
            names.append(name)
            length += size
        }
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }

    /// On one line, and without what cannot be seen.
    private static func plain(_ text: Substring) -> String {
        let spaced = String.UnicodeScalarView(
            text.unicodeScalars.map { $0.properties.isWhitespace ? " " : $0 })
        return InvisibleText.removeInvisible(String(spaced))
            .split(separator: " ").joined(separator: " ")
    }

    /// What cameras and programs write where nobody has put a name.
    private static let nobody: Set<String> = [
        "unknown", "unknown artist", "unknown author", "unknown photographer", "none", "n/a",
        "null",
        "undefined", "artist", "author", "photographer", "your name", "user", "admin", "picasa",
    ]

    /// Something with a letter in it that is no address and does not stand for nobody.
    private static func isName(_ text: String) -> Bool {
        text.unicodeScalars.contains(where: \.properties.isAlphabetic)
            && !nobody.contains(text.lowercased()) && !text.contains("://")
            && text.wholeMatch(of: /(?:mailto:)?[^\s@]+@[^\s@]+\.[^\s@]+/) == nil
    }

    /// At the end of a character.
    private static func cut(_ text: String) -> String {
        var (out, length) = ("", 0)
        for character in text {
            length += character.unicodeScalars.count
            guard length <= most else { break }
            out.append(character)
        }
        return out.trimmingCharacters(in: .whitespaces)
    }
}
