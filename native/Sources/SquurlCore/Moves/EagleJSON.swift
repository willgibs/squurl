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
            let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return .failure(.broken) }
        return .success(object)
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
struct EagleFolders {
    struct Folder {
        var name: String
        /// The names of its collection, the outer first: the third level goes into the second.
        var place: [String]
        var isLocked: Bool
    }

    private(set) var byID: [String: Folder] = [:]
    /// Where each place stands among all of them, as Eagle has them.
    private(set) var order: [[String]: Int] = [:]
    private(set) var smartFolders = 0

    /// Nil when it has no list of folders.
    init?(_ list: [String: Any]) {
        guard let folders = list["folders"] as? [Any] else { return nil }
        take(folders, within: nil)
        smartFolders = Self.count(list["smartFolders"])
    }

    /// As deep as `JSONGuard` lets it be.
    private mutating func take(_ folders: [Any], within outer: Folder?) {
        for case let row as [String: Any] in folders {
            let name = FolderWalk.collectionName(EagleJSON.text(row["name"], atMost: 200) ?? "")
            let above = outer?.place ?? []
            var folder = Folder(
                name: name, place: above.count > 1 ? above : above + [name],
                isLocked: outer?.isLocked == true || Self.isLocked(row["password"]))
            if order[folder.place] == nil { order[folder.place] = order.count }
            if let id = row["id"] as? String {
                if let known = byID[id] {
                    // Two with one id: what either hides stays hidden.
                    folder.isLocked = folder.isLocked || known.isLocked
                    byID[id]?.isLocked = folder.isLocked
                } else {
                    byID[id] = folder
                }
            }
            if let inside = row["children"] as? [Any] { take(inside, within: folder) }
        }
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
    var folders: [String]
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
        folders = (row["folders"] as? [Any] ?? []).prefix(Self.most).compactMap { $0 as? String }
        isDeleted = row["isDeleted"] as? Bool == true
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
