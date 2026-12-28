import Foundation
import GRDB
import SquurlModels

// Kept searches (packages/api/README.md, "Kept searches"): words and conditions under a name. The
// mock does the same (packages/core-mock/src/searches.ts).

/// What a search asks for, as the library keeps it.
struct SearchAsks: Hashable, Sendable {
    /// The tags, and the collections, one filter holds.
    static let mostIDs = 20

    var words: String?
    /// The conditions this version knows. A tag and a collection carry the name they had when the
    /// search was kept.
    var conditions: [API.SearchCondition]
    /// The text of the column also holds a condition this version does not know, written by a newer
    /// one. What the search asks for cannot be told then.
    var isNewer = false

    /// Nothing was added before this, so a filter that asks for it finds nothing.
    private static let beforeAnything = Date(timeIntervalSince1970: 0)

    init(words: String?, conditions: [API.SearchCondition]) {
        self.words = words
        self.conditions = conditions
    }

    /// Reads the `conditions` column. A condition that is not one of the contract's, or that says more
    /// than this version reads of it, is not known, and neither is another one of what a search has
    /// one of. None is lost: the column is written again only when somebody sets the conditions anew.
    init(words: String?, stored: String) {
        self.words = words
        conditions = []
        let list = try? JSONDecoder().decode([API.JSONValue].self, from: Data(stored.utf8))
        isNewer = list == nil
        var seen = Set<String>()
        for value in list ?? [] {
            guard let condition = API.SearchCondition(known: value),
                condition.once.map({ seen.insert($0).inserted }) ?? true,
                conditions.count(where: { $0.type == condition.type }) < Self.mostIDs
            else {
                isNewer = true
                continue
            }
            conditions.append(condition)
        }
    }

    /// The `conditions` column.
    func stored() throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(conditions), as: UTF8.self)
    }

    var isEmpty: Bool { words == nil && conditions.isEmpty && !isNewer }
    var like: ItemID? {
        conditions.lazy.compactMap { if case .like(let like) = $0 { like.id } else { nil } }.first
    }

    /// What the search comes to at a moment, as `items.query` takes it. One that asks for something
    /// unknown, or for the like of a picture that is gone, finds nothing, rather than more than was
    /// asked for: the filter has no word for either.
    func filter(at now: Date, in zone: TimeZone, likeIsGone: Bool) -> API.ItemFilter {
        var filter = API.ItemFilter()
        filter.text = words
        var tags: [TagID] = []
        var collections: [CollectionID] = []
        for condition in conditions {
            switch condition {
            case .tag(let tag): tags.append(tag.id)
            case .collection(let collection): collections.append(collection.id)
            case .kinds(let kinds): filter.kinds = kinds.kinds
            case .added(let added):
                (filter.addedAfter, filter.addedBefore) = SearchDays.bounds(
                    added.range, at: now, in: zone)
            case .dates(let dates):
                (filter.addedAfter, filter.addedBefore) = SearchDays.bounds(
                    from: dates.from, to: dates.to, in: zone)
            case .color(let color): filter.color = color.color
            case .untagged: filter.untagged = true
            case .like: break
            }
        }
        if !tags.isEmpty { filter.tagIds = tags }
        if !collections.isEmpty { filter.collectionIds = collections }
        if isNewer || likeIsGone { filter.addedBefore = Self.beforeAnything }
        return filter
    }

    /// Why the search cannot be in an order, or nil: `items.query` would refuse it, or what is like a
    /// picture comes nearest first.
    func refusal(of sort: API.ItemSort) -> String? {
        if like != nil { return "a search for pictures like one has them nearest first" }
        if sort == .nearestColor, !conditions.contains(where: { $0.type == "color" }) {
            return "nearest_color needs a color"
        }
        if sort == .bestMatch, words == nil { return "best_match needs words" }
        return nil
    }
}

/// A search somebody kept.
public struct SearchRecord: Hashable, Sendable, Identifiable {
    public var id: SearchID
    public var name: String
    public var words: String?
    /// What it asks for besides its words, each with the name of what it names now.
    public var conditions: [API.SearchCondition]
    /// The order it was kept with, while it can be had with what the search asks for: an undo can
    /// leave the order of a color without its color.
    public var sort: API.ItemSort?
    public var position: Double
    public var createdAt: Date
    public var updatedAt: Date
    public var rev: Int64
    /// What it comes to at the moment it was read.
    public var filter: API.ItemFilter
    public var likeID: ItemID?
    /// It asks for something this version does not know.
    public var isNewer: Bool
}

/// A kept search after a change, and the activity that records it: nil when nothing changed.
public struct SearchChange: Hashable, Sendable {
    public var search: SearchRecord
    public var activity: ActivityID?
}

/// What an update of a kept search sets.
public struct SearchPatch: Hashable, Sendable {
    public var name: String?
    public var words: Edit<String?>
    /// All of them, in place of those it had.
    public var conditions: [API.SearchCondition]?
    public var sort: Edit<API.ItemSort?>

    public init(
        name: String? = nil, words: Edit<String?> = .keep,
        conditions: [API.SearchCondition]? = nil, sort: Edit<API.ItemSort?> = .keep
    ) {
        self.name = name
        self.words = words
        self.conditions = conditions
        self.sort = sort
    }
}

extension LibraryStore {
    /// The searches that ask for a hidden collection: they are out of sight with it.
    private static func searchesOutOfSight(_ db: Database) throws -> Set<String> {
        try OutOfSight.isAny(db) ? try String.fetchSet(db, sql: OutOfSight.searches) : []
    }

    /// The kept searches in their order, without those that ask for something out of sight. An agent gets
    /// as `position` the place among those it knows.
    public func keptSearches(for seer: Seer = .person) async throws -> [SearchRecord] {
        let now = clock()
        return try await pool.read { db in
            let all = try Row.fetchAll(db, sql: "SELECT * FROM searches ORDER BY position, id")
            let out = try Self.searchesOutOfSight(db)
            var searches = try Self.searches(db, all.filter { !out.contains($0["id"]) }, now)
            if seer == .agent {
                for at in searches.indices { searches[at].position = Double(at + 1) }
            }
            return searches
        }
    }

    /// Keeps a search under a name, last in the list. Throws `searchRefused`, and `notFound` for a
    /// tag, a collection or an item there is none of.
    public func keepSearch(
        named name: String, words: String?, conditions: [API.SearchCondition],
        sort: API.ItemSort? = nil, context: MutationContext? = nil
    ) async throws -> SearchChange {
        let id = SearchID.generate(at: clock())
        let now = clock()
        let (name, words) = (Self.clean(name), Self.clean(words))
        let (search, activity) = try await recordedWrite("searches.create", context) {
            tx -> SearchRecord in
            guard let name else { throw Self.refused(".name", "the name is empty") }
            let asks = SearchAsks(
                words: words, conditions: try Self.kept(tx.db, conditions, had: []))
            guard !asks.isEmpty else { throw Self.asksForNothing(".conditions") }
            if let sort, let why = asks.refusal(of: sort) { throw Self.refused(".sort", why) }
            let last = try Double.fetchOne(tx.db, sql: "SELECT MAX(position) FROM searches") ?? 0
            try tx.insert(
                "searches",
                [
                    "id": .text(id.rawValue), "name": .text(name), "position": .real(last + 1),
                    "words": .of(asks.words), "conditions": .text(try asks.stored()),
                    "sort": .of(sort?.rawValue), "created_at": .int(tx.now),
                    "updated_at": .int(tx.now),
                ])
            tx.summary = ActivitySentence.keptSearch(name)
            return try Self.search(tx.db, id, now)
        }
        return SearchChange(search: search, activity: activity)
    }

    /// Changes a kept search. Throws `staleRevision` and what `keepSearch` throws; a tag or a
    /// collection the search had may be gone.
    public func updateSearch(
        _ id: SearchID, _ patch: SearchPatch, expectedRev: Int64? = nil,
        context: MutationContext? = nil
    ) async throws -> SearchChange {
        let now = clock()
        let (search, activity) = try await recordedWrite("searches.update", context) {
            tx -> SearchRecord in
            let key: SQLRow = ["id": .text(id.rawValue)]
            guard
                let row = try Row.fetchOne(
                    tx.db, sql: "SELECT * FROM searches WHERE id = ?", arguments: [id.rawValue])
            else { throw StoreError.notFound(id.rawValue) }
            let rev: Int64 = row["rev"]
            if let expectedRev, expectedRev != rev { throw StoreError.staleRevision(rev) }
            var set = SQLRow()
            if let name = patch.name {
                guard let name = Self.clean(name) else {
                    throw Self.refused(".name", "the name is empty")
                }
                if name != row["name"] { set["name"] = .text(name) }
            }
            let had = SearchAsks(words: row["words"], stored: row["conditions"])
            var asks = had
            if case .set(let words) = patch.words { asks.words = Self.clean(words) }
            if let conditions = patch.conditions {
                asks.conditions = try Self.kept(tx.db, conditions, had: had.conditions)
                asks.isNewer = false
            }
            guard !asks.isEmpty else {
                throw Self.asksForNothing(patch.conditions == nil ? ".words" : ".conditions")
            }
            if asks.words != had.words { set["words"] = .of(asks.words) }
            // A tag that has another name now is still the same tag.
            if asks.isNewer != had.isNewer
                || asks.conditions.map(\.unnamed) != had.conditions.map(\.unnamed)
            {
                set["conditions"] = .text(try asks.stored())
            }
            let sorted: String? = row["sort"]
            if case .set(let sort) = patch.sort {
                if let sort, let why = asks.refusal(of: sort) { throw Self.refused(".sort", why) }
                if sort?.rawValue != sorted { set["sort"] = .of(sort?.rawValue) }
            } else if !asks.isNewer, let sort = sorted.flatMap(API.ItemSort.init(rawValue:)),
                asks.refusal(of: sort) != nil
            {
                // The order goes with the color or the words it was the order of.
                set["sort"] = .null
            }
            guard !set.isEmpty else { return try Self.search(tx.db, id, now) }
            set["updated_at"] = .int(tx.now)
            try tx.update("searches", key: key, set: set)
            let search = try Self.search(tx.db, id, now)
            tx.summary = ActivitySentence.editedSearch(search.name)
            return search
        }
        return SearchChange(search: search, activity: activity)
    }

    /// Renumbers the positions 1, 2, 3... in the order of `ids`, which must name every kept search
    /// once. Nil when nothing moved.
    public func reorderSearches(_ ids: [SearchID], context: MutationContext? = nil) async throws
        -> ActivityID?
    {
        try await recordedWrite("searches.reorder", context) { tx in
            tx.summary = ActivitySentence.reorderedSearches
            let out = try Self.searchesOutOfSight(tx.db)
            let all = try Row.fetchAll(
                tx.db,
                sql: """
                    SELECT id, id IN (SELECT value FROM json_each(?)) AS stays FROM searches
                    ORDER BY position, id
                    """, arguments: [try Self.jsonList(Array(out))])
            for (index, id) in try Self.order(all, by: ids).enumerated() {
                let key: SQLRow = ["id": .text(id.rawValue)]
                let position = SQLValue.real(Double(index + 1))
                guard let row = try tx.fetchRow("searches", key: key), row["position"] != position
                else { continue }
                try tx.update(
                    "searches", key: key, set: ["position": position, "updated_at": .int(tx.now)])
            }
        }.1
    }

    /// Deletes a kept search; what it finds is untouched. Throws `notFound`.
    public func deleteSearch(_ id: SearchID, context: MutationContext? = nil) async throws
        -> ActivityID?
    {
        try await recordedWrite("searches.delete", context) { tx in
            let key: SQLRow = ["id": .text(id.rawValue)]
            guard let row = try tx.fetchRow("searches", key: key) else {
                throw StoreError.notFound(id.rawValue)
            }
            try tx.delete("searches", key: key)
            tx.summary = ActivitySentence.deletedSearch(Self.nameColumn(row))
        }.1
    }

    /// Refuses an undo that takes away the last thing a search asks for, when what it asked for
    /// besides was taken away since: a search that asks for nothing would find everything.
    static func checkSearches(_ db: Database, _ ids: Set<String>) throws {
        for id in ids.sorted() {
            let row = try Row.fetchOne(
                db, sql: "SELECT words, conditions FROM searches WHERE id = ?", arguments: [id])
            guard let row, SearchAsks(words: row["words"], stored: row["conditions"]).isEmpty
            else { continue }
            throw StoreError.undoConflict("search \(id) would ask for nothing")
        }
    }

    // MARK: Reading

    private static func search(_ db: Database, _ id: SearchID, _ now: Date) throws -> SearchRecord {
        let rows = try Row.fetchAll(
            db, sql: "SELECT * FROM searches WHERE id = ?", arguments: [id.rawValue])
        guard let search = try searches(db, rows, now).first else {
            throw StoreError.notFound(id.rawValue)
        }
        return search
    }

    private static func searches(_ db: Database, _ rows: [Row], _ now: Date) throws
        -> [SearchRecord]
    {
        let asks = rows.map { SearchAsks(words: $0["words"], stored: $0["conditions"]) }
        let names = try SearchNames(db, asks.flatMap(\.conditions))
        return zip(rows, asks).map { row, asks in
            let sort = (row["sort"] as String?).flatMap(API.ItemSort.init(rawValue:))
            let likeIsGone = asks.like.map { names[$0.rawValue] == nil } ?? false
            return SearchRecord(
                id: SearchID(unchecked: row["id"]), name: row["name"], words: asks.words,
                conditions: asks.conditions.map(names.answered),
                sort: sort.flatMap { asks.refusal(of: $0) == nil ? $0 : nil },
                position: row["position"], createdAt: Date(millis: row["created_at"]),
                updatedAt: Date(millis: row["updated_at"]), rev: row["rev"],
                filter: asks.filter(
                    at: now, in: .autoupdatingCurrent, likeIsGone: likeIsGone),
                likeID: asks.like, isNewer: asks.isNewer)
        }
    }

    // MARK: Conditions

    private static func refused(_ path: String, _ message: String) -> StoreError {
        .searchRefused([API.ValidationIssue(path: "$.params\(path)", message: message)])
    }
    private static func asksForNothing(_ path: String) -> StoreError {
        refused(path, "a search asks for words or a condition")
    }

    /// The conditions as they are kept: a tag or a collection named twice is there once, each with
    /// the name it has now. `had` are the ones the search had: what they name may be gone since.
    private static func kept(
        _ db: Database, _ conditions: [API.SearchCondition], had: [API.SearchCondition]
    ) throws -> [API.SearchCondition] {
        var out: [API.SearchCondition] = []
        var issues: [API.ValidationIssue] = []
        var seen = Set<String>()
        for (index, condition) in conditions.enumerated() {
            func refuse(_ message: String, at end: String = "") {
                issues.append(
                    API.ValidationIssue(
                        path: "$.params.conditions[\(index)]\(end)", message: message))
            }
            if let once = condition.once, !seen.insert(once).inserted {
                refuse("a search has one \(once) condition")
            }
            let bare = condition.unnamed
            switch bare {
            case .tag, .collection:
                if out.contains(bare) { continue }
                if out.count(where: { $0.type == bare.type }) == SearchAsks.mostIDs {
                    refuse("at most \(SearchAsks.mostIDs) of these")
                }
                out.append(bare)
            case .kinds(let kinds):
                var once = Set<API.ItemKind>()
                out.append(
                    .kinds(
                        API.KindsCondition(kinds: kinds.kinds.filter { once.insert($0).inserted }))
                )
            case .dates(let dates):
                for fault in dates.faults { refuse(fault.message, at: fault.end) }
                out.append(bare)
            default: out.append(bare)
            }
        }
        guard issues.isEmpty else { throw StoreError.searchRefused(issues) }
        let names = try SearchNames(db, out)
        return try out.map { condition in
            guard let id = condition.named, names[id] == nil else {
                // An item's title is never written down with the search: it goes when the item does.
                return condition.type == "like" ? condition : names.answered(condition)
            }
            guard let before = had.first(where: { $0.unnamed == condition }) else {
                throw StoreError.notFound(id)
            }
            return before
        }
    }
}

/// What the ids in some conditions name now.
private struct SearchNames {
    /// The name of each that there is; an item can have none.
    private var names: [String: String?] = [:]

    init(_ db: Database, _ conditions: [API.SearchCondition]) throws {
        let ids = Set(conditions.compactMap(\.named)).sorted()
        guard !ids.isEmpty else { return }
        for row in try Row.fetchAll(
            db,
            sql: """
                WITH wanted AS (SELECT value AS id FROM json_each(?))
                SELECT id, name FROM tags WHERE id IN (SELECT id FROM wanted)
                UNION ALL SELECT id, name FROM collections WHERE id IN (SELECT id FROM wanted)
                UNION ALL SELECT id, title FROM items WHERE id IN (SELECT id FROM wanted)
                """, arguments: [try LibraryStore.jsonList(ids)])
        {
            names[row["id"]] = .some(row["name"])
        }
    }

    subscript(_ id: String) -> String?? { names[id] }

    /// A condition as it is answered: with the name of what it names now, or, once that is gone,
    /// with the one that was kept with it.
    func answered(_ condition: API.SearchCondition) -> API.SearchCondition {
        switch condition {
        case .tag(let tag):
            let now = names[tag.id.rawValue]
            return .tag(
                API.TagCondition(id: tag.id, name: now ?? tag.name, gone: now == nil ? true : nil))
        case .collection(let collection):
            let now = names[collection.id.rawValue]
            return .collection(
                API.CollectionCondition(
                    id: collection.id, name: now ?? collection.name, gone: now == nil ? true : nil))
        case .like(let like):
            let now = names[like.id.rawValue]
            return .like(
                API.LikeCondition(id: like.id, name: now ?? nil, gone: now == nil ? true : nil))
        default: return condition
        }
    }
}

extension API.DatesCondition {
    /// What is wrong with its days, each with the end it is wrong at.
    fileprivate var faults: [(end: String, message: String)] {
        if from == nil, to == nil { return [("", "dates need a first or a last day")] }
        return [("from", from), ("to", to)].compactMap { name, day in
            guard let day, !SearchDays.isDay(day) else { return nil }
            return (".\(name)", "is no day in the calendar")
        }
    }
}

extension API.SearchCondition {
    /// A condition as it is stored, or nil when this version does not know all of it: written again
    /// it has to say the same (what is left out could be the word "not"), and it has to be one that
    /// could be kept.
    fileprivate init?(known value: API.JSONValue) {
        guard let data = try? JSONEncoder().encode(value),
            let condition = try? JSONDecoder().decode(Self.self, from: data),
            let written = try? JSONEncoder().encode(condition),
            (try? JSONDecoder().decode(API.JSONValue.self, from: written)) == value
        else { return nil }
        var issues: [API.ValidationIssue] = []
        condition.validate(at: "$", into: &issues)
        if case .dates(let dates) = condition, !dates.faults.isEmpty { return nil }
        guard issues.isEmpty else { return nil }
        self = condition
    }

    /// What a search has one of, when it is such a condition: a range and chosen days are both its
    /// date.
    fileprivate var once: String? {
        switch self {
        case .tag, .collection: nil
        case .added, .dates: "date"
        case .like: "picture to be like"
        default: type
        }
    }

    /// The id it asks for, when it is one that can go.
    fileprivate var named: String? {
        switch self {
        case .tag(let tag): tag.id.rawValue
        case .collection(let collection): collection.id.rawValue
        case .like(let like): like.id.rawValue
        default: nil
        }
    }

    /// The condition without what an answer adds to it.
    fileprivate var unnamed: Self {
        switch self {
        case .tag(let tag): .tag(API.TagCondition(id: tag.id))
        case .collection(let collection): .collection(API.CollectionCondition(id: collection.id))
        case .like(let like): .like(API.LikeCondition(id: like.id))
        default: self
        }
    }
}

extension WriteTx {
    /// The kept searches this put back or changed.
    var searches: [String] {
        forward.compactMap { op in
            let id: SQLValue? =
                switch op {
                case .insert("searches", let row): row["id"]
                case .update("searches", let key, _, _): key["id"]
                default: nil
                }
            guard case .text(let text)? = id else { return nil }
            return text
        }
    }
}
