import Foundation
import GRDB
import SquurlModels

/// How one palette matches a picked color, as the core measures it.
public struct ColorMatch: Hashable, Sendable {
    /// The distance rounded to one decimal, in tenths: what compares and what orders.
    public var tenths: Int
    /// The matching entry's share, in thousandths.
    public var share: Int

    public init(tenths: Int, share: Int) {
        self.tenths = tenths
        self.share = share
    }
}

/// A filter's color: the picked color and the core's measure of a stored palette, nil when the
/// palette does not match. The store has no color science of its own; it reads the palettes and
/// asks. Two conditions are equal when their colors are.
public struct ColorCondition: Hashable, Sendable {
    public let color: Int
    public let measure: @Sendable ([PaletteColor]) -> ColorMatch?

    public init(color: Int, measure: @escaping @Sendable ([PaletteColor]) -> ColorMatch?) {
        self.color = color
        self.measure = measure
    }

    public static func == (lhs: ColorCondition, rhs: ColorCondition) -> Bool {
        lhs.color == rhs.color
    }

    public func hash(into hasher: inout Hasher) { hasher.combine(color) }
}

extension PageCursor {
    /// A cursor at several sort keys (`ItemSort.nearestColor` has three) and an id.
    public init(sortKeys: [Int64], id: String) {
        self.init(key: sortKeys.first ?? 0, rest: Array(sortKeys.dropFirst()), id: id)
    }

    /// Every sort key, the first included.
    public var sortKeys: [Int64] { [key] + rest }
}

/// An item with a palette: its layout row, what the orders read, and its stored colors in
/// ingest's order (`hex` and `weight` only; the stored Lab is never read).
struct PaletteItem {
    var row: LayoutRow
    var addedAt: Int64
    var viewCount: Int64
    var colors: [PaletteColor]
}

extension LibraryStore {
    /// The stored palettes of the items `filter` admits (its color aside) whose analysis is
    /// done, in id order, each in ingest's order. Read on every call; nothing is cached.
    public func palettes(_ filter: ItemFilter) async throws -> [[PaletteColor]] {
        try await pool.read { db in try Self.paletteItems(db, filter).map(\.colors) }
    }

    /// Every item `filter` admits (its color aside) with a done analysis and its palette: one
    /// statement, the other conditions in SQL, `item_colors` read in item and index order.
    static func paletteItems(_ db: Database, _ filter: ItemFilter) throws -> [PaletteItem] {
        let (clause, arguments) = whereClause(for: filter)
        let sql = """
            SELECT i.id, i.width, i.height, i.placeholder, i.added_at, i.view_count, c.hex, c.weight
            FROM (SELECT id, width, height, placeholder, added_at, view_count FROM items
                  WHERE \(clause) AND EXISTS (
                      SELECT 1 FROM item_analysis a
                      WHERE a.item_id = items.id AND a.state = 'done')) i
            JOIN item_colors c ON c.item_id = i.id
            ORDER BY i.id, c.idx
            """
        var items: [PaletteItem] = []
        let rows = try Row.fetchCursor(db, sql: sql, arguments: arguments)
        while let row = try rows.next() {
            let id: String = row[0]
            let color = PaletteColor(hex: row[6], l: 0, a: 0, b: 0, weight: row[7])
            if let last = items.indices.last, items[last].row.id.rawValue == id {
                items[last].colors.append(color)
                continue
            }
            let layout = LayoutRow(
                id: ItemID(unchecked: id), width: row[1], height: row[2],
                placeholder: (row[3] as Int64?).map { UInt32(truncatingIfNeeded: $0) })
            items.append(
                PaletteItem(row: layout, addedAt: row[4], viewCount: row[5], colors: [color]))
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
    /// tenths, the share negated and the added time negated, ascending, then the id descending;
    /// the other orders key and break ties as their SQL does. The cursor holds every key, so equal
    /// keys at a page edge neither skip nor repeat a row while the library stays as it is.
    static func colorPage(
        _ db: Database, _ filter: ItemFilter, color: ColorCondition, sort: ItemSort,
        after cursor: PageCursor?, limit: Int
    ) throws -> ItemPage {
        typealias Keyed = (keys: [Int64], row: LayoutRow)
        let hits: [Keyed] = try paletteItems(db, filter).compactMap { item in
            guard let match = color.measure(item.colors) else { return nil }
            let keys: [Int64] =
                switch sort {
                case .nearestColor:
                    [Int64(match.tenths), -Int64(match.share), -item.addedAt]
                case .newest, .oldest: [item.addedAt]
                case .mostViewed: [item.viewCount]
                }
            return (keys, item.row)
        }
        let ascending = sort == .oldest
        func first(_ keys: [Int64], _ id: String, before other: [Int64], _ otherID: String)
            -> Bool
        {
            if keys != other {
                return sort == .nearestColor || ascending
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
