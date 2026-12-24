import Foundation
import GRDB
import SQLite3
import SquurlModels

/// A stored palette color as a number, with its weight: only a hex that reads as 0xRRGGBB
/// (any `#` around it trimmed) and a finite weight above 0 are kept, the rule
/// `Palette.entries` has always applied.
public struct StoredColor: Hashable, Sendable {
    public var color: Int
    public var weight: Double

    public init?(hex: String, weight: Double) {
        var hex = hex
        guard
            let color = hex.withUTF8({ Self.value(UnsafeRawBufferPointer($0)) }),
            weight.isFinite, weight > 0
        else { return nil }
        self.color = color
        self.weight = weight
    }

    init?(bytes: UnsafeRawBufferPointer, weight: Double) {
        guard let color = Self.value(bytes), weight.isFinite, weight > 0 else { return nil }
        self.color = color
        self.weight = weight
    }

    /// As `Int(hex.trimmingCharacters(in: ["#"]), radix: 16)` in 0...0xFFFFFF reads it, on bytes.
    static func value(_ bytes: UnsafeRawBufferPointer) -> Int? {
        let hash = UInt8(ascii: "#")
        var (start, end) = (0, bytes.count)
        while start < end, bytes[start] == hash { start += 1 }
        while end > start, bytes[end - 1] == hash { end -= 1 }
        var negative = false
        if start < end, bytes[start] == UInt8(ascii: "+") || bytes[start] == UInt8(ascii: "-") {
            negative = bytes[start] == UInt8(ascii: "-")
            start += 1
        }
        guard start < end else { return nil }
        var value = 0
        for index in start..<end {
            let byte = bytes[index]
            let digit: Int
            switch byte {
            case 48...57: digit = Int(byte) - 48  // 0-9
            case 97...102: digit = Int(byte) - 87  // a-f
            case 65...70: digit = Int(byte) - 55  // A-F
            default: return nil
            }
            // Past the range nothing can come back into it (no digit makes a value smaller).
            value = min(value * 16 + digit, 0x100_0000)
        }
        if negative { return value == 0 ? 0 : nil }
        return value <= 0xFF_FFFF ? value : nil
    }
}

/// How one palette matches a picked color, as the core measures it.
public struct ColorMatch: Hashable, Sendable {
    /// The distance rounded to one decimal, in tenths: what compares and what orders.
    public var tenths: Int
    /// The matching entry's share, in thousandths.
    public var share: Int
    /// Only the picture's vivid color matches: it comes after those that are full of the color.
    public var onlyVivid: Bool

    public init(tenths: Int, share: Int, onlyVivid: Bool = false) {
        self.tenths = tenths
        self.share = share
        self.onlyVivid = onlyVivid
    }

    /// What `nearestColor` goes by first: every distance is far below what is added.
    var key: Int64 { Int64(onlyVivid ? tenths + 1000 : tenths) }
}

/// A filter's color: the picked color and the core's measure of a stored palette, nil when the
/// palette does not match. The store has no color science of its own; it reads the palettes and
/// asks. Two conditions are equal when their colors are.
public struct ColorCondition: Hashable, Sendable {
    public let color: Int
    public let measure: @Sendable ([StoredColor]) -> ColorMatch?

    public init(color: Int, measure: @escaping @Sendable ([StoredColor]) -> ColorMatch?) {
        self.color = color
        self.measure = measure
    }

    public static func == (lhs: ColorCondition, rhs: ColorCondition) -> Bool {
        lhs.color == rhs.color
    }

    public func hash(into hasher: inout Hasher) { hasher.combine(color) }
}

extension PageCursor {
    /// A cursor at several sort keys (`ItemSort.nearestColor` has three, `bestMatch` and
    /// `byColor` two) and an id.
    public init(sortKeys: [Int64], id: String) {
        self.init(key: sortKeys.first ?? 0, rest: Array(sortKeys.dropFirst()), id: id)
    }

    /// Every sort key, the first included.
    public var sortKeys: [Int64] { [key] + rest }
}

/// An item with a palette: its layout row, what the orders read, and its stored colors in
/// ingest's order (the hex and the weight only; the stored Lab is never read).
struct PaletteItem {
    var rid: Int64
    var row: LayoutRow
    var addedAt: Int64
    var viewCount: Int64
    var colors: [StoredColor]
}

extension LibraryStore {
    /// The stored palettes of the items `filter` admits (its color aside) whose analysis is
    /// done, in id order, each in ingest's order. Read on every call; nothing is cached.
    public func palettes(_ filter: ItemFilter) async throws -> [[StoredColor]] {
        try await pool.read { db in try Self.paletteItems(db, filter).map(\.colors) }
    }

    /// Every item `filter` admits (its color aside) with a done analysis and its palette: one
    /// statement, the other conditions in SQL, `item_colors` read in item and index order.
    static func paletteItems(_ db: Database, _ filter: ItemFilter) throws -> [PaletteItem] {
        let matching = try matching(db, filter)
        let sql = """
            SELECT i.id, i.width, i.height, i.placeholder, i.added_at, i.view_count, c.hex, c.weight,
                   i.is_page, i.rid
            FROM (SELECT rid, id, \(Self.layoutSize), \(Self.isPage), placeholder, added_at,
                         view_count
                  FROM \(matching.source)
                  WHERE \(matching.clause) AND EXISTS (
                      SELECT 1 FROM item_analysis a
                      WHERE a.item_id = items.id AND a.state = 'done')) i
            JOIN item_colors c ON c.item_id = i.id
            ORDER BY i.id, c.idx
            """
        // Stepped with SQLite's own calls: the hex is read where SQLite holds it, no String
        // per color.
        let statement = try db.makeStatement(sql: sql)
        try statement.setArguments(matching.arguments)
        let handle = statement.sqliteStatement
        defer { sqlite3_reset(handle) }
        var items: [PaletteItem] = []
        var lastID: [UInt8] = []
        while true {
            let code = sqlite3_step(handle)
            if code == SQLITE_DONE { break }
            guard code == SQLITE_ROW else {
                throw DatabaseError(
                    resultCode: ResultCode(rawValue: code),
                    message: String(cString: sqlite3_errmsg(db.sqliteConnection)), sql: sql)
            }
            let id = UnsafeRawBufferPointer(
                start: sqlite3_column_text(handle, 0), count: Int(sqlite3_column_bytes(handle, 0)))
            let hex = UnsafeRawBufferPointer(
                start: sqlite3_column_text(handle, 6), count: Int(sqlite3_column_bytes(handle, 6)))
            let color = StoredColor(bytes: hex, weight: sqlite3_column_double(handle, 7))
            if !items.isEmpty, id.count == lastID.count,
                lastID.withUnsafeBytes({ memcmp($0.baseAddress, id.baseAddress, id.count) }) == 0
            {
                if let color { items[items.count - 1].colors.append(color) }
                continue
            }
            lastID = Array(id)
            let placeholder =
                sqlite3_column_type(handle, 3) == SQLITE_NULL
                ? nil : UInt32(truncatingIfNeeded: sqlite3_column_int64(handle, 3))
            let row = LayoutRow(
                id: ItemID(unchecked: String(decoding: id, as: UTF8.self)),
                width: Int(sqlite3_column_int64(handle, 1)),
                height: Int(sqlite3_column_int64(handle, 2)), placeholder: placeholder,
                isPage: sqlite3_column_int64(handle, 8) != 0)
            items.append(
                PaletteItem(
                    rid: sqlite3_column_int64(handle, 9), row: row,
                    addedAt: sqlite3_column_int64(handle, 4),
                    viewCount: sqlite3_column_int64(handle, 5), colors: color.map { [$0] } ?? []))
        }
        return items
    }

    /// The ids of the items `filter` admits whose palette matches its color (nil without one).
    static func colorMatchingIDs(_ db: Database, _ filter: ItemFilter) throws -> Set<String>? {
        guard let color = filter.color else { return nil }
        return Set(
            try paletteItems(db, filter).filter { color.measure($0.colors) != nil }
                .map(\.row.id.rawValue))
    }

    /// `queryLayout`'s page when the filter has a color: every match measured in memory, ordered
    /// by `sort` and cut after the cursor. `nearestColor`'s keys are the rounded distance in
    /// tenths (`ColorMatch.key`), the share negated and the added time negated, ascending, then the id descending;
    /// `bestMatch`'s and `byColor`'s are those of `bestMatchPage` and `byColorPage`, and the color
    /// only filters; the other orders key and break ties as their SQL does. The cursor holds every key, so equal
    /// keys at a page edge neither skip nor repeat a row while the library stays as it is.
    static func colorPage(
        _ db: Database, _ filter: ItemFilter, color: ColorCondition, sort: ItemSort,
        place: (([StoredColor]) -> Int)?, after cursor: PageCursor?, limit: Int
    ) throws -> ItemPage {
        typealias Keyed = (keys: [Int64], row: LayoutRow)
        let phrases = sort == .bestMatch ? SearchWords.phrases(filter.text ?? "") : []
        let fits = phrases.isEmpty ? [:] : try fits(db, filter, phrases: phrases)
        let hits: [Keyed] = try paletteItems(db, filter).compactMap { item in
            guard let match = color.measure(item.colors) else { return nil }
            let keys: [Int64] =
                switch sort {
                case .nearestColor:
                    [match.key, -Int64(match.share), -item.addedAt]
                case .bestMatch: [fits[item.row.id.rawValue] ?? 0, -item.addedAt]
                case .byColor: [Int64(place?(item.colors) ?? 0), -item.addedAt]
                case .newest, .oldest: [item.addedAt]
                case .mostViewed: [item.viewCount]
                }
            return (keys, item.row)
        }
        let ascending = sort == .oldest
        // Their keys are negated where the larger comes first, and the larger id still does.
        let negated = sort == .nearestColor || sort == .bestMatch || sort == .byColor
        func first(_ keys: [Int64], _ id: String, before other: [Int64], _ otherID: String)
            -> Bool
        {
            if keys != other {
                return negated || ascending
                    ? keys.lexicographicallyPrecedes(other)
                    : other.lexicographicallyPrecedes(keys)
            }
            return ascending ? id < otherID : id > otherID
        }
        let sorted = hits.sorted {
            first($0.keys, $0.row.id.rawValue, before: $1.keys, $1.row.id.rawValue)
        }
        let start =
            cursor.map { cursor in
                sorted.firstIndex {
                    first(cursor.sortKeys, cursor.id, before: $0.keys, $0.row.id.rawValue)
                } ?? sorted.count
            } ?? 0
        let end = min(sorted.count, start + limit)
        let page = sorted[start..<end]
        let next =
            end < sorted.count
            ? page.last.map { PageCursor(sortKeys: $0.keys, id: $0.row.id.rawValue) } : nil
        return ItemPage(rows: page.map(\.row), total: hits.count, next: next)
    }
}
