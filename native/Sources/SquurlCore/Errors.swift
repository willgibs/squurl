import Foundation
import GRDB
import SquurlModels
import SquurlStore

/// An API error a handler raises on purpose.
struct CoreError: Error {
    let error: API.ApiError

    init(
        _ code: API.ErrorCode, _ message: String, details: [String: API.JSONValue]? = nil,
        retryable: Bool? = nil, issues: [API.ValidationIssue]? = nil
    ) {
        error = API.ApiError(
            code: code, message: String(message.unicodeScalars.prefix(2000)), retryable: retryable,
            issues: issues, details: details)
    }

    init(_ error: API.ApiError) { self.error = error }

    static func notFound(_ what: String, _ id: String) -> CoreError {
        CoreError(.notFound, "\(what) \(id) does not exist", details: ["id": .string(id)])
    }

    static func scopeDenied(_ message: String, reason: String? = nil, scope: API.Scope? = nil)
        -> CoreError
    {
        var details: [String: API.JSONValue] = [:]
        if let reason { details["reason"] = .string(reason) }
        if let scope { details["scope"] = .string(scope.rawValue) }
        return CoreError(.scopeDenied, message, details: details.isEmpty ? nil : details)
    }

    /// The client was allowed before the words the person agreed to named boards.
    static let boardsNotAllowed = scopeDenied(
        "this client may not see or change boards until the person allows it in Squurl Settings › Agents",
        reason: "boards_not_allowed")

    static func invalid(_ message: String, issues: [API.ValidationIssue]) -> CoreError {
        let trimmed = issues.prefix(100).map {
            API.ValidationIssue(
                path: String($0.path.unicodeScalars.prefix(500)),
                message: String($0.message.unicodeScalars.prefix(500)))
        }
        return CoreError(.invalid, message, issues: Array(trimmed))
    }
}

extension Core {
    /// Maps anything a handler throws to an API error (README, "Store errors to API codes").
    /// INTERNAL errors carry no paths or SQL; the detail goes to the log only.
    func apiError(_ error: any Error, command: String) -> API.ApiError {
        switch error {
        case let error as CoreError: return error.error
        case let error as StoreError: return Self.apiError(error) ?? internalError(error, command)
        case let error as DatabaseError
        where error.resultCode == .SQLITE_BUSY || error.resultCode == .SQLITE_LOCKED:
            return CoreError(.libraryLocked, "the library is busy; try again", retryable: true)
                .error
        case let error as DatabaseError where error.resultCode == .SQLITE_CORRUPT:
            store.hasMetDamage()
            return internalError(error, command)
        default: return internalError(error, command)
        }
    }

    private func internalError(_ error: any Error, _ command: String) -> API.ApiError {
        log("\(command): internal error: \(String(reflecting: error))")
        return CoreError(.internal, "\(command) failed inside the core").error
    }

    /// The API error for a store error, or nil for one that is a core bug (INTERNAL).
    static func apiError(_ error: StoreError) -> API.ApiError? {
        func conflict(_ reason: String, _ message: String, _ extra: [String: API.JSONValue] = [:])
            -> API.ApiError
        {
            var details = extra
            details["reason"] = .string(reason)
            return CoreError(.conflict, message, details: details).error
        }
        switch error {
        case .notFound(let what): return CoreError(.notFound, "not found: \(what)").error
        case .itemsMissing(let ids):
            return CoreError(
                .notFound, "none of the items exist; nothing was changed",
                details: ["missing": .array(ids.map(API.JSONValue.string))]
            ).error
        case .invalid(let message): return CoreError(.invalid, message).error
        case .stopped: return CoreError(.invalid, "stopped before this input was read").error
        case .batchOfAnotherClient(let batch):
            return CoreError.scopeDenied(
                "batch \(batch) belongs to another client; use a batch id of your own",
                reason: "not_own_batch"
            ).error
        case .outsideFileRoots(let name):
            return CoreError.scopeDenied(
                "\(name) is outside the folders this client may add from"
            ).error
        case .collectionFile:
            return CoreError(
                .invalid,
                "a collection saved as a file is no item; open it in Squurl to add it",
                details: ["reason": .string(CollectionFile.reason)]
            ).error
        case .program:
            return CoreError(
                .invalid,
                "a program, script, installer, disk image or file location is not saved from another app; send a picture, a video, a PDF or a link",
                details: ["reason": .string(FileKinds.programReason)]
            ).error
        case .nestingTooDeep: return conflict("nesting", "this collection cannot be put there")
        case .siblingsChanged:
            return conflict("siblings_changed", "ids are not exactly that level’s collections")
        case .alreadyUndone(let id): return conflict("already_undone", "\(id) is already undone")
        case .cannotUndo(let id, let reason):
            let message =
                switch reason {
                case "deleted_forever": "\(id) deleted something forever; it cannot be undone"
                case "needs_deleted_board":
                    "\(id) changed a board that has since been deleted forever"
                case "bring_in_again":
                    "\(id) took back folders that were brought in; bring them in again instead"
                case "nothing_to_undo":
                    "\(id) is a read; it changed nothing, so there is nothing to undo"
                default: "\(id) changed an item that has since been deleted forever"
                }
            return conflict(reason, message)
        case .undoConflict(let what):
            return conflict("changed_since", "the records were edited since: \(what)")
        case .changedSinceSave(let id):
            return CoreError(
                .conflict, "the note was changed since",
                details: ["reason": .string("changed_since"), "itemId": .string(id)]
            ).error
        case .undoChanged(let table, let id, let column):
            let noun = ["items": "itemId", "collections": "collectionId"][table] ?? "boardId"
            return CoreError(
                .conflict, "the records were edited since: \(table).\(column) changed since",
                details: ["reason": .string("changed_since"), noun: .string(id)]
            ).error
        case .undoDependsOnLater(let what):
            return conflict(
                "depends_on_later", "another client added to what the undo removes: \(what)")
        case .boardInTrash(let id):
            return conflict(
                "in_trash", "board \(id) is in the Trash; restore it first", ["id": .string(id)])
        case .boardFull(let most):
            return conflict(
                "board_full", "a board holds at most \(most) things",
                ["of": .string("things"), "limit": .number(Double(most))])
        case .boardAllowanceSpent(let ms):
            return CoreError(
                .rateLimited,
                "this client has changed as much on boards as it may for now; wait \(ms) ms",
                details: [
                    "reason": .string("board_changes"), "retryAfterMs": .number(Double(ms)),
                ], retryable: true
            ).error
        case .boardFullOfWords(let most):
            return conflict(
                "board_full", "the texts of a board hold at most \(most) characters together",
                ["of": .string("words"), "limit": .number(Double(most))])
        case .noPicture(let id):
            return conflict("no_picture", "item \(id) has no picture to point at")
        case .placeRefused(let issues):
            return CoreError.invalid("the place is not one on this picture", issues: issues).error
        case .searchRefused(let issues):
            return CoreError.invalid("the search cannot be kept like this", issues: issues).error
        case .detailsFull(let most):
            return conflict(
                "details_full", "an item holds at most \(most) details",
                ["of": .string("details"), "limit": .number(Double(most))])
        case .detailsFullOfWords(let most):
            return conflict(
                "details_full",
                "the words of an item’s details hold at most \(most) characters together",
                ["of": .string("words"), "limit": .number(Double(most))])
        case .staleRevision(let rev):
            return conflict(
                "stale_rev", "the record is at revision \(rev)", ["rev": .number(Double(rev))])
        case .nameTaken(let id):
            return conflict(
                "name_taken", "another record has that name", ["existingId": .string(id)])
        case .cursorExpired:
            return CoreError(.cursorExpired, "the cursor can no longer be used; start again").error
        case .libraryLocked, .closed:
            return CoreError(.libraryLocked, "the library is busy; try again", retryable: true)
                .error
        case .newerFormat, .notALibrary, .notOurs, .integrityCheckFailed, .alreadyExists,
            .unsafeFolder,
            .folderIsAFile, .folderNotUsable, .snapshotNotWhole, .noRoomForCopy, .diskFull,
            .diskReadOnly, .leadsOut, .unknownTable:
            return nil
        }
    }
}
