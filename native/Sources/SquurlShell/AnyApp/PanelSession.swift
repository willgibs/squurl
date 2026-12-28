import Foundation
import SquurlCore
import SquurlIPC
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// The panel's line to the core: a session of its own, as every client has, held to the few commands
/// the panel reads with, and to the library: what is hidden or in the Trash is not to be had here.
/// Whatever else its page might be brought to ask for is refused.
@MainActor
final class PanelSession {
    nonisolated static let commands: Set<String> = [
        "library.info", "collections.list", "tags.list", "items.query", "items.get",
    ]
    /// The scopes a question may name; naming none is asking the library.
    private nonisolated static let scopes: Set<String> = ["library", "unsorted"]

    private let session: Task<Session, any Error>
    private let connection: CoreConnection
    private var events: Task<Void, Never>?

    init(open: @escaping @Sendable () async throws -> Session) {
        session = Task { try await open() }
        connection = CoreConnection(session: session)
    }

    /// Answers the page, and lets `media` know which items it was given.
    func handler(_ media: PanelMedia) -> BridgeCommandHandler {
        Self.reading(CoreConnection.commandHandler(connection), media)
    }

    nonisolated static func reading(
        _ handler: @escaping BridgeCommandHandler, _ media: PanelMedia
    ) -> BridgeCommandHandler {
        { command, payload in
            guard JSONGuard.check(payload) == nil,
                let request = try? JSONSerialization.jsonObject(with: Data(payload.utf8))
                    as? [String: Any],
                let asked = request["command"] as? String, commands.contains(asked)
            else { throw BridgeError.forbidden }
            let filter = (request["params"] as? [String: Any])?["filter"] as? [String: Any]
            if let scope = filter?["scope"], !scopes.contains(scope as? String ?? "") {
                throw BridgeError.forbidden
            }
            // The core gets what was read here, not the text: one that says a thing twice could be
            // read one way here and the other way there.
            let answer = try await handler(command, ShellPayload.encode(request))
            return asked == "items.get" ? try inLibrary(answer, media) : answer
        }
    }

    /// `items.get` answers for any item there is; here only for one that is in the library.
    private nonisolated static func inLibrary(_ answer: String, _ media: PanelMedia) throws
        -> String
    {
        guard
            var envelope = try? JSONSerialization.jsonObject(with: Data(answer.utf8))
                as? [String: Any]
        else { throw BridgeError.unavailable("the answer could not be read") }
        guard var result = envelope["result"] as? [String: Any],
            let items = result["items"] as? [[String: Any]]
        else { return answer }
        func isIn(_ item: [String: Any]) -> Bool {
            item["hiddenAt"] == nil && item["outOfSight"] == nil && item["trashedAt"] == nil
        }
        func ids(_ items: [[String: Any]]) -> [String] { items.compactMap { $0["id"] as? String } }
        let left = items.filter(isIn)
        media.give(ids(left), notAnyMore: ids(items.filter { !isIn($0) }))
        if left.count == items.count { return answer }
        result["items"] = left
        envelope["result"] = result
        return ShellPayload.encode(envelope)
    }

    func forward(to bridge: ShellBridge) { events = connection.forwardEvents(to: bridge) }

    func end() {
        events?.cancel()
        Task { [session] in (try? await session.value)?.close() }
    }
}

/// The library's media as the panel has it, for its pictures, a copy and a drag: the files of the
/// items its session was given. Any other is answered as one without a file is.
final class PanelMedia: MediaResolver {
    private let library: any MediaResolver
    private let given = Mutex<Set<String>>([])

    init(_ library: any MediaResolver) { self.library = library }

    func give(_ ids: [String], notAnyMore gone: [String]) {
        given.withLock { $0 = $0.union(ids).subtracting(gone) }
    }
    private func isGiven(_ ref: MediaRef) -> Bool { given.withLock { $0.contains(ref.id) } }

    func resolve(_ ref: MediaRef) async -> URL? {
        isGiven(ref) ? await library.resolve(ref) : nil
    }
    func stored(_ ref: MediaRef) async -> URL? {
        isGiven(ref) ? await library.stored(ref) : nil
    }
    func names(of ids: [String]) async -> [String: OriginalNames] {
        await library.names(of: given.withLock { ids.filter($0.contains) })
    }
    func page(_ ref: MediaRef) async -> PagePicture {
        isGiven(ref) ? await library.page(ref) : .missing
    }
    func libraryFolder() async -> URL? { await library.libraryFolder() }
}
