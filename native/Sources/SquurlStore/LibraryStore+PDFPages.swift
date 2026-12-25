import Foundation
import GRDB
import SquurlModels

/// A PDF's page size, for this page and those after it until the next entry's.
public struct PageSizeRun: Sendable, Hashable {
    public var page: Int
    /// Points, as the page is looked at: cropped, and turned if it is turned.
    public var width: Double
    public var height: Double

    public init(page: Int, width: Double, height: Double) {
        self.page = page
        self.width = width
        self.height = height
    }
}

/// The words of one page, at most `LibraryStore.pageTextMax` code points.
public struct PageWords: Sendable, Hashable {
    public var text: String
    public var truncated: Bool

    public init(text: String, truncated: Bool) {
        self.text = text
        self.truncated = truncated
    }
}

public struct PDFPages: Sendable, Hashable {
    public enum State: String, Sendable {
        case ready, locked, unreadable
        /// It brought down the helper that was to count its pages, or kept it for too long: it is
        /// not read again by itself.
        case aside
        /// A person asked for one set aside: it is read once more.
        case again
    }

    public var state: State
    public var count: Int
    public var sizes: [PageSizeRun]
    /// The words of pages 1 to this one are kept.
    public var textPages: Int
    public var textLength: Int
    public var textDone: Bool
    /// How often it brought its helper down.
    public var deaths: Int
    /// Where it last did that (`here`).
    public var diedOn: String?

    /// Whether its words end early for another reason than that no more are kept of one PDF.
    public var gaveUpOnWords: Bool {
        state == .ready && textDone && textPages < count
            && textLength <= LibraryStore.pdfTextMax - LibraryStore.pageTextMax
    }
    /// Whether anything may read the file now.
    public var mayOpen: Bool { state != .aside }
    /// Whether a person asking for it has it read once more: after the first time, and once on
    /// every other macOS, which may read what this one could not.
    public var mayTryAgain: Bool { state == .aside && (deaths < 2 || diedOn != Self.here) }

    /// "helper" and the build of macOS this is, such as "helper 25G80". Rows without the word are of
    /// the builds that opened PDFs in Squurl itself (`LibraryStore.forgetDeathsOfSquurl`).
    static let here: String = {
        var size = 0
        guard sysctlbyname("kern.osversion", nil, &size, nil, 0) == 0, size > 1 else {
            return "helper"
        }
        var bytes = [UInt8](repeating: 0, count: size)
        guard sysctlbyname("kern.osversion", &bytes, &size, nil, 0) == 0 else { return "helper" }
        return "helper " + String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }()
}

/// What opening a PDF said of it.
public enum PDFFacts: Sendable, Hashable {
    case ready(count: Int, sizes: [PageSizeRun])
    case locked
    case unreadable
}

extension LibraryStore {
    /// The contract's PDF_PAGES_MAX, PDF_TEXT_MAX and PAGE_TEXT_MAX.
    public static let pdfPagesMax = 10_000
    public static let pdfTextMax = 1_000_000
    public static let pageTextMax = 20_000

    private static let pdf = "mime = 'application/pdf' AND original_path IS NOT NULL"

    // MARK: Reading

    /// What is known of an item's pages. The outer nil: there is no such item. The inner: nothing yet.
    public func pdfPages(_ id: ItemID) async throws -> (isPDF: Bool, pages: PDFPages?)? {
        try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT i.mime, i.original_path, p.* FROM items i
                        LEFT JOIN item_pages p ON p.item_id = i.id WHERE i.id = ?
                        """, arguments: [id.rawValue])
            else { return nil }
            // A note has neither, and a link no file of its own.
            let (mime, path): (String?, String?) = (row["mime"], row["original_path"])
            return (mime == "application/pdf" && path != nil, Self.pages(row))
        }
    }

    private static func pages(_ row: Row) -> PDFPages? {
        guard let state = (row["state"] as String?).flatMap(PDFPages.State.init) else { return nil }
        return PDFPages(
            state: state, count: row["pages"], sizes: runs(row["sizes"]),
            textPages: row["text_pages"], textLength: row["text_length"],
            textDone: row["text_done"], deaths: row["deaths"], diedOn: row["died_on"])
    }

    /// The words of these pages; a page without words is absent.
    public func pageTexts(_ id: ItemID, pages: [Int]) async throws -> [Int: PageWords] {
        try await pool.read { db in
            var found: [Int: PageWords] = [:]
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT page, text, truncated FROM page_text
                    WHERE item_id = ? AND page IN (SELECT value FROM json_each(?)) AND text <> ''
                    """, arguments: [id.rawValue, String(describing: pages)])
            {
                found[row["page"]] = PageWords(text: row["text"], truncated: row["truncated"])
            }
            return found
        }
    }

    /// The pages whose words could not be read. They are passed over: each has a row, without words.
    public func unreadPages(_ id: ItemID) async throws -> [Int] {
        try await pool.read { db in
            try Int.fetchAll(
                db, sql: "\(Self.unread) ORDER BY page", arguments: [id.rawValue])
        }
    }

    private static let unread = "SELECT page FROM page_text WHERE item_id = ? AND text = ''"

    /// A PDF nothing is known of yet and no job waits for: one saved before pages were read, or
    /// one that came back from being deleted. The newest first; the Trash is left alone.
    public func nextUnreadPDF() async throws -> ItemID? {
        try await pool.read { db in
            try String.fetchOne(
                db,
                sql: """
                    SELECT id FROM items
                    WHERE \(Self.pdf) AND trashed_at IS NULL AND ingest_state <> 'pending'
                      AND NOT EXISTS (SELECT 1 FROM item_pages p WHERE p.item_id = items.id)
                      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = items.id
                                      AND j.kind LIKE 'ingest.%')
                    ORDER BY rid DESC LIMIT 1
                    """)
        }.map(ItemID.init(unchecked:))
    }

    // MARK: Writing (system writes: derived from the stored file, no part of history or the feed)

    /// What opening the file at `path` said. The words of an earlier reading go with it; how often it
    /// brought its helper down stays. False when the item names another file by now, or other content
    /// lies there since `turn`. `unlessKnown`: what is known already stays as it is, and the reading of
    /// its words goes on.
    @discardableResult
    public func recordPDF(
        _ id: ItemID, _ facts: PDFFacts, of path: String?, unlessKnown: Bool = false,
        turn: Int? = nil
    ) async throws -> Bool {
        let state: PDFPages.State
        var count = 0
        var sizes: [PageSizeRun] = []
        switch facts {
        case .ready(let pages, let runs): (state, count, sizes) = (.ready, pages, runs)
        case .locked: state = .locked
        case .unreadable: state = .unreadable
        }
        let (pages, list) = (count, Self.list(sizes))
        return try await systemWrite { db in
            guard try Self.names(db, id, path, turn) else { return false }
            if unlessKnown,
                try Bool.fetchOne(
                    db, sql: "SELECT state <> 'again' FROM item_pages WHERE item_id = ?",
                    arguments: [id.rawValue]) == true
            {
                return true
            }
            try db.execute(
                sql: "DELETE FROM page_text WHERE item_id = ?", arguments: [id.rawValue])
            try db.execute(
                sql: """
                    INSERT INTO item_pages (item_id, state, pages, sizes, text_done)
                    VALUES (?1, ?2, ?3, ?4, ?5)
                    ON CONFLICT (item_id) DO UPDATE SET state = ?2, pages = ?3, sizes = ?4,
                        text_pages = 0, text_length = 0, text_done = ?5
                    """,
                arguments: [id.rawValue, state.rawValue, pages, list, state != .ready])
            return true
        }
    }

    /// Adds the words of the pages from `first` on, for as long as whole pages fit in what is kept
    /// of one PDF; nil for a page whose words could not be read, which is left to read when all others
    /// were. False when there is no more to read, or the item is another by now.
    public func recordPageTexts(
        _ id: ItemID, from first: Int, _ words: [PageWords?], of path: String?, turn: Int? = nil
    )
        async throws -> Bool
    {
        try await systemWrite { db in
            guard try Self.names(db, id, path, turn),
                let row = try Row.fetchOne(
                    db, sql: "SELECT * FROM item_pages WHERE item_id = ?", arguments: [id.rawValue]),
                var pages = Self.pages(row), pages.state == .ready, !pages.textDone,
                pages.textPages == first - 1
            else { return false }
            let insert = try db.cachedStatement(
                sql: """
                    INSERT INTO page_text (rid, item_id, page, truncated, text)
                    SELECT rid * \(Schema.pagesApart) + ?2, id, ?2, ?3, ?4 FROM items WHERE id = ?1
                    """)
            for page in words where pages.textPages < pages.count {
                let length = page?.text.unicodeScalars.count ?? 0
                guard pages.textLength + length <= Self.pdfTextMax else {
                    pages.textDone = true
                    break
                }
                pages.textPages += 1
                pages.textLength += length
                // A page without words has no row: `text_pages` says that it was read.
                guard length > 0 || page == nil else { continue }
                try insert.execute(
                    arguments: [
                        id.rawValue, pages.textPages, page?.truncated ?? false, page?.text ?? "",
                    ])
            }
            if pages.textPages == pages.count, !pages.textDone {
                pages.textDone =
                    try Bool.fetchOne(
                        db,
                        sql: "SELECT NOT EXISTS (\(Self.unread))", arguments: [id.rawValue])
                    ?? true
            }
            try db.execute(
                sql: """
                    UPDATE item_pages SET text_pages = ?, text_length = ?, text_done = ?
                    WHERE item_id = ?
                    """,
                arguments: [pages.textPages, pages.textLength, pages.textDone, id.rawValue])
            return !pages.textDone
        }
    }

    /// The words of a page that could not be read before (`unreadPages`), if they still fit.
    public func recordPageText(
        _ id: ItemID, _ page: Int, _ words: PageWords, of path: String?, turn: Int? = nil
    ) async throws {
        let length = words.text.unicodeScalars.count
        try await systemWrite { db in
            guard try Self.names(db, id, path, turn) else { return }
            let row: StatementArguments = [id.rawValue, page]
            guard length > 0 else {
                return try db.execute(
                    sql: "DELETE FROM page_text WHERE item_id = ? AND page = ? AND text = ''",
                    arguments: row)
            }
            try db.execute(
                sql: """
                    UPDATE page_text SET text = ?3, truncated = ?4
                    WHERE item_id = ?1 AND page = ?2 AND text = '' AND ?5 >=
                        (SELECT text_length FROM item_pages WHERE item_id = ?1)
                    """, arguments: row + [words.text, words.truncated, Self.pdfTextMax - length])
            guard db.changesCount > 0 else { return }
            try db.execute(
                sql: "UPDATE item_pages SET text_length = text_length + ? WHERE item_id = ?",
                arguments: [length, id.rawValue])
        }
    }

    /// Gives up on the words that are left (a page that cannot be read in time), unless other content
    /// lies there since `turn`.
    public func endPageTexts(_ id: ItemID, turn: Int? = nil) async throws {
        try await systemWrite { db in
            try db.execute(
                sql: """
                    UPDATE item_pages SET text_done = 1 WHERE item_id = ?1 AND
                        (?2 IS NULL OR (SELECT \(Self.turn) FROM items WHERE id = ?1) = ?2)
                    """,
                arguments: [id.rawValue, turn])
        }
    }

    /// Takes up again the words that were given up on, after the last page whose words are kept.
    public func resumePageTexts(_ id: ItemID) async throws {
        try await systemWrite { db in
            try db.execute(
                sql: "UPDATE item_pages SET text_done = 0 WHERE item_id = ? AND state = 'ready'",
                arguments: [id.rawValue])
        }
    }

    /// The PDF at `path` brought down the helper that was to count its pages, or kept it for too
    /// long. It is set aside, unless other content lies there since `turn`.
    public func setPDFAside(_ id: ItemID, of path: String, turn: Int? = nil) async throws {
        try await systemWrite { db in
            guard try Self.names(db, id, path, turn) else { return }
            try db.execute(
                sql: "DELETE FROM page_text WHERE item_id = ?", arguments: [id.rawValue])
            try db.execute(
                sql: """
                    INSERT INTO item_pages (item_id, state, deaths, died_on)
                    VALUES (?1, 'aside', 1, ?2)
                    ON CONFLICT (item_id) DO UPDATE SET state = 'aside', pages = 0, sizes = '[]',
                        text_pages = 0, text_length = 0, text_done = 0, deaths = deaths + 1,
                        died_on = ?2
                    """, arguments: [id.rawValue, PDFPages.here])
        }
    }

    /// A person asked for a PDF that was set aside: it is to be read once more. False when it may
    /// not be.
    public func tryPDFAgain(_ id: ItemID) async throws -> Bool {
        try await systemWrite { db in
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT * FROM item_pages WHERE item_id = ?", arguments: [id.rawValue]),
                Self.pages(row)?.mayTryAgain == true
            else { return false }
            try db.execute(
                sql: "UPDATE item_pages SET state = 'again' WHERE item_id = ?",
                arguments: [id.rawValue])
            return true
        }
    }

    /// Builds that opened PDFs in Squurl itself set one aside when Squurl ended while it was open.
    /// It ends only its helper now, so what they wrote says nothing any more: those PDFs are unknown
    /// again, and read as any other that is.
    static func forgetDeathsOfSquurl(_ db: Database) throws {
        let theirs = "deaths > 0 AND ifnull(died_on, '') NOT LIKE 'helper%'"
        try db.execute(
            sql: "DELETE FROM item_pages WHERE state IN ('aside', 'again') AND \(theirs)")
        try db.execute(sql: "UPDATE item_pages SET deaths = 0, died_on = NULL WHERE \(theirs)")
    }

    /// Those builds also kept a file for each PDF that was open.
    static func removeOpeningNotes(_ package: LibraryPackage) {
        try? FileManager.default.removeItem(
            at: package.derivedURL.appending(path: ".opening", directoryHint: .isDirectory))
    }

    private static func names(_ db: Database, _ id: ItemID, _ path: String?, _ turn: Int?) throws
        -> Bool
    {
        try Bool.fetchOne(
            db,
            sql: """
                SELECT EXISTS (SELECT 1 FROM items WHERE id = ?1 AND original_path = ?2
                               AND (?3 IS NULL OR \(Self.turn) = ?3))
                """, arguments: [id.rawValue, path, turn]) ?? false
    }

    // MARK: Searching

    /// The rows of `items` that hold every phrase: each in the item's own texts, on some page of its
    /// PDF, in one of its details or in its description. The first half alone answers for a library
    /// without the last three; the second starts from those that any phrase is in.
    static func searchClause(_ phrases: [PhraseQuery], inDescriptions: Bool = true) -> (
        sql: String, arguments: StatementArguments
    ) {
        let own = "SELECT rowid FROM item_search WHERE item_search MATCH ?"
        let paged =
            "SELECT rowid / \(Schema.pagesApart) FROM page_search WHERE page_search MATCH ?"
        let told = inDescriptions ? " UNION ALL \(toldOf)" : ""
        let anyText = any(phrases.map(\.text))
        var arguments: StatementArguments = [every(phrases.map(\.text)), anyText, anyText]
        if inDescriptions { arguments += [any(phrases.map(\.told))] }
        var each = ""
        if phrases.count > 1 {
            for phrase in phrases {
                each +=
                    " AND (i.rid IN (\(own)) OR i.rid IN (\(paged) UNION ALL \(detailed)\(told)))"
                arguments += [phrase.text, phrase.text, phrase.text]
                if inDescriptions { arguments += [phrase.told] }
            }
        }
        return (
            """
            rid IN (\(own) UNION SELECT i.rid FROM items i \
            WHERE i.rid IN (\(paged) UNION ALL \(detailed)\(told))\(each))
            """,
            arguments
        )
    }

    /// The page of each PDF a search opens: the first with every phrase, else the first with any.
    /// The texts of those pages go through the scratch table of `textMatches`, which marks the words
    /// in all of them at once: asked of the index page by page, each would read all that is written
    /// there of a common word.
    static func matchedPages(_ db: Database, _ phrases: [String], ids: [String]) throws
        -> [String: PageMatch]
    {
        var left: [Int64: String] = [:]
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT i.rid, i.id FROM items i JOIN item_pages p ON p.item_id = i.id
                WHERE p.text_length > 0 AND i.id IN (SELECT value FROM json_each(?))
                """, arguments: [try jsonList(ids)])
        {
            left[row["rid"]] = row["id"]
        }
        guard !left.isEmpty else { return [:] }
        var first: [Int64: String] = [:]
        let any = phrases.joined(separator: " OR ")
        for query in phrases.count > 1 ? [every(phrases), any] : [any] {
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT rowid / \(Schema.pagesApart) AS item, MIN(rowid) AS rid
                    FROM page_search WHERE page_search MATCH ? GROUP BY item
                    """, arguments: [query])
            {
                if let id = left.removeValue(forKey: row["item"]) { first[row["rid"]] = id }
            }
            if left.isEmpty { break }
        }
        try db.execute(sql: "DELETE FROM temp.item_match")
        try db.execute(
            sql: """
                INSERT INTO temp.item_match (rowid, text)
                SELECT rid, text FROM page_text WHERE rid IN (SELECT value FROM json_each(?))
                """, arguments: [String(describing: Array(first.keys))])
        var found: [String: PageMatch] = [:]
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT p.rid, p.text, highlight(item_match, 0, char(1), char(2)) AS marked
                FROM temp.item_match JOIN page_text p ON p.rid = item_match.rowid
                WHERE item_match MATCH ?
                """, arguments: [any])
        {
            let rid: Int64 = row["rid"]
            guard let id = first[rid],
                let snippet = snippet(marked: row["marked"], text: row["text"])
            else { continue }
            found[id] = PageMatch(page: Int(rid % Int64(Schema.pagesApart)), snippet: snippet)
        }
        return found
    }

    // MARK: Sizes, kept as [[page, width, height], ...]

    static func list(_ runs: [PageSizeRun]) -> String {
        let rows = runs.map { "[\($0.page),\($0.width),\($0.height)]" }
        return "[" + rows.joined(separator: ",") + "]"
    }

    private static func runs(_ list: String?) -> [PageSizeRun] {
        let rows = list.flatMap { try? JSONDecoder().decode([[Double]].self, from: Data($0.utf8)) }
        return (rows ?? []).compactMap { row in
            guard row.count == 3 else { return nil }
            return PageSizeRun(page: Int(row[0]), width: row[1], height: row[2])
        }
    }
}

/// The page a search opens a PDF at.
public struct PageMatch: Sendable, Hashable {
    public var page: Int
    public var snippet: String
}
