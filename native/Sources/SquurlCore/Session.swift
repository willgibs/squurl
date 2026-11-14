import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// One connected client. `handle` takes a request envelope and always returns one response
/// envelope; it never throws and may be called from any thread, concurrently.
public final class Session: Sendable {
    public let caller: API.CallerInfo
    public let options: SessionOptions
    /// Event envelopes (`changes`, `agent.activity`) for this client, until `close()`.
    public let events: AsyncStream<Data>
    let core: Core
    private let token: UUID

    init(
        core: Core, caller: API.CallerInfo, options: SessionOptions, events: AsyncStream<Data>,
        token: UUID
    ) {
        self.core = core
        self.caller = caller
        self.options = options
        self.events = events
        self.token = token
    }

    deinit { core.unsubscribe(token) }

    /// Ends the event stream. Requests still work; the host decides when a session is over.
    public func close() { core.unsubscribe(token) }

    /// Runs one request envelope (UTF-8 JSON) and returns the response envelope.
    public func handle(_ request: Data) async -> Data {
        let header = RequestDecoding.header(request)
        if request.count > API.Limits.maxRequestBytes {
            let message =
                "the request is \(request.count) bytes; the limit is \(API.Limits.maxRequestBytes) (send bulk adds in several calls)"
            return Self.encode(
                id: header.id,
                CoreError.invalid(
                    message, issues: [API.ValidationIssue(path: "$", message: message)]
                )
                .error)
        }
        guard header.isObject else {
            return Self.encode(
                id: nil,
                CoreError.invalid(
                    "the request is not a JSON object",
                    issues: [API.ValidationIssue(path: "$", message: "expected an object")]
                ).error)
        }
        guard let command = header.command, let route = Routes.table[command] else {
            let name =
                header.command.map { "unknown command \($0)" } ?? "the request names no command"
            return Self.encode(id: header.id, CoreError(.unknownCommand, name).error)
        }
        return await route.run(self, request, header.id)
    }

    /// The folders this session's file inputs must lie inside: nil for the app and the CLI
    /// (anywhere), empty when the session may not add files at all.
    var fileRoots: [URL]? {
        if caller.kind == .app || caller.kind == .cli { return nil }
        return options.fileRoots ?? []
    }

    /// May this session make the core read files at `path`? A first check that answers
    /// SCOPE_DENIED early; the store checks again on the file it opens, which is what holds
    /// if the path is swapped in between.
    func mayRead(file path: String) -> Bool {
        guard let roots = fileRoots else { return true }
        // A path that does not exist is checked as written (it fails as not found inside a
        // root and as denied outside, so nothing is learnt about other folders).
        let resolved =
            LibraryStore.realPath(path) ?? URL(fileURLWithPath: path).standardizedFileURL.path
        return roots.contains { root in
            guard let base = LibraryStore.realPath(root.path) else { return false }
            return LibraryStore.path(resolved, isInside: base)
        }
    }

    static func encode(id: String?, _ error: API.ApiError) -> Data {
        let envelope = API.ResponseEnvelope<API.LibraryInfoParams>.error(
            API.ResponseError(id: id, error: error))
        return (try? APICoders.encoder().encode(envelope))
            ?? Data(
                #"{"status":"error","id":null,"error":{"code":"INTERNAL","message":"encoding failed"}}"#
                    .utf8)
    }
}

/// What a handler sees for one request.
final class Call: Sendable {
    let session: Session
    let batch: BatchID
    let command: String
    private let written = Mutex<[ActivityID]>([])

    init(session: Session, batch: BatchID, command: String) {
        self.session = session
        self.batch = batch
        self.command = command
    }

    var core: Core { session.core }
    var store: LibraryStore { session.core.store }
    var caller: API.CallerInfo { session.caller }
    var context: MutationContext { MutationContext(client: caller.id, batch: batch) }
    /// The app and the CLI may undo anyone's work and force; other clients may not.
    var isPrivileged: Bool { caller.kind == .app || caller.kind == .cli }
    var tagOrigin: TagOrigin { caller.kind == .agent ? .agent : .user }

    /// Notes an activity the command wrote, for events.
    func wrote(_ activity: ActivityID?) {
        guard let activity else { return }
        written.withLock { $0.append(activity) }
    }

    var activities: [ActivityID] { written.withLock { $0 } }
}

/// One command's route: decode, check, run, encode.
struct Route: Sendable {
    let info: API.CommandInfo
    let run: @Sendable (Session, Data, String?) async -> Data

    static func make<C: APICommand>(
        _: C.Type, _ body: @escaping @Sendable (Call, C.Params) async throws -> C.Result
    ) -> (String, Route) {
        let info = C.info
        return (
            info.name,
            Route(info: info) { session, data, id in
                let (decoded, found) = RequestDecoding.decode(
                    API.RequestEnvelope<C.Params>.self, from: data)
                var issues = found
                if let checked = decoded?.params as? any HTTPURLChecked {
                    checked.urlIssues(at: "$.params", into: &issues)
                }
                guard let envelope = decoded, issues.isEmpty, let id else {
                    if issues.isEmpty {
                        issues.append(API.ValidationIssue(path: "$.id", message: "required"))
                    }
                    return Session.encode(
                        id: id,
                        CoreError.invalid("\(info.name): invalid request", issues: issues).error)
                }
                guard session.caller.scopes.contains(info.scope) else {
                    return Session.encode(
                        id: id,
                        CoreError.scopeDenied(
                            "\(info.name) needs the \(info.scope.rawValue) scope", scope: info.scope
                        ).error)
                }
                if let allowed = session.options.allowedCommands, !allowed.contains(info.name) {
                    return Session.encode(
                        id: id,
                        CoreError.scopeDenied(
                            "this client may not use \(info.name)", reason: "command_not_allowed"
                        ).error)
                }
                let call = Call(
                    session: session, batch: envelope.batchId ?? .generate(), command: info.name)
                let response: Data
                do {
                    let result = try await body(call, envelope.params)
                    let ok = API.ResponseEnvelope<C.Result>.ok(
                        API.ResponseOk(id: id, result: result))
                    response = try APICoders.encoder().encode(ok)
                } catch {
                    response = Session.encode(
                        id: id, session.core.apiError(error, command: info.name))
                }
                let activities = call.activities
                if !activities.isEmpty || session.caller.kind == .agent {
                    let core = session.core
                    let caller = session.caller
                    let batch = call.batch
                    Task {
                        await core.announce(
                            activities, by: caller, command: info.name, batch: batch)
                    }
                }
                return response
            }
        )
    }
}

extension Core {
    /// Sends a `changes` event per activity and, for agents, an `agent.activity` event.
    func announce(
        _ activities: [ActivityID], by caller: API.CallerInfo, command: String, batch: BatchID
    ) async {
        for activity in activities {
            guard let changes = try? await store.changes(of: [activity]) else { continue }
            var entities: [API.ChangeEntity] = []
            for table in changes.tables.sorted() {
                if let entity = Entities.entity(forTable: table), !entities.contains(entity) {
                    entities.append(entity)
                }
            }
            broadcast(
                .changes(
                    API.ChangesEvent(
                        at: Date(),
                        cursor: API.SyncCursor(
                            epoch: changes.cursor.epoch, seq: Int(changes.cursor.seq)),
                        entities: entities, itemIds: Array(changes.itemIDs.prefix(1000)),
                        truncated: changes.itemIDs.count > 1000, clientId: caller.id,
                        activityId: activity)))
        }
        if caller.kind == .agent {
            broadcast(
                .agentActivity(
                    API.AgentActivityEvent(
                        at: Date(), clientId: caller.id, clientName: caller.name, command: command,
                        activityId: activities.last, batchId: activities.isEmpty ? nil : batch)))
        }
    }
}
