import Foundation
import SquurlIngest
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
    let token: UUID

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

    /// Ends the event stream and cancels the session's downloads (an `items.add` waiting on
    /// one answers with its inputs failed). Other requests still work; the host decides when
    /// a session is over.
    public func close() {
        core.unsubscribe(token)
        core.closeDownloads(session: token)
    }

    /// Runs one request envelope (UTF-8 JSON) and returns the response envelope.
    public func handle(_ request: Data) async -> Data {
        await core.expireIfDue()
        // The limits apply before parsing (the header parse below recurses once per level): a
        // request over either is only scanned for its id.
        switch JSONGuard.check(request) {
        case nil: break
        case .tooLarge?:
            return Self.tooLarge(bytes: request.count, id: JSONGuard.topLevelID(request))
        case let refusal?:
            let message = "the request \(refusal)"
            return Self.encode(
                id: JSONGuard.topLevelID(request),
                CoreError(
                    .invalid, message, details: ["reason": .string(refusal.reason)],
                    issues: [API.ValidationIssue(path: "$", message: message)]
                ).error)
        }
        let header = RequestDecoding.header(request)
        guard header.isObject else {
            return Self.encode(
                id: header.id,
                CoreError.invalid(
                    "the request cannot be read as a JSON object",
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

    /// Who waits for what is added here. What the host brings in from its folders was put there
    /// before, however few there are.
    var asker: IngestWorker.Asker {
        [.app, .extension].contains(caller.kind) && options.fileRoots == nil ? .person : .program
    }

    /// The folders this session's file inputs must lie inside: the host's roots whatever the
    /// kind (an Inbox watch folder imports as an app-kind client), else nil for the app and the
    /// CLI (anywhere) and empty for everyone else (no files at all).
    var fileRoots: [URL]? {
        if let roots = options.fileRoots { return roots }
        if caller.kind == .app || caller.kind == .cli { return nil }
        return []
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

    /// The answer to a request envelope of `bytes` bytes, over `API.Limits.maxRequestBytes`: INVALID
    /// with one issue at `$` and no details. For a host that stops reading such a request at the
    /// limit, so it never holds it whole; `id` is what `JSONGuard.topLevelID` found in what it read.
    public static func tooLarge(bytes: Int, id: String?) -> Data {
        let message =
            "the request is \(bytes) bytes; the limit is \(API.Limits.maxRequestBytes) (send bulk adds in several calls)"
        return encode(
            id: id,
            CoreError.invalid(message, issues: [API.ValidationIssue(path: "$", message: message)])
                .error)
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
    /// The request itself named the batch.
    let batchIsAsked: Bool
    let command: String
    private let written = Mutex<[ActivityID]>([])
    private let mayBeNamed = Mutex<Set<String>>([])

    init(session: Session, batch: BatchID?, command: String) {
        self.session = session
        self.batch = batch ?? .generate()
        self.batchIsAsked = batch != nil
        self.command = command
    }

    var core: Core { session.core }
    var store: LibraryStore { session.core.store }
    var caller: API.CallerInfo { session.caller }
    /// Carries the caller's kind and name, which each activity keeps as they were.
    var context: MutationContext {
        MutationContext(
            client: caller.id, batch: batch,
            clientKind: SquurlStore.ClientKind(rawValue: caller.kind.rawValue),
            clientName: caller.name)
    }
    /// The app and the CLI may undo anyone's work and force; other clients may not.
    var isPrivileged: Bool { caller.kind == .app || caller.kind == .cli }
    var tagOrigin: TagOrigin { caller.kind == .agent ? .agent : .user }

    /// Refuses an undo, or a redo, of what this client could not have done itself: undoing takes
    /// the scope of the command it takes back.
    func mayUndo(_ command: String) throws {
        if !session.options.boards, Route.isAboutBoards(command) {
            throw CoreError.boardsNotAllowed
        }
        guard let scope = API.Commands.info(named: command)?.scope, !caller.scopes.contains(scope)
        else { return }
        throw CoreError.scopeDenied(
            "undoing \(command) needs the \(scope.rawValue) scope", scope: scope)
    }

    /// An id that the answer has also when it is out of the caller's sight.
    func mayName(_ id: String) { mayBeNamed.withLock { _ = $0.insert(id) } }
    var named: Set<String> { mayBeNamed.withLock { $0 } }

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
    /// The request, the id it came with, and what stands before an agent that asks.
    private let answer: @Sendable (Session, Data, String?, inout AgentSight?) async -> Data

    /// Answers a request, to an agent only with what it may know of.
    func run(_ session: Session, _ data: Data, _ id: String?) async -> Data {
        do {
            var sight = try await AgentSight(session)
            let answer = await answer(session, data, id, &sight)
            return try await sight?.answer(answer) ?? answer
        } catch {
            return Session.encode(id: id, session.core.apiError(error, command: info.name))
        }
    }

    static func isAboutBoards(_ command: String) -> Bool { command.hasPrefix("boards.") }

    static func make<C: APICommand>(
        _: C.Type, _ body: @escaping @Sendable (Call, C.Params) async throws -> C.Result
    ) -> (String, Route) {
        let info = C.info
        return (
            info.name,
            Route(info: info) { session, data, id, sight in
                // The host's allow-list is the outer gate: a command outside it is refused
                // before its params are read or its scope is checked (the mock does the same).
                if let allowed = session.options.allowedCommands, !allowed.contains(info.name) {
                    return Session.encode(
                        id: id,
                        CoreError.scopeDenied(
                            "this client may not use \(info.name)", reason: "command_not_allowed"
                        ).error)
                }
                if !session.options.boards, isAboutBoards(info.name) {
                    return Session.encode(id: id, CoreError.boardsNotAllowed.error)
                }
                let decode = { (ids: IDReading?) in
                    RequestDecoding.decode(
                        API.RequestEnvelope<C.Params>.self, from: data, ids: ids)
                }
                let (decoded, found): (API.RequestEnvelope<C.Params>?, [API.ValidationIssue])
                do {
                    (decoded, found) = try await sight?.veiled(decode) ?? decode(nil)
                } catch {
                    return Session.encode(
                        id: id, session.core.apiError(error, command: info.name))
                }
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
                let call = Call(
                    session: session, batch: envelope.batchId, command: info.name)
                let response: Data
                var failed = false
                // The batch of the activity a read was recorded in (a merged read keeps its own).
                var readBatch: BatchID?
                do {
                    // A person's own work goes through at once; what others change waits until the
                    // database is known to be whole.
                    if info.mutates, RecordedReads.kinds.contains(session.caller.kind) {
                        let limit = session.core.waitsForLook.withLock { $0 }
                        guard await call.store.waitForLook(limit) else {
                            throw CoreError(
                                .libraryLocked, "the library is being checked; try again shortly",
                                retryable: true)
                        }
                    }
                    if info.mutates, isAboutBoards(info.name) {
                        try await call.store.checkBoardAllowance(call.context)
                    }
                    let result = try await body(call, envelope.params)
                    // A read by an agent or the command line is recorded before it is answered,
                    // or refused.
                    if let read = result as? any RecordedRead,
                        RecordedReads.kinds.contains(session.caller.kind)
                    {
                        let recorded: (activity: ActivityID, batch: BatchID)
                        do {
                            recorded = try await call.store.recordRead(
                                info.name, items: read.readItems, context: call.context)
                        } catch {
                            read.notAnswered(call.core)
                            throw error
                        }
                        call.wrote(recorded.activity)
                        readBatch = recorded.batch
                    }
                    let ok = API.ResponseEnvelope<C.Result>.ok(
                        API.ResponseOk(id: id, result: result))
                    response = try APICoders.encoder().encode(ok)
                } catch {
                    failed = true
                    response = Session.encode(
                        id: id, session.core.apiError(error, command: info.name))
                }
                sight?.named = call.named
                let activities = call.activities
                // An agent's request and a command-line tool's are announced alike: no `changes`
                // event follows a read, so `agent.activity` is how the app hears of one, even from
                // a tool that stays connected.
                let announced = RecordedReads.kinds.contains(session.caller.kind)
                // One that failed may have done part of its work, as emptying the Trash can.
                if !activities.isEmpty || announced || failed {
                    // What the newest activity touched, for the event.
                    var touched: API.ActivityTouched?
                    if announced, readBatch == nil, let last = activities.last {
                        touched = try? await session.core.store.activityRecord(last)?.touched
                    }
                    // Queued after the commit, in this request's task, so one session's
                    // events follow the order of its requests.
                    session.core.announcer.requestFinished(
                        announced
                            ? Announcer.AgentCall(
                                caller: session.caller, command: info.name,
                                activities: activities, batch: readBatch ?? call.batch,
                                touched: touched)
                            : nil)
                }
                return response
            }
        )
    }
}

/// The reads the activity record keeps (packages/api/README.md, "Reads"), each
/// with how many items its result returned.
protocol RecordedRead {
    var readItems: Int { get }
    /// The client is told nothing of this result after all: what was made for it goes.
    func notAnswered(_ core: Core)
}

extension RecordedRead {
    func notAnswered(_ core: Core) {}
}

enum RecordedReads {
    /// The kinds of client whose reads are recorded.
    static let kinds: Set<API.ClientKind> = [.agent, .cli]
}

extension API.ItemsQueryResult: RecordedRead { var readItems: Int { rows.count } }
extension API.ItemsGetResult: RecordedRead { var readItems: Int { items.count } }
extension API.ItemsMediaResult: RecordedRead { var readItems: Int { media.count } }
extension API.ItemsSheetResult: RecordedRead {
    var readItems: Int { entries.count }
    func notAnswered(_ core: Core) {
        if let path = picture?.path { core.pictures.remove(URL(filePath: path)) }
    }
}
extension API.ItemsImageTextResult: RecordedRead { var readItems: Int { texts.count } }
extension API.ItemsPartColorsResult: RecordedRead {
    var readItems: Int { parts.count { $0.state == .ready } }
}
extension API.ItemsSubjectsResult: RecordedRead { var readItems: Int { state == .ready ? 1 : 0 } }
extension API.ItemsCutoutResult: RecordedRead {
    var readItems: Int { 1 }
    func notAnswered(_ core: Core) {
        if let path { core.pictures.remove(URL(filePath: path)) }
    }
}
extension API.ItemsPagesResult: RecordedRead { var readItems: Int { 1 } }
extension API.ItemsPageTextResult: RecordedRead { var readItems: Int { texts.count } }
extension API.ItemsMatchesResult: RecordedRead { var readItems: Int { matches.count } }
extension API.ItemsSimilarResult: RecordedRead { var readItems: Int { rows.count } }
extension API.ItemsRunsResult: RecordedRead {
    var readItems: Int { runs.reduce(0) { $0 + $1.rows.count } }
}
extension API.BoardsGetResult: RecordedRead { var readItems: Int { items.count } }
extension API.BoardsPictureResult: RecordedRead {
    var readItems: Int { 0 }
    func notAnswered(_ core: Core) {
        if let path { core.pictures.remove(URL(filePath: path)) }
    }
}
extension API.ViewGetResult: RecordedRead { var readItems: Int { itemIds.count } }
extension API.SyncChangesResult: RecordedRead {
    /// The distinct items its changes name.
    var readItems: Int { Set(changes.filter { $0.entity == .item }.map(\.key)).count }
}
