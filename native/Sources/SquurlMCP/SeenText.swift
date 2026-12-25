import Foundation
import SquurlModels

/// What an agent gets in `structuredContent` is what a person sees in the library. Characters that
/// nobody can see are taken out of every text by the interface's rule (`InvisibleText`): some clients
/// show this object to the model as it is, and a run of them can hold a text of its own.
extension JSON {
    var asSeen: JSON {
        switch self {
        case .string(let text): .string(Self.asSeen(text))
        case .array(let values): .array(values.map(\.asSeen))
        case .object(let members): .object(members.mapValues(\.asSeen))
        default: self
        }
    }

    static func asSeen(_ text: String) -> String {
        // Nearly every text, and without a second look at it.
        if text.utf8.allSatisfy({ (0x20...0x7E).contains($0) || isBreak(UInt32($0)) }) {
            return text
        }
        var seen = ""
        for part in text.unicodeScalars.split(
            omittingEmptySubsequences: false, whereSeparator: { isBreak($0.value) })
        {
            seen += InvisibleText.removeInvisible(String(part))
            if part.endIndex < text.endIndex {
                seen.unicodeScalars.append(text.unicodeScalars[part.endIndex])
            }
        }
        guard seen.unicodeScalars.count != text.unicodeScalars.count, isAddress(text) else {
            return seen
        }
        // Without them an address would name another page. Written out it names the same one.
        var written = String.UnicodeScalarView()
        for scalar in text.unicodeScalars {
            if scalar.properties.isDefaultIgnorableCodePoint
                || InvisibleText.invisibleRemoved.contains(where: { $0.contains(scalar.value) })
            {
                for byte in String(scalar).utf8 {
                    written.append(contentsOf: String(format: "%%%02X", byte).unicodeScalars)
                }
            } else {
                written.append(scalar)
            }
        }
        return String(written)
    }

    /// The rule takes control characters out; line breaks and tabs shape a note.
    private static func isBreak(_ value: UInt32) -> Bool {
        value == 0x09 || value == 0x0A || value == 0x0D
    }

    private static func isAddress(_ text: String) -> Bool {
        let start = text.prefix(8).lowercased()
        return (start.hasPrefix("https://") || start.hasPrefix("http://"))
            && !text.unicodeScalars.contains { $0.properties.isWhitespace }
    }
}
