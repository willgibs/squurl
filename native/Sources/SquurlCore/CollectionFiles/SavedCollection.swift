import Foundation
import SquurlModels
import SquurlStore

/// `squurl.json`, the first entry of a collection file (docs/protocols/collection-file.md): what the
/// collection and its items are called and where they belong.
struct SavedCollection: Sendable, Hashable {
    static let entry = "squurl.json"
    /// The format this Squurl writes, and the oldest whose readers can open what it writes. The second has
    /// descriptions, which a reader of the first passes over.
    static let format = 2
    static let reads = 1
    static let maxBytes = 16 * 1024 * 1024
    static let maxInside = 500
    /// As many as an item of any other library may have (`EagleItem.most`).
    static let maxTags = 200
    /// Different ones in the whole file: a stranger's words would else fill the library's own list.
    static let maxDifferentTags = 1000
    /// Of the whole file: how often a tag may be given, and in how many collections beside its first an
    /// item may be, all of them counted. Each is a row, and a file of a few megabytes would else make a
    /// library larger by hundreds.
    static let maxTagsGiven = 40_000
    static let maxMorePlaces = 20_000
    /// As many as the words of one detail may be (DETAIL_WORDS_MAX).
    static let maxDetailWords = 2000

    struct Collection: Sendable, Hashable {
        var name: String
        var color: String?
        /// Which of the items is its cover, from 0.
        var cover: Int?
    }

    struct Item: Sendable, Hashable {
        enum Content: Sendable, Hashable {
            /// The entry that holds its bytes.
            case file(String)
            /// And the entry with the picture of its page.
            case link(String, picture: String?)
            case note(String)
        }
        var content: Content
        var title: String?
        var note: String?
        var author: String?
        var source: String?
        var sourceTitle: String?
        /// What it was called where it came from.
        var fileName: String?
        /// `0xRRGGBB`: what stands in the place of its picture until that is made. The sender says so, and
        /// no library keeps it.
        var ground: UInt32?
        var tags: [String] = []
        /// 0 for the collection itself, n for the nth inside it.
        var places: [Int] = [0]
        var details: [Detail] = []
        var description: SentDescription?
    }

    struct Detail: Sendable, Hashable {
        var place: API.DetailPlace
        var words: String?
    }

    var collection: Collection
    var inside: [Collection] = []
    /// What could be read of them, in their order.
    var items: [Item] = []
    /// Items of a kind that only a later Squurl knows, and items whose record cannot be read.
    var unknown = 0
    var unreadable = 0
}

// MARK: Writing

extension SavedCollection {
    /// The bytes of `squurl.json`. The oldest reader stands first, where one finds it that knows nothing
    /// of the rest.
    func written() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let rest = try encoder.encode(
            Written(
                format: Self.format, name: collection.name, color: collection.color,
                cover: collection.cover,
                inside: inside.isEmpty ? nil : inside.map(Written.Inside.init),
                items: items.map(Written.Item.init)))
        return Data("{\"reads\":\(Self.reads),".utf8) + rest.dropFirst()
    }

    private struct Written: Encodable {
        struct Inside: Encodable {
            var name: String
            var color: String?
            var cover: Int?

            init(_ collection: Collection) {
                (name, color, cover) = (collection.name, collection.color, collection.cover)
            }
        }

        struct Item: Encodable {
            var kind: String
            var file: String?
            var url: String?
            var picture: String?
            var text: String?
            var fileName: String?
            var color: String?
            var title: String?
            var note: String?
            var author: String?
            var source: String?
            var sourceTitle: String?
            var tags: [String]?
            var `in`: [Int]?
            var details: [Detail]?
            var description: Description?

            init(_ item: SavedCollection.Item) {
                switch item.content {
                case .file(let entry): (kind, file) = ("file", entry)
                case .link(let address, let entry): (kind, url, picture) = ("link", address, entry)
                case .note(let words): (kind, text) = ("note", words)
                }
                (fileName, title, note) = (item.fileName, item.title, item.note)
                color = item.ground.map { String(format: "#%06x", $0 & 0xFF_FFFF) }
                (author, source, sourceTitle) = (item.author, item.source, item.sourceTitle)
                tags = item.tags.isEmpty ? nil : item.tags
                `in` = item.places == [0] ? nil : item.places
                details = item.details.isEmpty ? nil : item.details.map(Detail.init)
                description = item.description.map(Description.init)
            }
        }

        struct Description: Encodable {
            var words: String
            /// "person", the sender, or "agent".
            var by: String
            var app: String?
            var language: String?

            init(_ said: SentDescription) {
                words = said.words
                by = said.isByPerson ? "person" : "agent"
                (app, language) = (said.app, said.language)
            }
        }

        struct Detail: Encodable {
            var x: Double
            var y: Double
            var width: Double
            var height: Double
            var page: Int?
            var at: Double?
            var words: String?

            init(_ detail: SavedCollection.Detail) {
                let place = detail.place
                (x, y, width, height) = (place.x, place.y, place.width, place.height)
                (page, at, words) = (place.page, place.at, detail.words)
            }
        }

        var format: Int
        var name: String
        var color: String?
        var cover: Int?
        var inside: [Inside]?
        var items: [Item]
    }
}

// MARK: Reading

extension SavedCollection {
    enum Refusal: Error { case damaged, newer, tooLarge }

    /// The oldest reader that opens a file whose `squurl.json` begins with `head`; nil when it does not
    /// begin as each does. It is looked for in the bytes, before anything is parsed, so that a later
    /// Squurl may change all that follows.
    static func oldestReader(_ head: some Swift.Collection<UInt8>) -> Int? {
        let start = Array("{\"reads\":".utf8)
        guard head.starts(with: start) else { return nil }
        let digits = head.dropFirst(start.count).prefix { (0x30...0x39).contains($0) }
        guard (1...9).contains(digits.count),
            head.dropFirst(start.count + digits.count).first == UInt8(ascii: ",")
        else { return nil }
        return Int(String(decoding: digits, as: UTF8.self))
    }

    /// Reads what a stranger wrote: anything in it may be missing or of another shape.
    init(reading data: Data) throws(Refusal) {
        guard data.count <= Self.maxBytes else { throw .tooLarge }
        guard let oldest = Self.oldestReader(data) else { throw .damaged }
        guard oldest <= Self.format else { throw .newer }
        guard JSONGuard.check(data, maxBytes: Self.maxBytes) == nil,
            let row = EagleJSON.parsed(data)
                ?? EagleJSON.withWholeCharacters(data).flatMap(EagleJSON.parsed),
            let rows = row["items"] as? [Any]
        else { throw .damaged }
        guard rows.count <= API.Limits.collectionFileItemsMax else { throw .tooLarge }
        let insides = row["inside"] as? [Any] ?? []
        guard insides.count <= Self.maxInside else { throw .tooLarge }

        collection = Self.collection(row)
        inside = insides.map { Self.collection($0 as? [String: Any] ?? [:]) }
        var kept: [Int: Int] = [:]
        var tags = Set<String>()
        var (tagsGiven, morePlaces) = (0, 0)
        for (at, row) in rows.enumerated() {
            guard let row = row as? [String: Any] else {
                unreadable += 1
                continue
            }
            do throws(ItemRefusal) {
                var item = try Self.item(row, inside: inside.count)
                item.tags.removeAll {
                    let tag = $0.precomposedStringWithCanonicalMapping.lowercased()
                    if tags.contains(tag) { return false }
                    guard tags.count < Self.maxDifferentTags else { return true }
                    tags.insert(tag)
                    return false
                }
                item.tags = Array(item.tags.prefix(Self.maxTagsGiven - tagsGiven))
                tagsGiven += item.tags.count
                item.places = Array(item.places.prefix(1 + Self.maxMorePlaces - morePlaces))
                morePlaces += item.places.count - 1
                kept[at] = items.count
                items.append(item)
            } catch {
                switch error {
                case .unknown: unknown += 1
                case .unreadable: unreadable += 1
                }
            }
        }
        moveCovers(kept)
    }

    /// The same without the items at some places, which could not be taken out of the file.
    func without(_ gone: Set<Int>) -> SavedCollection {
        guard !gone.isEmpty else { return self }
        var (record, kept) = (self, [Int: Int]())
        record.items = []
        for (at, item) in items.enumerated() where !gone.contains(at) {
            kept[at] = record.items.count
            record.items.append(item)
        }
        record.moveCovers(kept)
        return record
    }

    /// `kept`: where each item stands now that others are gone. A cover has to be in its collection.
    private mutating func moveCovers(_ kept: [Int: Int]) {
        func moved(_ cover: Int?, of number: Int) -> Int? {
            guard let at = cover.flatMap({ kept[$0] }), items[at].places.contains(number) else {
                return nil
            }
            return at
        }
        collection.cover = moved(collection.cover, of: 0)
        for at in inside.indices { inside[at].cover = moved(inside[at].cover, of: at + 1) }
    }

    /// The nth collection: 0 is the file's own, and the others are those inside it.
    func collection(_ number: Int) -> Collection {
        number == 0 ? collection : inside[number - 1]
    }

    /// How many of its collections hold something. The others do not come.
    var filled: Int { Set(items.flatMap(\.places)).union([0]).count }

    private static func collection(_ row: [String: Any]) -> Collection {
        Collection(
            name: FolderWalk.collectionName(text(row["name"], atMost: 200) ?? "Collection"),
            color: (row["color"] as? String).flatMap { isColor($0) ? $0.lowercased() : nil },
            cover: number(row["cover"]))
    }

    private static func isColor(_ text: String) -> Bool {
        text.utf8.count == 7 && text.utf8.first == UInt8(ascii: "#")
            && text.utf8.dropFirst().allSatisfy {
                (0x30...0x39).contains($0) || (0x41...0x46).contains($0)
                    || (0x61...0x66).contains($0)
            }
    }

    private static func ground(_ value: Any?) -> UInt32? {
        (value as? String).flatMap { isColor($0) ? UInt32($0.dropFirst(), radix: 16) : nil }
    }

    private static func number(_ value: Any?) -> Int? {
        (value as? NSNumber).flatMap { Int(exactly: $0.doubleValue) }
    }

    /// Without what nobody can see in it and what turns the direction of the rest, cut at a length; nil
    /// when nothing is left. `lines`: it may have several.
    static func text(_ value: Any?, atMost length: Int, lines: Bool = false) -> String? {
        guard let whole = value as? String else { return nil }
        // A file holds megabytes of it, and cleaning them takes a while: more than this is not looked at.
        let value = String(whole.unicodeScalars.prefix(4 * length + 1000))
        let shown =
            lines
            ? value.replacingOccurrences(of: "\r\n", with: "\n").split(
                separator: "\n", omittingEmptySubsequences: false
            ).map { InvisibleText.removeInvisible(String($0)) }.joined(separator: "\n")
            : InvisibleText.removeInvisible(value)
        return EagleJSON.text(shown, atMost: length, lines: lines)
    }

    /// An http or https address without a name and password. One with characters nobody can see is written
    /// as a browser writes it, where they are seen.
    static func address(_ value: Any?) -> String? {
        guard let value = value as? String, value.utf8.count <= 4096, HTTPURL.isValid(value),
            let parts = URLComponents(string: value), parts.user == nil, parts.password == nil
        else { return nil }
        if InvisibleText.removeInvisible(value) == value { return value }
        return parts.string.flatMap {
            HTTPURL.isValid($0) && InvisibleText.removeInvisible($0) == $0 ? $0 : nil
        }
    }
}

extension SavedCollection {
    private enum ItemRefusal: Error { case unknown, unreadable }

    private static func item(_ row: [String: Any], inside: Int) throws(ItemRefusal) -> Item {
        var item: Item
        switch row["kind"] as? String {
        case "file":
            guard let entry = row["file"] as? String else { throw .unreadable }
            item = Item(content: .file(entry))
            item.fileName = text(row["fileName"], atMost: 255)
            item.ground = ground(row["color"])
            item.note = text(row["note"], atMost: 20_000, lines: true)
            item.details = Self.details(row["details"])
            item.description = description(row["description"])
        case "link":
            guard let address = Self.address(row["url"]) else { throw .unreadable }
            item = Item(content: .link(address, picture: row["picture"] as? String))
            item.ground = ground(row["color"])
            item.note = text(row["note"], atMost: 20_000, lines: true)
            item.details = Self.details(row["details"])
            item.description = description(row["description"])
        case "note":
            guard let words = text(row["text"], atMost: 20_000, lines: true) else {
                throw .unreadable
            }
            item = Item(content: .note(words))
        case nil: throw .unreadable
        default: throw .unknown
        }
        item.title = text(row["title"], atMost: 500)
        item.author = text(row["author"], atMost: 200)
        item.source = address(row["source"])
        item.sourceTitle = text(row["sourceTitle"], atMost: 500)
        item.tags = (row["tags"] as? [Any] ?? []).prefix(maxTags).compactMap {
            text($0, atMost: 100)
        }
        var seen = Set<Int>()
        let places = (row["in"] as? [Any] ?? []).prefix(maxInside + 1).compactMap(number).filter {
            (0...inside).contains($0) && seen.insert($0).inserted
        }
        item.places = places.isEmpty ? [0] : places
        return item
    }

    /// What is said of its picture, held to what an agent here may write: no web address, when it is not the
    /// sender's own.
    private static func description(_ value: Any?) -> SentDescription? {
        guard let row = value as? [String: Any], let given = text(row["words"], atMost: 5000) else {
            return nil
        }
        let kept = DescriptionWords.kept(of: given).unicodeScalars
        let words = DescriptionWords.kept(of: String(kept.prefix(API.Limits.descriptionMax)))
        let isByPerson = row["by"] as? String == "person"
        guard !words.isEmpty, isByPerson || !DescriptionWords.holdsAddress(words) else {
            return nil
        }
        return SentDescription(
            words: words, isByPerson: isByPerson,
            app: isByPerson ? nil : text(row["app"], atMost: 120),
            language: (row["language"] as? String).flatMap {
                DescriptionWords.isLanguage($0) ? $0 : nil
            })
    }

    /// Those that point at a part of the picture, as many and with as many words as an item holds.
    private static func details(_ value: Any?) -> [Detail] {
        var room = API.Limits.detailsWordsMax
        return (value as? [Any] ?? []).prefix(API.Limits.detailsMax).compactMap { row -> Detail? in
            guard let row = row as? [String: Any] else { return nil }
            func side(_ name: String) -> Double {
                (row[name] as? NSNumber)?.doubleValue ?? .nan
            }
            let place = API.DetailPlace(
                x: side("x"), y: side("y"), width: side("width"), height: side("height"),
                page: number(row["page"]).flatMap {
                    (1...LibraryStore.pdfPagesMax).contains($0) ? $0 : nil
                },
                at: (row["at"] as? NSNumber).flatMap {
                    (0...1e9).contains($0.doubleValue) ? $0.doubleValue : nil
                })
            guard [place.x, place.y].allSatisfy((0...1).contains),
                [place.width, place.height].allSatisfy({ (0.000_001...1).contains($0) }),
                (try? DetailPlace(place)) != nil
            else { return nil }
            let words = text(
                row["words"], atMost: min(maxDetailWords, room), lines: true)
            room -= words?.unicodeScalars.count ?? 0
            return Detail(place: place, words: words)
        }
    }
}
