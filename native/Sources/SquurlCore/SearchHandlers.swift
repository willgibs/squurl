import Foundation
import SquurlModels
import SquurlStore

/// The commands of kept searches (packages/api/README.md, "Kept searches").
enum SearchHandlers {
    static func list(_ call: Call, _: API.SearchesListParams) async throws -> API.SearchesListResult
    {
        API.SearchesListResult(
            searches: try await call.store.keptSearches(for: call.seer).map(API.KeptSearch.init))
    }

    static func create(_ call: Call, _ params: API.SearchesCreateParams) async throws
        -> API.SearchResult
    {
        try mustBeAPerson(call)
        let change = try await call.store.keepSearch(
            named: params.name, words: params.words, conditions: params.conditions,
            sort: params.sort, context: call.context)
        return answer(call, change)
    }

    static func update(_ call: Call, _ params: API.SearchesUpdateParams) async throws
        -> API.SearchResult
    {
        try mustBeAPerson(call)
        let change = try await call.store.updateSearch(
            params.id,
            SearchPatch(
                name: params.name, words: edit(params.words), conditions: params.conditions,
                sort: edit(params.sort)),
            expectedRev: params.expectedRev.map(Int64.init), context: call.context)
        return answer(call, change)
    }

    static func reorder(_ call: Call, _ params: API.SearchesReorderParams) async throws
        -> API.SearchesReorderResult
    {
        try mustBeAPerson(call)
        let activity = try await call.store.reorderSearches(params.ids, context: call.context)
        call.wrote(activity)
        return API.SearchesReorderResult(activityId: activity)
    }

    static func delete(_ call: Call, _ params: API.SearchesDeleteParams) async throws
        -> API.SearchesDeleteResult
    {
        try mustBeAPerson(call)
        guard let activity = try await call.store.deleteSearch(params.id, context: call.context)
        else { throw CoreError(.internal, "the change was not recorded") }
        call.wrote(activity)
        return API.SearchesDeleteResult(activityId: activity)
    }

    /// A kept search goes on by itself, so a person makes it, whatever another client's scopes.
    private static func mustBeAPerson(_ call: Call) throws {
        guard call.isPrivileged else {
            throw CoreError.scopeDenied(
                "only the app and the command line change kept searches", reason: "person_only")
        }
    }

    private static func answer(_ call: Call, _ change: SearchChange) -> API.SearchResult {
        call.wrote(change.activity)
        return API.SearchResult(search: API.KeptSearch(change.search), activityId: change.activity)
    }
}

extension API.KeptSearch {
    init(_ record: SearchRecord) {
        self.init(
            id: record.id, name: record.name, words: record.words, conditions: record.conditions,
            sort: record.sort, position: record.position, createdAt: record.createdAt,
            updatedAt: record.updatedAt, rev: Int(record.rev), filter: record.filter,
            likeId: record.likeID, newer: record.isNewer ? true : nil)
    }
}
