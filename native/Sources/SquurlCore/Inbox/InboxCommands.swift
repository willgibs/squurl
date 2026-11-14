import Darwin
import Foundation
import SquurlModels
import SquurlSpool

/// An Inbox command refused, as the API error the service layer answers with.
public struct InboxCommandError: Error, Hashable, Sendable {
    public let error: API.ApiError
}

/// What `inbox.failed`, `inbox.retry` and `inbox.discard` do, in their contract shapes. The
/// service layer's dispatcher (a later lane) answers those commands with these; only the
/// interface holds the settings scope they need.
extension InboxImporter {
    /// `inbox.failed`: the failed entries, newest first, at most 1,000.
    public func failed(_: API.InboxFailedParams = API.InboxFailedParams()) throws(InboxCommandError)
        -> API.InboxFailedResult
    {
        do {
            return API.InboxFailedResult(entries: try spool.failedEntries())
        } catch {
            throw Self.refusal(error, id: nil)
        }
    }

    /// `inbox.retry`: moves the entry back to `new/` and asks for a scan. NOT_FOUND when
    /// `failed/` has no entry with this id.
    public func retry(_ params: API.InboxEntryParams) throws(InboxCommandError)
        -> API.InboxRetryResult
    {
        do {
            try spool.retry(params.id)
        } catch {
            throw Self.refusal(error, id: params.id)
        }
        wake()
        return API.InboxRetryResult(status: "queued")
    }

    /// `inbox.discard`: deletes `failed/<id>` and everything in it for good, and nothing else
    /// (a link there is removed, not followed). NOT_FOUND when there is no such entry.
    public func discard(_ params: API.InboxEntryParams) throws(InboxCommandError)
        -> API.InboxDiscardResult
    {
        do {
            try spool.discard(params.id)
        } catch {
            throw Self.refusal(error, id: params.id)
        }
        return API.InboxDiscardResult()
    }

    private static func refusal(_ error: SpoolIOError, id: String?) -> InboxCommandError {
        if error.code == ENOENT, let id {
            return InboxCommandError(
                error: CoreError(
                    .notFound, "no failed Inbox entry \(id)", details: ["id": .string(id)]
                )
                .error)
        }
        return InboxCommandError(
            error: CoreError(.internal, "the Inbox folder could not be read").error)
    }
}
