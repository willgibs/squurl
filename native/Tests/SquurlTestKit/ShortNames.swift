import Foundation
import SquurlModels
import SquurlStore

// Short names for what a test sets up, each over the function that the app itself calls, so that a
// test proves what people run. One that names something that is not there throws.

private func all(_ missing: [ItemID]) throws {
    if let first = missing.first { throw StoreError.notFound(first.rawValue) }
}

extension LibraryStore {
    public func addItem(
        fromFile url: URL, options: ItemDetails = ItemDetails(), measure: MediaMeasure? = nil,
        context: MutationContext? = nil
    ) async throws -> AddItemResult {
        let item = NewItem(.file(url), details: options)
        switch try await addItems([item], measure: measure, context: context).outcomes[0] {
        case .added(let id): return .added(id)
        case .duplicate(let id, let trashed, _, _):
            return trashed ? .duplicateInTrash(id) : .duplicate(id)
        case .failed(let error): throw error
        }
    }

    public func updateItem(
        _ id: ItemID, _ patch: ItemDetailsPatch, context: MutationContext? = nil
    ) async throws {
        _ = try await updateItemDetails(id, patch, context: context)
    }

    public func trash(_ ids: [ItemID], context: MutationContext? = nil) async throws {
        try all(await setItemState(.trashed, true, ids: ids, context: context).missing)
    }

    public func restore(_ ids: [ItemID], context: MutationContext? = nil) async throws {
        try all(await setItemState(.trashed, false, ids: ids, context: context).missing)
    }

    public func setHidden(
        _ ids: [ItemID], _ hidden: Bool, context: MutationContext? = nil
    ) async throws {
        try all(await setItemState(.hidden, hidden, ids: ids, context: context).missing)
    }

    public func createCollection(
        named name: String, parent: CollectionID? = nil, context: MutationContext? = nil
    ) async throws -> CollectionID {
        try await createCollection(named: name, parent: parent, color: nil, context: context).0
    }

    public func renameCollection(
        _ id: CollectionID, to name: String, context: MutationContext? = nil
    ) async throws {
        _ = try await updateCollection(id, CollectionPatch(name: name), context: context)
    }

    public func addItems(
        _ ids: [ItemID], to collection: CollectionID, context: MutationContext? = nil
    ) async throws {
        try all(await addToCollection(ids, collection, context: context).missing)
    }

    public func removeItems(
        _ ids: [ItemID], from collection: CollectionID, context: MutationContext? = nil
    ) async throws {
        _ = try await removeFromCollection(ids, collection, context: context)
    }

    @discardableResult
    public func addTag(
        named name: String, to ids: [ItemID], origin: TagOrigin = .user,
        confidence: Double? = nil, context: MutationContext? = nil
    ) async throws -> TagID {
        let tagging = try await tagItems(
            named: name, ids, origin: origin, confidence: confidence, context: context)
        try all(tagging.missing)
        return tagging.tag
    }

    public func removeTag(
        _ tag: TagID, from ids: [ItemID], context: MutationContext? = nil
    ) async throws {
        _ = try await untagItems(tag, ids, context: context)
    }
}
