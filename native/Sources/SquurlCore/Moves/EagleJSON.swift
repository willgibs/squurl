import Darwin
import Foundation
import SquurlModels
import SquurlStore

/// The JSON in a library of the app Eagle, read as a stranger's (packages/api README, "An Eagle
/// library"): its size and depth are looked at before it is parsed, and no part of its path may be a
/// link. Everything in it may be missing or of another shape than its public description says.
enum EagleJSON {
    enum Unread: Error { case away, broken }

    /// The list of folders, and the record of one item.
    static let listBytes = 16 * 1024 * 1024
    static let itemBytes = 1024 * 1024

    static func object(in folder: String, atMost bytes: Int) -> Result<[String: Any], Unread> {
        let path = folder + "/metadata.json"
        let file = open(path, O_RDONLY | O_NOFOLLOW_ANY | O_CLOEXEC | O_NONBLOCK)
        guard file >= 0 else {
            if errno == EDEADLK { return .failure(.away) }
            var info = stat()
            let isAway = lstat(folder + "/.metadata.json.icloud", &info) == 0
            return .failure(isAway ? .away : .broken)
        }
        defer { close(file) }
        var info = stat()
        guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
            return .failure(.broken)
        }
        guard info.st_flags & UInt32(SF_DATALESS) == 0 else { return .failure(.away) }
        guard info.st_size > 0, info.st_size <= bytes else { return .failure(.broken) }
        var data = Data(count: Int(info.st_size))
        let count = data.withUnsafeMutableBytes { buffer -> Int in
            var done = 0
            while done < buffer.count {
                let more = read(file, buffer.baseAddress! + done, buffer.count - done)
                guard more > 0 else { break }
                done += more
            }
            return done
        }
        guard count == data.count, JSONGuard.check(data, maxBytes: bytes) == nil,
            let object = parsed(data) ?? withWholeCharacters(data).flatMap(parsed)
        else { return .failure(.broken) }
        return .success(object)
    }

    private static func parsed(_ data: Data) -> [String: Any]? {
        try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    /// The same without halves of characters, or nil when there are none. A program that counts in
    /// UTF-16 can cut a name in the middle of one, and writes the half it keeps as `\ud83d`, which
    /// Foundation refuses with all that is around it. A file of that name has the same sign for it.
    static func withWholeCharacters(_ data: Data) -> Data? {
        var bytes = [UInt8](data)
        func unit(at start: Int) -> UInt32? {
            guard start + 6 <= bytes.count, bytes[start] == 0x5C, bytes[start + 1] == 0x75 else {
                return nil
            }
            return UInt32(String(decoding: bytes[start + 2..<start + 6], as: UTF8.self), radix: 16)
        }
        var isChanged = false
        var at = 0
        while at < bytes.count {
            guard bytes[at] == 0x5C else {
                at += 1
                continue
            }
            guard let one = unit(at: at), (0xD800...0xDFFF).contains(one) else {
                at += 2
                continue
            }
            if one < 0xDC00, let next = unit(at: at + 6), (0xDC00...0xDFFF).contains(next) {
                at += 12
                continue
            }
            bytes.replaceSubrange(at + 2..<at + 6, with: "fffd".utf8)
            isChanged = true
            at += 6
        }
        return isChanged ? Data(bytes) : nil
    }

    /// When a file was written last, as far as the disk says.
    struct Mark: Sendable, Hashable {
        private var numbers: [Int64]

        /// Of the `metadata.json` in a folder; nil when there is none.
        init?(in folder: String) {
            var info = stat()
            guard lstat(folder + "/metadata.json", &info) == 0 else { return nil }
            numbers = [
                Int64(info.st_ino), Int64(info.st_size), Int64(info.st_mtimespec.tv_sec),
                Int64(info.st_mtimespec.tv_nsec), Int64(info.st_ctimespec.tv_sec),
                Int64(info.st_ctimespec.tv_nsec),
            ]
        }
    }

    /// An id to compare: whatever its capitals, and also one that was written as a number.
    static func id(_ value: Any?) -> String? {
        switch value {
        case let text as String:
            let id = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return id.isEmpty ? nil : id
        case let number as NSNumber: return number.stringValue
        case let object as [String: Any]: return id(object["id"])
        default: return nil
        }
    }

    /// Whether something is said to be so. What is no clear no is a yes: it is asked of what hides an
    /// item.
    static func isSo(_ value: Any?) -> Bool {
        switch value {
        case nil, is NSNull: false
        case let text as String:
            !["", "0", "false", "no"].contains(
                text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
        case let number as NSNumber: number.doubleValue != 0
        default: true
        }
    }

    /// A text without what nobody can see in it, or nil when nothing is left.
    static func text(_ value: Any?, atMost length: Int, lines: Bool = false) -> String? {
        guard let value = value as? String else { return nil }
        let shown = String(
            String.UnicodeScalarView(
                value.unicodeScalars.lazy.filter {
                    $0.properties.generalCategory != .control
                        || (lines && ($0 == "\n" || $0 == "\t"))
                }))
        var cut = ""
        var count = 0
        for character in shown.trimmingCharacters(in: .whitespacesAndNewlines) {
            count += character.unicodeScalars.count
            if count > length { break }
            cut.append(character)
        }
        return cut.isEmpty ? nil : cut
    }
}

/// The folders of an Eagle library, by their ids.
struct EagleFolders: Sendable {
    struct Folder: Sendable {
        var name: String
        /// The names of its collection, the outer first: the third level goes into the second.
        var place: [String]
    }

    /// Why an item stays out: it is in the trash, or in a locked folder, or its record or the list has
    /// a shape that leaves open whether it is.
    enum Hidden: Sendable { case trashed, locked, unclear }

    private(set) var byID: [String: Folder] = [:]
    /// Those with a password, and those within them.
    private(set) var locked: Set<String> = []
    /// False when a part of the list has a shape it cannot have. A folder that is not known may be a
    /// locked one then.
    private(set) var isWhole = true
    /// Where each place stands among all of them, as Eagle has them.
    private(set) var order: [[String]: Int] = [:]
    private(set) var smartFolders = 0

    /// Nil when it has no list of folders.
    init?(_ list: [String: Any]) {
        guard let folders = list["folders"] as? [Any] else { return nil }
        var inside: [String: [String]] = [:]
        take(folders, within: nil, [], isLocked: false, &inside)
        // An id that stands twice: what either of the two hides stays hidden, with all within both.
        var waiting = Array(locked)
        while let id = waiting.popLast() {
            for one in inside[id] ?? [] where locked.insert(one).inserted { waiting.append(one) }
        }
        smartFolders = Self.count(list["smartFolders"])
    }

    /// As deep as `JSONGuard` lets it be. `outer`: the folder around them that has an id.
    private mutating func take(
        _ folders: [Any], within outer: String?, _ above: [String], isLocked: Bool,
        _ inside: inout [String: [String]]
    ) {
        for row in folders {
            guard let row = row as? [String: Any] else {
                isWhole = false
                continue
            }
            let name = FolderWalk.collectionName(EagleJSON.text(row["name"], atMost: 200) ?? "")
            let place = above.count > 1 ? above : above + [name]
            let isLocked = isLocked || Self.isLocked(row["password"])
            if order[place] == nil { order[place] = order.count }
            let id = EagleJSON.id(row["id"])
            if let id {
                if byID[id] == nil { byID[id] = Folder(name: name, place: place) }
                if isLocked { locked.insert(id) }
                if let outer { inside[outer, default: []].append(id) }
            } else {
                isWhole = false
            }
            switch row["children"] {
            case nil, is NSNull: break
            case let children as [Any]:
                take(children, within: id ?? outer, place, isLocked: isLocked, &inside)
            default: isWhole = false
            }
        }
    }

    /// Why an item is hidden, by its record and this list; nil for one that is there to be seen.
    func hides(_ item: EagleItem) -> Hidden? {
        if item.isDeleted { return .trashed }
        if item.folders.contains(where: locked.contains) { return .locked }
        let isUnclear =
            isWhole
            ? item.hasUnclearFolders && !locked.isEmpty
            : item.hasUnclearFolders || item.folders.contains { byID[$0] == nil }
        return isUnclear ? .unclear : nil
    }

    /// A password of any shape but none.
    private static func isLocked(_ password: Any?) -> Bool {
        switch password {
        case nil, is NSNull: false
        case let text as String: !text.isEmpty
        case let number as NSNumber: number.boolValue
        default: true
        }
    }

    private static func count(_ smart: Any?) -> Int {
        (smart as? [Any] ?? []).reduce(0) { count, one in
            guard let one = one as? [String: Any] else { return count }
            return count + 1 + Self.count(one["children"])
        }
    }
}

/// The record of one item in an Eagle library.
struct EagleItem {
    /// More folders or tags than this on one item are no person's.
    static let most = 200

    var name: String
    var ext: String
    var size: Int64?
    /// The ids of all of them, as `EagleJSON.id` has them.
    var folders: [String]
    /// Something stands among them that is no id.
    var hasUnclearFolders: Bool
    var isDeleted: Bool
    /// When it came into Eagle, in milliseconds.
    var date: Int64?
    var stars: Int
    var hasComments: Bool
    var tags: [String]
    var note: String?
    var address: String?

    init(_ row: [String: Any], now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) {
        name = row["name"] as? String ?? ""
        // No kind of file has a longer one, and each is remembered.
        ext = (row["ext"] as? String).flatMap { $0.utf8.count > 20 ? nil : $0.lowercased() } ?? ""
        size = Self.number(row["size"]).flatMap(Int64.init(exactly:))
        // Mostly a list. Each is looked at, however many: any of them can be a locked one.
        let filed = (row["folders"] as? [Any] ?? [row["folders"] ?? NSNull()]).filter {
            !($0 is NSNull) && $0 as? String != ""
        }
        folders = filed.compactMap(EagleJSON.id)
        hasUnclearFolders = folders.count < filed.count
        isDeleted = EagleJSON.isSo(row["isDeleted"])
        date = Self.number(row["modificationTime"]).flatMap { Int64(exactly: $0.rounded()) }
            .flatMap { FolderWalk.isDate($0, now: now) ? $0 : nil }
        stars =
            Self.number(row["star"]).flatMap(Int.init(exactly:))
            .flatMap { (1...5).contains($0) ? $0 : nil } ?? 0
        hasComments = (row["comments"] as? [Any])?.isEmpty == false
        tags = (row["tags"] as? [Any] ?? []).prefix(Self.most)
            .compactMap { EagleJSON.text($0, atMost: 100) }
        note = EagleJSON.text(row["annotation"], atMost: 20_000, lines: true)
        address = (row["url"] as? String).map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
        }.flatMap { HTTPURL.isValid($0) ? $0 : nil }
    }

    private static func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue }

    /// What it is called, when its file is called something else.
    func title(ofFile file: String) -> String? {
        guard !Self.isSame(file, "\(name).\(ext)") else { return nil }
        return EagleJSON.text(name, atMost: 500)
    }

    /// "1 star" to "5 stars".
    var starTag: String? { stars == 0 ? nil : stars == 1 ? "1 star" : "\(stars) stars" }

    /// Its file among those in its folder, where a preview, and what else Eagle keeps, may lie as
    /// well. By its name; else by its size; else the only one of its kind that is not called a preview.
    func file(among files: [(name: String, info: stat)]) -> (name: String, info: stat)? {
        let kin = files.filter {
            ($0.name as NSString).pathExtension.lowercased() == ext && $0.name != "metadata.json"
        }
        if let named = kin.first(where: { Self.isSame($0.name, "\(name).\(ext)") }) { return named }
        if let size {
            let sized = kin.filter { Int64($0.info.st_size) == size }
            if sized.count == 1 { return sized[0] }
        }
        let originals = kin.filter { !Self.isPreview($0.name) }
        return originals.count == 1 ? originals[0] : nil
    }

    private static func isPreview(_ name: String) -> Bool {
        (name as NSString).deletingPathExtension.lowercased().hasSuffix("_thumbnail")
    }

    private static func isSame(_ one: String, _ other: String) -> Bool {
        one.precomposedStringWithCanonicalMapping.lowercased()
            == other.precomposedStringWithCanonicalMapping.lowercased()
    }
}
