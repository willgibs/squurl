import Foundation

/// Errors the store reports. Messages are for logs; clients switch on the case.
public enum StoreError: Error, Equatable, Sendable {
    /// The library was written by a newer Squurl. Nothing was changed.
    case newerFormat(found: Int, supported: Int)
    /// The folder is not a Squurl library (no readable `library.json`).
    case notALibrary(String)
    /// Something already exists where a new library was to be created.
    case alreadyExists(String)
    /// `PRAGMA quick_check` reported problems. Offer a snapshot restore.
    case integrityCheckFailed([String])
    /// A record the operation needs does not exist.
    case notFound(String)
    /// Collections nest one level only.
    case nestingTooDeep
    /// The rows an undo would restore were changed since; nothing was applied.
    case undoConflict(String)
    /// The activity has already been undone.
    case alreadyUndone(String)
    /// Invalid input, such as an empty name.
    case invalid(String)
    /// Another store (in this or another process) has the library open.
    case libraryLocked
    /// A change-feed cursor from another epoch (the library was restored since). Discard local
    /// state and read the feed again from the start.
    case cursorExpired
    /// The store is closed.
    case closed
    /// Internal: a table missing from the schema key map.
    case unknownTable(String)
}
