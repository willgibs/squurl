import Foundation
import SquurlModels

/// Errors the store reports. Messages are for logs; clients switch on the case.
public enum StoreError: Error, Hashable, Sendable {
    /// The library was written by a newer Squurl. Nothing was changed.
    case newerFormat(found: Int, supported: Int)
    /// The folder is not a Squurl library (no readable `library.json`).
    case notALibrary(String)
    /// Something already exists where a new library was to be created.
    case alreadyExists(String)
    /// `PRAGMA quick_check` reported problems. Offer a snapshot restore.
    case integrityCheckFailed([String])
    /// A snapshot was written but did not pass its check, so it was not kept.
    case snapshotNotWhole
    /// The disk has no room left for what opening the library writes.
    case diskFull
    /// The library is on a disk that can only be read. Nothing was changed.
    case diskReadOnly
    /// The disk has not enough room for a snapshot (the bytes one needs are attached).
    case noRoomForCopy(Int64)
    /// A record the operation needs does not exist.
    case notFound(String)
    /// Collections nest one level only.
    case nestingTooDeep
    /// The rows an undo would restore were changed since; nothing was applied.
    case undoConflict(String)
    /// The same, of a record that has a name of its own: what to tell the person was changed.
    case undoChanged(table: String, id: String, column: String)
    /// The work was stopped before this input was read, or before what it brought was written.
    case stopped
    /// Another client added rows on top of what the undo would remove; `force` removes them too.
    case undoDependsOnLater(String)
    /// An update named a revision the record has moved past (the current one is attached).
    case staleRevision(Int64)
    /// The item with this id has another note than the one a new note was written over.
    case changedSinceSave(String)
    /// Another record already has this name (its id is attached).
    case nameTaken(String)
    /// None of the named items exist, so nothing was changed (their ids are attached).
    case itemsMissing([String])
    /// A reorder did not name exactly one level's collections; nothing was changed.
    case siblingsChanged
    /// The activity has already been undone.
    case alreadyUndone(String)
    /// The activity can never be undone: it deleted items forever (`deleted_forever`) or changed
    /// an item deleted forever since (`needs_deleted_item`).
    case cannotUndo(activity: String, reason: String)
    /// A board in the trash is read, not changed (its id is attached).
    case boardInTrash(String)
    /// An undo would leave more things on a board than one holds (the most is attached).
    case boardFull(Int)
    /// This agent has changed as many things on boards as it may for now; nothing was changed.
    case boardAllowanceSpent(retryAfterMs: Int)
    /// A change would leave more characters in the texts of a board than they hold together (the
    /// most is attached).
    case boardFullOfWords(Int)
    /// The item has no picture to point at a part of (its id is attached).
    case noPicture(String)
    /// A detail's place is outside the picture, or names a page or a moment the item does not have.
    case placeRefused([API.ValidationIssue])
    /// A kept search asks for nothing, for something twice, for a day that is none, or for an order
    /// it cannot have.
    case searchRefused([API.ValidationIssue])
    /// A change would leave more details on an item than one holds (the most is attached).
    case detailsFull(Int)
    /// A change would leave more characters in the words of an item's details than they hold
    /// together (the most is attached).
    case detailsFullOfWords(Int)
    /// Invalid input, such as an empty name.
    case invalid(String)
    /// The batch already holds another client's activities; nothing was written.
    case batchOfAnotherClient(String)
    /// A file input lies outside the folders the caller may add from (its name is attached).
    case outsideFileRoots(String)
    /// The file is a collection saved as one file, which is opened and is no item (`CollectionFile`).
    case collectionFile
    /// The file came from elsewhere and is a program, a script, an installer, a disk image or the
    /// location of another file (`FileKinds`).
    case program
    /// Another store (in this or another process) has the library open.
    case libraryLocked
    /// A change-feed cursor from another epoch (the library was restored since). Discard local
    /// state and read the feed again from the start.
    case cursorExpired
    /// The library's `snapshots`, `originals` or `derived` entry (its name is attached) is a
    /// symbolic link, so the library is not opened; nothing in it was changed.
    case unsafeFolder(String)
    /// Something in a library that this Mac has not known is a link that leads out of it (its path
    /// inside the library is attached), so it is not opened; nothing in it was changed.
    case leadsOut(String)
    /// The library holds something Squurl did not make (what, for the log), so it is not opened;
    /// nothing in it was changed (`OpenOptions.firstLook`).
    case notOurs(String)
    /// The library's `snapshots`, `originals` or `derived` entry is a plain file, not a folder.
    case folderIsAFile(String)
    /// The entry is a folder this user cannot read and write. Who owns it is not a reason.
    case folderNotUsable(String)
    /// The store is closed.
    case closed
    /// Internal: a table missing from the schema key map.
    case unknownTable(String)
}

extension StoreError: CustomStringConvertible {
    /// `unsafeFolder`, `folderIsAFile` and `folderNotUsable` read as a sentence, since the open
    /// failure reaches the window and the log. A case that holds what a person called something says
    /// only which it is: every program of theirs can read the log. The others read as Swift prints an
    /// enum case (its name and payload).
    public var description: String {
        switch self {
        case .unsafeFolder(let name): return "the \(name) folder is a symbolic link"
        // What it is called is somebody's, and no word for the log.
        case .leadsOut: return "a link in the library leads out of it"
        case .folderIsAFile(let name): return "there is a file where the \(name) folder should be"
        case .folderNotUsable(let name): return "Squurl cannot read and write the \(name) folder"
        case .notOurs(let what): return "the library holds \(what), which Squurl did not make"
        case .notALibrary: return "notALibrary"
        case .alreadyExists: return "alreadyExists"
        case .outsideFileRoots: return "outsideFileRoots"
        case .snapshotNotWhole: return "snapshotNotWhole"
        case .diskFull: return "diskFull"
        case .diskReadOnly: return "diskReadOnly"
        case .stopped: return "stopped"
        case .noRoomForCopy(let bytes): return "noRoomForCopy(\(bytes))"
        case .nestingTooDeep: return "nestingTooDeep"
        case .siblingsChanged: return "siblingsChanged"
        case .collectionFile: return "collectionFile"
        case .program: return "program"
        case .libraryLocked: return "libraryLocked"
        case .cursorExpired: return "cursorExpired"
        case .closed: return "closed"
        default:
            guard let child = Mirror(reflecting: self).children.first, let label = child.label
            else { return "StoreError" }
            let payload = String(reflecting: child.value)
            return payload.hasPrefix("(") ? label + payload : "\(label)(\(payload))"
        }
    }
}
