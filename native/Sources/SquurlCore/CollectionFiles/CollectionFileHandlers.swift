import SquurlModels

/// `collections.fileFacts` and `collections.saveFile`. They say what is private in a collection and
/// write to the person's disk, so only the app and the command line may, whatever another client's
/// scopes.
enum CollectionFileHandlers {
    private static func writer(_ call: Call, _ id: CollectionID) async throws
        -> CollectionFileWriter
    {
        guard call.caller.kind == .app || call.caller.kind == .cli else {
            throw CoreError.scopeDenied(
                "only the app and the command line save a collection as a file",
                reason: "person_only")
        }
        guard
            let writer = try await CollectionFileWriter(
                id, in: call.core.store, for: call.seer)
        else {
            throw CoreError.notFound("collection", id.rawValue)
        }
        return writer
    }

    static func facts(_ call: Call, _ params: API.CollectionsFileFactsParams) async throws
        -> API.CollectionsFileFactsResult
    {
        let writer = try await writer(call, params.id)
        return await writer.facts()
    }

    static func save(_ call: Call, _ params: API.CollectionsSaveFileParams) async throws
        -> API.CollectionsSaveFileResult
    {
        let writer = try await writer(call, params.id)
        return try await writer.save(
            to: params.path,
            CollectionFileWriter.Choice(
                notes: params.notes == true, details: params.details == true,
                descriptions: params.descriptions == true,
                places: params.places == true, replace: params.replace == true))
    }
}
