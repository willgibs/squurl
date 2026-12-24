import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels

/// The panel's line to the core: a session of its own, as every client has, held to the few commands
/// the panel reads with. Whatever else its page might be brought to ask for is refused here.
@MainActor
final class PanelSession {
    nonisolated static let commands: Set<String> = [
        "library.info", "collections.list", "tags.list", "items.query", "items.get",
    ]

    private let session: Task<Session, any Error>
    private let connection: CoreConnection
    private var events: Task<Void, Never>?

    init(open: @escaping @Sendable () async throws -> Session) {
        session = Task { try await open() }
        connection = CoreConnection(session: session)
    }

    var handler: BridgeCommandHandler { Self.reading(CoreConnection.commandHandler(connection)) }

    nonisolated static func reading(_ handler: @escaping BridgeCommandHandler)
        -> BridgeCommandHandler
    {
        { command, payload in
            struct Header: Decodable { var command: String? }
            guard JSONGuard.check(payload) == nil,
                let asked = try? JSONDecoder().decode(Header.self, from: Data(payload.utf8))
                    .command,
                commands.contains(asked)
            else { throw BridgeError.forbidden }
            return try await handler(command, payload)
        }
    }

    func forward(to bridge: ShellBridge) { events = connection.forwardEvents(to: bridge) }

    func end() {
        events?.cancel()
        Task { [session] in (try? await session.value)?.close() }
    }
}
