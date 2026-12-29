import Foundation
import SquurlCore
import SquurlModels

/// What is asked of the library while something is in sight: a session of its own, which begins with
/// the first picture and ends with the last. It reads items, and hears when they change.
@MainActor
final class SightLibrary {
    private let session: Task<Session, any Error>
    private var hearing: Task<Void, Never>?
    var onAnswer: (@MainActor (_ request: String, _ answer: Data) -> Void)?

    init(open: @escaping @Sendable () async throws -> Session) {
        session = Task { try await open() }
    }

    /// Calls `changed` with the items that something happened to, or with nil when it could be any.
    func hear(_ changed: @escaping @MainActor (Set<String>?) -> Void) {
        hearing = Task { [session] in
            guard let session = try? await session.value else { return }
            for await event in session.events {
                if Task.isCancelled { return }
                if session.takeDroppedEvents() { changed(nil) }
                if case .some(let items) = Self.touched(event) { changed(items) }
            }
        }
    }

    /// The items of an event that says the library changed; nil inside for more than it names, and
    /// nothing for any other event.
    nonisolated static func touched(_ event: Data) -> Set<String>?? {
        guard
            case .changes(let changes)? = try? APICoders.decoder().decode(
                API.Event.self, from: event)
        else { return nil }
        return .some(changes.truncated ? nil : Set(changes.itemIds.map(\.rawValue)))
    }

    /// Those of `ids` that can be in sight: pictures and videos that are in the library, not hidden and
    /// not in the Trash.
    func pictures(_ ids: [String]) async throws -> [API.Item] {
        let session = try await session.value
        let request = ShellPayload.encode([
            "v": 1, "id": "in-sight", "command": "items.get", "params": ["ids": ids],
        ])
        let said = await session.handle(Data(request.utf8))
        onAnswer?(request, said)
        let answer = try APICoders.decoder().decode(
            API.ResponseEnvelope<API.ItemsGetResult>.self, from: said)
        guard case .ok(let ok) = answer else {
            throw BridgeError.unavailable("the library did not answer")
        }
        return ok.result.items.filter(Self.canBeInSight)
    }

    nonisolated static func canBeInSight(_ item: API.Item) -> Bool {
        item.hiddenAt == nil && item.outOfSight == nil && item.trashedAt == nil
            && [.image, .gif, .video].contains(item.kind)
    }

    func end() {
        hearing?.cancel()
        Task { [session] in (try? await session.value)?.close() }
    }
}
