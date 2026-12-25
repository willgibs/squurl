import Foundation
import GRDB
import SQLite3

// The order `ItemSort.bestMatch` (packages/api/README.md, "Best match").

extension LibraryStore {
    /// How well a row of `items` fits the phrases a search asks for, the smallest best: an SQL
    /// expression, for rows the search finds. Each phrase counts by the first place where it stands:
    /// 0 and 1 in the title, the note and the tags; 2 and 3 in what came with the item (the index's
    /// `source`: author, file name, addresses) or is said of a part of its picture; 4 and 5 in what
    /// was read in its picture or its PDF; the first of the two for a whole word, the second for the
    /// beginning of one, its plural or its singular. In its description alone it counts 6, however it
    /// stands there, so that a row found by nothing but its description comes after every row that has
    /// any of the phrases elsewhere.
    ///
    /// Each set of rows is read from the index once for the whole statement, however many rows ask.
    static func fit(_ phrases: [String]) -> (sql: String, arguments: StatementArguments) {
        let own = "SELECT rowid FROM item_search WHERE item_search MATCH ?"
        let paged =
            "SELECT rowid / \(Schema.pagesApart) FROM page_search WHERE page_search MATCH ?"
        var arguments = StatementArguments()
        let sums = phrases.map { phrase in
            let (whole, begun) = ("\"\(phrase)\"", PhraseQuery(phrase).text)
            arguments += [
                "{title note tags} : \(begun)", "{title note tags} : \(whole)",
                "source : \(begun)", begun, "source : \(whole)", whole, "body : \(whole)", whole,
                "body : \(begun)", begun,
            ]
            return """
                CASE WHEN rid IN (\(own)) THEN rid NOT IN (\(own))
                     WHEN rid IN (\(own)) OR rid IN (\(detailed))
                     THEN 2 + (rid NOT IN (\(own)) AND rid NOT IN (\(detailed)))
                     WHEN rid IN (\(own)) OR rid IN (\(paged)) THEN 4
                     WHEN rid IN (\(own)) OR rid IN (\(paged)) THEN 5
                     ELSE 6 END
                """
        }
        return (sums.joined(separator: " + "), arguments)
    }

    /// Every item that a search finds, in `order`: `placed` puts those first that fit `phrases` best.
    /// The index gives the finds in no order of ours, so all are read before the first is known.
    static func found(
        _ db: Database, _ filter: ItemFilter, _ phrases: [String], _ order: ListOrder
    ) throws -> [KeptOrder.Entry] {
        let matching = try matching(db, filter)
        let fit = order == .placed ? fit(phrases) : (sql: "0", arguments: [])
        let (place, sorted) =
            switch order {
            case .placed, .near, .newest: (fit.sql, "place, added_at DESC, id DESC")
            case .oldest: ("0", "added_at, id")
            case .mostViewed: ("-view_count", "place, id DESC")
            }
        var entries: [KeptOrder.Entry] = []
        try eachRow(
            db,
            """
            SELECT rid, \(place) AS place, added_at
            FROM \(matching.source) WHERE \(matching.clause) ORDER BY \(sorted)
            """, fit.arguments + matching.arguments
        ) { row in
            entries.append(
                KeptOrder.Entry(
                    rid: sqlite3_column_int64(row, 0), place: sqlite3_column_int64(row, 1),
                    addedAt: sqlite3_column_int64(row, 2)))
        }
        // It has room for up to as many again, and is kept.
        return entries.map(\.self)
    }

    /// The fit of every item `filter` admits (its color aside), by its id.
    static func fits(_ db: Database, _ filter: ItemFilter, phrases: [String]) throws
        -> [String: Int64]
    {
        let matching = try matching(db, filter)
        let fit = fit(phrases)
        return try Dictionary(
            Row.fetchAll(
                db,
                sql: """
                    SELECT items.id AS id, \(fit.sql) AS fit
                    FROM \(matching.source) WHERE \(matching.clause)
                    """, arguments: fit.arguments + matching.arguments
            ).map { ($0["id"], $0["fit"]) }, uniquingKeysWith: { first, _ in first })
    }
}
