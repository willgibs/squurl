import CryptoKit
import Foundation

/// Binds the pages of a board, each of which WebKit wrote as a PDF of its own, into the one file a
/// person gets: with their titles as its outline, the places a click opens, its name, and pictures
/// packed as photographs are (`PackedPicture`), which WebKit writes without loss at ten times the size.
///
/// macOS's own reader of PDFs is not asked: nothing in the app opens one with it (docs/adr/0015), and
/// PDFKit would write which macOS this is into the file and lose the clear parts of pictures. The
/// pages are taken apart as the plain text a PDF is (`PrintedPDF`): what a page needs goes over as it
/// stands, under a new number, and once where several pages have the same.
actor PDFBinder {
    struct Link: Equatable {
        var url: String
        /// From the page's top left, in points.
        var box: CGRect
    }
    struct Page {
        /// The PDF WebKit wrote, whose first page this is.
        var printed: Data
        var width: Int
        var height: Int
        /// Empty for one that has none.
        var title = ""
        var links: [Link] = []
    }

    private let out: FileHandle
    private let title: String
    private var written: Int
    /// Where each object begins, by its number less one.
    private var places: [Int?] = Array(repeating: nil, count: PDFBinder.outline)
    private var pages: [(number: Int, title: String)] = []
    /// What is in the file already, by what it says: the same font or profile is there once.
    private var known: [SHA256.Digest: Int] = [:]

    /// The numbers of what is written last and named from the start.
    private static let (catalog, tree, info, outline) = (1, 2, 3, 4)

    /// `file` is made anew.
    init(file: URL, title: String) throws {
        // The second line says that this is no text, to whoever would change its line ends.
        let start = Data("%PDF-1.4\n%".utf8) + Data([0xE2, 0xE3, 0xCF, 0xD3, 0x0A])
        try start.write(to: file)
        out = try FileHandle(forWritingTo: file)
        written = Int(try out.seekToEnd())
        self.title = title
    }

    deinit { try? out.close() }

    func add(_ page: Page) throws {
        let printed = try PrintedPDF(page.printed)
        let content = try printed.firstPage()
        var copied: [Int: Int] = [:]
        var entries: [(String, PDFValue)] = [
            ("Type", .plain("/Page")), ("Parent", .reference(Self.tree)),
            ("MediaBox", .plain("[0 0 \(page.width) \(page.height)]")),
        ]
        for name in ["Resources", "Contents"] {
            guard let value = content[name] else { throw PrintedPDF.Trouble.unknown("no \(name)") }
            entries.append((name, try copy(value, of: printed, &copied)))
        }
        if !page.links.isEmpty {
            let links = page.links.map { Self.annotation($0, height: page.height) }
            entries.append(("Annots", .array(links)))
        }
        // Two pages may look alike, and are two all the same.
        places.append(nil)
        let number = places.count
        try put(number, PDFValue.dictionary(entries).bytes)
        pages.append((number, page.title))
    }

    /// Writes what holds the pages together. Returns how large the file is.
    func finish() throws -> Int {
        let kids = pages.map { "\($0.number) 0 R" }.joined(separator: " ")
        try put(Self.tree, "<</Type/Pages/Count \(pages.count)/Kids[\(kids)]>>")
        var catalog = "<</Type/Catalog/Pages \(Self.tree) 0 R"
        catalog += "/ViewerPreferences<</DisplayDocTitle true>>"
        if pages.contains(where: { !$0.title.isEmpty }) {
            try writeOutline()
            catalog += "/Outlines \(Self.outline) 0 R"
        }
        try put(Self.catalog, catalog + ">>")
        var info = "<</Title \(Self.text(title))/Producer(Squurl)/Creator(Squurl)"
        info += "/CreationDate(D:\(Self.now()))>>"
        try put(Self.info, info)
        let start = written
        var table = "xref\n0 \(places.count + 1)\n0000000000 65535 f \n"
        for place in places {
            table += place.map { Self.tenDigits($0) + " 00000 n \n" } ?? "0000000000 65535 f \n"
        }
        let id = "<\(UUID().uuidString.replacing("-", with: ""))>"
        table += "trailer\n<</Size \(places.count + 1)/Root \(Self.catalog) 0 R"
        table += "/Info \(Self.info) 0 R/ID[\(id)\(id)]>>\nstartxref\n\(start)\n%%EOF\n"
        try write(Data(table.utf8))
        return written
    }

    private func writeOutline() throws {
        let first = places.count + 1
        places += Array(repeating: nil, count: pages.count)
        for (at, page) in pages.enumerated() {
            let title = page.title.isEmpty ? "Frame \(at + 1)" : page.title
            var entry = "<</Title \(Self.text(title))/Parent \(Self.outline) 0 R"
            entry += "/Dest[\(page.number) 0 R/Fit]"
            if at > 0 { entry += "/Prev \(first + at - 1) 0 R" }
            if at + 1 < pages.count { entry += "/Next \(first + at + 1) 0 R" }
            try put(first + at, entry + ">>")
        }
        var root = "<</Type/Outlines/Count \(pages.count)/First \(first) 0 R"
        root += "/Last \(first + pages.count - 1) 0 R>>"
        try put(Self.outline, root)
    }

    // MARK: What a page needs

    /// The value as it stands in this file: what it names is copied first.
    private func copy(
        _ value: PDFValue, of printed: PrintedPDF, _ copied: inout [Int: Int], depth: Int = 0
    ) throws -> PDFValue {
        guard depth < PrintedPDF.deepest else { throw PrintedPDF.Trouble.unknown("too deep") }
        switch value {
        case .plain: return value
        case .array(let values):
            var new: [PDFValue] = []
            for value in values {
                new.append(try copy(value, of: printed, &copied, depth: depth + 1))
            }
            return .array(new)
        case .dictionary(let entries):
            var new: [(String, PDFValue)] = []
            for (name, value) in entries {
                new.append((name, try copy(value, of: printed, &copied, depth: depth + 1)))
            }
            return .dictionary(new)
        case .reference(let old):
            if let number = copied[old] {
                // Nothing a page needs names itself.
                guard number > 0 else { throw PrintedPDF.Trouble.unknown("a circle") }
                return .reference(number)
            }
            try Task.checkCancellation()
            copied[old] = 0
            let object = try printed.object(old, depth: depth)
            var entries = object.value
            var stream = object.stream
            if entries["Subtype"] == .plain("/Image"), let whole = stream {
                entries["Interpolate"] = .plain("true")
                if let packed = try PackedPicture(entries, whole, in: printed) {
                    stream = packed.jpeg
                    entries["Filter"] = .plain("/DCTDecode")
                }
            }
            if let stream { entries["Length"] = .plain("\(stream.count)") }
            var bytes = try copy(entries, of: printed, &copied, depth: depth + 1).bytes
            if let stream {
                bytes += Data("\nstream\n".utf8) + stream + Data("\nendstream".utf8)
            }
            let number = try add(bytes)
            copied[old] = number
            return .reference(number)
        }
    }

    private static func annotation(_ link: Link, height: Int) -> PDFValue {
        let (box, top) = (link.box, Double(height))
        let corners = [box.minX, top - box.maxY, box.maxX, top - box.minY]
        let rect = corners.map { "\(($0 * 100).rounded() / 100)" }.joined(separator: " ")
        var entry = "<</Type/Annot/Subtype/Link/F 4/Border[0 0 0]/Rect[\(rect)]"
        entry += "/A<</S/URI/URI\(literal(link.url))>>>>"
        return .plain(entry)
    }

    // MARK: Writing

    /// Puts an object in the file, unless one that says the same is there.
    private func add(_ bytes: Data) throws -> Int {
        let digest = SHA256.hash(data: bytes)
        if let number = known[digest] { return number }
        places.append(nil)
        let number = places.count
        try put(number, bytes)
        known[digest] = number
        return number
    }

    private func put(_ number: Int, _ text: String) throws {
        try put(number, Data(text.utf8))
    }

    private func put(_ number: Int, _ bytes: Data) throws {
        places[number - 1] = written
        try write(Data("\(number) 0 obj\n".utf8) + bytes + Data("\nendobj\n".utf8))
    }

    private func write(_ bytes: Data) throws {
        try out.write(contentsOf: bytes)
        written += bytes.count
    }

    /// Text of any language, as PDF has it: UTF-16 after a mark that says so.
    private static func text(_ text: String) -> String {
        let units = text.utf16.map { unit in
            let digits = String(unit, radix: 16)
            return String(repeating: "0", count: 4 - digits.count) + digits
        }
        return "<feff\(units.joined())>"
    }

    /// An address, which has only plain letters.
    private static func literal(_ text: String) -> String {
        let safe = text.replacing("\\", with: "\\\\").replacing("(", with: "\\(")
            .replacing(")", with: "\\)")
        return "(\(safe))"
    }

    private static func tenDigits(_ number: Int) -> String {
        let digits = String(number)
        return String(repeating: "0", count: max(0, 10 - digits.count)) + digits
    }

    /// In Greenwich, wherever this Mac is.
    private static func now() -> String {
        Date.now.formatted(.iso8601).filter(\.isNumber) + "Z"
    }
}
