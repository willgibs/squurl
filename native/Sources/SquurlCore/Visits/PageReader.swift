import CoreFoundation
import Foundation

/// Reads the head of a page as it arrives, for the picture and the title it offers, and no further
/// than the head's end. It is a stranger's text: a small scanner of tags in Swift, no parser of a
/// page and nothing that runs one. Each byte is looked at once, however the page arrives.
///
/// It works on bytes: in every character set a page may use here the bytes of `<`, `>`, quotes and
/// `=` stand for nothing else, so the set need not be known until the few texts it keeps are decoded.
struct PageReader: Sendable {
    /// The most of a page that is read.
    let limit: Int
    /// What came, for a page up to `limit`; for a picture all of it.
    private(set) var bytes = Data()
    /// The address answers with a picture itself.
    private(set) var isPicture = false
    private var known = false
    private var ended = false
    private var found = Found()

    /// Where the scan stands: everything before `at` has been read.
    private var at = 0
    private var state = State.text
    private enum State: Sendable, Hashable {
        case text
        /// In a tag that began at `from`: what a quote or a `>` means depends on what came before.
        case tag(from: Int, Value)
        case comment
        /// In `<!doctype …>` and its like.
        case declaration
        /// In the text of an element that holds no tags, until its end tag.
        case raw(Raw, from: Int)
    }
    private enum Value: Sendable, Hashable { case none, expected, plain, double, single }
    private enum Raw: String, Sendable, Hashable { case script, style, title, noframes }

    /// What the head said, as it stands there.
    private struct Found: Sendable {
        var title: Data?
        var sharedTitle: Data?
        var otherTitle: Data?
        var picture: Data?
        var otherPicture: Data?
        var linkedPicture: Data?
        var charset: String?
        var hasHead = false
    }

    init(limit: Int) { self.limit = limit }

    // MARK: Taking it in

    /// Takes the next bytes; true once nothing more is wanted.
    mutating func take(_ data: Data) -> Bool {
        if ended { return true }
        bytes.append(data)
        if !known {
            // The longest signature looked for.
            guard bytes.count >= 12 else { return false }
            known = true
            isPicture = Self.beginsAsPicture(bytes)
        }
        if isPicture { return false }
        if bytes.count > limit { bytes.removeSubrange(limit...) }
        scan()
        if bytes.count == limit { ended = true }
        return ended
    }

    /// The signatures of the pictures macOS reads and pages are not.
    static func beginsAsPicture(_ bytes: Data) -> Bool {
        let head = [UInt8](bytes.prefix(12))
        guard head.count == 12 else { return false }
        func says(_ text: String, at: Int = 0) -> Bool { head[at...].starts(with: text.utf8) }
        return head.starts(with: [0x89, 0x50, 0x4E, 0x47]) || head.starts(with: [0xFF, 0xD8, 0xFF])
            || says("GIF8") || (says("RIFF") && says("WEBP", at: 8))
            || (says("ftyp", at: 4)
                && ["avif", "avis", "heic", "heix", "mif1", "msf1"].contains { says($0, at: 8) })
            || head.starts(with: [0x49, 0x49, 0x2A, 0x00])
            || head.starts(with: [0x4D, 0x4D, 0x00, 0x2A])
    }

    // MARK: The scan

    private mutating func scan() {
        let taken = bytes
        taken.withUnsafeBytes { (all: UnsafeRawBufferPointer) in
            while !ended, step(all) {}
        }
    }

    /// Goes on to the next change of state; false when the bytes there are do not reach it.
    private mutating func step(_ all: UnsafeRawBufferPointer) -> Bool {
        switch state {
        case .text:
            while at < all.count, all[at] != UInt8(ascii: "<") { at += 1 }
            // What follows tells what it is, and `<!--` is the longest.
            guard at + 3 < all.count else { return false }
            let next = all[at + 1]
            if next == UInt8(ascii: "!") {
                let isComment =
                    all[at + 2] == UInt8(ascii: "-") && all[at + 3] == UInt8(ascii: "-")
                // `<!-->` ends where it begins.
                state = isComment ? .comment : .declaration
                at += 2
            } else if next == UInt8(ascii: "?") {
                state = .declaration
                at += 2
            } else if Self.isLetter(next)
                || (next == UInt8(ascii: "/") && Self.isLetter(all[at + 2]))
            {
                state = .tag(from: at + 1, .none)
                at += 2
            } else {
                at += 1
            }
            return true
        case .comment:
            while at + 2 < all.count {
                if all[at] == UInt8(ascii: "-"), all[at + 1] == UInt8(ascii: "-"),
                    all[at + 2] == UInt8(ascii: ">")
                {
                    at += 3
                    state = .text
                    return true
                }
                at += 1
            }
            return false
        case .declaration:
            while at < all.count {
                at += 1
                if all[at - 1] == UInt8(ascii: ">") {
                    state = .text
                    return true
                }
            }
            return false
        case .tag(let from, var value):
            while at < all.count {
                let c = all[at]
                at += 1
                switch value {
                case .double: if c == UInt8(ascii: "\"") { value = .none }
                case .single: if c == UInt8(ascii: "'") { value = .none }
                case _ where c == UInt8(ascii: ">"):
                    state = .text
                    tag(all[from..<(at - 1)])
                    return true
                case .none: if c == UInt8(ascii: "=") { value = .expected }
                case .expected:
                    if c == UInt8(ascii: "\"") {
                        value = .double
                    } else if c == UInt8(ascii: "'") {
                        value = .single
                    } else if !Self.isSpace(c) {
                        value = .plain
                    }
                case .plain: if Self.isSpace(c) { value = .none }
                }
            }
            state = .tag(from: from, value)
            return false
        case .raw(let element, let from):
            let name = Array(element.rawValue.utf8)
            while at + name.count + 2 < all.count {
                if all[at] == UInt8(ascii: "<"), all[at + 1] == UInt8(ascii: "/"),
                    name.indices.allSatisfy({ all[at + 2 + $0] | 0x20 == name[$0] }),
                    Self.endsName(all[at + 2 + name.count])
                {
                    if element == .title, found.title == nil {
                        found.title = Data(all[from..<at])
                    }
                    // Its end tag is read as any other, attributes and all.
                    state = .tag(from: at + 1, .none)
                    at += 2
                    return true
                }
                at += 1
            }
            return false
        }
    }

    private static func isLetter(_ c: UInt8) -> Bool {
        (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(c | 0x20)
    }
    private static func isSpace(_ c: UInt8) -> Bool {
        c == 0x20 || (0x09...0x0D).contains(c) && c != 0x0B
    }
    private static func endsName(_ c: UInt8) -> Bool {
        isSpace(c) || c == UInt8(ascii: "/") || c == UInt8(ascii: ">")
    }

    // MARK: What a tag says

    /// What may stand in a head. Without a head of its own a page's first other element ends it.
    private static let ofHead: Set<String> = [
        "html", "head", "meta", "link", "title", "script", "style", "noscript", "base",
        "template", "noframes",
    ]

    private mutating func tag(_ content: Slice<UnsafeRawBufferPointer>) {
        var i = content.startIndex
        let closes = content.first == UInt8(ascii: "/")
        if closes { i += 1 }
        let start = i
        while i < content.endIndex, !Self.endsName(content[i]) { i += 1 }
        guard i - start <= 16 else { return }
        let name = String(decoding: content[start..<i], as: UTF8.self).lowercased()
        if closes {
            if name == "head" || name == "html" || name == "body" { ended = true }
            return
        }
        switch name {
        case "head": found.hasHead = true
        case "body", "frameset": ended = true
        case "meta": meta(Self.attributes(content[i...]))
        case "link":
            let its = Self.attributes(content[i...])
            let rel = Self.word(its["rel"]).split(whereSeparator: \.isWhitespace)
            if found.linkedPicture == nil, rel.contains("image_src"), let href = its["href"] {
                found.linkedPicture = href
            }
        default:
            if let raw = Raw(rawValue: name) {
                state = .raw(raw, from: at)
            } else if !found.hasHead, !Self.ofHead.contains(name) {
                ended = true
            }
        }
    }

    private mutating func meta(_ its: [String: Data]) {
        if let charset = its["charset"], found.charset == nil {
            found.charset = Self.word(charset)
        }
        guard let content = its["content"],
            !content.allSatisfy(Self.isSpace)
        else { return }
        if Self.word(its["http-equiv"]) == "content-type", found.charset == nil {
            found.charset = Self.charset(of: String(decoding: content, as: UTF8.self))
        }
        switch Self.word(its["property"] ?? its["name"]) {
        case "og:image", "og:image:url", "og:image:secure_url":
            if found.picture == nil { found.picture = content }
        case "twitter:image", "twitter:image:src":
            if found.otherPicture == nil { found.otherPicture = content }
        case "og:title": if found.sharedTitle == nil { found.sharedTitle = content }
        case "twitter:title": if found.otherTitle == nil { found.otherTitle = content }
        default: break
        }
    }

    /// A tag's attributes by name in lower case, as they stand there; of two the first counts.
    private static func attributes(_ content: Slice<UnsafeRawBufferPointer>) -> [String: Data] {
        var out: [String: Data] = [:]
        var i = content.startIndex
        let end = content.endIndex
        while i < end {
            while i < end, isSpace(content[i]) || content[i] == UInt8(ascii: "/") { i += 1 }
            let start = i
            // An `=` that comes first is a part of the name.
            while i < end, i == start || content[i] != UInt8(ascii: "="), !endsName(content[i]) {
                i += 1
            }
            let nameEnd = i
            while i < end, isSpace(content[i]) { i += 1 }
            var value = content[end..<end]
            if i < end, content[i] == UInt8(ascii: "=") {
                i += 1
                while i < end, isSpace(content[i]) { i += 1 }
                if i < end, content[i] == UInt8(ascii: "\"") || content[i] == UInt8(ascii: "'") {
                    let quote = content[i]
                    let from = i + 1
                    i = from
                    while i < end, content[i] != quote { i += 1 }
                    value = content[from..<i]
                    if i < end { i += 1 }
                } else {
                    let from = i
                    while i < end, !isSpace(content[i]) { i += 1 }
                    value = content[from..<i]
                }
            }
            guard nameEnd > start, nameEnd - start <= 32 else { continue }
            let name = String(decoding: content[start..<nameEnd], as: UTF8.self).lowercased()
            if out[name] == nil { out[name] = Data(value) }
        }
        return out
    }

    /// A value that is one of a few words, in lower case and without the space around it.
    private static func word(_ value: Data?) -> String {
        guard let value, value.count <= 256 else { return "" }
        return String(decoding: value, as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    // MARK: What it offers

    struct Offer: Sendable, Hashable {
        var title: String?
        /// The address of the picture as the page wrote it, relative perhaps.
        var picture: String?
    }

    /// What the head offered, read in the character set the page is in. `contentType`: the header
    /// it came with.
    func offer(contentType: String?) -> Offer {
        if let wide = Self.utf16(bytes) {
            // Read again as what it says: no byte of it stands for itself.
            var reader = PageReader(limit: limit)
            _ = reader.take(Data(wide.utf8))
            return Self.texts(reader.found, .utf8)
        }
        return Self.texts(found, encoding(contentType))
    }

    private static func texts(_ found: Found, _ encoding: String.Encoding) -> Offer {
        func text(_ value: Data?) -> String? {
            value.flatMap { decode($0, encoding) }.map(CharacterReferences.decoded)
        }
        let title = [found.sharedTitle, found.title, found.otherTitle].lazy
            .compactMap { text($0).flatMap(tidy) }.first
        let picture = [found.picture, found.otherPicture, found.linkedPicture].lazy
            .compactMap { text($0).flatMap(address) }.first
        return Offer(title: title, picture: picture)
    }

    /// The longest title of an item.
    static let titleMax = 500

    /// A title on one line, without what cannot be seen, cut at the end of a character.
    private static func tidy(_ text: String) -> String? {
        let seen = String.UnicodeScalarView(
            text.unicodeScalars.map { $0.properties.isWhitespace ? " " : $0 }.filter {
                switch $0.properties.generalCategory {
                case .control, .format, .surrogate, .privateUse:
                    // A joiner is a part of the character round it.
                    $0 == "\u{200D}" || $0 == "\u{200C}"
                default: true
                }
            })
        let words = String(seen).split(separator: " ").joined(separator: " ")
        var out = ""
        var length = 0
        for character in words {
            length += character.utf16.count
            guard length <= titleMax else { break }
            out.append(character)
        }
        // Joiners, fillers and the like alone show nothing.
        let shows = out.unicodeScalars.contains {
            !$0.properties.isDefaultIgnorableCodePoint && !$0.properties.isWhitespace
        }
        return shows ? out : nil
    }

    /// An address as a browser takes it out of a page: without the space around it, and without the
    /// line breaks and tabs in it.
    private static func address(_ text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .filter { !["\n", "\r", "\r\n", "\t"].contains($0) }
        return text.isEmpty || text.utf8.count > 4096 ? nil : text
    }

    // MARK: Character sets

    private static func utf16(_ bytes: Data) -> String? {
        let mark = [UInt8](bytes.prefix(2))
        guard mark == [0xFE, 0xFF] || mark == [0xFF, 0xFE] else { return nil }
        let whole = bytes.count % 2 == 0 ? bytes : bytes.dropLast()
        return String(data: whole, encoding: .utf16)
    }

    /// As a browser finds it: a mark at the page's beginning, the header, the page's own word, and
    /// else UTF-8 when it can be that.
    private func encoding(_ contentType: String?) -> String.Encoding {
        if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { return .utf8 }
        for name in [contentType.flatMap(Self.charset), found.charset] {
            if let name, let known = Self.encoding(named: name) { return known }
        }
        return Self.isUTF8(bytes) ? .utf8 : .windowsCP1252
    }

    /// The `charset` of a content type.
    static func charset(of contentType: String) -> String? {
        for part in contentType.split(separator: ";").dropFirst() {
            let pair = part.split(separator: "=", maxSplits: 1)
            guard pair.count == 2,
                pair[0].trimmingCharacters(in: .whitespaces).lowercased() == "charset"
            else { continue }
            let name = pair[1].trimmingCharacters(in: CharacterSet(charactersIn: " \t\"'"))
            return name.isEmpty ? nil : name.lowercased()
        }
        return nil
    }

    /// Names browsers read as another set than they say, a wider one of the same letters.
    private static let wider = [
        "iso-8859-1": "windows-1252", "latin1": "windows-1252", "us-ascii": "windows-1252",
        "ascii": "windows-1252", "iso-8859-9": "windows-1254", "tis-620": "windows-874",
        "gb2312": "gb18030", "gbk": "gb18030", "shift_jis": "cp932", "shift-jis": "cp932",
        "sjis": "cp932", "x-sjis": "cp932", "euc-kr": "cp949", "ks_c_5601-1987": "cp949",
    ]

    static func encoding(named name: String) -> String.Encoding? {
        // A page that can be read as ASCII says so wrongly.
        if name.hasPrefix("utf-16") { return .utf8 }
        let name = wider[name] ?? name
        let id = CFStringConvertIANACharSetNameToEncoding(name as CFString)
        guard id != kCFStringEncodingInvalidId else { return nil }
        return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(id))
    }

    private static func isUTF8(_ bytes: Data) -> Bool {
        if String(validating: bytes, as: UTF8.self) != nil { return true }
        // The last character may have been cut in the middle.
        return (1...3).contains {
            bytes.count > $0 && String(validating: bytes.dropLast($0), as: UTF8.self) != nil
        }
    }

    private static func decode(_ bytes: Data, _ encoding: String.Encoding) -> String? {
        encoding == .utf8
            ? String(decoding: bytes, as: UTF8.self) : String(data: bytes, encoding: encoding)
    }
}

/// The character references of a page's texts.
enum CharacterReferences {
    /// U+00A0 to U+00FF, in their order.
    private static let latin =
        "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"

    private static let named: [Substring: Unicode.Scalar] = {
        var out: [Substring: Unicode.Scalar] = [
            "amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "AMP": "&", "LT": "<",
            "GT": ">", "QUOT": "\"", "ndash": "\u{2013}", "mdash": "\u{2014}",
            "lsquo": "\u{2018}", "rsquo": "\u{2019}", "sbquo": "\u{201A}", "ldquo": "\u{201C}",
            "rdquo": "\u{201D}", "bdquo": "\u{201E}", "lsaquo": "\u{2039}", "rsaquo": "\u{203A}",
            "bull": "\u{2022}", "hellip": "\u{2026}", "prime": "\u{2032}", "trade": "\u{2122}",
            "euro": "\u{20AC}", "larr": "\u{2190}", "uarr": "\u{2191}", "rarr": "\u{2192}",
            "darr": "\u{2193}", "minus": "\u{2212}", "infin": "\u{221E}", "hearts": "\u{2665}",
            "OElig": "\u{0152}", "oelig": "\u{0153}", "Scaron": "\u{0160}", "scaron": "\u{0161}",
            "ensp": "\u{2002}", "emsp": "\u{2003}", "thinsp": "\u{2009}", "zwnj": "\u{200C}",
            "zwj": "\u{200D}", "vert": "|", "lbrack": "[", "rbrack": "]", "sol": "/", "num": "#",
            "colon": ":", "comma": ",", "period": ".", "excl": "!", "quest": "?",
        ]
        for (i, name) in latin.split(separator: " ").enumerated() {
            out[name] = Unicode.Scalar(UInt32(0xA0 + i))
        }
        return out
    }()

    /// Numbers that stand for what they were in Windows' set, 128 to 159.
    private static let windows: [UInt32] = [
        0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160,
        0x2039, 0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013,
        0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178,
    ]

    /// `text` with its references replaced, once: what they stand for is not read again.
    static func decoded(_ text: String) -> String {
        guard text.utf8.contains(UInt8(ascii: "&")) else { return text }
        var out = ""
        var rest = text[...]
        while let i = rest.firstIndex(of: "&") {
            out += rest[..<i]
            rest = rest[rest.index(after: i)...]
            guard let (scalar, end) = reference(rest) else {
                out += "&"
                continue
            }
            out.unicodeScalars.append(scalar)
            rest = rest[end...]
        }
        return out + rest
    }

    private static func reference(_ rest: Substring) -> (Unicode.Scalar, String.Index)? {
        // The longest name there is has eight letters, and no number needs more.
        let head = rest.prefix(12)
        func end(_ i: String.Index) -> String.Index {
            i < rest.endIndex && rest[i] == ";" ? rest.index(after: i) : i
        }
        guard head.first == "#" else {
            guard let i = head.firstIndex(of: ";"), let scalar = named[head[..<i]] else {
                return nil
            }
            return (scalar, end(i))
        }
        let isHex = head.dropFirst().first.map { $0 == "x" || $0 == "X" } ?? false
        let digits = head.dropFirst(isHex ? 2 : 1).prefix {
            $0.isASCII && (isHex ? $0.isHexDigit : $0.isNumber)
        }
        guard let number = UInt32(digits, radix: isHex ? 16 : 10) else { return nil }
        let value = (128..<160).contains(number) ? windows[Int(number) - 128] : number
        let scalar = value == 0 ? nil : Unicode.Scalar(value)
        return (scalar ?? "\u{FFFD}", end(digits.endIndex))
    }
}
