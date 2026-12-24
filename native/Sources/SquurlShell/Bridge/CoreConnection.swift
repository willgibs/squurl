import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore

/// Carries whole Core API envelopes between the page and the app's one `Session`.
///
/// The page sends `core.request` with a request envelope (JSON text) as the payload and gets the
/// response envelope back as the reply. Nothing is unpacked or re-encoded on the way: `batchId`,
/// error details and the request size limit behave exactly as through `squurl rpc --stdio`.
/// Session events go to the page in order, each as one `core.event` whose payload is the event
/// envelope.
public final class CoreConnection: Sendable {
    public static let requestCommand = "core.request"
    public static let eventName = "core.event"

    private let session: Task<Session, any Error>
    /// The app-level service, which answers the page's `layer: service` commands (the same
    /// one the socket uses). Nil, or a task that ends in nil, leaves them to the session.
    private let service: Task<AppService?, Never>?

    /// `session` is still opening when the window loads; requests wait for it.
    public init(session: Task<Session, any Error>, service: Task<AppService?, Never>? = nil) {
        self.session = session
        self.service = service
    }

    /// Answers one request envelope with one response envelope. Never throws: when the library
    /// could not be opened, the response is an API error the interface shows as such.
    public func handle(_ envelope: String) async -> String {
        let body = Data(envelope.utf8)
        if let service, ClientService.answers(body), let running = await service.value {
            return String(decoding: await running.handleAppRequest(body), as: UTF8.self)
        }
        let session: Session
        do {
            session = try await self.session.value
        } catch {
            return String(decoding: Self.openFailure(error, request: envelope), as: UTF8.self)
        }
        let response = await session.handle(body)
        return String(decoding: response, as: UTF8.self)
    }

    /// The bridge's handler for everything outside `shell.`: only `core.request` exists.
    public static func commandHandler(_ connection: CoreConnection?) -> BridgeCommandHandler {
        { command, payload in
            guard command == requestCommand else { throw BridgeError.unknownCommand(command) }
            guard let connection else {
                throw BridgeError.unavailable("no library is open (the sample library is showing)")
            }
            return await connection.handle(payload)
        }
    }

    /// Forwards the session's events to the page, one at a time, in the order the core sent them.
    @MainActor
    public func forwardEvents(to bridge: ShellBridge) -> Task<Void, Never> {
        forwardEvents(
            { [weak bridge] name, payload in bridge?.emit(name, payload: payload) },
            missed: { [weak bridge] in bridge?.markEventsMissed() })
    }

    /// Passes on each event of `events` in order; before one, calls `missed` when `dropped`
    /// says the stream lost events since the last.
    @MainActor
    static func forward(
        _ events: AsyncStream<Data>, dropped: @escaping @Sendable () -> Bool,
        _ emit: @MainActor (String, String) -> Void, _ missed: @MainActor () -> Void
    ) async {
        for await event in events {
            if Task.isCancelled { return }
            if dropped() { missed() }
            emit(eventName, String(decoding: event, as: UTF8.self))
        }
    }

    /// The same, to any sink (tests).
    /// When either stream dropped events (the main thread stalled past its buffer), `missed` is
    /// called before the next event from that stream is passed on, so the page gets one
    /// `core.reconnected` and reads again, as on the bridge's own overflow.
    @MainActor
    func forwardEvents(
        _ emit: @escaping @MainActor (String, String) -> Void,
        missed: @escaping @MainActor () -> Void = {}
    ) -> Task<Void, Never> {
        let session = self.session
        let service = self.service
        // The core session's events and the service's own (presence and pairing), each stream in
        // the order it was raised. Cancelling the task ends both.
        return Task { @MainActor in
            let fromService = Task { @MainActor in
                guard let running = await service?.value else { return }
                let drops = running.eventDrops
                await Self.forward(running.events, dropped: { drops.take() }, emit, missed)
            }
            await withTaskCancellationHandler {
                if let session = try? await session.value {
                    await Self.forward(
                        session.events, dropped: { session.takeDroppedEvents() }, emit, missed)
                }
                await fromService.value
            } onCancel: {
                fromService.cancel()
            }
        }
    }

    /// A response envelope for a request that reached no session.
    static func openFailure(_ error: any Error, request: String) -> Data {
        // Scanned, not parsed: this runs before any session checks the request's size or depth.
        let id = JSONGuard.topLevelID(Data(request.utf8))
        // One sentence per way the open fails (`LibraryOpenFailure`); the code is unchanged.
        let failure = LibraryOpenFailure(error)
        let apiError =
            failure.reason == .locked
            ? API.ApiError(code: .libraryLocked, message: failure.sentence, retryable: true)
            : API.ApiError(code: .internal, message: failure.sentence)
        let envelope = API.ResponseEnvelope<API.LibraryInfoParams>.error(
            API.ResponseError(
                id: id.flatMap { (1...64).contains($0.count) ? $0 : nil }, error: apiError))
        return (try? APICoders.encoder().encode(envelope))
            ?? Data(
                #"{"status":"error","id":null,"error":{"code":"INTERNAL","message":"encoding failed"}}"#
                    .utf8)
    }
}
