import Foundation

/// What a line of the Mac's log may say in public. Every program of the person can read that part,
/// and it goes along whenever somebody sends a report of their Mac. So it says what failed, and never
/// how a file or a folder is called, where it lies, or which page somebody looked at.
///
/// `scripts/log-door.test.ts` finds a public line that goes around this.
enum LogLine {
    /// `text` with a path as its ending alone, an address as its host, and an error of the system as
    /// its domain and code, whose own words hold names.
    static func clean(_ text: String) -> String {
        var out = text
        let errors = text.matches(of: #/Error Domain=([A-Za-z0-9_.]+) Code=(-?[0-9]+)/#)
        if let first = errors.first {
            // What stands behind it are its words and what it knows of the file.
            out =
                text[..<first.range.lowerBound]
                + errors.map { "\($0.1) \($0.2)" }.joined(separator: ", ")
        }
        // Names, as macOS quotes them in a sentence.
        out = out.replacing(#/“[^”]*(”|$)/#, with: "“…”")
        out = out.replacing(#/([A-Za-z][A-Za-z0-9+.\-]*):\/\/([^\/\s"?#]*)[^\s"]*/#) { found in
            found.1.lowercased() == "file"
                ? "file://…" : "\(found.1)://\(found.2.split(separator: "@").last ?? "")"
        }
        // A name can hold anything but a line's end, so a path goes on to the quote or the end.
        out = out.replacing(#/(^|[\s"'(=:,\[])(~?\/[^\s"\/][^"\n]*)/#) { found in
            found.1 + ending(of: String(found.2))
        }
        return out.replacing(#/"([^"\n]*\.[A-Za-z0-9]{1,10})"/#) { found in
            "\"" + ending(of: String(found.1)) + "\""
        }
    }

    static func clean(_ error: any Error) -> String { clean(String(reflecting: error)) }

    /// The host of an address, and of one that has none how it begins.
    static func address(_ url: URL?) -> String {
        guard let url, let scheme = url.scheme else { return "no address" }
        return url.host(percentEncoded: false).map { "\(scheme)://\($0)" } ?? "\(scheme):"
    }

    /// "….png" of a path or a name; "…" where what follows the last dot is no ending.
    private static func ending(of name: String) -> String {
        let ending = (name as NSString).pathExtension
        let isOne = (1...10).contains(ending.utf8.count) && ending.utf8.allSatisfy(isPlain)
        return isOne ? "….\(ending)" : "…"
    }

    private static func isPlain(_ byte: UInt8) -> Bool {
        switch byte {
        case UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "A")...UInt8(ascii: "Z"),
            UInt8(ascii: "0")...UInt8(ascii: "9"):
            true
        default: false
        }
    }
}
