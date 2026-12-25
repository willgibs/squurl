import Foundation
import SquurlModels
import SquurlStore

/// The commands of descriptions (packages/api/README.md, "Descriptions").
enum DescriptionHandlers {
    static func write(_ call: Call, _ params: API.DescriptionsWriteParams) async throws
        -> API.DescriptionsWriteResult
    {
        var seen: Set<ItemID> = []
        if let twice = params.descriptions.firstIndex(where: { !seen.insert($0.id).inserted }) {
            throw CoreError.invalid(
                "an item is described twice",
                issues: [
                    API.ValidationIssue(
                        path: "$.params.descriptions[\(twice)].id",
                        message: "this item is named twice")
                ])
        }
        let (outcomes, activity) = try await call.store.writeDescriptions(
            params.descriptions.map { ($0.id, $0.words) },
            seen: Dictionary(
                uniqueKeysWithValues: params.descriptions.compactMap { given in
                    given.pictureVersion.map { (given.id, $0) }
                }), language: params.language, replace: params.replace ?? false,
            asPerson: call.caller.kind == .app,
            context: call.context)
        call.wrote(activity)
        return API.DescriptionsWriteResult(outcomes: outcomes, activityId: activity)
    }

    static func removeAll(_ call: Call, _: API.DescriptionsRemoveAllParams) async throws
        -> API.DescriptionsRemoveAllResult
    {
        guard call.caller.kind == .app || call.caller.kind == .cli else {
            throw CoreError.scopeDenied(
                "only the app and the command line remove every description", reason: "person_only")
        }
        let (removed, left, activity) = try await call.store.removeDescriptions(
            context: call.context)
        call.wrote(activity)
        return API.DescriptionsRemoveAllResult(
            removed: removed, left: left, activityId: activity)
    }
}
