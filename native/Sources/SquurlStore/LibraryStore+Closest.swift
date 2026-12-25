import Foundation
import GRDB
import SquurlModels

// What comes closest to a search whose words nothing has together (packages/api/README.md, "What
// comes closest"). The mock core takes the same steps (packages/core-mock/src/closest.ts).

/// One word looked for where no item has them all.
public struct SoughtWord: Sendable {
    /// As the index has it (`SearchWords.phrases`).
    public var phrase: String
    /// As it was typed.
    public var typed: String
    /// The color it names, which an item then also has by its picture.
    public var color: SoughtColor?

    public init(phrase: String, typed: String, color: SoughtColor? = nil) {
        self.phrase = phrase
        self.typed = typed
        self.color = color
    }
}

/// A named color as the core measures it: whether a stored palette has it, and how far it is from
/// it, in tenths, however far that is.
public struct SoughtColor: Sendable {
    public var condition: ColorCondition
    public var distance: @Sendable ([StoredColor]) -> Int

    public init(condition: ColorCondition, distance: @escaping @Sendable ([StoredColor]) -> Int) {
        self.condition = condition
        self.distance = distance
    }
}

/// What is said of the words beside the items listed (the contract's `ClosestAnswer`).
public struct ClosestWords: Sendable, Hashable {
    public var words: Int
    public var most: Int
    public var missing: [String]
    public var colors: [String]
}

extension LibraryStore {
    /// How many sort keys `queryClosest`'s cursors have.
    public static let closestKeys = 6

    /// The items that come closest to `words` among those `filter` admits, whatever its text: those
    /// that have them all, a color word by the picture's color too, or else those with most of them,
    /// `most` at most. Worked out anew for each page. No words are said where none has any.
    public func queryClosest(
        _ filter: ItemFilter, words: [SoughtWord], enough: Int, most: Int,
        after cursor: PageCursor? = nil, limit: Int = 200
    ) async throws -> (page: ItemPage, words: ClosestWords?) {
        let limit = max(1, min(limit, 5000))
        return try await pool.read { db -> (page: ItemPage, words: ClosestWords?) in
            var filter = filter
            filter.text = nil
            var search = ClosestSearch(words: words)
            try search.read(db, filter)
            guard let (rows, says) = try search.ranked(db, enough: enough, most: most) else {
                return (ItemPage(rows: [], total: 0, next: nil), nil)
            }
            let start =
                cursor.map { cursor in
                    let place = ClosestSearch.Ranked(keys: cursor.sortKeys, id: cursor.id, rid: 0)
                    return rows.firstIndex { place < $0 } ?? rows.count
                } ?? 0
            let page = rows[start..<min(rows.count, start + limit)]
            let last = page.endIndex < rows.count ? page.last : nil
            return (
                ItemPage(
                    rows: try Self.layoutRows(db, page.map(\.rid)), total: rows.count,
                    next: last.map { PageCursor(sortKeys: $0.keys, id: $0.id) }), says
            )
        }
    }

    /// The layout rows of these items, in their order.
    private static func layoutRows(_ db: Database, _ rids: [Int64]) throws -> [LayoutRow] {
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT items.rid, items.id, \(layoutSize), \(textAmount), \(isPage), placeholder
                FROM json_each(?) AS one CROSS JOIN items ON items.rid = one.value
                """, arguments: [String(describing: rids)])
        let found = Dictionary(rows.map { ($0["rid"] as Int64, $0) }) { first, _ in first }
        return rids.compactMap { found[$0].map(layoutRow) }
    }

    /// The items `filter` admits that have `phrase`, each with the place where it stands
    /// (`fit`); `whole`: only as a whole word, never as the beginning of one.
    fileprivate static func places(
        _ db: Database, _ filter: ItemFilter, _ phrase: String, whole: Bool,
        _ body: (_ rid: Int64, _ added: Int64, _ place: Int) -> Void
    ) throws {
        let matching = try matching(db, filter)
        let found = searchClause(["\"\(phrase)\"\(whole ? "" : "*")"])
        let fit = whole ? wholeFit(phrase) : fit([phrase])
        // As in `matching`: beside another list of items, each of them is asked.
        let asked = matching.source == "items" && filter.batch == nil ? found.sql : "+\(found.sql)"
        let rows = try Row.fetchCursor(
            db,
            sql: """
                SELECT items.rid, added_at, \(fit.sql) FROM \(matching.source)
                WHERE \(matching.clause) AND \(asked)
                """, arguments: fit.arguments + matching.arguments + found.arguments)
        while let row = try rows.next() { body(row[0], row[1], row[2]) }
    }

    /// `fit` for rows that have the phrase as a whole word somewhere.
    private static func wholeFit(_ phrase: String) -> (sql: String, arguments: StatementArguments) {
        let own = "SELECT rowid FROM item_search WHERE item_search MATCH ?"
        return (
            """
            CASE WHEN rid IN (\(own)) THEN 0 WHEN rid IN (\(own)) OR rid IN (\(detailed)) THEN 2 \
            ELSE 4 END
            """,
            [
                "{title note tags} : \"\(phrase)\"", "source : \"\(phrase)\"", "\"\(phrase)\"",
            ]
        )
    }
}

/// The items with any of the words, and what orders them.
private struct ClosestSearch {
    /// Listed: its keys ascending, then the id descending.
    struct Ranked {
        var keys: [Int64]
        var id: String
        var rid: Int64

        static func < (one: Self, other: Self) -> Bool {
            one.keys == other.keys
                ? one.id > other.id : one.keys.lexicographicallyPrecedes(other.keys)
        }
    }

    private struct Found {
        var rid: Int64
        var added: Int64
        /// Which palette it has among `palettes`.
        var palette: Int?
        var has = 0
        var plain = 0
        var sum = 0
        var fewest = Int.max

        /// The keys before how near its colors are.
        var first: [Int64] { [-Int64(has), -Int64(plain), Int64(sum), Int64(fewest)] }
    }

    /// A color's places come after every text's: a color the picture has, then its vivid one alone.
    static let byColor = 6
    static let byVivid = 7
    /// How far an item without a palette is from any color, in tenths.
    static let far = 10_000

    let words: [SoughtWord]
    private var found: [Found] = []
    private var slots: [Int64: Int] = [:]
    /// For each word how many items have it, and which have it by their color alone.
    private var having: [Int]
    private var colored: [Set<Int64>]
    private var palettes: [PaletteItem] = []
    /// The items that have the filter's color, which its SQL cannot tell; nil without one.
    private var ofColor: Set<Int64>?

    init(words: [SoughtWord]) {
        self.words = words
        having = Array(repeating: 0, count: words.count)
        colored = Array(repeating: [], count: words.count)
    }

    /// Finds the items `filter` admits that have any of the words.
    mutating func read(_ db: Database, _ filter: ItemFilter) throws {
        if filter.color != nil || words.contains(where: { $0.color != nil }) {
            palettes = try LibraryStore.paletteItems(db, filter)
        }
        if let color = filter.color {
            palettes.removeAll { color.measure($0.colors) == nil }
            ofColor = Set(palettes.map(\.rid))
        }
        for (index, word) in words.enumerated() {
            var places = try places(db, filter, word.phrase, whole: word.color != nil)
            if let color = word.color {
                let named = Set(places.map(\.rid))
                for item in palettes where !named.contains(item.rid) {
                    guard let match = color.condition.measure(item.colors) else { continue }
                    colored[index].insert(item.rid)
                    places.append(
                        (item.rid, item.addedAt, match.onlyVivid ? Self.byVivid : Self.byColor))
                }
            } else if places.isEmpty, let one = Self.singular(word.phrase) {
                places = try self.places(db, filter, one, whole: true)
            }
            having[index] = places.count
            for (rid, added, place) in places {
                let slot = slots[rid] ?? found.count
                if slot == found.count {
                    slots[rid] = slot
                    found.append(Found(rid: rid, added: added))
                }
                found[slot].has += 1
                if word.color == nil { found[slot].plain += 1 }
                found[slot].sum += place
                found[slot].fewest = min(found[slot].fewest, places.count)
            }
        }
        for (index, item) in palettes.enumerated() {
            if let slot = slots[item.rid] { found[slot].palette = index }
        }
    }

    private func places(_ db: Database, _ filter: ItemFilter, _ phrase: String, whole: Bool) throws
        -> [(rid: Int64, added: Int64, place: Int)]
    {
        var places: [(rid: Int64, added: Int64, place: Int)] = []
        try LibraryStore.places(db, filter, phrase, whole: whole) { rid, added, place in
            if ofColor?.contains(rid) ?? true { places.append((rid, added, place)) }
        }
        return places
    }

    /// The word without the one "s" it ends in, after at least three letters from a to z.
    static func singular(_ phrase: String) -> String? {
        let bytes = Array(phrase.utf8)
        let letters = UInt8(ascii: "a")...UInt8(ascii: "z")
        guard bytes.count > 3, bytes.allSatisfy(letters.contains), bytes.last == UInt8(ascii: "s"),
            bytes[bytes.count - 2] != UInt8(ascii: "s")
        else { return nil }
        return String(phrase.dropLast())
    }

    /// The items to list, in order, and what is said of the words; nil when none has any of them.
    func ranked(_ db: Database, enough: Int, most limit: Int) throws -> ([Ranked], ClosestWords)? {
        guard let most = found.map(\.has).max() else { return nil }
        let isAnswer = most == words.count
        var least = words.count
        if !isAnswer {
            least = (words.count + 1) / 2
            while least > 1, found.count(where: { $0.has >= least }) < enough { least -= 1 }
        }
        var listed = found.filter { $0.has >= least }
        if !isAnswer, listed.count > limit {
            // How near a color is takes the longest to say, so only those are asked that the keys
            // before it leave within the limit, or level with the last that is.
            listed.sort { $0.first.lexicographicallyPrecedes($1.first) }
            let last = listed[limit - 1].first
            listed = Array(listed.prefix { !last.lexicographicallyPrecedes($0.first) })
        }
        let ids = try ids(db, listed)
        let colors = words.compactMap(\.color)
        var ranked = listed.compactMap { item -> Ranked? in
            guard let id = ids[item.rid] else { return nil }
            let palette = item.palette.map { palettes[$0].colors }
            let distance = colors.reduce(0) { $0 + (palette.map($1.distance) ?? Self.far) }
            return Ranked(
                keys: item.first + [Int64(distance), -item.added], id: id, rid: item.rid)
        }
        ranked.sort(by: <)
        if !isAnswer { ranked = Array(ranked.prefix(limit)) }
        let typed = { (says: (Int) -> Bool) in
            words.indices.filter(says).map { words[$0].typed }
        }
        return (
            ranked,
            ClosestWords(
                words: words.count, most: most, missing: typed { having[$0] == 0 },
                colors: typed { index in ranked.contains { colored[index].contains($0.rid) } })
        )
    }

    private func ids(_ db: Database, _ items: [Found]) throws -> [Int64: String] {
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT items.rid, items.id FROM json_each(?) AS one CROSS JOIN items ON items.rid = one.value
                """, arguments: [String(describing: items.map(\.rid))])
        return Dictionary(rows.map { ($0[0], $0[1]) }) { first, _ in first }
    }
}
