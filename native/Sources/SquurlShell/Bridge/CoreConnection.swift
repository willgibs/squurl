import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import Synchronization

/// Carries whole Core API envelopes between the page and the app's one `Session`.
///
/// The page sends `core.request` with a request envelope (JSON text) as the payload and gets the
/// response envelope back as the reply. Nothing is unpacked or re-encoded on the way: `batchId`,
/// error details and the request size limit behave exactly as through `squurl rpc --stdio`.
/// Session events go to the page in order, each as one `core.event` whose payload is the event
/// envelope.
///
/// A collection file that somebody looks around in answers in the same way (`opened.request`,
/// `opened.event`), each time with the id of its move beside the envelope.
public final class CoreConnection: Sendable {
    public static let requestCommand = "core.request"
    public static let eventName = "core.event"
    public static let openedRequestCommand = "opened.request"
    public static let openedEventName = "opened.event"

    /// The payload of `opened.request`.
    private struct OpenedRequest: Decodable {
        var move: String
        var request: String
    }

    /// The session on the library that is open, or why there is none.
    private let session: @Sendable () async throws -> Session
    /// That one, and each on a library that opens after it.
    private let sessions: @Sendable () -> AsyncStream<Session>
    private let isOnOtherDisk: @Sendable () -> Bool
    /// The page was told that no library is open.
    private let hasRefused = Mutex(false)
    /// The app-level service, which answers the page's `layer: service` commands (the same
    /// one the socket uses). Nil, or a task that ends in nil, leaves them to the session.
    private let service: Task<AppService?, Never>?

    /// One session and no other. It may still be opening when the window loads; requests wait for it.
    public init(session: Task<Session, any Error>, service: Task<AppService?, Never>? = nil) {
        self.session = { try await session.value }
        isOnOtherDisk = { false }
        sessions = {
            AsyncStream { stream in
                Task {
                    if let session = try? await session.value { stream.yield(session) }
                    stream.finish()
                }
            }
        }
        self.service = service
    }

    /// The app's own: a session on whichever library is open.
    public init(library: AppLibrary, service: Task<AppService?, Never>? = nil) {
        let app = AppSessions(library: library)
        session = { try await app.session(on: try await library.library()) }
        isOnOtherDisk = { library.isOnOtherDisk }
        sessions = {
            AsyncStream { stream in
                let following = Task {
                    for await stand in library.stands() {
                        if case .open(let library) = stand,
                            let session = try? await app.session(on: library)
                        {
                            stream.yield(session)
                        }
                    }
                    stream.finish()
                }
                stream.onTermination = { _ in following.cancel() }
            }
        }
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
            session = try await self.session()
        } catch {
            hasRefused.withLock { $0 = true }
            let answer = Self.openFailure(
                error, onOtherDisk: isOnOtherDisk(), request: envelope)
            return String(decoding: answer, as: UTF8.self)
        }
        let response = await session.handle(body)
        return String(decoding: response, as: UTF8.self)
    }

    /// Answers a request about the collection file of a move that is looked at.
    func handleOpened(_ payload: String) async throws -> String {
        guard let asked = try? JSONDecoder().decode(OpenedRequest.self, from: Data(payload.utf8))
        else { throw BridgeError.badRequest("\(Self.openedRequestCommand) takes move and request") }
        let session: Session
        do {
            session = try await self.session()
        } catch {
            let answer = Self.openFailure(
                error, onOtherDisk: isOnOtherDisk(), request: asked.request)
            return String(decoding: answer, as: UTF8.self)
        }
        return String(
            decoding: await session.handleOpened(asked.move, Data(asked.request.utf8)),
            as: UTF8.self)
    }

    /// The bridge's handler for everything outside `shell.`: a request to the library, or to a collection
    /// file that is looked around in.
    public static func commandHandler(_ connection: CoreConnection?) -> BridgeCommandHandler {
        { command, payload in
            guard [requestCommand, openedRequestCommand].contains(command) else {
                throw BridgeError.unknownCommand(command)
            }
            guard let connection else {
                throw BridgeError.unavailable("no library is open (the sample library is showing)")
            }
            return command == requestCommand
                ? await connection.handle(payload) : try await connection.handleOpened(payload)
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

    /// The events of a collection file that is looked around in, each with the id of its move.
    @MainActor
    private static func forwardOpened(
        _ session: Session, _ emit: @MainActor (String, String) -> Void,
        _ missed: @MainActor () -> Void
    ) async {
        let heard = session.listenToOpened()
        for await (id, event) in heard.stream {
            if Task.isCancelled { return }
            if heard.drops.take() { missed() }
            // The id is one of the core's own, and the envelope is JSON already.
            emit(
                openedEventName,
                "{\"move\":\"\(id)\",\"event\":\(String(decoding: event, as: UTF8.self))}")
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
        let sessions = self.sessions
        let service = self.service
        // The core session's events and the service's own (presence and pairing), each stream in
        // the order it was raised. Cancelling the task ends both.
        return Task { @MainActor in
            let fromService = Task { @MainActor in
                guard let running = await service?.value else { return }
                let heard = running.events.listen()
                await Self.forward(
                    heard.stream, dropped: { heard.drops.take() }, emit, missed)
            }
            await withTaskCancellationHandler {
                var forwarding: Task<Void, Never>?
                for await session in sessions() {
                    // The page has read from another library, or was told that there is none: it
                    // reads again.
                    if forwarding != nil || self.hasRefused.withLock({ $0 }) { missed() }
                    self.hasRefused.withLock { $0 = false }
                    forwarding?.cancel()
                    forwarding = Task { @MainActor in
                        async let opened: Void = Self.forwardOpened(session, emit, missed)
                        await Self.forward(
                            session.events, dropped: { session.takeDroppedEvents() }, emit, missed)
                        await opened
                    }
                }
                // Where there is one session and no other, the wait is here, and is given up here.
                if let last = forwarding {
                    await withTaskCancellationHandler {
                        await last.value
                    } onCancel: {
                        last.cancel()
                    }
                }
                await fromService.value
            } onCancel: {
                fromService.cancel()
            }
        }
    }

    /// A response envelope for a request that reached no session.
    static func openFailure(_ error: any Error, onOtherDisk: Bool = false, request: String) -> Data
    {
        // Scanned, not parsed: this runs before any session checks the request's size or depth.
        let id = JSONGuard.topLevelID(Data(request.utf8))
        if let missing = error as? LibraryMissing {
            return envelope(missing.refusal.error, id: id)
        }
        // One sentence per way the open fails (`LibraryOpenFailure`); the code is unchanged.
        let failure = LibraryOpenFailure(error, onOtherDisk: onOtherDisk)
        let apiError =
            failure.reason == .locked
            ? API.ApiError(code: .libraryLocked, message: failure.sentence, retryable: true)
            : API.ApiError(code: .internal, message: failure.sentence)
        return envelope(apiError, id: id)
    }

    private static func envelope(_ apiError: API.ApiError, id: String?) -> Data {
        let envelope = API.ResponseEnvelope<API.LibraryInfoParams>.error(
            API.ResponseError(
                id: id.flatMap { (1...64).contains($0.count) ? $0 : nil }, error: apiError))
        return (try? APICoders.encoder().encode(envelope))
            ?? Data(
                #"{"status":"error","id":null,"error":{"code":"INTERNAL","message":"encoding failed"}}"#
                    .utf8)
    }
}

/// The app's one session on each library, made when it is first asked for.
private final class AppSessions: Sendable {
    private let library: AppLibrary
    private let last = LastMade<LibraryHost, Task<Session, any Error>>()

    init(library: AppLibrary) { self.library = library }

    func session(on library: LibraryHost) async throws -> Session {
        try await last.made(for: library) { Task { try await library.openAppSession() } }.value
    }
}

/// What was made last, and what it was made for: made anew for any other.
///
/// What it was made for is not kept alive, so it is known by a weak reference and not by its address: once it
/// is gone the next one can have the same address, and nothing is never the same as something.
final class LastMade<Of: AnyObject & Sendable, Made: Sendable>: Sendable {
    private struct Last {
        weak var of: Of?
        let made: Made
    }
    private let last = Mutex<Last?>(nil)

    func made(for of: Of, _ make: () -> Made) -> Made {
        last.withLock { last -> Made in
            if let last, last.of === of { return last.made }
            let made = make()
            last = Last(of: of, made: made)
            return made
        }
    }
}
