import Foundation
import SquurlModels

// Inputs and outcomes for the command bus (Core API version 0). The store keeps its own types;
// SquurlCore maps them to and from the generated `API` types.

/// The user-editable details an add or upsert may carry.
public struct ItemDetails: Sendable, Hashable {
    public var title: String?
    public var note: String?
    public var sourceURL: String?
    public var sourceTitle: String?
    public var author: String?
    public var capturedAt: Date?

    public init(
        title: String? = nil, note: String? = nil, sourceURL: String? = nil,
        sourceTitle: String? = nil, author: String? = nil, capturedAt: Date? = nil
    ) {
        self.title = title
        self.note = note
        self.sourceURL = sourceURL
        self.sourceTitle = sourceTitle
        self.author = author
        self.capturedAt = capturedAt
    }
}

/// What a new item is made from.
public enum NewItemContent: Sendable, Hashable {
    /// A regular file, copied into the library (symbolic links are resolved first).
    case file(URL)
    /// Inline bytes with their MIME type.
    case data(Data, mime: String, fileName: String?)
    /// A web page. Nothing is fetched here; a later lane adds the fetch as a job.
    case url(String)
    /// A text note.
    case note(String)
}

/// One item to add.
public struct NewItem: Sendable, Hashable {
    public var content: NewItemContent
    public var details: ItemDetails
    /// For a file: folders it must lie inside. Checked on the opened file (symbolic links
    /// resolved), so it cannot be swapped between the check and the read. Nil: anywhere.
    public var fileRoots: [URL]?
    /// For a file: it was found in a folder that is brought in, at just this path. Should any part of
    /// the path be a symbolic link by now, or its contents be in iCloud alone, it is not read.
    public var isFound = false
    /// For a file that lies under a name of ours: what it is called, or that nobody knows.
    var fileName: String??
    /// For a link: the picture of its page that came with it.
    public var picture: NewLinkPicture?
    /// Its bytes are not the person's own file: another program sent them, or they were downloaded.
    /// They are stored under the ending they bear out, with macOS's note of where they came from,
    /// and no program is taken (`FileKinds`, `FromElsewhere`).
    public var isFromElsewhere: Bool

    public init(
        _ content: NewItemContent, details: ItemDetails = ItemDetails(), fileRoots: [URL]? = nil,
        picture: NewLinkPicture? = nil, isFromElsewhere: Bool = false
    ) {
        self.content = content
        self.details = details
        self.fileRoots = fileRoots
        self.picture = picture
        self.isFromElsewhere = isFromElsewhere
    }
}

/// The outcome of one input of `addItems`.
public enum ItemAddOutcome: Sendable, Hashable {
    case added(ItemID)
    /// The same bytes, URL or note text is already in the library, and for bytes its original
    /// holds them now. `putBack` says when that took putting them back (internal to the Mac
    /// core, not on the wire).
    case duplicate(ItemID, trashed: Bool, hidden: Bool, putBack: PutBack? = nil)
    case failed(StoreError)
}

/// Changes to an item's details: `.keep` leaves a field, `.set(nil)` clears it.
public struct ItemDetailsPatch: Sendable, Hashable {
    public var title: Edit<String?> = .keep
    public var note: Edit<String?> = .keep
    public var sourceURL: Edit<String?> = .keep
    public var sourceTitle: Edit<String?> = .keep
    public var author: Edit<String?> = .keep
    public var capturedAt: Edit<Date?> = .keep
    /// Takes away the picture a link carries.
    public var removesPicture = false

    public init(
        title: Edit<String?> = .keep, note: Edit<String?> = .keep,
        sourceURL: Edit<String?> = .keep, sourceTitle: Edit<String?> = .keep,
        author: Edit<String?> = .keep, capturedAt: Edit<Date?> = .keep,
        removesPicture: Bool = false
    ) {
        self.title = title
        self.note = note
        self.sourceURL = sourceURL
        self.sourceTitle = sourceTitle
        self.author = author
        self.capturedAt = capturedAt
        self.removesPicture = removesPicture
    }
}

/// Trash or hide.
public enum ItemStateFlag: Sendable, Hashable {
    case trashed, hidden

    var column: String { self == .trashed ? "trashed_at" : "hidden_at" }
}

/// What a trash, restore, hide or unhide did.
public struct ItemStateChange: Sendable, Hashable {
    public var changed: [ItemID]
    /// Already in the requested state.
    public var unchanged: [ItemID]
    public var missing: [ItemID]
    public var activity: ActivityID?
}

/// Item counts by state.
public struct LibraryCounts: Sendable, Hashable {
    /// Not hidden and not trashed.
    public var library: Int
    public var hidden: Int
    public var trashed: Int
    public var collections: Int
    public var tags: Int
}

/// A collection with everything the API shows.
public struct CollectionInfo: Sendable, Hashable, Identifiable {
    public var id: CollectionID
    public var name: String
    public var parentID: CollectionID?
    public var position: Double
    public var color: String?
    public var coverItemID: ItemID?
    /// Members that are not trashed.
    public var itemCount: Int
    /// How many of those are hidden themselves.
    public var hiddenItems: Int
    /// When the collection was hidden; nil for one that is not, also where the one around it is.
    public var hiddenAt: Date?
    public var createdAt: Date
    public var updatedAt: Date
    public var rev: Int64
}

/// Changes to a collection. A name cannot be cleared; `parent: .set(nil)` moves it to the top.
public struct CollectionPatch: Sendable, Hashable {
    public var name: String?
    public var parent: Edit<CollectionID?> = .keep
    public var color: Edit<String?> = .keep
    public var cover: Edit<ItemID?> = .keep
    public var position: Double?

    public init(
        name: String? = nil, parent: Edit<CollectionID?> = .keep, color: Edit<String?> = .keep,
        cover: Edit<ItemID?> = .keep, position: Double? = nil
    ) {
        self.name = name
        self.parent = parent
        self.color = color
        self.cover = cover
        self.position = position
    }
}

/// What adding items to a collection did.
public struct CollectionAddition: Sendable, Hashable {
    public var added: Int
    public var alreadyPresent: Int
    public var missing: [ItemID]
    public var activity: ActivityID?
}

/// What removing items from a collection (or a tag from items) did.
public struct Removal: Sendable, Hashable {
    public var removed: Int
    /// Not in the collection, or not tagged.
    public var absent: Int
    public var activity: ActivityID?
}

/// A tag with everything the API shows.
public struct TagInfo: Sendable, Hashable, Identifiable {
    public var id: TagID
    public var name: String
    public var color: String?
    /// Tagged items that are not trashed.
    public var itemCount: Int
    public var createdAt: Date
    public var rev: Int64
}

/// What tagging by name did.
public struct Tagging: Sendable, Hashable {
    public var tag: TagID
    /// The tag did not exist before, as far as whoever asked can know.
    public var created: Bool
    /// The name and time of one that an agent did not know of: as it gave it, and now.
    public var newAs: NewTag? = nil

    public struct NewTag: Sendable, Hashable {
        public var name: String
        public var at: Date
    }
    public var added: Int
    public var alreadyTagged: Int
    public var missing: [ItemID]
    public var activity: ActivityID?
}

/// One page of the activity log.
public struct ActivityPage: Sendable, Hashable {
    public var activities: [ActivityRecord]
    public var hasMore: Bool
}

/// What to undo.
public enum UndoTarget: Sendable, Hashable {
    case activity(ActivityID)
    /// Every not-yet-undone activity in the batch, newest first.
    case batch(BatchID)
}

/// One undone activity and the activity that records its undo.
public struct UndoStep: Sendable, Hashable {
    public var undone: ActivityID
    public var activity: ActivityID
}

/// One record of `upsert(system:records:)`.
public struct UpsertInput: Sendable, Hashable {
    public var externalID: String
    public var externalURL: String?
    public var item: NewItem
    public var tags: [String]

    public init(externalID: String, externalURL: String? = nil, item: NewItem, tags: [String] = [])
    {
        self.externalID = externalID
        self.externalURL = externalURL
        self.item = item
        self.tags = tags
    }
}

/// The outcome of one upsert record.
public enum UpsertOutcome: Sendable, Hashable {
    public enum Conflict: String, Sendable, Hashable {
        /// Changed in Squurl since the last upsert, or already here before this record named it.
        case editedLocally = "edited_locally"
        /// The content belongs to an item linked to another record of the same system.
        case linkedElsewhere = "linked_elsewhere"
    }

    case created(ItemID)
    case updated(ItemID)
    case unchanged(ItemID)
    case conflict(ItemID, Conflict)
    case failed(StoreError)
}

/// What one activity changed, for a `changes` event.
public struct ActivityChanges: Sendable, Hashable {
    /// Tables written.
    public var tables: Set<String>
    /// Items touched, in feed order.
    public var itemIDs: [ItemID]
    /// The feed position after the write.
    public var cursor: FeedCursor
}

/// One committed activity in the change feed, for a `changes` event.
public struct FeedActivity: Sendable, Hashable {
    public var activity: ActivityID
    public var client: ClientID
    /// Tables written.
    public var tables: Set<String>
    /// Items touched, in feed order.
    public var itemIDs: [ItemID]
    /// The feed position right after this activity.
    public var cursor: FeedCursor
}

extension PageCursor {
    /// A cursor at a sort key and id, for hosts that keep their own query cursors.
    public init(sortKey: Int64, id: String) { self.init(key: sortKey, id: id) }
    public var sortKey: Int64 { key }
    public var lastID: String { id }
}
