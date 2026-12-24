import Foundation

/// A value in a PDF. What names nothing else stays the letters it is.
indirect enum PDFValue: Equatable {
    /// A number, a name with its slash, a text, true, false or null.
    case plain(String)
    case array([PDFValue])
    case dictionary([(String, PDFValue)])
    /// Another object, by its number.
    case reference(Int)

    static func == (a: PDFValue, b: PDFValue) -> Bool { a.bytes == b.bytes }

    subscript(_ name: String) -> PDFValue? {
        get {
            guard case .dictionary(let entries) = self else { return nil }
            return entries.first { $0.0 == name }?.1
        }
        set {
            guard case .dictionary(var entries) = self else { return }
            entries.removeAll { $0.0 == name }
            if let newValue { entries.append((name, newValue)) }
            self = .dictionary(entries)
        }
    }

    var number: Int? {
        guard case .plain(let text) = self else { return nil }
        return Int(text)
    }

    var bytes: Data {
        var out = Data()
        write(to: &out)
        return out
    }

    private func write(to out: inout Data) {
        switch self {
        // Each letter is one byte, as it was read (`PDFReading.text`).
        case .plain(let text):
            out.append(contentsOf: text.unicodeScalars.map { UInt8(truncatingIfNeeded: $0.value) })
        case .reference(let number): out.append(contentsOf: "\(number) 0 R".utf8)
        case .array(let values):
            out.append(UInt8(ascii: "["))
            for (at, value) in values.enumerated() {
                if at > 0 { out.append(UInt8(ascii: " ")) }
                value.write(to: &out)
            }
            out.append(UInt8(ascii: "]"))
        case .dictionary(let entries):
            out.append(contentsOf: "<<".utf8)
            for (name, value) in entries {
                PDFValue.plain("/\(name) ").write(to: &out)
                value.write(to: &out)
            }
            out.append(contentsOf: ">>".utf8)
        }
    }
}

/// A PDF as macOS writes one of a web view: numbered objects in plain sight and a table that says
/// where each begins. Reads only that; anything else is `Trouble`, never a guess.
struct PrintedPDF {
    enum Trouble: Error, Equatable {
        /// It is not written as macOS has written PDFs until now.
        case unknown(String)
    }

    /// How far one thing may lie in another, by name or in place. WebKit's pages go some twenty deep,
    /// however much is on them; a broken file could go on until the stack is used up, which ends the app.
    static let deepest = 64

    private let bytes: Data
    private let places: [Int: Int]
    private let root: Int

    init(_ data: Data) throws {
        // Counted from 0, whatever it is a part of.
        bytes = data.startIndex == 0 ? data : Data(data)
        guard let last = bytes.range(of: Data("startxref".utf8), options: .backwards) else {
            throw Trouble.unknown("no table")
        }
        var reader = PDFReading(bytes, at: last.upperBound)
        guard let start = Int(reader.word()), (0..<bytes.count).contains(start) else {
            throw Trouble.unknown("no place of the table")
        }
        reader = PDFReading(bytes, at: start)
        guard reader.word() == "xref" else { throw Trouble.unknown("a packed table") }
        var places: [Int: Int] = [:]
        while true {
            let word = reader.word()
            if word == "trailer" { break }
            guard let from = Int(word), let count = Int(reader.word()),
                (0...bytes.count).contains(from), (0...bytes.count).contains(count)
            else { throw Trouble.unknown("the table") }
            for number in from..<from + count {
                guard let place = Int(reader.word()), Int(reader.word()) != nil else {
                    throw Trouble.unknown("the table")
                }
                if reader.word() == "n" { places[number] = place }
            }
        }
        let trailer = try reader.value()
        guard case .reference(let root)? = trailer["Root"], trailer["Encrypt"] == nil,
            trailer["Prev"] == nil
        else { throw Trouble.unknown("the trailer") }
        self.places = places
        self.root = root
    }

    func object(_ number: Int, depth: Int = 0) throws -> (value: PDFValue, stream: Data?) {
        guard depth < Self.deepest else { throw Trouble.unknown("too deep") }
        guard let place = places[number], (0..<bytes.count).contains(place) else {
            throw Trouble.unknown("no object \(number)")
        }
        var reader = PDFReading(bytes, at: place)
        guard reader.word() == "\(number)", reader.word() == "0", reader.word() == "obj" else {
            throw Trouble.unknown("object \(number)")
        }
        let value = try reader.value()
        guard reader.word() == "stream" else { return (value, nil) }
        var length = value["Length"]
        if case .reference(let other)? = length {
            length = try object(other, depth: depth + 1).value
        }
        guard let count = length?.number, let stream = reader.stream(count) else {
            throw Trouble.unknown("the stream of \(number)")
        }
        return (value, stream)
    }

    /// The first page's own entries.
    func firstPage() throws -> PDFValue {
        guard case .reference(var number)? = try object(root).value["Pages"] else {
            throw Trouble.unknown("no pages")
        }
        // Pages hang in a tree, which macOS makes flat for so few.
        for _ in 0..<8 {
            let node = try object(number).value
            if node["Type"] == .plain("/Page") { return node }
            guard case .array(let kids)? = node["Kids"], case .reference(let kid)? = kids.first
            else { break }
            number = kid
        }
        throw Trouble.unknown("no page")
    }
}

/// Reads one value after another.
struct PDFReading {
    private let bytes: Data
    private var at: Int

    init(_ bytes: Data, at: Int) { (self.bytes, self.at) = (bytes, at) }

    private var next: UInt8? { at < bytes.count ? bytes[at] : nil }

    private static func isSpace(_ byte: UInt8) -> Bool {
        [0, 9, 10, 12, 13, 32].contains(byte)
    }
    private static func ends(_ byte: UInt8) -> Bool {
        isSpace(byte) || "()<>[]{}/%".utf8.contains(byte)
    }

    private mutating func skipSpace() {
        while let byte = next {
            if byte == UInt8(ascii: "%") {
                while let byte = next, byte != 10, byte != 13 { at += 1 }
            } else if Self.isSpace(byte) {
                at += 1
            } else {
                return
            }
        }
    }

    /// A byte is a letter here, whatever it means, and is written back as the same byte.
    private func text(from start: Int) -> String {
        // What a mark opens and the file's end cuts off is passed over by more than there is.
        let end = min(at, bytes.count)
        guard start < end else { return "" }
        return String(String.UnicodeScalarView(bytes[start..<end].map { UnicodeScalar($0) }))
    }

    /// Letters and digits up to the next space or mark; empty at one, and at the end.
    mutating func word() -> String {
        skipSpace()
        let start = at
        while let byte = next, !Self.ends(byte) { at += 1 }
        return text(from: start)
    }

    /// What follows the word "stream": a line's end, and so many bytes.
    mutating func stream(_ count: Int) -> Data? {
        if next == 13 { at += 1 }
        guard next == 10, count >= 0, count < bytes.count - at else { return nil }
        return bytes.subdata(in: at + 1..<at + 1 + count)
    }

    mutating func value(depth: Int = 0) throws -> PDFValue {
        guard depth < PrintedPDF.deepest else { throw PrintedPDF.Trouble.unknown("too deep") }
        skipSpace()
        let start = at
        switch next {
        case UInt8(ascii: "/"):
            at += 1
            while let byte = next, !Self.ends(byte) { at += 1 }
            return .plain(text(from: start))
        case UInt8(ascii: "("):
            var open = 0
            while let byte = next {
                at += 1
                if byte == UInt8(ascii: "\\") { at += 1 }
                if byte == UInt8(ascii: "(") { open += 1 }
                if byte == UInt8(ascii: ")") { open -= 1 }
                if open == 0 { return .plain(text(from: start)) }
            }
            throw PrintedPDF.Trouble.unknown("a text without an end")
        case UInt8(ascii: "["):
            at += 1
            var values: [PDFValue] = []
            while true {
                skipSpace()
                if next == UInt8(ascii: "]") { break }
                values.append(try value(depth: depth + 1))
            }
            at += 1
            return .array(values)
        case UInt8(ascii: "<") where at + 1 < bytes.count && bytes[at + 1] == UInt8(ascii: "<"):
            at += 2
            var entries: [(String, PDFValue)] = []
            while true {
                skipSpace()
                if next == UInt8(ascii: ">") { break }
                guard next == UInt8(ascii: "/"), case .plain(let name) = try value(depth: depth + 1)
                else { throw PrintedPDF.Trouble.unknown("a name") }
                entries.append((String(name.dropFirst()), try value(depth: depth + 1)))
            }
            guard at + 1 < bytes.count, bytes[at + 1] == UInt8(ascii: ">") else {
                throw PrintedPDF.Trouble.unknown("a dictionary without an end")
            }
            at += 2
            return .dictionary(entries)
        case UInt8(ascii: "<"):
            while let byte = next, byte != UInt8(ascii: ">") { at += 1 }
            guard next != nil else { throw PrintedPDF.Trouble.unknown("a text without an end") }
            at += 1
            return .plain(text(from: start))
        default:
            let first = word()
            guard !first.isEmpty else { throw PrintedPDF.Trouble.unknown("a value") }
            // "12 0 R" names an object; "12 0" are two numbers.
            let after = at
            if let number = Int(first), word() == "0", word() == "R" { return .reference(number) }
            at = after
            return .plain(first)
        }
    }
}
