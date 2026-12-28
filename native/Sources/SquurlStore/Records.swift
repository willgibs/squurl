import Foundation
import GRDB
import SquurlModels

/// What an item is. Stored as text so later lanes can add kinds without a migration.
public enum ItemKind: String, Codable, Hashable, Sendable, CaseIterable {
    case image, gif, video, url, post, note, file
}

/// Who attached a tag.
public enum TagOrigin: String, Codable, Hashable, Sendable {
    case user, auto, agent
}

/// Where a block of item text came from.
public enum TextSource: String, Codable, Hashable, Sendable {
    case ocr, post, page, ai
}

/// The kind of client attributed with a write.
public enum ClientKind: String, Codable, Hashable, Sendable {
    case app, agent, `extension`, cli, phone
}

/// Who is making a change and which undo group it belongs to. Pass the same batch to several
/// calls (one agent session, one bulk action) to undo them together.
public struct MutationContext: Hashable, Sendable {
    public var client: ClientID
    public var batch: BatchID
    /// A short human description for the activity log; without one, the command's own sentence.
    public var summary: String?
    /// The client's kind and name as its session has them, kept with the activity. Without them
    /// the activity takes the library's own row for the client.
    public var clientKind: ClientKind?
    public var clientName: String?

    public init(
        client: ClientID, batch: BatchID = .generate(), summary: String? = nil,
        clientKind: ClientKind? = nil, clientName: String? = nil
    ) {
        self.client = client
        self.batch = batch
        self.summary = summary
        self.clientKind = clientKind
        self.clientName = clientName
    }
}

/// A field in a patch: leave it, or set it (possibly to nil).
public enum Edit<Value: Sendable & Hashable>: Sendable, Hashable {
    case keep
    case set(Value)
}

/// Changes to an item's user-editable fields. New fields can be added without breaking callers.
public struct ItemPatch: Sendable, Hashable {
    public var title: Edit<String?> = .keep
    public var note: Edit<String?> = .keep

    public init(title: Edit<String?> = .keep, note: Edit<String?> = .keep) {
        self.title = title
        self.note = note
    }
}

/// Optional details for `addItem(fromFile:)`. Anything left nil is detected from the file.
public struct AddItemOptions: Sendable, Hashable {
    public var title: String?
    public var note: String?
    public var kind: ItemKind?
    public var sourceURL: String?
    public var sourceTitle: String?
    public var author: String?
    public var width: Int?
    public var height: Int?
    public var duration: Double?
    public var capturedAt: Date?

    public init(
        title: String? = nil, note: String? = nil, kind: ItemKind? = nil,
        sourceURL: String? = nil, sourceTitle: String? = nil, author: String? = nil,
        width: Int? = nil, height: Int? = nil, duration: Double? = nil, capturedAt: Date? = nil
    ) {
        self.title = title
        self.note = note
        self.kind = kind
        self.sourceURL = sourceURL
        self.sourceTitle = sourceTitle
        self.author = author
        self.width = width
        self.height = height
        self.duration = duration
        self.capturedAt = capturedAt
    }
}

/// The outcome of adding a file.
public enum AddItemResult: Hashable, Sendable {
    case added(ItemID)
    /// The exact bytes are already in the library (possibly hidden).
    case duplicate(ItemID)
    /// The exact bytes are already here, in the trash. Offer to restore it.
    case duplicateInTrash(ItemID)

    public var itemID: ItemID {
        switch self {
        case .added(let id), .duplicate(let id), .duplicateInTrash(let id): id
        }
    }
}

/// A tag on an item.
public struct ItemTag: Hashable, Sendable {
    public var tagID: TagID
    public var name: String
    public var origin: TagOrigin
    public var confidence: Double?
}

/// A full item record, for the items on screen or in a detail panel.
public struct ItemRecord: Hashable, Sendable, Identifiable {
    public var id: ItemID
    public var kind: ItemKind
    public var title: String?
    public var note: String?
    /// The address a link item (kinds url and post) is; nil for the other kinds.
    public var url: String?
    public var sourceURL: String?
    public var sourceTitle: String?
    public var author: String?
    /// Relative to the package root; resolve with `LibraryPackage.url(forRelativePath:)`.
    public var originalPath: String?
    public var originalName: String?
    public var fileExtension: String?
    public var mimeType: String?
    public var byteSize: Int64?
    public var sha256: String?
    public var width: Int
    public var height: Int
    public var duration: Double?
    public var capturedAt: Date?
    public var addedAt: Date
    public var updatedAt: Date
    public var viewCount: Int
    public var hiddenAt: Date?
    public var trashedAt: Date?
    /// Who moved it to the trash, as an activity names its client; nil before contract 0.16.0.
    public var trashedBy: API.ClientStamp? = nil
    public var rev: Int64
    public var tags: [ItemTag]
    public var collectionIDs: [CollectionID]
    /// The parts of its picture somebody pointed at, in the order they were made.
    public var details: [DetailRecord] = []
    /// What its picture shows, in a sentence or two.
    public var description: DescriptionRecord? = nil
    /// The placeholder colour (`0xRRGGBB`) once ingest has seen the file.
    public var placeholder: UInt32? = nil
    /// Where reading its picture stands; nil for an item that is never analysed.
    public var analysis: AnalysisSummary? = nil
    /// How many pages a PDF that opens has.
    public var pageCount: Int? = nil
    /// How much text a note holds (`NoteShape`); nil for every other kind.
    public var textAmount: Int? = nil
}

/// The compact row the grid needs to lay out an item without loading it.
public struct LayoutRow: Hashable, Sendable {
    public var id: ItemID
    public var width: Int
    public var height: Int
    /// One 24-bit colour (`0xRRGGBB`) standing in for the image until its thumbnail loads. Nil
    /// until ingest has seen the file.
    public var placeholder: UInt32?
    /// How much text a note holds (`NoteShape`); nil for every other kind.
    public var textAmount: Int? = nil
    /// A link that carries a picture of its page.
    public var isPage = false
}

/// Which items a windowed query covers.
public struct ItemFilter: Hashable, Sendable {
    public enum Scope: String, Hashable, Sendable {
        /// Not hidden and not trashed.
        case library
        /// In the library and in no collection.
        case unsorted
        case hidden
        case trash
        /// Everything not trashed, hidden included.
        case all
    }

    public var scope: Scope
    /// Who asks: what hidden collections take out of sight is left out for them (`passesOver`).
    public var seer: Seer = .person
    /// The item is in every one of these.
    public var collections: Set<CollectionID>
    /// The item carries every one of these.
    public var tags: Set<TagID>
    /// Only items a change recorded in this batch added or changed.
    public var batch: BatchID?
    /// Only items one of these activities added or changed.
    public var activities: [ActivityID]?
    public var kinds: Set<ItemKind>?
    /// Full-text search over title, note, item text and source.
    public var text: String?
    /// The words of `text` are looked for everywhere but in descriptions.
    public var passesOverDescriptions = false
    public var untagged: Bool
    public var addedAfter: Date?
    public var addedBefore: Date?
    /// Only items that have a still picture of their own (`analysable`), or only the others.
    public var picture: Bool?
    public enum Description: Hashable, Sendable {
        case written
        /// An agent may still describe them (`LibraryStore.wantsDescription`).
        case wanted
    }
    public var description: Description?
    /// Only items whose palette matches this color (`ColorCondition`). SQL cannot measure it:
    /// the other conditions pick the candidates and their palettes are measured in memory.
    public var color: ColorCondition?

    public init(
        scope: Scope = .library, collections: Set<CollectionID> = [], tags: Set<TagID> = [],
        batch: BatchID? = nil, activities: [ActivityID]? = nil, kinds: Set<ItemKind>? = nil,
        text: String? = nil,
        untagged: Bool = false, addedAfter: Date? = nil, addedBefore: Date? = nil,
        picture: Bool? = nil, description: Description? = nil, color: ColorCondition? = nil
    ) {
        self.scope = scope
        self.collections = collections
        self.tags = tags
        self.batch = batch
        self.activities = activities
        self.kinds = kinds
        self.text = text
        self.untagged = untagged
        self.addedAfter = addedAfter
        self.addedBefore = addedBefore
        self.picture = picture
        self.description = description
        self.color = color
    }
}

extension ItemFilter {
    /// The items are named by what changed them.
    var isOfChanges: Bool { batch != nil || activities != nil }
    /// Whether `text` is a filter at all: empty text and white space alone are none. White space is
    /// judged per scalar: a Character is white space when only its first scalar is.
    public var asksForWords: Bool {
        !(text ?? "").unicodeScalars.allSatisfy(\.properties.isWhitespace)
    }
}

/// Sort order for a windowed query. Every order ends with the id, so pages are stable.
///
/// `mostViewed` keys on a count that changes as items are viewed: an item whose count changes
/// between two page reads can move across the cursor and be skipped or shown twice. Refresh
/// the query after views rather than relying on it across pages.
///
/// `nearestColor` orders by the filter's color match: the smallest rounded distance first, then
/// the larger share, then as `newest`. Without a color in the filter it orders as `newest`.
///
/// `bestMatch` orders by how well an item fits the words of the filter's text
/// (`LibraryStore.fit`), then as `newest`. Without words it orders as `newest`.
///
/// `byColor` orders by a number worked out from an item's palette, the smallest first, then as
/// `newest`. The store has no color science of its own: who asks brings the rule
/// (`queryLayout`'s `place`), and without it this orders as `newest`.
public enum ItemSort: String, Hashable, Sendable, Codable {
    case newest, oldest, mostViewed, nearestColor, bestMatch, byColor
}

/// Where the next page starts. Opaque to clients; `token` is safe to send over the wire.
public struct PageCursor: Hashable, Sendable, Codable {
    var key: Int64
    /// The keys after the first, for an order with more than one (`nearestColor`, `bestMatch`,
    /// `byColor`, and what comes closest).
    var rest: [Int64] = []
    var id: String

    public var token: String {
        (try? JSONEncoder().encode(self))?.base64EncodedString() ?? ""
    }

    public init?(token: String) {
        guard let data = Data(base64Encoded: token),
            let cursor = try? JSONDecoder().decode(PageCursor.self, from: data)
        else { return nil }
        self = cursor
    }

    init(key: Int64, rest: [Int64] = [], id: String) {
        self.key = key
        self.rest = rest
        self.id = id
    }

    private enum CodingKeys: String, CodingKey { case key, rest, id }

    /// A one-key cursor reads and writes exactly as before `rest` existed.
    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        key = try values.decode(Int64.self, forKey: .key)
        rest = try values.decodeIfPresent([Int64].self, forKey: .rest) ?? []
        id = try values.decode(String.self, forKey: .id)
    }

    public func encode(to encoder: any Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(key, forKey: .key)
        if !rest.isEmpty { try values.encode(rest, forKey: .rest) }
        try values.encode(id, forKey: .id)
    }
}

/// One page of a windowed query.
public struct ItemPage: Hashable, Sendable {
    public var rows: [LayoutRow]
    /// How many items match the filter in total.
    public var total: Int
    /// Nil on the last page.
    public var next: PageCursor?
}

/// A collection.
public struct CollectionRecord: Hashable, Sendable, Identifiable {
    public var id: CollectionID
    public var name: String
    public var parentID: CollectionID?
    public var position: Double
    public var itemCount: Int
    public var rev: Int64
}

/// A tag.
public struct TagRecord: Hashable, Sendable, Identifiable {
    public var id: TagID
    public var name: String
    public var itemCount: Int
    public var rev: Int64
}

/// One row of the change feed.
public struct Change: Hashable, Sendable {
    public var seq: Int64
    /// The table, such as `items` or `collection_items`.
    public var entity: String
    /// The row key; composite keys are joined with `/`.
    public var entityID: String
    public var op: Op
    public var clientID: ClientID
    public var activityID: ActivityID
    public var at: Date

    public enum Op: String, Hashable, Sendable {
        case upsert, delete
    }
}

/// A position in the change feed. The epoch changes whenever the library is restored from a
/// snapshot (which rewinds the feed); a cursor from another epoch is refused with
/// `cursorExpired`. Opaque to clients; `token` is safe to send over the wire.
public struct FeedCursor: Hashable, Sendable, Codable {
    public let epoch: String
    public let seq: Int64

    public init(epoch: String, seq: Int64) {
        self.epoch = epoch
        self.seq = seq
    }

    public var token: String {
        (try? JSONEncoder().encode(self))?.base64EncodedString() ?? ""
    }

    public init?(token: String) {
        guard let data = Data(base64Encoded: token),
            let cursor = try? JSONDecoder().decode(FeedCursor.self, from: data)
        else { return nil }
        self = cursor
    }
}

/// A slice of the change feed.
public struct ChangeBatch: Hashable, Sendable {
    public var changes: [Change]
    /// Pass back as `after` to continue. Advances past skipped (excluded) rows too.
    public var cursor: FeedCursor
    public var hasMore: Bool
}

/// An activity log entry (the inverse itself stays internal).
public struct ActivityRecord: Hashable, Sendable, Identifiable {
    public var id: ActivityID
    public var batchID: BatchID
    public var clientID: ClientID
    /// The client's kind and name when the activity was written; nil before contract 0.10.0.
    public var clientKind: String? = nil
    public var clientName: String? = nil
    public var kind: String
    public var summary: String?
    /// What the change touched; nil before contract 0.10.0.
    public var touched: API.ActivityTouched? = nil
    public var at: Date
    public var undoes: ActivityID?
    /// On an undo: the command and sentence of what it reversed, copied when it was recorded.
    public var undoesCommand: String? = nil
    public var undoesSummary: String? = nil
    public var undoneBy: ActivityID?
    /// How many items this activity deleted forever.
    public var deleted: Int? = nil
    /// How many boards it deleted forever.
    public var deletedBoards: Int? = nil
    /// Why `undo` refuses it (`deleted_forever`, `needs_deleted_item`, `needs_deleted_board`), nil
    /// while it can be undone.
    public var cannotUndo: String? = nil
    /// Set on a read (contract 0.14.0): how many calls were merged and how many items returned.
    public var read: API.ActivityRead? = nil
}

extension Date {
    var millis: Int64 { Int64((timeIntervalSince1970 * 1000).rounded()) }
    init(millis: Int64) { self.init(timeIntervalSince1970: Double(millis) / 1000) }
}

extension SQLValue {
    static func of(_ value: (some DatabaseValueConvertible)?) -> SQLValue {
        SQLValue(value?.databaseValue ?? .null)
    }
}
