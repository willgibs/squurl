import Foundation
import GRDB
import SquurlModels

/// Where reading an item's picture stands.
public enum AnalysisStatus: String, Sendable, Hashable {
    case pending, done, failed
}

/// The analysis an item record carries: absent for an item that is never analysed.
public struct AnalysisSummary: Sendable, Hashable {
    public var state: AnalysisStatus
    /// Code points of the stored text, with `done`.
    public var textLength: Int?
    /// Ingest's palette, strongest first, with `done`.
    public var palette: [PaletteColor]
    /// What the picture shows, with `done`; nil until the labels were read.
    public var labels: [String]?

    public init(
        state: AnalysisStatus, textLength: Int? = nil, palette: [PaletteColor] = [],
        labels: [String]? = nil
    ) {
        self.state = state
        self.textLength = textLength
        self.palette = palette
        self.labels = labels
    }
}

/// What one pass over a picture found, each part with the method that produced it.
public struct AnalysisResult: Sendable, Hashable {
    public var text: String
    public var textMethod: String
    public var textTruncated: Bool
    public var languages: [String]
    /// Suggested tags as JSON, when the classifier ran.
    public var tags: String?
    public var tagsMethod: String?
    /// The picture's vector in its self-describing stored form, when it was made.
    public var vector: Data?
    public var vectorMethod: String?
    public var vectorDimensions: Int
    /// What the picture shows (stored even when empty, so the picture is not read for it again).
    /// Nil when the labels part failed or ran out of time: no row is written, so it is tried
    /// again.
    public var labels: [String]?
    /// Why a part is not there that only ran out of time (`LibraryStore.outOfTime`): what there is is
    /// kept, and the picture is read again.
    public var late: String?

    public init(
        text: String, textMethod: String, textTruncated: Bool = false, languages: [String] = [],
        tags: String? = nil, tagsMethod: String? = nil, vector: Data? = nil,
        vectorMethod: String? = nil, vectorDimensions: Int = 0, labels: [String]? = [],
        late: String? = nil
    ) {
        self.text = text
        self.textMethod = textMethod
        self.textTruncated = textTruncated
        self.languages = languages
        self.tags = tags
        self.tagsMethod = tagsMethod
        self.vector = vector
        self.vectorMethod = vectorMethod
        self.vectorDimensions = vectorDimensions
        self.labels = labels
        self.late = late
    }
}

/// One id's answer for `items.imageText`.
public enum StoredImageText: Sendable, Hashable {
    case text(String, truncated: Bool, languages: [String])
    case pending
    /// No text found, failed, or never analysed.
    case none
}

/// One item the queue may analyse now.
public struct AnalysisCandidate: Sendable, Hashable {
    public var id: ItemID
    public var kind: ItemKind
    /// What its row names its picture's file by, and how often other content had taken its place; a
    /// result is stored only while both are still so.
    public var originalPath: String?
    public var turn: Int
    /// Ingest gave up on content that took another's place: its previews are of the earlier one.
    public var previewsAreEarlier: Bool
    /// Its picture is that of its first page, and its words are those its pages hold.
    public var isPDF: Bool
}

/// The pictures the analysis queue has left to read, by their rows (`items.rid`), the newest last.
/// Asking for them looks at every picture, so it is asked once and then kept by who asked.
public struct AnalysisBacklog: Sendable, Hashable {
    /// What a picture waits for, in the order the queue goes about it.
    public enum Need: String, Sendable, CaseIterable {
        /// Never read, and ingest has finished with it.
        case reading
        /// Its reading, or a part of it, failed because a limit passed (the stored error is the text
        /// `AnalysisFailure.description` writes for `.timedOut`). Or it is a PDF under a picture's name,
        /// of whose first page an earlier version read the text.
        case readingAgain
        /// Read before labels were kept, or its labels part failed: `done`, and no labels row.
        case labels
    }

    private var rows: [Need: [Int64]] = [:]
    /// Those among `.reading` whose picture took another's place: until they are read a search finds
    /// them by the words of the earlier one, so they go before the rest.
    private var urgent: Set<Int64> = []

    /// The next picture: one that took another's place, else the newest of the first need that has
    /// any.
    public var next: (row: Int64, need: Need)? {
        if let row = urgent.max() { return (row, .reading) }
        for need in Need.allCases {
            if let row = rows[need]?.last { return (row, need) }
        }
        return nil
    }

    public func count(_ need: Need) -> Int { rows[need]?.count ?? 0 }

    public mutating func insert(_ row: Int64, _ need: Need, urgent isUrgent: Bool = false) {
        Self.insert(row, into: &rows[need, default: []])
        if isUrgent, need == .reading { urgent.insert(row) }
    }

    public mutating func remove(_ row: Int64, _ need: Need) {
        if need == .reading { urgent.remove(row) }
        if rows[need]?.last == row {
            rows[need]?.removeLast()
        } else {
            rows[need]?.removeAll { $0 == row }
        }
    }

    /// Nearly always the newest, so its place is looked for from the end.
    private static func insert(_ row: Int64, into rows: inout [Int64]) {
        var place = rows.endIndex
        while place > 0, rows[place - 1] > row { place -= 1 }
        guard place == 0 || rows[place - 1] != row else { return }
        rows.insert(row, at: place)
    }
}

extension LibraryStore {
    /// Items that have a still picture of their own: analysed, so pending until they have a
    /// row in `item_analysis`. A link has one when it carries its page's, a PDF when its first page
    /// can be shown.
    static let analysable = """
        (kind IN ('image', 'gif', 'video', 'url', 'post') OR mime = 'application/pdf') \
        AND original_path IS NOT NULL AND ingest_state <> 'no_preview'
        """

    /// The longest text `items.imageText` returns, in code points (the contract's IMAGE_TEXT_MAX).
    public static let imageTextMax = 20_000

    /// At most `imageTextMax` code points, cut at the end of the last whole line that fits, or
    /// at the limit when the first line is longer. Never splits a scalar.
    public static func cutImageText(_ text: String) -> (text: String, truncated: Bool) {
        let scalars = text.unicodeScalars
        guard scalars.count > imageTextMax else { return (text, false) }
        let limit = scalars.index(scalars.startIndex, offsetBy: imageTextMax)
        if scalars[limit] == "\n" { return (String(scalars[..<limit]), true) }
        let head = scalars[..<limit]
        if let newline = head.lastIndex(of: "\n"), newline > head.startIndex {
            return (String(head[..<newline]), true)
        }
        return (String(head), true)
    }

    /// In the place of a method in the reading of a PDF: no text was read from its picture.
    public static let wordsOnPages = "pages"

    /// What the stored error begins with when time was all there was too little of.
    public static let outOfTime = "timedOut:"

    /// With an `item_analysis` row as `a`: it only ran out of time, and is read again.
    static let isLate = "IFNULL(substr(a.error, 1, 9) = '\(outOfTime)', 0)"

    /// What an item waits for (`AnalysisBacklog.Need`), nil for nothing, with its `item_analysis`
    /// row as `a`.
    private static let analysisNeed = """
        CASE WHEN a.item_id IS NULL
                 THEN iif(\(ingestState) IN ('ready', 'failed'), 'reading', NULL)
             WHEN a.state = 'failed' OR \(isLate)
                 THEN iif(\(isLate) AND \(ingestState) IN ('ready', 'failed'), 'readingAgain', NULL)
             WHEN mime = 'application/pdf' AND a.text_method <> '\(wordsOnPages)' THEN 'readingAgain'
             WHEN NOT EXISTS (SELECT 1 FROM item_text t
                              WHERE t.item_id = items.id AND t.source = '\(labelsSource)')
             THEN 'labels' END
        """

    /// Every picture that waits, in one look over the library. The queue asks when it starts, so
    /// nothing read since is in it.
    public func analysisBacklog() async throws -> AnalysisBacklog {
        try await pool.read { db in
            var backlog = AnalysisBacklog()
            let rows = try Row.fetchCursor(
                db,
                sql: """
                    SELECT rid, need FROM
                        (SELECT rid, \(Self.analysisNeed) AS need FROM items
                         LEFT JOIN item_analysis a ON a.item_id = items.id
                         WHERE \(Self.analysable))
                    WHERE need IS NOT NULL ORDER BY rid
                    """)
            while let row = try rows.next() {
                if let need = AnalysisBacklog.Need(rawValue: row["need"]) {
                    backlog.insert(row["rid"], need)
                }
            }
            return backlog
        }
    }

    /// The rows of those among `ids` whose picture was never read and ingest has finished with, and
    /// whether it took another's place.
    public func unreadRows(among ids: [ItemID]) async throws -> [(row: Int64, replaced: Bool)] {
        try await pool.read { db in
            let statement = try db.cachedStatement(
                sql: """
                    SELECT rid, \(Self.turn) > 0 AS replaced FROM items
                    WHERE id = ? AND \(Self.analysable) AND \(Self.readable)
                      AND \(Self.ingestState) IN ('ready', 'failed')
                      AND NOT EXISTS (SELECT 1 FROM item_analysis a WHERE a.item_id = items.id)
                    """)
            return try ids.compactMap {
                try Row.fetchOne(statement, arguments: [$0.rawValue])
                    .map { ($0["rid"], $0["replaced"]) }
            }
        }
    }

    /// The most pixels of a picture that is read whole (`ImageInput.maxDeclaredPixels`). A larger one is
    /// read from its largest preview.
    public static let readWholeMax = 40_000_000

    /// Not while ingest is at work on a picture that may be read from its large previews, which are
    /// made last: one too large to be read whole has only the smallest until then, and those of one
    /// that took another's place are still of the earlier one.
    private static let readable = """
        ((\(turn) = 0 AND width * height <= \(readWholeMax))
         OR NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = items.id
                        AND j.kind LIKE 'ingest.%' AND j.state IN ('queued', 'running')))
        """

    /// The item in `row` if it still waits for `need`; nil when it has gone, or was read, since
    /// the row was noted, or ingest will name it again.
    public func analysisCandidate(_ row: Int64, _ need: AnalysisBacklog.Need) async throws
        -> AnalysisCandidate?
    {
        try await pool.read { db in
            try Row.fetchOne(
                db,
                sql: """
                    SELECT id, kind, mime, original_path, ingest_state, \(Self.turn) AS turn
                    FROM items LEFT JOIN item_analysis a ON a.item_id = items.id
                    WHERE rid = ? AND \(Self.analysable) AND \(Self.readable)
                      AND \(Self.analysisNeed) = ?
                    """, arguments: [row, need.rawValue]
            ).map { (row: Row) -> AnalysisCandidate in
                let turn: Int = row["turn"]
                let state: String? = row["ingest_state"]
                return AnalysisCandidate(
                    id: ItemID(unchecked: row["id"]),
                    kind: ItemKind(rawValue: row["kind"]) ?? .image,
                    originalPath: row["original_path"], turn: turn,
                    previewsAreEarlier: turn > 0 && state == IngestState.failed.rawValue,
                    isPDF: row["mime"] as String? == "application/pdf")
            }
        }
    }

    /// The `item_text` source that holds what a picture shows: its labels joined by line feeds,
    /// an empty text when none passed. (`ocr` holds the text read in it; every `item_text` row
    /// of an item is in `item_search.body`.)
    static let labelsSource = "ai"

    /// Stores the labels of a picture read before labels were kept, leaving its reading and its
    /// `rev` as they are. A system write. False when the item has gone, its reading is not
    /// `done`, or it has labels already.
    @discardableResult
    public func recordLabels(
        _ id: ItemID, _ labels: [String], of path: String? = nil, turn: Int? = nil
    ) async throws -> Bool {
        try await systemWrite { db -> Bool in
            guard
                try Bool.fetchOne(
                    db,
                    sql: """
                        SELECT EXISTS (SELECT 1 FROM item_analysis WHERE item_id = ? AND state = 'done')
                          AND NOT EXISTS (SELECT 1 FROM item_text WHERE item_id = ? AND source = ?)
                        """, arguments: [id.rawValue, id.rawValue, Self.labelsSource]) ?? false,
                try Self.analysisTargetExists(db, id, path, turn)
            else { return false }
            try Self.insertLabels(db, id, labels, at: Date().millis)
            return true
        }
    }

    private static func insertLabels(
        _ db: Database, _ id: ItemID, _ labels: [String], at now: Int64
    )
        throws
    {
        try db.execute(
            sql: """
                INSERT OR REPLACE INTO item_text (item_id, source, text, lang, updated_at, rev)
                VALUES (?, ?, ?, 'en', ?, 0)
                """,
            arguments: [id.rawValue, labelsSource, labels.joined(separator: "\n"), now])
    }

    /// Items with a picture and no stored result, wherever they are (Trash included).
    public func analysisPendingCount(for seer: Seer = .person) async throws -> Int {
        try await pool.read { db in
            let passes = try seer == .agent && OutOfSight.isAny(db)
            return try Int.fetchOne(
                db,
                sql: """
                    SELECT count(*)
                    FROM (SELECT rid AS unread FROM items WHERE NOT EXISTS (
                              SELECT 1 FROM item_analysis a WHERE a.item_id = items.id)) AS one
                    CROSS JOIN items ON items.rid = one.unread
                    WHERE \(Self.analysable)
                        \(passes ? "AND items.id NOT IN (\(OutOfSight.items))" : "")
                    """) ?? 0
        }
    }

    /// Stores what one pass found: its text and its labels (indexed for search through
    /// `item_text`), its vector and its suggested tags, each with its method. A system write (see `systemWrite`).
    /// Of a pass that ran out of time (`late`) a part that is missing stays as an earlier one found it.
    /// False when the item has gone meanwhile, names another picture than `path`, or has other
    /// content in its place since `turn`.
    @discardableResult
    public func recordAnalysis(
        _ id: ItemID, _ result: AnalysisResult, of path: String? = nil, turn: Int? = nil
    ) async throws -> Bool {
        try await systemWrite { db -> Bool in
            guard try Self.analysisTargetExists(db, id, path, turn) else { return false }
            let now = Date().millis
            let length = result.text.unicodeScalars.count
            // There is none of what lay there before: its row went with it.
            let earlier =
                result.late == nil
                ? nil
                : try Row.fetchOne(
                    db,
                    sql: """
                        SELECT tags, tags_method, vector_method FROM item_analysis
                        WHERE item_id = ? AND state = 'done'
                        """, arguments: [id.rawValue])
            let vectorMethod = result.vector == nil ? nil : result.vectorMethod
            try db.execute(
                sql: """
                    INSERT OR REPLACE INTO item_analysis
                        (item_id, state, text_method, text_length, text_truncated, languages,
                         tags, tags_method, vector_method, error, analyzed_at, rev)
                    VALUES (?, 'done', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                arguments: [
                    id.rawValue, result.textMethod, length, result.textTruncated,
                    result.languages.joined(separator: " "), result.tags ?? earlier?["tags"],
                    result.tagsMethod ?? earlier?["tags_method"],
                    vectorMethod ?? earlier?["vector_method"], result.late, now,
                ])
            // Those of a picture that lay there before, also where this reading has none.
            try Self.forgetWords(
                db, id.rawValue, labels: earlier == nil || result.labels != nil,
                vector: earlier == nil || vectorMethod != nil)
            if length > 0 {
                try db.execute(
                    sql: """
                        INSERT INTO item_text (item_id, source, text, lang, updated_at, rev)
                        VALUES (?, 'ocr', ?, ?, ?, 0)
                        """,
                    arguments: [id.rawValue, result.text, result.languages.first, now])
            }
            if let labels = result.labels { try Self.insertLabels(db, id, labels, at: now) }
            if let vector = result.vector, let method = result.vectorMethod {
                try db.execute(
                    sql: """
                        INSERT OR IGNORE INTO models (id, name, version, dims, created_at, rev)
                        VALUES (?, 'image-vector', ?, ?, ?, 0)
                        """, arguments: [method, method, result.vectorDimensions, now])
                try db.execute(
                    sql: """
                        INSERT OR REPLACE INTO embeddings (item_id, model_id, vector, created_at, rev)
                        VALUES (?, ?, ?, ?, 0)
                        """, arguments: [id.rawValue, method, vector, now])
            }
            return true
        }
    }

    /// Stores that the picture could not be read. Only a passed limit (`outOfTime`) is read
    /// again; any other failure is not tried again by this method. What an earlier reading found stays
    /// when a later one only had no time.
    @discardableResult
    public func recordAnalysisFailure(
        _ id: ItemID, method: String, reason: String, of path: String? = nil, turn: Int? = nil
    ) async throws -> Bool {
        try await systemWrite { db -> Bool in
            guard try Self.analysisTargetExists(db, id, path, turn) else { return false }
            let isRead = try Bool.fetchOne(
                db, sql: "SELECT state = 'done' FROM item_analysis WHERE item_id = ?",
                arguments: [id.rawValue])
            if reason.hasPrefix(Self.outOfTime), isRead == true { return true }
            try db.execute(
                sql: """
                    INSERT OR REPLACE INTO item_analysis
                        (item_id, state, text_method, error, analyzed_at, rev)
                    VALUES (?, 'failed', ?, ?, ?, 0)
                    """,
                arguments: [id.rawValue, method, String(reason.prefix(500)), Date().millis])
            // The words that are there are of what lay there before.
            if try Self.wasReplaced(db, id) { try Self.forgetWords(db, id.rawValue) }
            return true
        }
    }

    private static func analysisTargetExists(
        _ db: Database, _ id: ItemID, _ path: String?, _ turn: Int?
    ) throws -> Bool {
        try Bool.fetchOne(
            db,
            sql: """
                SELECT EXISTS (SELECT 1 FROM items
                               WHERE id = ?1 AND (?2 IS NULL OR original_path = ?2)
                                 AND (?3 IS NULL OR \(Self.turn) = ?3))
                """, arguments: [id.rawValue, path, turn]) ?? false
    }

    /// The stored vector of an item and its method, for later lanes and tests.
    public func storedVector(of id: ItemID) async throws -> (method: String, bytes: Data)? {
        try await pool.read { db in
            try Row.fetchOne(
                db, sql: "SELECT model_id, vector FROM embeddings WHERE item_id = ?",
                arguments: [id.rawValue]
            ).map { ($0["model_id"], $0["vector"]) }
        }
    }

    /// The methods stored for an item: text, tags, vector (nil where none).
    public func analysisMethods(of id: ItemID) async throws -> [String: String] {
        try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT text_method, tags_method, vector_method, tags FROM item_analysis
                        WHERE item_id = ?
                        """, arguments: [id.rawValue])
            else { return [:] }
            var methods: [String: String] = [:]
            for (key, column) in [
                ("text", "text_method"), ("tags", "tags_method"), ("vector", "vector_method"),
            ] {
                if let value: String = row[column] { methods[key] = value }
            }
            return methods
        }
    }

    /// The answer for each id of `items.imageText`; ids that do not exist are left out.
    public func imageTexts(_ ids: [ItemID]) async throws -> [ItemID: StoredImageText] {
        let raw = ids.map(\.rawValue)
        guard !raw.isEmpty else { return [:] }
        return try await pool.read { db in
            let marks = Array(repeating: "?", count: raw.count).joined(separator: ", ")
            var answers: [ItemID: StoredImageText] = [:]
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT i.id, (\(Self.analysable)) AS analysable, a.state, a.languages,
                           a.text_truncated, \(Self.isLate) AS late,
                           (SELECT text FROM item_text t WHERE t.item_id = i.id AND t.source = 'ocr')
                               AS text
                    FROM items i LEFT JOIN item_analysis a ON a.item_id = i.id
                    WHERE i.id IN (\(marks))
                    """, arguments: StatementArguments(raw))
            {
                let id = ItemID(unchecked: row["id"])
                let state: String? = row["state"]
                let text: String? = row["text"]
                if state == nil || (state == "failed" && row["late"]), row["analysable"] as Bool {
                    answers[id] = .pending
                } else if state == "done", let text, !text.isEmpty {
                    let cut = Self.cutImageText(text)
                    let languages: String = row["languages"]
                    // More text than returned: cut here, or the recognizer stopped early.
                    let stopped: Bool = row["text_truncated"] ?? false
                    answers[id] = .text(
                        cut.text, truncated: cut.truncated || stopped,
                        languages: languages.split(separator: " ").map(String.init))
                } else {
                    answers[id] = StoredImageText.none
                }
            }
            return answers
        }
    }

    /// Fills `analysis` on records read in `items(_:)`; `analysable` names the ids that have a
    /// picture of their own.
    static func attachAnalysis(
        _ db: Database, to byID: inout [String: ItemRecord], ids chunk: [String],
        analysable: Set<String>
    ) throws {
        guard !analysable.isEmpty else { return }
        let marks = Array(repeating: "?", count: chunk.count).joined(separator: ", ")
        let arguments = StatementArguments(chunk)
        for id in analysable { byID[id]?.analysis = AnalysisSummary(state: .pending) }
        for row in try Row.fetchAll(
            db,
            sql:
                """
                SELECT item_id, state, text_length, \(isLate) AS late FROM item_analysis a
                WHERE item_id IN (\(marks))
                """,
            arguments: arguments)
        {
            let id: String = row["item_id"]
            let done = row["state"] == "done"
            byID[id]?.analysis = AnalysisSummary(
                state: done ? .done : row["late"] ? .pending : .failed,
                textLength: done ? row["text_length"] : nil)
        }
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT c.item_id, c.hex, c.l, c.a, c.b, c.weight FROM item_colors c
                JOIN item_analysis a ON a.item_id = c.item_id AND a.state = 'done'
                WHERE c.item_id IN (\(marks)) ORDER BY c.item_id, c.idx
                """, arguments: arguments)
        {
            byID[row["item_id"]]?.analysis?.palette.append(
                PaletteColor(
                    hex: row["hex"], l: row["l"], a: row["a"], b: row["b"], weight: row["weight"]))
        }
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT t.item_id, t.text FROM item_text t
                JOIN item_analysis a ON a.item_id = t.item_id AND a.state = 'done'
                WHERE t.source = '\(labelsSource)' AND t.item_id IN (\(marks))
                """, arguments: arguments)
        {
            let text: String = row["text"]
            byID[row["item_id"]]?.analysis?.labels = text.split(separator: "\n").map(String.init)
        }
    }
}

extension LibraryStore {
    /// `analysable` for one `items` row read whole.
    static func isAnalysable(_ row: Row) -> Bool {
        let kind: String = row["kind"]
        let path: String? = row["original_path"]
        let ingest: String? = row["ingest_state"]
        // A note has none.
        let mime: String? = row["mime"]
        let isPictured = ["image", "gif", "video", "url", "post"].contains(kind)
        return (isPictured || mime == "application/pdf") && path != nil
            && ingest != "no_preview"
    }
}
