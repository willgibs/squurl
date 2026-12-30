import Foundation
import GRDB
import SquurlModels

/// The activity log's sentences, one per command (packages/api/README.md, "Activity"). The mock
/// writes the same ones (packages/core-mock/src/sentences.ts); a conformance scenario walks the
/// table on every core. Names are as they are at that moment; never an item's title, address,
/// note or file name.
enum ActivitySentence {
    /// A collection or tag name keeps at most this many characters, "…" included.
    static let nameLimit = 60
    /// The contract's limit on `summary`, in UTF-16 code units (the unit of its `max(500)`).
    static let summaryLimit = 500

    /// Cuts text to `limit` user-perceived characters (`Character`s: a joined emoji, a flag or a
    /// letter with its accent is one), the last one "…", when it is longer.
    static func cut(_ text: String, _ limit: Int) -> String {
        guard text.count > limit else { return text }
        return text.prefix(limit - 1) + "…"
    }

    /// Cuts text to at most `limit` UTF-16 code units, "…" included, never inside a character.
    static func cutUnits(_ text: String, _ limit: Int) -> String {
        guard text.utf16.count > limit else { return text }
        return prefixUnits(text, limit - 1) + "…"
    }

    /// The whole characters at the start of text that fit in `limit` UTF-16 code units.
    static func prefixUnits(_ text: String, _ limit: Int) -> String {
        var kept = ""
        var units = 0
        for character in text {
            units += character.utf16.count
            if units > limit { break }
            kept.append(character)
        }
        return kept
    }

    /// A stored sentence as the contract allows it.
    static func listed(_ text: String) -> String { cutUnits(text, summaryLimit) }

    static func name(_ text: String) -> String { cut(text, nameLimit) }
    static func items(_ n: Int) -> String { "\(n) item\(n == 1 ? "" : "s")" }

    static func added(_ n: Int, to collection: String?) -> String {
        guard let collection else { return "Added \(items(n))" }
        return "Added \(items(n)) to \(name(collection))"
    }
    /// A part of a move: the new items, and those that were there and are in a collection now.
    static func broughtIn(_ n: Int) -> String { "Brought in \(items(n))" }
    /// An add that also, or only, gave pictures to links that were there.
    static func added(_ n: Int, pictures: Int, to collection: String?) -> String {
        guard pictures > 0 else { return added(n, to: collection) }
        let given = pictures == 1 ? "a picture to 1 link" : "pictures to \(pictures) links"
        return n == 0 ? "Added \(given)" : "\(added(n, to: collection)), and \(given)"
    }
    static let editedItem = "Edited 1 item"
    static func edited(_ n: Int) -> String { "Edited \(items(n))" }
    /// A save that goes elsewhere.
    static func moved(_ n: Int, to collection: String?) -> String {
        "Moved \(items(n)) to \(collection.map(name) ?? "the Inbox")"
    }
    /// Where new saves go from now on.
    static func savesTo(_ collection: String?) -> String {
        "New items go to \(collection.map(name) ?? "the Inbox")"
    }
    static func described(_ written: Int, removed: Int) -> String {
        func pictures(_ n: Int) -> String { "\(n) picture\(n == 1 ? "" : "s")" }
        guard written > 0 else { return "Removed the description of \(pictures(removed))" }
        let said = "Described \(pictures(written))"
        return removed == 0 ? said : "\(said), and removed the description of \(removed)"
    }
    static func removedDescriptions(_ n: Int) -> String {
        "Removed \(n) description\(n == 1 ? "" : "s")"
    }
    static let addedDetail = "Added a detail to 1 item"
    static let editedDetail = "Edited a detail of 1 item"
    static let removedDetail = "Removed a detail from 1 item"
    static let removedPicture = "Removed the picture from 1 link"
    static func itemState(_ command: String, _ n: Int) -> String {
        switch command {
        case "items.trash": "Moved \(items(n)) to Trash"
        case "items.restore": "Restored \(items(n))"
        case "items.hide": "Hid \(items(n))"
        default: "Unhid \(items(n))"
        }
    }
    static func createdCollection(_ collection: String) -> String {
        "Created collection \(name(collection))"
    }
    static func editedCollection(_ collection: String) -> String {
        "Edited collection \(name(collection))"
    }
    static func hid(_ collection: String) -> String { "Hid collection \(name(collection))" }
    static func unhid(_ collection: String) -> String { "Unhid collection \(name(collection))" }
    static func deletedCollection(_ collection: String) -> String {
        "Deleted collection \(name(collection))"
    }
    static let reorderedCollections = "Reordered collections"
    static func keptSearch(_ search: String) -> String { "Kept search \(name(search))" }
    static func editedSearch(_ search: String) -> String { "Edited search \(name(search))" }
    static func deletedSearch(_ search: String) -> String { "Deleted search \(name(search))" }
    static let reorderedSearches = "Reordered searches"
    static func removed(_ n: Int, from collection: String) -> String {
        "Removed \(items(n)) from \(name(collection))"
    }
    static func tagged(_ n: Int, with tag: String) -> String {
        "Tagged \(items(n)) with \(name(tag))"
    }
    static func untagged(_ n: Int, _ tag: String) -> String {
        "Removed \(name(tag)) from \(items(n))"
    }
    static func renamedTag(_ from: String, to: String) -> String {
        "Renamed tag \(name(from)) to \(name(to))"
    }
    static func editedTag(_ tag: String) -> String { "Edited tag \(name(tag))" }
    static func deletedTag(_ tag: String) -> String { "Deleted tag \(name(tag))" }
    static func createdBoard(_ board: String, with n: Int) -> String {
        "Created board \(name(board))" + (n > 0 ? " with \(items(n))" : "")
    }
    static func renamedBoard(_ from: String, to: String) -> String {
        "Renamed board \(name(from)) to \(name(to))"
    }
    static func editedBoard(_ board: String) -> String { "Edited board \(name(board))" }
    static func arrangedBoard(_ board: String) -> String { "Arranged board \(name(board))" }
    static func added(_ n: Int, toBoard board: String) -> String {
        "Added \(items(n)) to board \(name(board))"
    }
    /// Boards moved to the trash or brought back: by name when it is one.
    static func boardState(_ trashed: Bool, _ boards: [String]) -> String {
        let what = boards.count == 1 ? "board \(name(boards[0]))" : "\(boards.count) boards"
        return trashed ? "Moved \(what) to Trash" : "Restored \(what)"
    }
    /// An undo: none when the undone activity has no sentence (one written before 0.10.0).
    static func undid(_ undone: String?) -> String? {
        undone.map { cutUnits("Undid: \($0)", summaryLimit) }
    }
    static func imported(_ n: Int) -> String { "Imported \(items(n))" }
    /// A sentence as an agent hears it, that sees `n` of the items it counts. One that counts more than
    /// one thing, or in a way not known here, says no more than how many changed.
    static func counting(_ sentence: String?, _ n: Int) -> String? {
        guard let sentence else { return nil }
        let first =
            /^((?:Undid: )*(?:Added|Moved|Restored|Hid|Unhid|Edited|Brought in|Removed|Tagged|Imported|Described|Deleted) )\d+ (item|picture)s?( .*)?$/
        let last = /^((?:Undid: )*Removed .+ from )\d+ items?$/
        let counts = /\d+ (?:item|picture|link|description)s?\b/
        guard sentence.contains(counts) else { return sentence }
        if let found = sentence.wholeMatch(of: last) { return "\(found.1)\(items(n))" }
        if let found = sentence.wholeMatch(of: first) {
            let rest = found.3.map(String.init) ?? ""
            if !rest.contains(", and "), !rest.contains(" that w") {
                return "\(found.1)\(n) \(found.2)\(n == 1 ? "" : "s")\(rest)"
            }
        }
        return "Changed \(items(n))"
    }
    /// A read: a search counts its calls, a read of items or pictures the items it returned.
    static func read(_ command: String, _ read: API.ActivityRead) -> String {
        let times = read.calls == 1 ? "" : " \(read.calls) times"
        let pictures = "\(read.items) picture\(read.items == 1 ? "" : "s")"
        switch command {
        case "items.query": return "Searched the library\(times)"
        case "items.similar": return "Looked for similar pictures\(times)"
        case "items.runs": return "Looked for runs of screenshots\(times)"
        case "sync.changes": return "Read changes to the library\(times)"
        case "items.get": return "Read \(items(read.items))"
        case "items.media": return "Looked at \(pictures)"
        case "items.sheet":
            let sheets = read.calls == 1 ? "a contact sheet" : "\(read.calls) contact sheets"
            return "Looked at \(items(read.items)) on \(sheets)"
        case "view.get": return "Asked what is selected or open\(times)"
        case "items.pages":
            return read.calls == 1
                ? "Looked up the pages of a PDF"
                : "Looked up the pages of PDFs \(read.calls) times"
        case "items.pageText":
            return read.items == 1 ? "Read 1 page of a PDF" : "Read \(read.items) pages of PDFs"
        case "items.imageText": return "Read the text in \(pictures)"
        case "items.partColors": return "Measured the colors in \(pictures)"
        case "items.subjects": return "Looked for things in \(pictures)"
        case "items.cutout": return "Took things out of \(pictures)"
        case "boards.get":
            return read.calls == 1 ? "Read a board" : "Read boards \(read.calls) times"
        case "boards.picture":
            return read.calls == 1 ? "Looked at a board" : "Looked at boards \(read.calls) times"
        default: return "Checked what matched in \(items(read.items))"
        }
    }
    static func deleted(_ command: String, _ n: Int) -> String {
        switch command {
        case "items.emptyTrash":
            return "Emptied the Trash (\(items(n)))"
        case "trash.expire":
            let days = API.Limits.trashDaysBeforeDeletion
            return
                "Deleted \(items(n)) that \(n == 1 ? "was" : "were") in the Trash for \(days) days"
        default:
            return "Deleted \(items(n)) forever"
        }
    }
    static func deletedBoards(_ command: String, _ n: Int) -> String {
        let boards = "\(n) board\(n == 1 ? "" : "s")"
        guard command == "trash.expire" else { return "Deleted \(boards) forever" }
        let days = API.Limits.trashDaysBeforeDeletion
        return "Deleted \(boards) that \(n == 1 ? "was" : "were") in the Trash for \(days) days"
    }
}

extension ActivityRecord {
    /// It as an agent hears of it that sees `n` of the items it changed.
    func counting(_ n: Int) -> ActivityRecord {
        var one = self
        one.summary = ActivitySentence.counting(summary, n)
        one.undoesSummary = ActivitySentence.counting(undoesSummary, n)
        one.touched?.items = n
        if deleted != nil { one.deleted = n }
        return one
    }
}

extension LibraryStore {
    /// `touched` lists at most this many ids each.
    static let touchedLimit = 20

    /// What a change's row operations touched: items through their own rows, their tags, their
    /// details and their memberships; collections through their rows and memberships; tags through their rows
    /// and their items; kept searches through their rows; `boards` are the boards it changed or
    /// changed anything on. Ids are sorted and cut at 20.
    static func touched(_ ops: [RowOp], boards: [String] = []) -> API.ActivityTouched {
        var items = Set<String>()
        var collections = Set<String>()
        var tags = Set<String>()
        var searches = Set<String>()
        for op in ops {
            let (table, key): (String, SQLRow) =
                switch op {
                case .insert(let table, let row): (table, row)
                case .update(let table, let key, _, _): (table, key)
                case .delete(let table, let key): (table, key)
                case .link(let table, let key, _, _): (table, key)
                case .updates: ("board_nodes", [:])
                }
            func id(_ column: String) -> String? {
                if case .text(let id)? = key[column] { id } else { nil }
            }
            switch table {
            case "items": items.formUnion([id("id")].compactMap { $0 })
            case "collections": collections.formUnion([id("id")].compactMap { $0 })
            case "searches": searches.formUnion([id("id")].compactMap { $0 })
            case "tags": tags.formUnion([id("id")].compactMap { $0 })
            case "item_details", "item_descriptions":
                items.formUnion([id("item_id")].compactMap { $0 })
            case "collection_items":
                items.formUnion([id("item_id")].compactMap { $0 })
                collections.formUnion([id("collection_id")].compactMap { $0 })
            case "item_tags":
                items.formUnion([id("item_id")].compactMap { $0 })
                tags.formUnion([id("tag_id")].compactMap { $0 })
            default: break
            }
        }
        return API.ActivityTouched(
            items: items.count,
            collectionIds: collections.sorted().prefix(touchedLimit).map(
                CollectionID.init(unchecked:)),
            tagIds: tags.sorted().prefix(touchedLimit).map(TagID.init(unchecked:)),
            boardIds: boards.isEmpty
                ? nil : boards.sorted().prefix(touchedLimit).map(BoardID.init(unchecked:)),
            searchIds: searches.isEmpty
                ? nil : searches.sorted().prefix(touchedLimit).map(SearchID.init(unchecked:)),
            truncated: [collections.count, tags.count, boards.count, searches.count].contains {
                $0 > touchedLimit
            })
    }

    /// Who wrote an activity, as it was then: the session's kind and name when the context
    /// carries them, else the library's own row for the client (the app's, for what the core
    /// does itself).
    static func writer(_ db: Database, _ context: MutationContext) throws -> (
        kind: String?, name: String?
    ) {
        if let kind = context.clientKind, let name = context.clientName {
            return (kind.rawValue, name)
        }
        let row = try Row.fetchOne(
            db, sql: "SELECT kind, name FROM clients WHERE id = ?",
            arguments: [context.client.rawValue])
        return (
            context.clientKind?.rawValue ?? row?["kind"], context.clientName ?? row?["name"]
        )
    }

    /// A row's `name`, for a sentence.
    static func nameColumn(_ row: SQLRow?) -> String {
        if case .text(let name)? = row?["name"] { name } else { "" }
    }

    /// What two parts of one activity touched, no item being in both.
    static func touched(_ one: API.ActivityTouched, and other: API.ActivityTouched)
        -> API.ActivityTouched
    {
        var cut = one.truncated || other.truncated
        // An id among the first of both together is among the first of the one that has it.
        func first<ID: Hashable & Comparable>(_ ids: [ID], _ more: [ID]) -> [ID] {
            let all = Set(ids).union(more)
            cut = cut || all.count > touchedLimit
            return Array(all.sorted().prefix(touchedLimit))
        }
        let boards = first(one.boardIds ?? [], other.boardIds ?? [])
        let collections = first(one.collectionIds, other.collectionIds)
        let tags = first(one.tagIds, other.tagIds)
        let searches = first(one.searchIds ?? [], other.searchIds ?? [])
        return API.ActivityTouched(
            items: one.items + other.items, collectionIds: collections, tagIds: tags,
            boardIds: boards.isEmpty ? nil : boards,
            searchIds: searches.isEmpty ? nil : searches, truncated: cut)
    }

    /// `touched` as stored: the contract's object as JSON text.
    static func encodeTouched(_ touched: API.ActivityTouched) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return String(decoding: try encoder.encode(touched), as: UTF8.self)
    }

    static func decodeTouched(_ text: String?) -> API.ActivityTouched? {
        text.flatMap { try? JSONDecoder().decode(API.ActivityTouched.self, from: Data($0.utf8)) }
    }
}

extension LibraryStore {
    /// A client's name as an activity lists it: at most the contract's 120 UTF-16 code units, never
    /// cut inside a character.
    public static func listedClientName(_ name: String) -> String {
        ActivitySentence.prefixUnits(name, 120)
    }

    /// A client as an activity names it, from `<prefix>`, `<prefix>_name` and `<prefix>_kind`;
    /// nil when `<prefix>` is NULL.
    static func stamp(_ row: Row, _ prefix: String) -> API.ClientStamp? {
        guard let id: String = row[prefix] else { return nil }
        let name: String? = row["\(prefix)_name"]
        let kind: String? = row["\(prefix)_kind"]
        return API.ClientStamp(
            clientId: ClientID(unchecked: id), clientName: name.map(listedClientName),
            clientKind: kind.flatMap(API.ClientKind.init(rawValue:)))
    }
}
