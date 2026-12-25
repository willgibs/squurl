import Foundation
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers

/// What a file is called once it has left Squurl: its item's title, else the name it came with, else
/// the name it is stored under, always with the ending of what it is. Titles and names can come from
/// web pages, so both are strangers' text: what is left of one is a single name that Finder takes and
/// shows as it reads, and that cannot leave its folder.
package struct OutgoingName {
    /// APFS takes no longer name, in UTF-8.
    package static let maxBytes = 255

    private var base: String
    private let ext: String

    /// `text` as a name, `other` where nothing of it can be.
    package init(_ text: String, else other: String, ext: String) {
        base = other
        self.ext = ext
        if let name = Self.clean(text) { use(name) }
    }

    package init(_ item: OriginalNames?, stored: URL) {
        let own = stored.pathExtension
        ext = Self.ending(own, mime: item?.mime, stored)
        base = stored.deletingPathExtension().lastPathComponent
        let title = Self.title(item?.title)
        if let title, title != Self.title(item?.fileName) {
            use(Self.withoutEnding(title, [ext, own]))
        } else if let name = Self.clean(item?.fileName ?? "") {
            let stem = (name as NSString).deletingPathExtension.trimmingCharacters(in: .whitespaces)
            use(stem.isEmpty ? name : stem)
        }
    }

    /// Takes `name`, unless nothing of it fits.
    private mutating func use(_ name: String) {
        if !Self.cut(name, to: Self.maxBytes - ending(1).utf8.count).isEmpty { base = name }
    }

    /// The whole name, at most `maxBytes` long; from the second file of that name on with its number.
    package func text(number: Int = 1) -> String {
        let ending = ending(number)
        let name = Self.cut(base, to: Self.maxBytes - ending.utf8.count)
        return (ext.isEmpty ? Self.withoutAnyEnding(name) : name) + ending
    }

    private func ending(_ number: Int) -> String {
        (number > 1 ? " \(number)" : "") + (ext.isEmpty ? "" : ".\(ext)")
    }

    /// Whole characters only, so that no letter loses its accent.
    package static func cut(_ name: String, to bytes: Int) -> String {
        guard name.utf8.count > bytes else { return name }
        var kept = name
        while kept.utf8.count > bytes { kept.removeLast() }
        return kept.trimmingCharacters(in: .whitespaces)
    }

    // MARK: Strangers' text

    /// A title as Squurl shows it, on one line, with "24/7" as "24-7" and "Radio: tuning" as
    /// "Radio tuning".
    package static func title(_ text: String?) -> String? {
        guard let text else { return nil }
        let letters = Array(text)
        func joins(_ at: Int) -> Bool {
            letters.indices.contains(at) && (letters[at].isLetter || letters[at].isNumber)
        }
        var plain = ""
        for (at, letter) in letters.enumerated() {
            let parts = letter == "/" || letter == ":"
            plain.append(parts ? (joins(at - 1) && joins(at + 1) ? "-" : " ") : letter)
        }
        return clean(ItemNames.clean(plain, max: .max))
    }

    /// Without path separators (`/`, and `:`, which Finder shows as one), control, invisible and
    /// direction-turning characters and leading dots, trimmed; nil when nothing is left to be seen.
    package static func clean(_ text: String) -> String? {
        var kept = String(
            String.UnicodeScalarView(
                InvisibleText.removeInvisible(text).unicodeScalars.filter { scalar in
                    switch scalar.properties.generalCategory {
                    case .control, .lineSeparator, .paragraphSeparator: false
                    default: scalar != "/" && scalar != ":"
                    }
                })
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        while kept.first == "." {
            kept = String(kept.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return kept.unicodeScalars.contains(where: isSeen) ? kept : nil
    }

    /// The character shows something by itself: no space, no mark that belongs on another.
    private static func isSeen(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark, .control, .format, .spaceSeparator,
            .lineSeparator, .paragraphSeparator, .unassigned, .surrogate:
            false
        default: true
        }
    }

    // MARK: The ending

    /// The pictures that are often saved under each other's endings.
    private static let mistaken = Set(
        [UTType.jpeg, .png, .gif, .webP, .heic, .tiff, .bmp, UTType("public.avif")].compactMap(
            \.self)
    )

    /// The stored file's own ending, except where it has none or names another picture than the bytes
    /// were found to be, as a WebP saved from a page as "photo.jpg". One that has none gets no ending
    /// its bytes do not bear out: its type can be what a stranger said it was.
    private static func ending(_ own: String, mime: String?, _ stored: URL) -> String {
        guard let real = mime.flatMap({ UTType(mimeType: $0) }),
            let other = real.preferredFilenameExtension
        else { return own }
        if own.isEmpty {
            // Unread, as when it is in iCloud alone, it is called a file that is opened, or nothing.
            let bytes = FileBytes(path: stored.path(percentEncoded: false))
            let isSo = bytes.map { FileKinds.bears(other, $0) } ?? FileKinds.mayOpen(ending: other)
            return isSo ? other : own
        }
        guard let named = UTType(filenameExtension: own), named != real,
            mistaken.contains(named), mistaken.contains(real)
        else { return own }
        return other
    }

    /// A title that ends as the file does ("Teal chair.JPG") has it once.
    private static func withoutEnding(_ title: String, _ endings: [String]) -> String {
        let name = title as NSString
        let ending = name.pathExtension
        guard !ending.isEmpty,
            endings.contains(where: {
                ending.lowercased() == $0.lowercased()
                    || UTType(filenameExtension: ending) == UTType(filenameExtension: $0)
            })
        else { return title }
        let stem = name.deletingPathExtension.trimmingCharacters(in: .whitespaces)
        return stem.isEmpty ? title : stem
    }

    /// A file that has no ending gets none from its title: "Chair.command" is "Chair-command", and
    /// "Report 2.0" is no ending.
    private static func withoutAnyEnding(_ name: String) -> String {
        guard let dot = name.lastIndex(of: ".") else { return name }
        let ending = name[name.index(after: dot)...]
        guard ending.contains(where: { !$0.isNumber }), !ending.contains(where: \.isWhitespace)
        else { return name }
        return name.replacingCharacters(in: dot...dot, with: "-")
    }

    // MARK: Files of one name

    /// The names given out in one folder: " 2" and " 3" for a name that is there already, whatever
    /// its case, as the file system compares them.
    package struct Taken {
        /// Each name, and the last number it was given with.
        private var numbers: [String: Int] = [:]

        package init() {}

        package mutating func next(_ name: OutgoingName) -> String {
            let first = name.text().lowercased()
            var number = numbers[first] ?? 0
            var text: String
            repeat {
                number += 1
                text = name.text(number: number)
            } while numbers[text.lowercased()] != nil
            numbers[text.lowercased()] = 1
            numbers[first] = number
            return text
        }
    }
}
