import Foundation
import SquurlModels
import SquurlStore

/// The commands of details (packages/api/README.md, "Details").
enum DetailHandlers {
    static func add(_ call: Call, _ params: API.DetailsAddParams) async throws
        -> API.DetailsAddResult
    {
        let change = try await named("item", params.itemId.rawValue) {
            try await call.store.addDetail(
                to: params.itemId, at: DetailPlace(params.place), words: params.words,
                context: call.context)
        }
        call.wrote(change.activity)
        return API.DetailsAddResult(
            itemId: change.detail.itemID, detail: API.ItemDetail(change.detail),
            activityId: try recorded(change))
    }

    static func update(_ call: Call, _ params: API.DetailsUpdateParams) async throws
        -> API.DetailsUpdateResult
    {
        let change = try await named("detail", params.id.rawValue) {
            try await call.store.updateDetail(
                params.id, place: params.place.map(DetailPlace.init), words: edit(params.words),
                expectedRev: params.expectedRev.map(Int64.init), context: call.context)
        }
        call.wrote(change.activity)
        return API.DetailsUpdateResult(
            itemId: change.detail.itemID, detail: API.ItemDetail(change.detail),
            activityId: change.activity)
    }

    static func remove(_ call: Call, _ params: API.DetailsRemoveParams) async throws
        -> API.DetailsRemoveResult
    {
        let change = try await named("detail", params.id.rawValue) {
            try await call.store.removeDetail(params.id, context: call.context)
        }
        call.wrote(change.activity)
        return API.DetailsRemoveResult(
            itemId: change.detail.itemID, activityId: try recorded(change))
    }

    /// The change, where NOT_FOUND says what does not exist.
    private static func named(
        _ what: String, _ id: String, _ change: () async throws -> DetailChange
    ) async throws -> DetailChange {
        do {
            return try await change()
        } catch StoreError.notFound {
            throw CoreError.notFound(what, id)
        }
    }

    /// Making a detail and removing one always change something.
    private static func recorded(_ change: DetailChange) throws -> ActivityID {
        guard let activity = change.activity else {
            throw CoreError(.internal, "the change was not recorded")
        }
        return activity
    }
}
