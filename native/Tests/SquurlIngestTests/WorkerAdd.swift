import Foundation
import SquurlModels
import SquurlStore
import SquurlTestKit

@testable import SquurlIngest

extension IngestWorker {
    /// Adds a file and queues what is done with it, as the app does once an add is answered.
    public func add(
        file: URL, options: ItemDetails = ItemDetails(), context: MutationContext? = nil
    ) async throws -> AddItemResult {
        let result = try await store.addItem(
            fromFile: file, options: options, measure: measure, context: context)
        if case .added(let id) = result { try await enqueue([id]) }
        return result
    }
}
