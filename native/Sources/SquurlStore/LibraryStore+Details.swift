import Foundation
import GRDB
import SquurlModels

// Details (packages/api/README.md, "Details"): the parts of an item's picture somebody pointed at.
// The mock does the same (packages/core-mock/src/details.ts).

/// Where a detail is, as the library keeps it: a frame in millionths of the picture's width and
/// height, from its top left corner.
public struct DetailPlace: Hashable, Sendable {
    public private(set) var x: Int
    public private(set) var y: Int
    public private(set) var width: Int
    public private(set) var height: Int
    /// On a PDF, the page, from 1.
    public fileprivate(set) var page: Int?
    /// In a video, the moment, in thousandths of a second.
    public private(set) var moment: Int?

    /// The place as it was asked for, its numbers rounded. An edge that only the rounding pushed out
    /// of the picture is brought in; `placeRefused` for one further out.
    public init(_ place: API.DetailPlace) throws {
        let whole = Schema.wholePicture
        var issues: [API.ValidationIssue] = []
        func side(_ from: Double, _ long: Double, _ names: (String, String)) -> (Int, Int) {
            let start = Self.rounded(from * Double(whole))
            let length = Self.rounded(long * Double(whole))
            let over = start + length - whole
            let kept = length - max(0, over)
            if over > 1 || kept < 1 {
                issues.append(
                    API.ValidationIssue(
                        path: "$.params.place.\(names.1)",
                        message: "\(names.0) and \(names.1) together are more than 1"))
            }
            return (start, kept)
        }
        (x, width) = side(place.x, place.width, ("x", "width"))
        (y, height) = side(place.y, place.height, ("y", "height"))
        page = place.page
        moment = place.at.map { Self.rounded($0 * 1000) }
        guard issues.isEmpty else { throw StoreError.placeRefused(issues) }
    }

    /// The whole number nearest to `value`, the one above for a half. No film comes near what a
    /// number that large would say, and it still has to be one.
    private static func rounded(_ value: Double) -> Int {
        Int(min((value + 0.5).rounded(.down), 1e15))
    }

    fileprivate init(_ row: Row) {
        x = row["x"]
        y = row["y"]
        width = row["w"]
        height = row["h"]
        page = row["page"]
        moment = row["moment"]
    }

    fileprivate var columns: SQLRow {
        [
            "x": .int(Int64(x)), "y": .int(Int64(y)), "w": .int(Int64(width)),
            "h": .int(Int64(height)), "page": .of(page.map(Int64.init)),
            "moment": .of(moment.map(Int64.init)),
        ]
    }
}

extension API.DetailPlace {
    public init(_ place: DetailPlace) {
        let whole = Double(Schema.wholePicture)
        self.init(
            x: Double(place.x) / whole, y: Double(place.y) / whole,
            width: Double(place.width) / whole, height: Double(place.height) / whole,
            page: place.page, at: place.moment.map { Double($0) / 1000 })
    }
}

/// A detail of an item's picture.
public struct DetailRecord: Hashable, Sendable, Identifiable {
    public var id: DetailID
    public var itemID: ItemID
    public var place: DetailPlace
    public var words: String?
    public var madeBy: API.ClientStamp
    public var createdAt: Date
    public var updatedAt: Date
    public var rev: Int64

    init(_ row: Row) {
        id = DetailID(unchecked: row["id"])
        itemID = ItemID(unchecked: row["item_id"])
        place = DetailPlace(row)
        words = row["words"]
        madeBy =
            LibraryStore.stamp(row, "made_by") ?? API.ClientStamp(clientId: ClientID(unchecked: ""))
        createdAt = Date(millis: row["created_at"])
        updatedAt = Date(millis: row["updated_at"])
        rev = row["rev"]
    }
}

/// The detail a search found an item by.
public struct DetailMatch: Hashable, Sendable {
    public var detail: DetailID
    /// The first place in its words where a word matched.
    public var snippet: String
}

/// A detail after a change, and the activity that records it: nil when nothing changed.
public struct DetailChange: Hashable, Sendable {
    public var detail: DetailRecord
    public var activity: ActivityID?
}

extension LibraryStore {
    /// Points at a part of an item's picture. Throws `notFound` for a missing item, `noPicture`,
    /// `placeRefused` and `detailsFull`.
    public func addDetail(
        to item: ItemID, at place: DetailPlace, words: String?, context: MutationContext? = nil
    ) async throws -> DetailChange {
        let context = context ?? MutationContext(client: appClientID)
        let id = DetailID.generate(at: clock())
        let words = Self.clean(words)
        let (detail, activity) = try await recordedWrite("details.add", context) {
            tx -> DetailRecord in
            var row = try Self.placed(tx, item, place)
            let writer = try Self.writer(tx.db, context)
            row["id"] = .text(id.rawValue)
            row["item_id"] = .text(item.rawValue)
            row["words"] = .of(words)
            row["made_by"] = .text(context.client.rawValue)
            row["made_by_name"] = .of(writer.name)
            row["made_by_kind"] = .of(writer.kind)
            row["created_at"] = .int(tx.now)
            row["updated_at"] = .int(tx.now)
            try tx.insert("item_details", row)
            try Self.checkDetails(tx.db, DetailGrowth(tx))
            tx.summary = ActivitySentence.addedDetail
            return try Self.detail(tx.db, id)
        }
        return DetailChange(detail: detail, activity: activity)
    }

    /// Changes where a detail is, its words, or both. Throws `notFound`, `staleRevision`, and what
    /// `addDetail` throws.
    public func updateDetail(
        _ id: DetailID, place: DetailPlace? = nil, words: Edit<String?> = .keep,
        expectedRev: Int64? = nil, context: MutationContext? = nil
    ) async throws -> DetailChange {
        let (detail, activity) = try await recordedWrite("details.update", context) {
            tx -> DetailRecord in
            let current = try Self.detail(tx.db, id)
            if let expectedRev, expectedRev != current.rev {
                throw StoreError.staleRevision(current.rev)
            }
            var set = try place.map { try Self.placed(tx, current.itemID, $0) } ?? [:]
            if case .set(let words) = words { set["words"] = .of(Self.clean(words)) }
            let key = Self.detailKey(current)
            let before = try tx.fetchRow("item_details", key: key) ?? [:]
            guard set.contains(where: { !WriteTx.same(before[$0.key] ?? .null, $0.value) }) else {
                return current
            }
            set["updated_at"] = .int(tx.now)
            try tx.update("item_details", key: key, set: set)
            try Self.checkDetails(tx.db, DetailGrowth(tx))
            tx.summary = ActivitySentence.editedDetail
            return try Self.detail(tx.db, id)
        }
        return DetailChange(detail: detail, activity: activity)
    }

    /// Removes a detail and answers it as it was. Throws `notFound`.
    public func removeDetail(_ id: DetailID, context: MutationContext? = nil) async throws
        -> DetailChange
    {
        let (detail, activity) = try await recordedWrite("details.remove", context) {
            tx -> DetailRecord in
            let current = try Self.detail(tx.db, id)
            try tx.delete("item_details", key: Self.detailKey(current))
            tx.summary = ActivitySentence.removedDetail
            return current
        }
        return DetailChange(detail: detail, activity: activity)
    }

    // MARK: Reading

    private static func detail(_ db: Database, _ id: DetailID) throws -> DetailRecord {
        guard
            let row = try Row.fetchOne(
                db, sql: "SELECT * FROM item_details WHERE id = ?", arguments: [id.rawValue])
        else { throw StoreError.notFound(id.rawValue) }
        return DetailRecord(row)
    }

    private static func detailKey(_ detail: DetailRecord) -> SQLRow {
        ["item_id": .text(detail.itemID.rawValue), "id": .text(detail.id.rawValue)]
    }

    /// The details of the items a list of ids names, each item's in the order they were made.
    static func details(_ db: Database, of ids: [String]) throws -> [DetailRecord] {
        try Row.fetchAll(
            db,
            sql: """
                SELECT * FROM item_details WHERE item_id IN (SELECT value FROM json_each(?))
                ORDER BY item_id, created_at, id
                """, arguments: [try jsonList(ids)]
        ).map(DetailRecord.init)
    }

    // MARK: Searching

    /// The rows of `items` with a detail whose words `?` matches, one for each such detail.
    static let detailed = """
        SELECT o.rid FROM detail_search CROSS JOIN item_details d ON d.rid = detail_search.rowid \
        CROSS JOIN items o ON o.id = d.item_id WHERE detail_search MATCH ?
        """

    /// The detail of each item that a search names: the first with every phrase, else the first with
    /// any. The words go through the scratch table of `textMatches`, which marks what matched in them.
    static func matchedDetails(_ db: Database, _ phrases: [String], ids: [String]) throws
        -> [String: DetailMatch]
    {
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT id, item_id, words FROM item_details
                WHERE words IS NOT NULL AND item_id IN (SELECT value FROM json_each(?))
                ORDER BY item_id, created_at, id
                """, arguments: [try jsonList(ids)])
        guard !rows.isEmpty else { return [:] }
        try db.execute(sql: "DELETE FROM temp.item_match")
        let insert = try db.makeStatement(
            sql: "INSERT INTO temp.item_match (rowid, text) VALUES (?, ?)")
        for (position, row) in rows.enumerated() {
            try insert.execute(arguments: [position, unmarked(row["words"])])
        }
        let every = try Set(
            Int.fetchAll(
                db, sql: "SELECT rowid FROM temp.item_match WHERE item_match MATCH ?",
                arguments: [phrases.joined(separator: " ")]))
        var found: [String: (match: DetailMatch, isWhole: Bool)] = [:]
        for hit in try Row.fetchAll(
            db,
            sql: """
                SELECT rowid, highlight(item_match, 0, char(1), char(2)) AS marked
                FROM temp.item_match WHERE item_match MATCH ? ORDER BY rowid
                """, arguments: [phrases.joined(separator: " OR ")])
        {
            let position: Int = hit["rowid"]
            let row = rows[position]
            let item: String = row["item_id"]
            let isWhole = every.contains(position)
            if let before = found[item], before.isWhole || !isWhole { continue }
            guard let snippet = snippet(marked: hit["marked"], text: row["words"]) else { continue }
            let match = DetailMatch(detail: DetailID(unchecked: row["id"]), snippet: snippet)
            found[item] = (match, isWhole)
        }
        return found.mapValues(\.match)
    }

    // MARK: Places

    /// The columns of a place on this item: a page only on a PDF, and always there, a moment only
    /// in a video, neither past the end where that is known.
    private static func placed(_ tx: WriteTx, _ item: ItemID, _ place: DetailPlace) throws -> SQLRow
    {
        guard
            let row = try Row.fetchOne(
                tx.db,
                sql: """
                    SELECT i.kind, i.mime, i.original_path, i.ingest_state, i.duration, p.pages
                    FROM items i
                    LEFT JOIN item_pages p ON p.item_id = i.id AND p.state = 'ready'
                    WHERE i.id = ?
                    """, arguments: [item.rawValue])
        else { throw StoreError.notFound(item.rawValue) }
        guard isAnalysable(row) else { throw StoreError.noPicture(item.rawValue) }
        var place = place
        var issues: [API.ValidationIssue] = []
        func refuse(_ name: String, _ message: String) {
            issues.append(API.ValidationIssue(path: "$.params.place.\(name)", message: message))
        }
        let (kind, mime): (String, String?) = (row["kind"], row["mime"])
        let pages: Int? = row["pages"]
        if mime == "application/pdf" {
            if let page = place.page, let pages, page > pages {
                refuse("page", "the PDF has \(pages) pages")
            }
            place.page = place.page ?? 1
        } else if place.page != nil {
            refuse("page", "only a PDF has pages")
        }
        if let moment = place.moment {
            let duration: Double? = row["duration"]
            if kind != ItemKind.video.rawValue {
                refuse("at", "only a video has moments")
            } else if let duration, Double(moment) > (duration * 1000).rounded(.up) {
                refuse("at", "the video ends at \(duration)")
            }
        }
        guard issues.isEmpty else { throw StoreError.placeRefused(issues) }
        return place.columns
    }

    // MARK: Room

    /// How many details, and characters in their words, a write gave each item, or took from it.
    struct DetailGrowth {
        private(set) var items: [String: (details: Int, words: Int)] = [:]

        init() {}

        init(_ tx: WriteTx) {
            // What was there before is in the inverse, what is there now in what was done.
            count(tx.forward, 1)
            count(tx.inverse, -1)
        }

        private mutating func count(_ ops: [RowOp], _ sign: Int) {
            for op in ops {
                switch op {
                case .insert("item_details", let row):
                    add(row["item_id"], details: sign, words: sign * Self.length(row["words"]))
                case .update("item_details", let key, let set, _):
                    add(key["item_id"], details: 0, words: sign * Self.length(set["words"]))
                default: break
                }
            }
        }

        private mutating func add(_ item: SQLValue?, details: Int, words: Int) {
            guard case .text(let id)? = item else { return }
            var by = items[id] ?? (0, 0)
            by.details += details
            by.words += words
            items[id] = by
        }

        private static func length(_ words: SQLValue?) -> Int {
            if case .text(let words)? = words { words.unicodeScalars.count } else { 0 }
        }

        static func += (left: inout Self, right: Self) {
            for (id, by) in right.items {
                left.add(.text(id), details: by.details, words: by.words)
            }
        }
    }

    /// Refuses a write that leaves an item with more details, or more words in them, than it holds.
    /// It can hold more already, from another version: what adds nothing is never refused.
    static func checkDetails(_ db: Database, _ grown: DetailGrowth) throws {
        for (id, by) in grown.items where by.details > 0 || by.words > 0 {
            let words = try String?.fetchAll(
                db, sql: "SELECT words FROM item_details WHERE item_id = ?", arguments: [id])
            if by.details > 0, words.count > API.Limits.detailsMax {
                throw StoreError.detailsFull(API.Limits.detailsMax)
            }
            let length = words.reduce(0) { $0 + ($1?.unicodeScalars.count ?? 0) }
            if by.words > 0, length > API.Limits.detailsWordsMax {
                throw StoreError.detailsFullOfWords(API.Limits.detailsWordsMax)
            }
        }
    }
}
