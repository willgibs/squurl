import CryptoKit
import Foundation
import GRDB
import SquurlModels

// Descriptions (packages/api/README.md, "Descriptions"): what an item's picture shows, in a sentence
// or two, by an agent and, over that, by the person. The mock does the same
// (packages/core-mock/src/descriptions.ts).

/// What an item's picture shows, as it stands.
public struct DescriptionRecord: Hashable, Sendable {
    public var words: String
    public var origin: String
    public var madeBy: API.ClientStamp
    public var writtenAt: Date
    public var language: String?
    /// It was written for a picture the item no longer has.
    public var isOfEarlierPicture: Bool
}

/// What a collection file says of a picture.
public struct SentDescription: Hashable, Sendable {
    public var words: String
    /// By the sender, and not by an agent of theirs.
    public var isByPerson: Bool
    /// What the agent is called.
    public var app: String?
    public var language: String?

    public init(words: String, isByPerson: Bool, app: String?, language: String?) {
        self.words = words
        self.isByPerson = isByPerson
        self.app = app
        self.language = language
    }

    /// One of a picture the item no longer has would tell of what is not in the file.
    init?(_ record: DescriptionRecord) {
        guard !record.isOfEarlierPicture else { return nil }
        let isByPerson = ["user", "sender"].contains(record.origin)
        self.init(
            words: record.words, isByPerson: isByPerson,
            app: isByPerson ? nil : record.madeBy.clientName, language: record.language)
    }
}

/// What a description keeps of the text it is written with.
public enum DescriptionWords {
    /// One line: white space of any kind is one space, and what nobody can see is gone.
    public static func kept(of text: String) -> String {
        single(InvisibleText.removeInvisible(single(text)))
    }

    private static func single(_ text: String) -> String {
        let parts = text.unicodeScalars.split { $0.properties.isWhitespace }
        return parts.map { String(String.UnicodeScalarView($0)) }.joined(separator: " ")
    }

    /// Whether a text names a language as the contract's `LanguageTag` does.
    public static func isLanguage(_ text: String) -> Bool {
        text.wholeMatch(of: #/[a-zA-Z]{2,3}(-[a-zA-Z]{4})?(-([a-zA-Z]{2}|[0-9]{3}))?/#) != nil
    }

    /// Whether a text holds a web or mail address, which no agent may leave in a description.
    public static func holdsAddress(_ text: String) -> Bool {
        text.contains("://")
            || text.contains(
                #/(?i)(?:^|[^\p{L}\p{N}])www\./#.matchingSemantics(.unicodeScalar))
            // Without either, by what follows its name: example.com/a, example.com?a, example.com:80.
            || text.contains(
                #/[\p{L}\p{N}]\.\p{L}{2,}(?:[/?#]\S|:[0-9])/#
                    .matchingSemantics(.unicodeScalar))
            || text.contains(#/[^\s@]@[^\s@]+\.[^\s@]/#.matchingSemantics(.unicodeScalar))
    }
}

extension LibraryStore {
    /// The two rows an item can have: 'own' lies over 'written'.
    private enum Layer: String {
        case own, written

        func key(_ item: ItemID) -> SQLRow {
            ["item_id": .text(item.rawValue), "layer": .text(rawValue)]
        }
    }

    /// What tells an item's picture from another, for a row of `items`: what its file held when it
    /// was last read. Of the picture a link carries nothing says that after an undo brought it back,
    /// so it is its file, which another picture never has, and how often that was written over.
    static let pictureMark = """
        CASE WHEN items.kind IN ('url', 'post') AND items.content_key IS NOT NULL
             THEN items.original_path || coalesce(
                 (SELECT '#' || turn FROM original_reads WHERE item_id = items.id AND turn > 0), '')
             ELSE coalesce((SELECT sha256 FROM original_reads WHERE item_id = items.id),
                           items.sha256, items.original_path) END
        """

    /// The items that have a description, whoever wrote it, for a row of `items`.
    static let described = """
        (SELECT words FROM item_descriptions WHERE item_id = items.id ORDER BY layer LIMIT 1) \
        IS NOT NULL
        """

    /// The words that stand, each under its item's `rid`: what `description_search` has an entry for.
    static let standingDescriptions = """
        SELECT i.rid, d.words FROM items i JOIN item_descriptions d ON d.item_id = i.id \
        WHERE d.words IS NOT NULL \
            AND d.layer = (SELECT MIN(layer) FROM item_descriptions WHERE item_id = i.id)
        """

    /// Whether previews are still to be made of an item's picture: the first, which gives it its
    /// placeholder, or the large ones, which a later step makes.
    private static let isBeingMade = """
        (items.placeholder IS NULL OR EXISTS (
            SELECT 1 FROM jobs WHERE item_id = items.id AND kind = 'ingest.large'
                AND state IN ('queued', 'running')))
        """

    /// Whether other content took the place of an item's picture and not every preview was made of it
    /// yet: whoever asks for the picture meanwhile is shown the one before.
    static let showsEarlierPicture = """
        (EXISTS (SELECT 1 FROM original_reads WHERE item_id = items.id AND turn > 0)
            AND \(isBeingMade))
        """

    /// The items an agent may still describe: in the library, with a picture that can be looked at,
    /// without a word of the person's, and with no description of the picture as it is.
    static let wantsDescription = """
        trashed_at IS NULL AND hidden_at IS NULL AND \(analysable) AND NOT \(showsEarlierPicture)
        AND NOT EXISTS (
            SELECT 1 FROM item_descriptions d
            WHERE d.item_id = items.id AND (d.layer = 'own' OR d.picture IS (\(pictureMark))))
        """

    // MARK: Which picture

    /// An item's picture, to be told from another it had or will have.
    public struct PictureVersion: Hashable, Sendable {
        fileprivate var mark: String
        /// Whether it took the place of another and previews of it are still to come
        /// (`showsEarlierPicture`).
        fileprivate var showsEarlier: Bool

        /// The short mark that goes out with a preview of it. `hasLarge`: there is a large preview.
        /// That is made last, so while others are still to come it is of the picture before. A picture
        /// that took no other's place has only its own, however far its previews are.
        public func text(hasLarge: Bool) -> String {
            Self.text(showsEarlier && hasLarge ? "before " + mark : mark)
        }

        /// The same for the original itself.
        public var ofOriginal: String { Self.text(mark) }

        fileprivate static func text(_ mark: String) -> String {
            SHA256.hash(data: Data(mark.utf8)).prefix(6).map { byte in
                (byte < 16 ? "0" : "") + String(byte, radix: 16)
            }.joined()
        }
    }

    /// Which picture each of these items has; none for one without. To be asked for before a preview is
    /// looked for: when another takes its place in between, the mark is then of the one before.
    public func pictureVersions(of ids: [ItemID]) async throws -> [ItemID: PictureVersion] {
        let list = try Self.jsonList(ids.map(\.rawValue))
        return try await pool.read { db in
            let rows = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, \(Self.pictureMark) AS mark,
                           \(Self.showsEarlierPicture) AS shows_earlier
                    FROM items WHERE id IN (SELECT value FROM json_each(?))
                    """, arguments: [list])
            var found: [ItemID: PictureVersion] = [:]
            for row in rows {
                guard let mark: String = row["mark"] else { continue }
                found[ItemID(unchecked: row["id"])] = PictureVersion(
                    mark: mark, showsEarlier: row["shows_earlier"])
            }
            return found
        }
    }

    // MARK: Writing

    /// Says what the pictures of these items show, or takes the description away where the words are
    /// nil or nothing is left of them. `asPerson`: the person's own words, which lie over an agent's;
    /// else an agent's, and what the person or, without `replace`, another agent wrote is kept. `seen`:
    /// the mark of the picture that was looked at (`PictureVersion`), where it is known. One outcome for
    /// each, in order.
    public func writeDescriptions(
        _ given: [(item: ItemID, words: String?)], seen: [ItemID: String] = [:], language: String?,
        replace: Bool, asPerson: Bool, context: MutationContext? = nil
    ) async throws -> (outcomes: [API.DescriptionOutcome], activity: ActivityID?) {
        let context = context ?? MutationContext(client: appClientID)
        let given = given.map { (item: $0.item, words: DescriptionWords.kept(of: $0.words ?? "")) }
        let (outcomes, activity) = try await recordedWrite("descriptions.write", context) { tx in
            let writer = try Self.writer(tx.db, context)
            let outcomes = try given.map { item, words in
                let (status, reason) = try Self.describe(
                    &tx, item, words, seen: seen[item], language: language, replace: replace,
                    asPerson: asPerson, by: context.client, writer)
                return API.DescriptionOutcome(id: item, status: status, reason: reason)
            }
            tx.summary = ActivitySentence.described(
                outcomes.count { $0.status == .written },
                removed: outcomes.count { $0.status == .removed })
            return outcomes
        }
        return (outcomes, activity)
    }

    /// Takes away what agents wrote, wherever its item is, and leaves what people did: at most `most`,
    /// since every other write waits meanwhile, and answers how many are left.
    public func removeDescriptions(
        most: Int = API.Limits.descriptionsRemoveMax, context: MutationContext? = nil
    ) async throws -> (removed: Int, left: Int, activity: ActivityID?) {
        // An agent changes nothing it does not see.
        let those =
            context?.seer == .agent
            ? "\(Self.byAgents) AND item_id NOT IN (\(OutOfSight.items))" : Self.byAgents
        let (removed, activity) = try await recordedWrite("descriptions.removeAll", context) { tx in
            let items = try String.fetchAll(
                tx.db,
                sql: "SELECT item_id FROM item_descriptions WHERE \(those) LIMIT ?",
                arguments: [most])
            for item in items {
                try tx.delete("item_descriptions", key: Layer.written.key(ItemID(unchecked: item)))
            }
            tx.summary = ActivitySentence.removedDescriptions(items.count)
            return items.count
        }
        guard removed == most else { return (removed, 0, activity) }
        let left = try await pool.read { db in
            try Int.fetchOne(
                db, sql: "SELECT COUNT(*) FROM item_descriptions WHERE \(those)") ?? 0
        }
        return (removed, left, activity)
    }

    private static let byAgents = "layer = 'written' AND origin <> 'sender'"

    /// Gives a new item what its collection file says of its picture. It lies where an agent's words do,
    /// whoever wrote it: none of it is this person's.
    static func describe(
        _ tx: inout WriteTx, _ item: ItemID, as said: SentDescription, _ context: MutationContext
    ) throws {
        guard
            let row = try Row.fetchOne(
                tx.db.cachedStatement(
                    sql: """
                        SELECT kind, mime, original_path, ingest_state, \(pictureMark) AS picture
                        FROM items WHERE id = ?
                        """), arguments: [item.rawValue]), isAnalysable(row)
        else { return }
        let writer = try writer(tx.db, context)
        var set = Layer.written.key(item)
        set["words"] = .text(said.words)
        set["language"] = .of(said.language)
        set["picture"] = .of(row["picture"] as String?)
        set["origin"] = .text(said.isByPerson ? "sender" : "agent")
        set["made_by"] = .text(context.client.rawValue)
        set["made_by_name"] = .of(said.isByPerson ? writer.name : said.app)
        set["made_by_kind"] = said.isByPerson ? .of(writer.kind) : .text("agent")
        set["created_at"] = .int(tx.now)
        set["updated_at"] = .int(tx.now)
        try tx.insert("item_descriptions", set)
    }

    private static func describe(
        _ tx: inout WriteTx, _ item: ItemID, _ words: String, seen: String?, language: String?,
        replace: Bool, asPerson: Bool, by client: ClientID, _ writer: (kind: String?, name: String?)
    ) throws -> (API.DescriptionStatus, API.DescriptionReason?) {
        guard
            let row = try Row.fetchOne(
                tx.db.cachedStatement(
                    sql: """
                        SELECT kind, mime, original_path, ingest_state,
                               trashed_at IS NOT NULL OR hidden_at IS NOT NULL AS is_away,
                               \(pictureMark) AS picture, \(showsEarlierPicture) AS shows_earlier
                        FROM items WHERE id = ?
                        """), arguments: [item.rawValue])
        else { return (.missing, nil) }
        let mark: String? = row["picture"]
        // What an agent says of a picture nobody can be shown yet is of the one before it.
        let isOfEarlier =
            !asPerson && row["shows_earlier"]
            || seen.map { $0 != mark.map(PictureVersion.text) } ?? false
        let picture: SQLValue = isOfEarlier ? .text("") : .of(mark)
        let own = try tx.fetchRow("item_descriptions", key: Layer.own.key(item))
        let written = try tx.fetchRow("item_descriptions", key: Layer.written.key(item))
        if !asPerson {
            if row["is_away"] { return (.refused, .outOfReach) }
            if own != nil { return (.kept, .byPerson) }
            if let written, written["picture"] == .of(mark) {
                // Whoever sent it is a person too, and an agent that added the file did not write it.
                if written["origin"] == .text("sender") { return (.kept, .byPerson) }
                if !replace, written["made_by"] != .text(client.rawValue) {
                    return (.kept, .byAnother)
                }
            }
        }
        let layer: Layer = asPerson ? .own : .written
        let before = asPerson ? own : written
        let standing = (own ?? written).flatMap { $0["words"] == .null ? nil : $0 }
        if isOfEarlier, let standing, standing["picture"] == .of(mark) {
            return (.kept, .earlierPicture)
        }
        if words.isEmpty {
            guard standing != nil else { return (.unchanged, nil) }
            guard asPerson else {
                try tx.delete("item_descriptions", key: layer.key(item))
                return (.removed, nil)
            }
        } else {
            if !isAnalysable(row), !asPerson || standing == nil { return (.refused, .noPicture) }
            if words.unicodeScalars.count > API.Limits.descriptionMax {
                return (.refused, .tooLong)
            }
            if !asPerson, DescriptionWords.holdsAddress(words) { return (.refused, .address) }
            if let standing, standing["words"] == .text(words),
                asPerson
                    || (standing["language"] == .of(language) && standing["picture"] == picture)
            {
                return (.unchanged, nil)
            }
        }
        var set: SQLRow = [
            "words": words.isEmpty ? .null : .text(words),
            "language": words.isEmpty ? .null : .of(language), "picture": picture,
            "origin": .text(asPerson ? "user" : "agent"), "made_by": .text(client.rawValue),
            "made_by_name": .of(writer.name), "made_by_kind": .of(writer.kind),
            "updated_at": .int(tx.now),
        ]
        if before != nil {
            try tx.update("item_descriptions", key: layer.key(item), set: set)
        } else {
            set.merge(layer.key(item)) { _, new in new }
            set["created_at"] = .int(tx.now)
            try tx.insert("item_descriptions", set)
        }
        guard !words.isEmpty else { return (.removed, nil) }
        return (.written, isOfEarlier ? .earlierPicture : nil)
    }

    // MARK: Reading

    /// The descriptions that stand of the items a list of ids names, by the item's id.
    static func descriptions(_ db: Database, of ids: [String]) throws
        -> [String: DescriptionRecord]
    {
        var found: [String: DescriptionRecord] = [:]
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT d.*, d.picture IS NOT (\(pictureMark)) AS is_earlier
                FROM item_descriptions d CROSS JOIN items ON items.id = d.item_id
                WHERE d.item_id IN (SELECT value FROM json_each(?)) AND d.words IS NOT NULL
                    AND d.layer = (SELECT MIN(layer) FROM item_descriptions
                                   WHERE item_id = d.item_id)
                """, arguments: [try jsonList(ids)])
        {
            found[row["item_id"]] = DescriptionRecord(
                words: row["words"], origin: row["origin"],
                madeBy: stamp(row, "made_by") ?? API.ClientStamp(clientId: ClientID(unchecked: "")),
                writtenAt: Date(millis: row["updated_at"]), language: row["language"],
                isOfEarlierPicture: row["is_earlier"])
        }
        return found
    }

    // MARK: Searching

    /// The rows of `items` whose description `?` matches.
    static let toldOf = "SELECT rowid FROM description_search WHERE description_search MATCH ?"

    /// Where a search's words stand in the descriptions of these items. The words go through the
    /// scratch table of `textMatches`, which marks what matched in them.
    static func matchedDescriptions(_ db: Database, _ phrases: [PhraseQuery], ids: [String]) throws
        -> [String: API.DescriptionMatch]
    {
        let told = Array(try descriptions(db, of: ids))
        guard !told.isEmpty else { return [:] }
        try db.execute(sql: "DELETE FROM temp.item_match")
        let insert = try db.makeStatement(
            sql: "INSERT INTO temp.item_match (rowid, text) VALUES (?, ?)")
        for (position, one) in told.enumerated() {
            try insert.execute(arguments: [position, unmarked(one.value.words)])
        }
        var found: [String: API.DescriptionMatch] = [:]
        for hit in try Row.fetchAll(
            db,
            sql: """
                SELECT rowid, highlight(item_match, 0, char(1), char(2)) AS marked
                FROM temp.item_match WHERE item_match MATCH ?
                """, arguments: [any(phrases.map(\.told))])
        {
            let (item, record) = told[hit["rowid"]]
            guard let snippet = snippet(marked: hit["marked"], text: record.words) else { continue }
            found[item] = API.DescriptionMatch(
                snippet: snippet, origin: API.DescriptionOrigin(rawValue: record.origin) ?? .agent)
        }
        return found
    }
}
