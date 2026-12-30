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
    /// `byColor` and `byLikeness` two) and an id.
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

    /// Every item `filter` admits (its color aside) with a done analysis and its palette, in id
    /// order.
    static func paletteItems(_ db: Database, _ filter: ItemFilter) throws -> [PaletteItem] {
        var items: [PaletteItem] = []
        try eachAnalyzed(
            db, filter,
            columns: "\(layoutSize), \(isPage), placeholder, added_at, view_count"
        ) { row, id in
            let placeholder =
                sqlite3_column_type(row, 5) == SQLITE_NULL
                ? nil : UInt32(truncatingIfNeeded: sqlite3_column_int64(row, 5))
            items.append(
                PaletteItem(
                    rid: sqlite3_column_int64(row, 0),
                    row: LayoutRow(
                        id: ItemID(unchecked: id), width: Int(sqlite3_column_int64(row, 2)),
                        height: Int(sqlite3_column_int64(row, 3)), placeholder: placeholder,
                        isPage: sqlite3_column_int64(row, 4) != 0),
                    addedAt: sqlite3_column_int64(row, 6), viewCount: sqlite3_column_int64(row, 7),
                    colors: []))
        }
        try eachPalette(db, of: items.map(\.row.id.rawValue)) { items[$0].colors = $1 }
        return items.filter { !$0.colors.isEmpty }
    }

    /// Calls `body` with each item `filter` admits (its color aside) with a done analysis, in id
    /// order: a row of its `rid`, its id and `columns`, and the id.
    private static func eachAnalyzed(
        _ db: Database, _ filter: ItemFilter, columns: String,
        _ body: (OpaquePointer, String) throws -> Void
    ) throws {
        let matching = try matching(db, filter)
        try eachRow(
            db,
            """
            SELECT items.rid, items.id, \(columns)
            FROM \(matching.source)
            WHERE \(matching.clause) AND EXISTS (
                SELECT 1 FROM item_analysis a WHERE a.item_id = items.id AND a.state = 'done')
            ORDER BY items.id
            """, matching.arguments
        ) { row in try body(row, String(decoding: bytes(row, 1), as: UTF8.self)) }
    }

    /// The ids of the items `filter` admits whose palette matches its color (nil without one).
    static func colorMatchingIDs(_ db: Database, _ filter: ItemFilter) throws -> Set<String>? {
        guard let color = filter.color else { return nil }
        var ids: [String] = []
        try eachAnalyzed(db, filter, columns: "0") { _, id in ids.append(id) }
        var found: Set<String> = []
        try eachPalette(db, of: ids) { index, colors in
            if color.measure(colors) != nil { found.insert(ids[index]) }
        }
        return found
    }

    /// Every match of a filter with a color, measured in memory, in the order `order`: the color's
    /// own is `near`, and in any other it only filters.
    static func ofColor(
        _ db: Database, _ filter: ItemFilter, _ color: ColorCondition, _ order: ListOrder,
        phrases: [String], place: (([StoredColor]) -> Int)?, places: [Int64: Int64]?
    ) throws -> [KeptOrder.Entry] {
        let fits = phrases.isEmpty ? [:] : try fits(db, filter, phrases: phrases)
        var ids: [String] = []
        // Its place is its views until its palette is read.
        var entries: [KeptOrder.Entry] = []
        try eachAnalyzed(db, filter, columns: "added_at, view_count") { row, id in
            ids.append(id)
            entries.append(
                KeptOrder.Entry(
                    rid: sqlite3_column_int64(row, 0), place: sqlite3_column_int64(row, 3),
                    addedAt: sqlite3_column_int64(row, 2)))
        }
        var hits: [(entry: KeptOrder.Entry, id: String)] = []
        try eachPalette(db, of: ids) { index, colors in
            guard let match = color.measure(colors) else { return }
            var entry = entries[index]
            let id = ids[index]
            entry.place =
                switch order {
                case .near: ListOrder.near(match)
                case .placed where places != nil: places?[entry.rid] ?? .max
                case .placed: phrases.isEmpty ? Int64(place?(colors) ?? 0) : fits[id] ?? 0
                case .newest, .oldest: 0
                case .mostViewed: -entry.place
                }
            hits.append((entry, id))
        }
        return hits.sorted { order.comes($0, before: $1) }.map(\.entry)
    }
}
