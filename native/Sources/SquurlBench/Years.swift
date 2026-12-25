import CryptoKit
import Darwin
import Foundation
import GRDB
import SquurlCore
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore
import Synchronization

/// Makes a library as ten years of collecting leave it, of any size and in minutes: a few hundred
/// saves go through the real ingest, and every other one is a copy of one of them, with files of its
/// own (a clone with other bytes at its end, so that it is another file and takes a few kilobytes),
/// other words, other colors and another vector. What was saved long ago is written straight into
/// the tables, as is its line in the change feed; its activity is gone, as the thirty-day rules
/// leave it. What was done in the last weeks goes through the core, so it has its journals.
///
/// Only for measuring: `squurl-bench years <library> <count> [<folder of pictures>]`. The library
/// lies wherever it is asked for, and must not exist.
public enum BenchYears {
    /// How many saves go through the real ingest.
    static let models = 400
    static let years = 10.0

    public static func make(
        library url: URL, count: Int, pictures: URL?, scratch: URL,
        say: @escaping @Sendable (String) -> Void
    ) async throws {
        guard !FileManager.default.fileExists(atPath: url.path) else {
            throw Failed("\(url.lastPathComponent) is there already")
        }
        guard count > 2 * models else { throw Failed("at least \(2 * models + 1) saves") }
        let now = Date()
        // First of all, because ids never go back in time: those of long ago would come after today's.
        let past = ids(count - models - recent, now: now)

        let store = try LibraryStore.create(at: url, name: "Ten Years")
        do {
            try await addModels(store, pictures: pictures, scratch: scratch)
            try await store.close()
        } catch {
            try? await store.close()
            throw error
        }
        say("\(models) saves through ingest")

        try Multiplier(library: url, now: now).run(past, say: say)
        try await lastWeeks(url, scratch: scratch)
        say("what the last weeks left")
    }

    struct Failed: Error, CustomStringConvertible {
        var description: String
        init(_ description: String) { self.description = description }
    }

    /// Saves added in the last weeks, through the core.
    static let recent = 300

    /// Ids of saves from ten years ago until a month ago, more of them the later it gets, some by
    /// themselves and some many at once.
    private static func ids(_ count: Int, now: Date) -> [(id: ItemID, at: Date)] {
        var random = BenchArt.Random(seed: 23)
        let (start, span) = (years * 365.25 * 86_400, (years * 365.25 - 31) * 86_400)
        var times: [Double] = []
        while times.count < count {
            let at = pow(random.next(), 0.7) * span
            let many = random.next() < 0.03 ? 10 + Int(random.next() * 120) : 1
            for index in 0..<min(many, count - times.count) { times.append(at + Double(index)) }
        }
        return times.sorted().map { time in
            let at = now.addingTimeInterval(time - start)
            return (ItemID.generate(at: at), at)
        }
    }

    // MARK: The saves the others are copies of

    /// Pictures of the folder first, then drawn ones, links with a picture and without, notes.
    private static func addModels(_ store: LibraryStore, pictures: URL?, scratch: URL) async throws
    {
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
        let worker = IngestWorker(store: store)
        try await worker.start()
        var given: [URL] = []
        if let pictures {
            given = try FileManager.default.contentsOfDirectory(
                at: pictures, includingPropertiesForKeys: nil
            ).filter { ["webp", "jpg", "jpeg", "png"].contains($0.pathExtension.lowercased()) }
                .sorted { $0.path < $1.path }
        }
        let files = models * 84 / 100
        var added: [ItemID] = []
        for index in 0..<files {
            let file: URL
            if index < given.count {
                file = given[index]
            } else {
                file = scratch.appending(path: "\(index).jpg")
                guard let data = BenchArt.jpeg(BenchArt.spec(index)) else {
                    throw Failed("picture \(index)")
                }
                try data.write(to: file)
            }
            if case .added(let id) = try await worker.add(file: file) { added.append(id) }
        }
        var words = Words(seed: 5)
        for index in 0..<(models - files) {
            let item: NewItem
            if index % 4 == 0 {
                item = NewItem(.note(words.sentence(6 + index * 2)))
            } else {
                let link = "https://\(words.domain())/\(words.name())/\(index)"
                var details = ItemDetails()
                details.title = words.title()
                var picture: NewLinkPicture?
                if index % 2 == 0, let data = BenchArt.jpeg(BenchArt.spec(5000 + index)) {
                    picture = await worker.linkPicture(data)
                }
                item = NewItem(.url(link), details: details, picture: picture)
            }
            let (outcomes, _) = try await store.addItems([item])
            if case .added(let id)? = outcomes.first {
                if item.picture != nil { added.append(id) }
            }
        }
        try await worker.enqueue(added)
        _ = await worker.waitUntilIdle(timeout: .seconds(1200))
        for (index, id) in added.enumerated() {
            _ = try await store.recordAnalysis(id, reading(index, &words))
        }
        await worker.stop()
        try? FileManager.default.removeItem(at: scratch)
    }

    /// What the reading of a picture would have found, under the real methods, so that a core has
    /// nothing left to read in this library.
    static func reading(_ index: Int, _ words: inout Words) -> AnalysisResult {
        var random = BenchArt.Random(seed: 11 &+ UInt64(index) &* 17)
        let values = (0..<768).map { _ in Float(random.next() - 0.5) }
        let vector = ImageVector(method: VisionFeaturePrinter.method, values: values)
        return AnalysisResult(
            text: words.read(), textMethod: VisionTextRecognizer.method,
            vector: vector?.bytes, vectorMethod: vector?.method,
            vectorDimensions: vector?.dimension ?? 0, labels: words.labels())
    }

    // MARK: The last weeks

    /// What people and an agent did lately, through the core: saves, boards, details, the Trash.
    private static func lastWeeks(_ url: URL, scratch: URL) async throws {
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let bench = try await BenchSession.open(url)
        do {
            try await lastWeeks(bench, scratch: scratch)
        } catch {
            await bench.close()
            throw error
        }
        await bench.close()
    }

    private static func lastWeeks(_ bench: BenchSession, scratch: URL) async throws {
        var words = Words(seed: 77)
        var random = BenchArt.Random(seed: 78)
        let agent = try await bench.agent()
        for index in 0..<recent {
            let input: [String: Any]
            switch index % 10 {
            case 0: input = ["kind": "note", "text": words.sentence(20)]
            case 1:
                input = [
                    "kind": "url", "url": "https://\(words.domain())/\(index)", "expect": "link",
                ]
            default:
                let file = scratch.appending(path: "\(words.name())-\(index).jpg")
                guard let data = BenchArt.jpeg(BenchArt.spec(9000 + index)) else {
                    throw Failed("picture \(index)")
                }
                try data.write(to: file)
                input = ["kind": "file", "path": file.path]
            }
            _ = try await bench.app("items.add", ["inputs": [input]])
        }
        let first = try await bench.app("items.query", ["limit": 5000])
        let rows = first["rows"] as? [[Any]] ?? []
        let ids = rows.compactMap { $0.first as? String }
        guard ids.count > 2 * models else { throw Failed("the library lists \(ids.count) saves") }
        func some(_ count: Int) -> [String] {
            Array(Set((0..<count).map { _ in ids[Int(random.next() * Double(ids.count))] }))
        }
        for index in 0..<40 {
            _ = try await bench.app(
                "boards.create",
                ["name": words.title(), "itemIds": some(index == 0 ? 900 : 10 + index * 5)])
        }
        for id in some(200) {
            let place = ["x": 0.1, "y": 0.2, "width": 0.3, "height": 0.25]
            // A note or a plain link has no picture to point at.
            _ = try? await bench.app(
                "details.add", ["itemId": id, "place": place, "words": words.sentence(4)])
        }
        for _ in 0..<150 {
            _ = try await bench.app("items.trash", ["ids": some(1 + Int(random.next() * 6))])
        }
        for _ in 0..<100 {
            _ = try await agent(
                "tags.add", ["name": words.title().lowercased(), "itemIds": some(8)])
        }
    }
}

/// Words as people's libraries have them: a few that are everywhere, and thousands that are rare.
struct Words {
    private var random: BenchArt.Random
    /// The commonest first.
    static let all: [String] = {
        let (first, middle, last) = (
            ["ba", "ce", "do", "fi", "gra", "ha", "ke", "lu", "mo", "ne", "pi", "ro", "sta", "ve"],
            ["la", "ri", "no", "ma", "te", "du", "vi", "so", "ca", "li"],
            ["n", "ra", "to", "me", "x", "ll", "nd", "st", "ge", "que", "sk", "r"]
        )
        var all = BenchArt.words
        for a in first { for b in middle { for c in last { all.append(a + b + c) } } }
        return all
    }()

    init(seed: UInt64) { random = BenchArt.Random(seed: seed) }

    mutating func next() -> Double { random.next() }

    /// One of the first few far more often than one of the last.
    mutating func word() -> String {
        Self.all[min(Self.all.count - 1, Int(pow(random.next(), 3.2) * Double(Self.all.count)))]
    }

    mutating func sentence(_ count: Int) -> String {
        (0..<count).map { _ in word() }.joined(separator: " ")
    }
    mutating func title() -> String { sentence(1 + Int(random.next() * 4)).capitalized }
    mutating func name() -> String { "\(word())-\(word())" }
    mutating func domain() -> String {
        let place = Int(pow(random.next(), 2.5) * 400)
        return "\(Self.all[60 + place]).example"
    }
    /// The text in a picture: most have some.
    mutating func read() -> String {
        random.next() < 0.3 ? "" : sentence(3 + Int(random.next() * random.next() * 90))
    }
    /// What a picture shows, from the two hundred words such labels are made of.
    mutating func labels() -> [String] {
        (0..<(2 + Int(random.next() * 6))).map { _ in
            Self.all[40 + Int(random.next() * 200)]
        }
    }
}

/// Copies the saves of a small library until it is a large one.
private struct Multiplier {
    let library: URL
    let now: Date

    /// Everything the database holds of one save, and its files.
    private struct Model: Sendable {
        var id: String
        var isNote: Bool
        var rows: [(table: String, row: [String: DatabaseValue])]
        var vector: ImageVector?
        /// Relative to the library.
        var original: String?
        var derived: [URL] = []
        /// SHA-256 of the original so far, and its size.
        var digest = SHA256()
        var size: Int64 = 0
    }

    private static let tables = [
        "item_media", "item_colors", "item_analysis", "item_text", "embeddings", "item_pages",
    ]

    func run(_ past: [(id: ItemID, at: Date)], say: (String) -> Void) throws {
        let queue = try DatabaseQueue(
            path: library.appending(path: "squurl.db").path, configuration: .searchWords)
        defer { try? queue.close() }
        let models: [Model] = try queue.read { try self.read($0) }
        let client = try queue.read {
            try String.fetchOne($0, sql: "SELECT value FROM settings WHERE key = 'app.client_id'")
        }
        guard !models.isEmpty, let client else { throw BenchYears.Failed("nothing to copy") }
        var words = Words(seed: 41)
        let shelves: Shelves = try queue.write { try self.shelves($0, &words) }
        for start in stride(from: 0, to: past.count, by: 2000) {
            let part = Array(past[start..<min(past.count, start + 2000)])
            let chosen = part.map { _ in models[Int(words.next() * Double(models.count))] }
            let files = try copyFiles(zip(part, chosen).map { ($0.id, $0.at, $1) })
            try queue.write { db in
                for (index, one) in part.enumerated() {
                    try write(
                        db, chosen[index], as: one.id.rawValue, at: one.at, files[index], shelves,
                        client, &words)
                }
            }
            if (start / 2000) % 5 == 4 { say("\(start + part.count) copies") }
        }
        try queue.writeWithoutTransaction { _ = try $0.checkpoint(.truncate) }
    }

    private static func values(_ row: Row) -> [String: DatabaseValue] {
        Dictionary(row.map { ($0.0, $0.1) }, uniquingKeysWith: { first, _ in first })
    }

    private func read(_ db: Database) throws -> [Model] {
        try Row.fetchAll(db, sql: "SELECT * FROM items ORDER BY id").map { item in
            let id: String = item["id"]
            var model = Model(
                id: id, isNote: item["kind"] == "note", rows: [("items", Self.values(item))])
            for table in Self.tables {
                for row in try Row.fetchAll(
                    db, sql: "SELECT * FROM \(table) WHERE item_id = ?", arguments: [id])
                {
                    if table == "embeddings" { model.vector = ImageVector(bytes: row["vector"]) }
                    model.rows.append((table, Self.values(row)))
                }
            }
            model.original = item["original_path"]
            if let original = model.original {
                let bytes = try Data(
                    contentsOf: library.appending(path: original), options: .mappedIfSafe)
                model.digest.update(data: bytes)
                model.size = Int64(bytes.count)
            }
            let folder = library.appending(path: "derived/\(id.suffix(2))/\(id)")
            model.derived =
                (try? FileManager.default.contentsOfDirectory(
                    at: folder, includingPropertiesForKeys: nil)) ?? []
            return model
        }
    }

    // MARK: Collections and tags

    private struct Shelves {
        /// The fullest first.
        var collections: [String]
        var tags: [String]
    }

    private func shelves(_ db: Database, _ words: inout Words) throws -> Shelves {
        let at = millis(now) - 9 * 365 * 86_400_000
        var shelves = Shelves(collections: [], tags: [])
        for index in 0..<160 {
            let id = CollectionID.generate().rawValue
            // Every fourth of the later ones lies in one of the first twenty.
            let parent = index >= 40 && index % 4 == 0 ? shelves.collections[index % 20] : nil
            try db.execute(
                sql: """
                    INSERT INTO collections (id, name, parent_id, position, created_at, updated_at, rev)
                    VALUES (?, ?, ?, ?, ?, ?, 0)
                    """,
                arguments: [id, words.title(), parent, Double(index + 1), at, at])
            shelves.collections.append(id)
        }
        var names = Set<String>()
        while names.count < 600 { names.insert(words.sentence(names.count % 3 == 0 ? 2 : 1)) }
        for name in names.sorted() {
            let id = TagID.generate().rawValue
            try db.execute(
                sql:
                    "INSERT INTO tags (id, name, name_key, created_at, rev) VALUES (?, ?, ?, ?, 0)",
                arguments: [id, name, name, at])
            shelves.tags.append(id)
        }
        return shelves
    }

    // MARK: Files

    private struct Copied {
        var path: String?
        var digest: String?
        var size: Int64 = 0
    }

    private func copyFiles(_ copies: [(id: ItemID, at: Date, model: Model)]) throws -> [Copied] {
        let results = Mutex([Result<Copied, any Error>?](repeating: nil, count: copies.count))
        DispatchQueue.concurrentPerform(iterations: copies.count) { index in
            let (id, at, model) = copies[index]
            let result = Result { try copyFiles(of: model, as: id.rawValue, at: at) }
            results.withLock { $0[index] = result }
        }
        return try results.withLock { $0 }.map { result in
            guard let result else { throw BenchYears.Failed("a copy did not run") }
            return try result.get()
        }
    }

    private func copyFiles(of model: Model, as id: String, at: Date) throws -> Copied {
        let files = FileManager.default
        guard let original = model.original else { return Copied() }
        let name = original.split(separator: "/").last.map(String.init) ?? ""
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let parts = calendar.dateComponents([.year, .month], from: at)
        let path = String(
            format: "originals/%04d/%02d/%@", parts.year ?? 0, parts.month ?? 0,
            name.replacingOccurrences(of: model.id, with: id))
        let target = library.appending(path: path)
        try files.createDirectory(
            at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try clone(library.appending(path: original), target)
        // What follows a picture's end is not read by anything that shows it.
        let mark = Data("\n\(id)".utf8)
        let handle = try FileHandle(forWritingTo: target)
        try handle.seekToEnd()
        try handle.write(contentsOf: mark)
        try handle.close()
        let time = timeval(tv_sec: Int(at.timeIntervalSince1970), tv_usec: 0)
        _ = [time, time].withUnsafeBufferPointer { utimes(target.path, $0.baseAddress) }

        let folder = library.appending(path: "derived/\(id.suffix(2))/\(id)")
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        for file in model.derived {
            try clone(file, folder.appending(path: file.lastPathComponent))
        }
        var digest = model.digest
        digest.update(data: mark)
        return Copied(
            path: path, digest: digest.finalize().map { String(format: "%02x", $0) }.joined(),
            size: model.size + Int64(mark.count))
    }

    private func clone(_ from: URL, _ to: URL) throws {
        guard clonefile(from.path, to.path, 0) == 0 else {
            throw BenchYears.Failed("cannot clone \(from.lastPathComponent): errno \(errno)")
        }
    }

    // MARK: Rows

    private func millis(_ date: Date) -> Int64 { Int64(date.timeIntervalSince1970 * 1000) }

    private func write(
        _ db: Database, _ model: Model, as id: String, at date: Date, _ file: Copied,
        _ shelves: Shelves, _ client: String, _ words: inout Words
    ) throws {
        let at = millis(date)
        let activity = "act_" + id.dropFirst(4)
        func change(_ entity: String, _ key: String) throws -> Int64 {
            try db.cachedStatement(
                sql: """
                    INSERT INTO changes (entity, entity_id, op, client_id, activity_id, at)
                    VALUES (?, ?, 'upsert', ?, ?, ?)
                    """
            ).execute(arguments: [entity, key, client, activity, at])
            return db.lastInsertedRowID
        }
        for (table, row) in model.rows {
            var values = row
            func text(_ column: String) -> String? { row[column].flatMap(String.fromDatabaseValue) }
            switch table {
            case "items":
                values["rid"] = nil
                values["id"] = id.databaseValue
                values["rev"] = try change("items", id).databaseValue
                values["added_at"] = at.databaseValue
                values["updated_at"] = at.databaseValue
                values["view_count"] = Int(pow(words.next(), 6) * 60).databaseValue
                if words.next() < 0.004 { values["hidden_at"] = at.databaseValue }
                if let path = file.path {
                    values["original_path"] = path.databaseValue
                    values["byte_size"] = file.size.databaseValue
                    if values["sha256"] != .null { values["sha256"] = file.digest?.databaseValue }
                    if words.next() < 0.6 {
                        values["title"] = words.title().databaseValue
                        values["source_url"] =
                            "https://\(words.domain())/\(words.name())".databaseValue
                        values["source_title"] = words.title().databaseValue
                    }
                    if words.next() < 0.12 {
                        values["note"] = words.sentence(4 + Int(words.next() * 25)).databaseValue
                    }
                }
                if let key = text("content_key") {
                    if model.isNote {
                        values["note"] = words.sentence(3 + Int(words.next() * 90)).databaseValue
                        values["content_key"] = "\(key)-\(id)".databaseValue
                    } else {
                        let link = "https://\(words.domain())/\(words.name())/\(id)"
                        values["title"] = words.title().databaseValue
                        values["url"] = link.databaseValue
                        values["content_key"] = "url:\(link)".databaseValue
                    }
                }
            case "item_text":
                let isRead = text("source") == "ocr"
                let found = isRead ? words.read() : words.labels().joined(separator: "\n")
                if isRead, found.isEmpty { continue }
                values["text"] = found.databaseValue
            case "item_colors":
                let hex = Self.other(text("hex") ?? "", &words)
                values["hex"] = hex.databaseValue
            case "embeddings":
                guard let vector = model.vector else { continue }
                let near = vector.values.map { $0 * 0.9 + Float(words.next() - 0.5) * 0.03 }
                values["vector"] =
                    ImageVector(method: vector.method, values: near)?.bytes
                    .databaseValue
            default: break
            }
            if table != "items" { values["item_id"] = id.databaseValue }
            try insert(db, table, values)
        }
        if file.path != nil {
            try insert(
                db, "original_reads",
                [
                    "item_id": id.databaseValue, "byte_size": file.size.databaseValue,
                    "modified": (at / 1000 * 1000).databaseValue,
                ])
        }
        // Four in ten are never filed. The first shelves and tags hold the most.
        var filed = Set<Int>()
        if words.next() < 0.6 {
            for _ in 0..<(1 + Int(words.next() * 2.2)) {
                filed.insert(Int(pow(words.next(), 2.4) * Double(shelves.collections.count)))
            }
        }
        for place in filed {
            let collection = shelves.collections[place]
            let rev = try change("collection_items", "\(collection)/\(id)")
            try insert(
                db, "collection_items",
                [
                    "collection_id": collection.databaseValue, "item_id": id.databaseValue,
                    "position": Double(at).databaseValue, "added_at": at.databaseValue,
                    "rev": rev.databaseValue,
                ])
        }
        var tagged = Set<Int>()
        for _ in 0..<Int(words.next() * 4) {
            tagged.insert(Int(pow(words.next(), 2.6) * Double(shelves.tags.count)))
        }
        for place in tagged {
            let tag = shelves.tags[place]
            let rev = try change("item_tags", "\(id)/\(tag)")
            try insert(
                db, "item_tags",
                [
                    "item_id": id.databaseValue, "tag_id": tag.databaseValue,
                    "origin": "user".databaseValue, "added_at": at.databaseValue,
                    "rev": rev.databaseValue,
                ])
        }
    }

    /// A color near `hex`.
    private static func other(_ hex: String, _ words: inout Words) -> String {
        let number = Int(hex.trimmingCharacters(in: ["#"]), radix: 16) ?? 0
        let parts = [16, 8, 0].map { shift -> Int in
            let part = number >> shift & 0xFF
            return min(255, max(0, part + Int((words.next() - 0.5) * 60)))
        }
        return (hex.hasPrefix("#") ? "#" : "")
            + parts.map { String(format: "%02x", $0) }.joined()
    }

    private func insert(_ db: Database, _ table: String, _ values: [String: DatabaseValue]) throws {
        let columns = values.keys.sorted()
        let marks = Array(repeating: "?", count: columns.count).joined(separator: ", ")
        try db.cachedStatement(
            sql: "INSERT INTO \(table) (\(columns.joined(separator: ", "))) VALUES (\(marks))"
        ).execute(arguments: StatementArguments(columns.map { values[$0] ?? .null }))
    }
}
