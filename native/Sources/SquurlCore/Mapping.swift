import Foundation
import SquurlModels
import SquurlStore
import Synchronization

// Store records to API types and back.

enum Entities {
    /// Change-feed tables and the API entity each one is. Tables not listed (activity, jobs...) are bookkeeping and never reach clients.
    static let byTable: [String: API.ChangeEntity] = [
        "items": .item, "item_media": .itemMedia, "item_tags": .itemTag,
        "item_colors": .itemColor, "item_details": .itemDetail,
        "item_descriptions": .itemDescription, "item_text": .itemText,
        "collections": .collection,
        "collection_items": .collectionItem, "tags": .tag, "boards": .board,
        "board_nodes": .boardNode, "external_refs": .externalRef, "clients": .client,
        "searches": .search,
    ]
    static let byEntity: [API.ChangeEntity: String] = Dictionary(
        uniqueKeysWithValues: byTable.map { ($0.value, $0.key) })

    static func entity(forTable table: String) -> API.ChangeEntity? { byTable[table] }

    /// What a `changes` event calls it. Where new saves go is told as a change of the collections,
    /// whose list answers it. It is no record of its own, so `sync.changes` leaves it out: a client
    /// from before contract 1.1.0 is sent nothing that it does not know.
    static func told(ofTable table: String) -> API.ChangeEntity? {
        table == "settings" ? .collection : byTable[table]
    }
}

extension API.Item {
    init(_ record: ItemRecord) {
        self.init(
            id: record.id, kind: API.ItemKind(rawValue: record.kind.rawValue) ?? .file,
            title: record.title, note: record.note, url: record.url, sourceUrl: record.sourceURL,
            sourceTitle: record.sourceTitle, author: record.author,
            textAmount: record.textAmount, fileName: record.originalName,
            mime: record.mimeType, byteSize: record.byteSize.map(Int.init),
            width: record.width, height: record.height, duration: record.duration,
            color: record.placeholder.map(Int.init),
            palette: record.analysis.flatMap {
                $0.state == .done ? Palette.entries($0.palette) : nil
            },
            analysis: record.analysis.flatMap { API.AnalysisState(rawValue: $0.state.rawValue) },
            imageTextLength: record.analysis?.textLength,
            labels: record.analysis.flatMap { $0.state == .done ? $0.labels : nil },
            pageCount: record.pageCount,
            capturedAt: record.capturedAt,
            addedAt: record.addedAt,
            updatedAt: record.updatedAt, viewCount: record.viewCount, hiddenAt: record.hiddenAt,
            trashedAt: record.trashedAt, trashedBy: record.trashedBy, rev: Int(record.rev),
            tags: record.tags.map {
                API.ItemTag(
                    id: $0.tagID, name: $0.name,
                    origin: API.TagOrigin(rawValue: $0.origin.rawValue) ?? .user,
                    confidence: $0.confidence)
            },
            collectionIds: record.collectionIDs,
            details: record.details.isEmpty ? nil : record.details.map(API.ItemDetail.init),
            description: record.description.map(API.ItemDescription.init))
    }
}

extension API.ItemDescription {
    init(_ record: DescriptionRecord) {
        self.init(
            words: record.words,
            origin: API.DescriptionOrigin(rawValue: record.origin) ?? .agent, madeBy: record.madeBy,
            writtenAt: record.writtenAt, language: record.language,
            earlierPicture: record.isOfEarlierPicture ? true : nil)
    }
}

extension API.ItemDetail {
    init(_ record: DetailRecord) {
        self.init(
            id: record.id, place: API.DetailPlace(record.place), words: record.words,
            madeBy: record.madeBy, createdAt: record.createdAt, updatedAt: record.updatedAt,
            rev: Int(record.rev))
    }
}

/// Ingest's palette as the contract has it: at most 6 colours, never the same colour twice
/// (equal colours are merged and their shares added), shares in thousandths that add up to
/// 1000 (largest remainders), the largest first.
enum Palette {
    static func entries(_ colors: [PaletteColor]) -> [API.PaletteEntry] {
        entries(colors.compactMap { StoredColor(hex: $0.hex, weight: $0.weight) })
    }

    /// The same from colors already read (`StoredColor` keeps only the valid ones). `by_color` asks
    /// for every picture's at once, so this makes no array but its answer and one to work in.
    static func entries(_ colors: [StoredColor]) -> [API.PaletteEntry] {
        // Heaviest first; equal weights keep ingest's order.
        var kept: [(color: Int, weight: Double)] = []
        kept.reserveCapacity(colors.count)
        for color in colors {
            if let index = kept.firstIndex(where: { $0.color == color.color }) {
                kept[index].weight += color.weight
            } else {
                kept.append((color.color, color.weight))
            }
        }
        sort(&kept) { $0.weight > $1.weight }
        if kept.count > 6 { kept.removeLast(kept.count - 6) }
        let total = kept.reduce(0) { $0 + $1.weight }
        guard total > 0 else { return [] }

        var entries: [API.PaletteEntry] = []
        entries.reserveCapacity(kept.count)
        // From here `weight` is what the rounding down left of each share.
        for index in kept.indices {
            let exact = kept[index].weight / total * 1000
            let share = exact.rounded(.down)
            kept[index].weight = exact - share
            entries.append(API.PaletteEntry(color: kept[index].color, share: Int(share)))
        }
        // The thousandths still missing go to the largest of those, one each.
        for _ in 0..<min(kept.count, 1000 - entries.reduce(0) { $0 + $1.share }) {
            var largest = 0
            for index in kept.indices where kept[index].weight > kept[largest].weight {
                largest = index
            }
            entries[largest].share += 1
            kept[largest].weight = -1
        }
        entries.removeAll { $0.share <= 0 }
        sort(&entries) { $0.share > $1.share }
        return entries
    }

    /// Sorts a handful of values in place; equal ones keep their order.
    private static func sort<T>(_ values: inout [T], _ first: (T, T) -> Bool) {
        for index in values.indices.dropFirst() {
            var at = index
            while at > 0, first(values[at], values[at - 1]) {
                values.swapAt(at, at - 1)
                at -= 1
            }
        }
    }
}

extension NewItem {
    /// Whether the new item has a stored original for ingest to work on. `picture`: what became
    /// of the one sent with a link.
    func hasFile(_ picture: API.AddPicture?) -> Bool {
        switch content {
        case .file, .data: true
        case .url: picture == .added
        case .note: false
        }
    }
}

extension API.Collection {
    init(_ info: CollectionInfo) {
        self.init(
            id: info.id, name: info.name, parentId: info.parentID, position: info.position,
            color: info.color, coverItemId: info.coverItemID, itemCount: info.itemCount,
            hiddenItems: info.hiddenItems > 0 ? info.hiddenItems : nil, hiddenAt: info.hiddenAt,
            createdAt: info.createdAt, updatedAt: info.updatedAt, rev: Int(info.rev))
    }
}

extension API.Tag {
    init(_ info: TagInfo) {
        self.init(
            id: info.id, name: info.name, color: info.color, itemCount: info.itemCount,
            createdAt: info.createdAt, rev: Int(info.rev))
    }
}

/// Inputs carry the same details; this reads them whatever the input kind.
protocol APIAddDetails {
    var title: String? { get }
    var note: String? { get }
    var sourceUrl: API.HttpUrl? { get }
    var sourceTitle: String? { get }
    var author: String? { get }
    var capturedAt: Date? { get }
}

extension API.AddFileInput: APIAddDetails {}
extension API.AddUrlInput: APIAddDetails {}
extension API.AddDataInput: APIAddDetails {}
extension API.AddNoteInput: APIAddDetails {}

extension ItemDetails {
    init(_ input: some APIAddDetails) {
        self.init(
            title: input.title, note: input.note, sourceURL: input.sourceUrl,
            sourceTitle: input.sourceTitle, author: input.author, capturedAt: input.capturedAt)
    }
}

/// An API patch as a store edit: keep, clear (set to nil) or set.
func edit<T: Hashable & Sendable>(_ patch: API.Patch<T>) -> Edit<T?> {
    switch patch {
    case .keep: .keep
    case .clear: .set(nil)
    case .set(let value): .set(value)
    }
}

extension Call {
    /// Whose sight what it reads goes by.
    var seer: Seer { session.seer }
}

extension Session {
    /// The command line is seen as an agent: agents work through it.
    var seer: Seer { Seer(caller.kind) }
}

extension Seer {
    init(_ kind: API.ClientKind) {
        switch kind {
        case .agent, .cli: self = .agent
        case .app, .extension, .phone: self = .person
        }
    }
}

extension ItemFilter {
    /// `seer` has no default: whoever makes a filter says for whom, so that no query forgets what
    /// hidden collections take out of sight.
    init(_ filter: API.ItemFilter, for seer: Seer) {
        let scope: ItemFilter.Scope =
            switch filter.scope ?? .library {
            case .library: .library
            case .unsorted: .unsorted
            case .hidden: .hidden
            case .trash: .trash
            case .all: .all
            }
        self.init(
            scope: scope, collections: Set(filter.collectionIds ?? []),
            tags: Set(filter.tagIds ?? []), batch: filter.batchId, activities: filter.activityIds,
            kinds: filter.kinds.map { Set($0.compactMap { ItemKind(rawValue: $0.rawValue) }) },
            text: filter.text, untagged: filter.untagged ?? false,
            addedAfter: filter.addedAfter, addedBefore: filter.addedBefore,
            picture: filter.picture,
            description: filter.description.map { $0 == .written ? .written : .wanted },
            color: filter.color.map(Colors.condition))
        self.seer = seer
    }
}

extension ItemSort {
    init(_ sort: API.ItemSort) {
        switch sort {
        case .newest: self = .newest
        case .oldest: self = .oldest
        case .mostViewed: self = .mostViewed
        case .nearestColor: self = .nearestColor
        case .bestMatch: self = .bestMatch
        case .byColor: self = .byColor
        case .byLikeness: self = .byLikeness
        }
    }
}

/// Query cursors: `<epoch>.<core>.<query>.<sort keys>.<item id>`, the keys joined by `~`
/// (`nearest_color` has three: the distance in tenths, the share and the added time, both
/// negated; `best_match` two: how well the words fit and the added time negated; `by_color` two: the
/// palette's place and the added time negated; `by_likeness` two: the rank in the list and the same; what comes closest six; every other order one). The filter and sort stay in
/// memory under the query number (a filter's text can be longer than a cursor may be), so a
/// cursor from another process or another feed epoch expires.
final class QueryCursors: Sendable {
    struct Query: Sendable, Hashable {
        var filter: API.ItemFilter
        var sort: API.ItemSort
        /// Its words together found nothing: the pages list what comes closest.
        var closest = false
    }

    private struct State {
        var next = 1
        /// Each belongs to the client that asked it: another could guess its number.
        var queries: [Int: (query: Query, client: ClientID)] = [:]
        var order: [Int] = []
    }

    private let state = Mutex(State())
    /// Names this core instance, so a cursor from another process is refused.
    let instance = String(UUID().uuidString.prefix(8)).lowercased()
    static let capacity = 1000

    func remember(_ query: Query, client: ClientID) -> Int {
        state.withLock { state in
            let id = state.next
            state.next += 1
            state.queries[id] = (query, client)
            state.order.append(id)
            if state.order.count > Self.capacity {
                state.queries[state.order.removeFirst()] = nil
            }
            return id
        }
    }

    func cursor(epoch: String, query: Int, after page: PageCursor) -> String {
        let keys = page.sortKeys.map(String.init).joined(separator: "~")
        return "\(epoch).\(instance).\(query).\(keys).\(page.lastID)"
    }

    /// The query and position a cursor names, or nil when it cannot be honoured.
    func resolve(_ cursor: String, epoch: String, client: ClientID) -> (Int, Query, PageCursor)? {
        let parts = cursor.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 5, parts[0] == epoch, parts[1] == instance,
            let id = Int(parts[2]), ItemID(String(parts[4])) != nil,
            let (query, owner) = state.withLock({ $0.queries[id] }), owner == client
        else { return nil }
        let keys = parts[3].split(separator: "~", omittingEmptySubsequences: false).map {
            Int64($0)
        }
        let count =
            switch query.sort {
            case _ where query.closest: LibraryStore.closestKeys
            case .nearestColor: 3
            case .bestMatch, .byColor, .byLikeness: 2
            case .newest, .oldest, .mostViewed: 1
            }
        guard keys.count == count, !keys.contains(nil) else { return nil }
        return (id, query, PageCursor(sortKeys: keys.compactMap(\.self), id: String(parts[4])))
    }
}
