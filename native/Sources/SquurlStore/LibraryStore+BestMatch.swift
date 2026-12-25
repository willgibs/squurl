import Foundation
import GRDB

// The order `ItemSort.bestMatch` (packages/api/README.md, "Best match").

extension LibraryStore {
    /// How well a row of `items` fits the phrases a search asks for, the smallest best: an SQL
    /// expression, for rows the search finds. Each phrase counts by the first place where it stands:
    /// 0 and 1 in the title, the note and the tags, 2 and 3 in what came with the item (the index's
    /// `source`: author, file name, addresses) or is said of a part of its picture, 4 and 5 in what was read in its picture or its PDF;
    /// the first of the two for a whole word, the second for the beginning of one, its plural or its
    /// singular.
    ///
    /// Each set of rows is read from the index once for the whole statement, however many rows ask.
    static func fit(_ phrases: [String]) -> (sql: String, arguments: StatementArguments) {
        let own = "SELECT rowid FROM item_search WHERE item_search MATCH ?"
        let paged =
            "SELECT rowid / \(Schema.pagesApart) FROM page_search WHERE page_search MATCH ?"
        var arguments = StatementArguments()
        let sums = phrases.map { phrase in
            let (whole, begun) = ("\"\(phrase)\"", Self.begun(phrase))
            arguments += [
                "{title note tags} : \(begun)", "{title note tags} : \(whole)",
                "source : \(begun)", begun, "source : \(whole)", whole, "body : \(whole)", whole,
            ]
            return """
                CASE WHEN rid IN (\(own)) THEN rid NOT IN (\(own))
                     WHEN rid IN (\(own)) OR rid IN (\(detailed))
                     THEN 2 + (rid NOT IN (\(own)) AND rid NOT IN (\(detailed)))
                     WHEN rid IN (\(own)) OR rid IN (\(paged)) THEN 4
                     ELSE 5 END
                """
        }
        return (sums.joined(separator: " + "), arguments)
    }

    /// `queryLayout`'s page for a search in the order of how well its items fit `phrases`: keyed by
    /// the fit and the added time negated, ascending, then the id descending. The fit of an item is
    /// known only once it is asked for, so every match is read for each page, and the total is
    /// counted from the same reading.
    static func bestMatchPage(
        _ db: Database, _ filter: ItemFilter, phrases: [String], after cursor: PageCursor?,
        limit: Int
    ) throws -> ItemPage {
        let matching = try matching(db, filter)
        let fit = fit(phrases)
        var arguments = fit.arguments + matching.arguments
        var rest = ""
        if let cursor {
            rest = """
                WHERE (fit, -added_at) > (?, ?) OR ((fit, -added_at) = (?, ?) AND id < ?)
                """
            let keys = StatementArguments(cursor.sortKeys)
            arguments += keys + keys + [cursor.id]
        }
        let rows = try Row.fetchAll(
            db,
            sql: """
                WITH hit AS MATERIALIZED (
                    SELECT rid, id, added_at, \(fit.sql) AS fit
                    FROM \(matching.source) WHERE \(matching.clause))
                SELECT every.total, items.id AS id, \(layoutSize), \(textAmount), \(isPage),
                       placeholder, page.fit AS fit, page.added_at AS page_added_at
                FROM (SELECT COUNT(*) AS total FROM hit) AS every
                LEFT JOIN (SELECT rid AS page_rid, id AS sort_id, fit, added_at FROM hit \(rest)
                           ORDER BY fit, added_at DESC, id DESC
                           LIMIT \(limit + 1)) AS page
                LEFT JOIN items ON items.rid = page.page_rid
                ORDER BY page.fit, page.added_at DESC, page.sort_id DESC
                """, arguments: arguments)
        // With nothing left to list, one row says the total alone.
        let found = rows.filter { $0["id"] != nil }
        let page = found.prefix(limit)
        let next =
            found.count > limit
            ? page.last.map { last -> PageCursor in
                let added: Int64 = last["page_added_at"]
                return PageCursor(sortKeys: [last["fit"], -added], id: last["id"])
            } : nil
        return ItemPage(rows: page.map(layoutRow), total: rows.first?["total"] ?? 0, next: next)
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
