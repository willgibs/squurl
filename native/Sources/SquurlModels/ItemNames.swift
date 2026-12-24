import Foundation

/// The name an item goes by, as a person sees it on the item's card: `itemName` in
/// `packages/app/src/shell/labels.ts`, written again here for MCP and the core's contact sheets. Its
/// title; else what its kind is known by (a link its short address, a file or a video its file
/// name, a note its first line, a picture the page it came from, then its file name); else the page
/// it came from. A file name that is a hash or a UUID names nothing. Empty when nothing names it.
/// Both test suites run the cases in `packages/app/src/shell/item-names.json`, so the two rules
/// stay one; what they may still read differently is said there.
public enum ItemNames {
    /// Longer than any title (500) or file name (255) the contract allows.
    static let nameMax = 1000
    /// A note's first line, as a name.
    static let noteChars = 80
    /// A link's short address, in characters as the person sees them.
    static let addressMax = 80

    /// What the name is made from, as the item's record has it.
    public struct Facts: Sendable {
        public var kind: String?
        public var title: String?
        public var sourceTitle: String?
        public var fileName: String?
        public var url: String?
        public var note: String?

        public init(
            kind: String?, title: String?, sourceTitle: String?, fileName: String?, url: String?,
            note: String?
        ) {
            self.kind = kind
            self.title = title
            self.sourceTitle = sourceTitle
            self.fileName = fileName
            self.url = url
            self.note = note
        }
    }

    public static func name(_ item: Facts) -> String {
        let title = clean(item.title, max: nameMax)
        if !title.isEmpty { return title }
        let page = clean(item.sourceTitle, max: nameMax)
        let fileName = clean(item.fileName, max: nameMax)
        let file = machineName(fileName) ? "" : fileName
        let known: String
        switch item.kind {
        case "url", "post":
            let url = item.url ?? ""
            known = url.isEmpty ? "" : clean(shortAddress(url), max: nameMax)
        case "note": known = noteName(item.note)
        case "file", "video": known = file
        default: return page.isEmpty ? file : page
        }
        return known.isEmpty ? page : known
    }

    /// A name cut to `units` UTF-16 code units, "…" included, never inside a character.
    public static func short(_ name: String, units: Int) -> String {
        guard name.utf16.count > units else { return name }
        var (kept, used) = ("", 1)
        for character in name {
            used += character.utf16.count
            if used > units { break }
            kept.append(character)
        }
        return kept + "…"
    }

    // MARK: Untrusted text as one line (`cleanUntrustedText` in `@squurl/ui`)

    /// White space as JavaScript's `\s` has it.
    static func isSpace(_ scalar: Unicode.Scalar) -> Bool {
        scalar.properties.isWhitespace || scalar.value == 0xFEFF
    }

    static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark: true
        default: false
        }
    }

    /// Breaks as spaces; unsafe and invisible characters removed; at most three combining marks
    /// on a letter; runs of white space as one space; trimmed; cut to `max` characters as the
    /// person sees them, with "…".
    public static func clean(_ text: String?, max: Int) -> String {
        guard let text, !text.isEmpty else { return "" }
        var safe = String.UnicodeScalarView()
        for scalar in text.precomposedStringWithCanonicalMapping.unicodeScalars {
            switch scalar.value {
            case 0x09...0x0D, 0x85, 0x2028, 0x2029: safe.append(" ")
            case 0xFFFC, 0x2800: continue
            default:
                if scalar.properties.generalCategory != .privateUse { safe.append(scalar) }
            }
        }
        var out = String.UnicodeScalarView()
        var marks = 0
        var space = false
        for scalar in InvisibleText.removeInvisible(String(safe)).unicodeScalars {
            marks = isMark(scalar) ? marks + 1 : 0
            if marks > 3 { continue }
            if isSpace(scalar) {
                space = true
                continue
            }
            if space, !out.isEmpty { out.append(" ") }
            space = false
            out.append(scalar)
        }
        let chars = Array(String(out))
        guard chars.count > max else { return String(out) }
        var cut = String(chars.prefix(Swift.max(1, max - 1)))
        while let last = cut.unicodeScalars.last, isSpace(last) { cut.unicodeScalars.removeLast() }
        return cut + "…"
    }

    // MARK: Names nobody chose, and notes

    /// A content hash (16 or more hex digits) or a UUID, with or without an extension of 1 to 8
    /// letters or digits.
    static func machineName(_ name: String) -> Bool {
        let parts = name.lowercased().split(
            separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
        let hex = Set("0123456789abcdef".unicodeScalars)
        if parts.count == 2 {
            let ext = parts[1].unicodeScalars
            guard (1...8).contains(ext.count),
                ext.allSatisfy({ hex.contains($0) || ("g"..."z").contains($0) })
            else { return false }
        }
        let stem = Array(parts[0].unicodeScalars)
        if stem.count >= 16, stem.allSatisfy(hex.contains) { return true }
        let groups = parts[0].split(separator: "-", omittingEmptySubsequences: false)
        return groups.map(\.unicodeScalars.count) == [8, 4, 4, 4, 12]
            && groups.allSatisfy { $0.unicodeScalars.allSatisfy(hex.contains) }
    }

    /// A note's first line, to the end of its first sentence when one ends after 12 characters or
    /// more ("Kerning notes: tighten…" is "Kerning notes").
    static func noteName(_ note: String?) -> String {
        guard let note else { return "" }
        var scalars = Array(note.unicodeScalars)
        while let first = scalars.first, isSpace(first) { scalars.removeFirst() }
        let breaks: Set<UInt32> = [0x0A, 0x0D, 0x2028, 0x2029]
        let line = Array(scalars.prefix { !breaks.contains($0.value) })
        let stops = Set(".:;!?".unicodeScalars)
        var name = line
        if line.count > 12 {
            for index in 12..<line.count where stops.contains(line[index]) {
                if index + 1 == line.count || isSpace(line[index + 1]) {
                    name = Array(line[..<index])
                    break
                }
            }
        }
        var view = String.UnicodeScalarView()
        view.append(contentsOf: name)
        return clean(String(view), max: noteChars)
    }
}

// MARK: A link's short address (`shortAddress` in `packages/app/src/shell/address.ts`)

extension ItemNames {
    private static func string(_ scalars: some Sequence<Unicode.Scalar>) -> String {
        var view = String.UnicodeScalarView()
        view.append(contentsOf: scalars)
        return String(view)
    }

    /// Where the authority of `scheme://authority` starts and ends, if the address has one.
    private static func authority(_ url: [Unicode.Scalar]) -> Range<Int>? {
        func letter(_ s: Unicode.Scalar) -> Bool { s.isASCII && s.properties.isAlphabetic }
        guard let first = url.first, letter(first) else { return nil }
        var index = 1
        while index < url.count,
            letter(url[index]) || ("0"..."9").contains(url[index])
                || "+.-".unicodeScalars.contains(url[index])
        {
            index += 1
        }
        guard index + 2 < url.count, url[index] == ":", url[index + 1] == "/",
            url[index + 2] == "/"
        else { return nil }
        let start = index + 3
        let end = url[start...].firstIndex { "/?#\\".unicodeScalars.contains($0) } ?? url.count
        return start..<end
    }

    /// The host and port without any user part, lower case, without the scheme's default port.
    /// The interface asks the URL parser, which also writes a host outside ASCII as punycode.
    private static func host(_ url: [Unicode.Scalar]) -> String {
        let range = authority(url)
        let text = string(range.map { url[$0] } ?? url[...])
        var host = String(text.split(separator: "@", omittingEmptySubsequences: false).last ?? "")
            .lowercased()
        let scheme = string(url.prefix { $0 != ":" }).lowercased()
        for (name, port) in [("http", ":80"), ("https", ":443")] where scheme == name {
            if host.hasSuffix(port) { host.removeLast(port.count) }
        }
        if host.hasSuffix(":") { host.removeLast() }
        return host
    }

    /// Keeps the start and the end of `text`, with "…" between, in `max` characters.
    static func middle(_ text: String, _ max: Int) -> String {
        let chars = Array(text)
        guard chars.count > max else { return text }
        let keep = Swift.max(2, max - 1)
        let head = (keep + 1) / 2
        return String(chars[..<head]) + "…" + String(chars[(chars.count - (keep - head))...])
    }

    /// %-codes as letters, the way `decodeURI` does (reserved characters and `%25` stay coded);
    /// a malformed code stays as it is.
    static func decodeCodes(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars)
        func byte(at index: Int) -> UInt8? {
            let digits = Set("0123456789abcdefABCDEF".unicodeScalars)
            guard index + 2 < scalars.count, scalars[index] == "%",
                digits.contains(scalars[index + 1]), digits.contains(scalars[index + 2])
            else { return nil }
            return UInt8(string(scalars[(index + 1)...(index + 2)]), radix: 16)
        }
        let reserved = Set(";/?:@&=+$,#".utf8)
        var out = String.UnicodeScalarView()
        var index = 0
        while index < scalars.count {
            guard let lead = byte(at: index) else {
                out.append(scalars[index])
                index += 1
                continue
            }
            let length =
                switch lead {
                case 0..<0x80: 1
                case 0xC2..<0xE0: 2
                case 0xE0..<0xF0: 3
                case 0xF0..<0xF5: 4
                default: 0
                }
            let bytes = (0..<length).compactMap { byte(at: index + $0 * 3) }
            if length > 0, bytes.count == length, lead != 0x25,
                !(length == 1 && reserved.contains(lead)),
                let decoded = String(validating: bytes, as: UTF8.self)
            {
                out.append(contentsOf: decoded.unicodeScalars)
                index += length * 3
            } else {
                out.append(contentsOf: scalars[index..<(index + 3)])
                index += 3
            }
        }
        return String(out)
    }

    /// A path segment with its %-codes as letters, unless cleaning would remove or change anything
    /// in it: then every character beyond printable ASCII as its %-codes, so nothing hidden is
    /// decoded into view or silently dropped.
    private static func segment(_ raw: String) -> String {
        let decoded = decodeCodes(raw)
        if clean(decoded, max: .max).unicodeScalars.elementsEqual(decoded.unicodeScalars) {
            return decoded
        }
        var out = ""
        for scalar in raw.unicodeScalars {
            if (0x21...0x7E).contains(scalar.value) {
                out.unicodeScalars.append(scalar)
            } else {
                for byte in String(scalar).utf8 { out += "%" + hex(byte) }
            }
        }
        return out
    }

    private static func hex(_ byte: UInt8) -> String {
        let digits = Array("0123456789ABCDEF")
        return String([digits[Int(byte >> 4)], digits[Int(byte & 0xF)]])
    }

    /// The address shortened for display: the site without a leading www., then the path's
    /// segments, with no scheme, query or `#` part. Past `max` characters the middle of the path
    /// becomes "…", keeping the whole site and the last segment.
    static func shortAddress(_ url: String, max: Int = addressMax) -> String {
        let scalars = Array(url.unicodeScalars)
        var site = host(scalars)
        if site.hasPrefix("www."), let next = site.unicodeScalars.dropFirst(4).first,
            next != ".", next != ":"
        {
            site.removeFirst(4)
        }
        site = middle(clean(site, max: .max), max)
        let rest = authority(scalars).map { scalars[$0.upperBound...] } ?? []
        let path = rest.prefix { $0 != "?" && $0 != "#" }
        var parts: [String] = []
        if !path.elementsEqual(["/"]) {
            parts = path.split(omittingEmptySubsequences: false) { $0 == "/" || $0 == "\\" }
                .dropFirst().map { segment(string($0)) }
        }
        let whole = ([site] + parts).joined(separator: "/")
        if whole.count <= max { return whole }
        let last = parts.last { !$0.isEmpty } ?? ""
        let lead = parts.count > 1 ? [site, "…"] : [site]
        let room = max - lead.joined(separator: "/").count - 1
        return (lead + [middle(last, Swift.max(8, room))]).joined(separator: "/")
    }
}
