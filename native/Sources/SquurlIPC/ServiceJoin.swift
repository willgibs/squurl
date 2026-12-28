import Foundation
import SquurlModels
import Synchronization

/// What the host supplies to `ServiceJoin`: the open library and a core session per client.
/// `SquurlCore.Session` already has the shape of `SocketSession`.
public protocol CoreSessionOpener: Sendable {
    /// The open library, or nil when none is open (`hello` is then refused `library_closed`).
    func library() async -> SocketLibrary?
    /// Opens a core session as `client`: its registry id, its current name and scopes, and
    /// the host-only `allowedCommands`. Called again when the client's name or scopes change.
    func openSession(for client: ClientIdentity) async throws -> any SocketSession
    /// Why none is open, when that is known.
    func missing() async -> LibraryMissing?
}

extension CoreSessionOpener {
    public func missing() async -> LibraryMissing? { nil }
}

/// Joins the app-level service (`ClientService`) to the socket transport: it is the server's
/// authenticator (pairing runs inside the handshake) and its session provider (every request is
/// checked by the service, then runs on the client's core session), and it carries the
/// service's directives to live connections (`docs/protocols/socket.md`).
///
/// Wiring: create it, start the `SocketServer` with it as both hooks and `connectionChanged` as
/// `onChange`, and `attach` the server. Creating it sets the service's own hooks: a server cannot
/// start without a join, so nobody connects before a pairing request is heard and a revoke is
/// carried.
public final class ServiceJoin: SocketAuthenticator, SocketSessionProvider {
    public struct Timing: Sendable {
        /// How long an unpaired connection may take to send `pair`.
        public var pairWindow: Duration = .seconds(30)
        /// How long a connection waits for the person's answer to its pairing request.
        public var pairingWait: Duration = .seconds(120)
        /// How often a waiting connection looks at its ticket between reads.
        public var poll: Duration = .milliseconds(100)
        /// How long an agent's batch stays current without a write.
        public var batchIdle: Duration = .seconds(600)
        /// The clock of the batches' idle time and of the rate limit (a test moves its own).
        public var now: @Sendable () -> ContinuousClock.Instant = { .now }

        public init() {}
    }

    public let service: ClientService
    let opener: any CoreSessionOpener
    let timing: Timing
    let batches: Batches
    let budgets: RequestBudgets
    let startingApp: StartingApp
    private let state = Mutex(State())

    private struct Live {
        let connection: SocketConnection
        let identity: ClientIdentity
        /// The state last told to the client (in `welcome` or a `state` line).
        var told: ClientIdentity.State
    }

    private struct State {
        var server: SocketServer?
        var open: [ObjectIdentifier: Live] = [:]
        /// Counts the libraries that were let go: a session made before the last is on one that is
        /// closed.
        var libraries = 0
    }

    /// `interface` hears the events that are the interface's alone (`client.presence` and the
    /// pairing events), in the order they happened. It runs in a hook: hand the event on and return.
    public init(
        service: ClientService, opener: any CoreSessionOpener, timing: Timing = Timing(),
        startingApp: StartingApp = StartingApp(),
        interface: @escaping @Sendable (API.Event) -> Void
    ) {
        self.service = service
        self.opener = opener
        self.timing = timing
        self.startingApp = startingApp
        batches = Batches(idle: timing.batchIdle, now: timing.now)
        budgets = RequestBudgets(now: timing.now)
        service.setHooks(
            ServiceHooks(
                directive: { self.apply($0) },
                presence: { interface(.clientPresence($0)) },
                pairing: interface))
    }

    /// The server whose connections directives reach. Set once, after `SocketServer.start`.
    public func attach(_ server: SocketServer) { state.withLock { $0.server = server } }

    // MARK: Handshake

    public func authenticate(
        _ hello: SocketHello, peer: SocketPeer, handshake: SocketHandshake
    ) async -> SocketAuthentication {
        let claim = ClientHello(
            kind: hello.kind.rawValue, label: hello.label, name: hello.name, token: hello.token,
            origin: hello.origin)
        switch service.authenticate(claim) {
        case .welcome(let identity): return .client(socketIdentity(identity))
        case .refused(let refusal): return .refused(Self.socketRefusal(refusal))
        case .unpaired(let canRequest):
            handshake.send(
                control: Control.serialize(["control": "unpaired", "canRequest": canRequest]))
            guard canRequest else { return .closed }
            return await unpaired(claim, peer: peer, handshake: handshake)
        }
    }

    /// Answers lines until `pair` arrives or the window closes.
    private func unpaired(_ claim: ClientHello, peer: SocketPeer, handshake: SocketHandshake) async
        -> SocketAuthentication
    {
        let deadline = ContinuousClock.now + timing.pairWindow
        while true {
            let left = deadline - .now
            guard left > .zero else { return .refused(Self.pairingTimeout) }
            switch await handshake.receive(within: left) {
            case .closed: return .closed
            case .timeout: return .refused(Self.pairingTimeout)
            case .line(let line):
                switch Self.read(line, name: claim.name ?? claim.label) {
                case .answer(let answer): handshake.send(control: answer)
                case .ignore: continue
                case .pair(let pair):
                    switch service.requestPairing(
                        hello: claim, claim: pair, executablePath: peer.executablePath,
                        app: claim.kind == API.ClientKind.agent.rawValue
                            ? startingApp.app(of: peer) : nil)
                    {
                    case .failure(let refusal): return .refused(Self.socketRefusal(refusal))
                    case .success(let ticket):
                        handshake.send(
                            control: Control.serialize(["control": "pairing", "state": "pending"]))
                        return await wait(for: ticket, name: pair.name, handshake: handshake)
                    }
                }
            }
        }
    }

    /// Waits for the person, answering requests `not_paired` meanwhile. When the wait times out
    /// the ticket is cancelled and the request stays pending in Settings; when the connection
    /// drops first the request is withdrawn (`cancelled`), as the program that asked has gone.
    private func wait(for ticket: PairingTicket, name: String, handshake: SocketHandshake) async
        -> SocketAuthentication
    {
        // A waiter on the ticket marks the connection as live while the person answers.
        let waiter = Task { await ticket.outcome() }
        defer { waiter.cancel() }
        let deadline = ContinuousClock.now + timing.pairingWait
        while true {
            if let outcome = ticket.current {
                switch outcome {
                case .paired(let label, let answer):
                    handshake.send(
                        control: Control.serialize(["control": "paired", "label": label]))
                    switch answer {
                    case .welcome(let identity): return .client(socketIdentity(identity))
                    case .refused(let refusal): return .refused(Self.socketRefusal(refusal))
                    case .unpaired: return .closed
                    }
                case .refused(let refusal): return .refused(Self.socketRefusal(refusal))
                case .cancelled: return .closed
                }
            }
            let left = deadline - .now
            if Task.isCancelled {
                service.withdrawPairing(ticket)
                return .closed
            }
            guard left > .zero else {
                ticket.cancel()
                return .refused(Self.pairingTimeout)
            }
            switch await handshake.receive(within: min(left, timing.poll)) {
            case .closed:
                // Not under this join's lock: the service's hooks may run here.
                service.withdrawPairing(ticket)
                return .closed
            case .timeout: continue
            case .line(let line):
                switch Self.read(line, name: name) {
                case .answer(let answer): handshake.send(control: answer)
                case .ignore: continue
                case .pair:
                    handshake.send(control: Self.unexpected("pair"))
                }
            }
        }
    }

    private enum Line {
        case pair(PairingClaim)
        case answer(Data)
        case ignore
    }

    /// One line before `welcome`: `pair`, a request (ACCESS_DENIED `not_paired`), `cancel`
    /// (nothing to cancel) or something else (INVALID).
    private static func read(_ line: Data, name: String) -> Line {
        if let refusal = JSONGuard.check(line) {
            let message = "the line \(refusal)"
            return .answer(
                Control.errorResponse(
                    id: JSONGuard.topLevelID(line), code: .invalid, message: message,
                    issues: [API.ValidationIssue(path: "$", message: message)],
                    reason: refusal.reason))
        }
        guard let object = Control.object(line) else {
            return .answer(Control.unreadable(id: JSONGuard.topLevelID(line)))
        }
        if let control = object["control"] as? String {
            switch control {
            case "pair":
                return .pair(
                    PairingClaim(
                        kind: object["kind"] as? String ?? "",
                        label: object["label"] as? String ?? "",
                        name: object["name"] as? String ?? "",
                        scopes: (object["scopes"] as? [Any])?.compactMap { $0 as? String } ?? []))
            case "cancel": return .ignore
            default: return .answer(unexpected(control))
            }
        }
        let id = (object["id"] as? String).flatMap {
            (1...64).contains($0.unicodeScalars.count) ? $0 : nil
        }
        return .answer(
            ClientService.encode(
                id: id, ServiceError.accessDenied(.notPaired, Messages.notPaired(name))))
    }

    private static func unexpected(_ control: String) -> Data {
        Control.errorResponse(
            id: nil, code: .invalid, message: "unexpected control message \(control)",
            issues: [API.ValidationIssue(path: "$.control", message: "unexpected")])
    }

    // MARK: Sessions

    public func openSession(
        for client: SocketClientIdentity, hello: SocketHello, peer: SocketPeer
    ) async -> SocketSessionOpening {
        let made = state.withLock { $0.libraries }
        guard let library = await opener.library() else { return .refused(await closed()) }
        if let wanted = hello.library, wanted != library.id {
            return .refused(
                SocketRefusal(reason: "library_mismatch", message: Self.libraryMismatch))
        }
        var identity = Self.identity(client, hello: hello)
        // The wire's identity does not say it, so it is the registry's, and no when in doubt.
        identity.boards = service.mayUseBoards(identity.id)
        let core: any SocketSession
        do { core = try await opener.openSession(for: identity) } catch {
            service.log("socket: opening a core session failed: \(error)")
            return .refused(await closed())
        }
        let app = identity.kind == .agent ? startingApp.app(of: peer) : nil
        let session = JoinedSession(
            service: service, opener: opener, identity: identity, first: core, library: made,
            ticket: service.sessionOpened(identity, startedBy: app), batches: batches,
            budgets: budgets)
        return .opened(session, library: library)
    }

    /// The answer to `hello` while no library is open.
    private func closed() async -> SocketRefusal {
        guard let missing = await opener.missing() else {
            return SocketRefusal(reason: "library_closed", message: Self.libraryClosed)
        }
        return SocketRefusal(
            reason: "library_closed", message: missing.message, why: missing.rawValue)
    }

    /// The library is being closed, and another may open: every client is sent away and finds out
    /// with its next `hello`. By then `opener` has none.
    public func libraryLeaves(_ why: LibraryMissing) {
        let server = state.withLock { s in
            s.libraries += 1
            return s.server
        }
        for connection in server?.connections ?? [] {
            connection.bye(reason: "library_changed", message: why.message)
        }
    }

    // MARK: Directives

    /// Carries a service directive to live connections: the service's `directive` hook. Every
    /// request is checked again anyway, so a late or reordered directive never
    /// widens access.
    public func apply(_ directive: SessionDirective) {
        let server = state.withLock { $0.server }
        switch directive {
        case .closeClient(let id, let message):
            server?.closeConnections(ofClient: id.rawValue, reason: "revoked", message: message)
        case .closeAgents(let message):
            let agents = Set(
                (server?.connections ?? []).compactMap { $0.client }.filter { $0.kind == .agent }
                    .map(\.id))
            for id in agents {
                server?.closeConnections(ofClient: id, reason: "agents_off", message: message)
            }
        case .setPaused, .clientPaused:
            // The flag is not trusted: two directives may arrive out of order, so every
            // connection is told the registry's state as it is now.
            tellStates()
        case .grantChanged(let id, _, let scopes):
            let line = Control.serialize(["control": "scopes", "scopes": scopes.map(\.rawValue)])
            let targets = state.withLock { $0.open.values.filter { $0.identity.id == id } }
            for live in targets { live.connection.send(control: line) }
        }
    }

    /// Closes every extension connection with `bye` reason `origins_changed`, so each
    /// reconnects and is checked against the browser manifests the app has just rewritten.
    public func browserManifestsRewritten() {
        let targets = state.withLock {
            $0.open.values.filter { $0.identity.kind == .extension }.map(\.connection)
        }
        for connection in targets {
            connection.bye(reason: "origins_changed", message: Self.originsChanged)
        }
    }

    /// The server's `onChange`. A directive that landed while the connection was still in its
    /// handshake is applied here, after `welcome`.
    public func connectionChanged(_ change: SocketServer.Change) {
        switch change {
        case .closed(let connection):
            _ = state.withLock { $0.open.removeValue(forKey: ObjectIdentifier(connection)) }
        case .opened(let connection):
            guard let client = connection.client, let hello = connection.hello else { return }
            // Before any request is read: a minted batch is announced on this connection.
            (connection.session as? JoinedSession)?.attach(connection)
            let identity = Self.identity(client, hello: hello)
            let current = state.withLock {
                $0.open[ObjectIdentifier(connection)] = Live(
                    connection: connection, identity: identity, told: client.state.service)
                return $0.libraries
            }
            // It came in while its library was being closed.
            if let session = connection.session as? JoinedSession, session.library != current {
                connection.bye(
                    reason: "library_changed", message: LibraryMissing.moving.message)
                return
            }
            if case .failure(let error) = service.checkAccess(identity),
                let reason = error.reason, reason == .revoked || reason == .agentsOff
            {
                connection.bye(reason: reason.rawValue, message: error.error.message)
                return
            }
            tellStates()
        }
    }

    /// Sends `state` to every pausable connection whose last told state is out of date.
    private func tellStates() {
        state.withLock { s in
            for (key, live) in s.open where Grants.pausable(live.identity.kind) {
                let now: ClientIdentity.State
                switch service.checkAccess(live.identity) {
                case .success: now = .active
                case .failure(let error) where error.reason == .paused: now = .paused
                case .failure: continue
                }
                guard now != live.told else { continue }
                s.open[key]?.told = now
                live.connection.send(
                    control: Control.serialize(["control": "state", "state": now.rawValue]))
            }
        }
    }

    // MARK: Mapping

    /// The `welcome` identity; an agent is told its batch if one is still current.
    func socketIdentity(_ i: ClientIdentity) -> SocketClientIdentity {
        SocketClientIdentity(
            id: i.id.rawValue, label: i.label, name: i.name, kind: i.kind, scopes: i.scopes,
            state: i.state == .paused ? .paused : .active,
            batchID: i.kind == .agent ? batches.current(of: i.id) : nil)
    }

    /// The service identity behind a `welcome`, rebuilt from what the service returned: the
    /// same id, label, kind, name and scopes, the kind's command list and the `hello` origin.
    static func identity(_ c: SocketClientIdentity, hello: SocketHello) -> ClientIdentity {
        ClientIdentity(
            id: ClientID(unchecked: c.id), label: c.label, name: c.name, kind: c.kind,
            scopes: c.scopes, state: c.state.service,
            allowedCommands: Grants.allowedCommands(for: c.kind),
            origin: c.kind == .extension ? hello.origin : nil,
            browser: c.kind == .extension ? hello.browser : nil)
    }

    static func socketRefusal(_ r: Refusal) -> SocketRefusal {
        SocketRefusal(reason: r.reason.rawValue, message: r.message)
    }

    static let pairingTimeout = SocketRefusal(
        reason: RefusalReason.pairingTimeout.rawValue, message: Messages.pairingTimeout)
    static let libraryClosed = "No library is open in Squurl. Open one and try again."
    static let libraryMismatch =
        "Squurl has a different library open than the one this tool expects."
    static let originsChanged = "Squurl updated its browser settings; reconnect to continue."
}

extension SocketClientIdentity.State {
    fileprivate var service: ClientIdentity.State { self == .paused ? .paused : .active }
}

extension ServiceError {
    /// `details.reason` of an ACCESS_DENIED.
    fileprivate var reason: AccessDeniedReason? {
        guard error.code == .accessDenied, case .string(let r)? = error.details?["reason"] else {
            return nil
        }
        return AccessDeniedReason(rawValue: r)
    }
}

/// One connection's session: every request is checked by the service against the identity
/// from `welcome`, passed unchanged; the `layer: service` commands go to the service,
/// everything else to a core session opened with the client's current name and scopes.
final class JoinedSession: SocketSession, SocketEventHold {
    let events: AsyncStream<Data>
    /// Which library it is on (`ServiceJoin.State.libraries`).
    let library: Int
    private let service: ClientService
    private let opener: any CoreSessionOpener
    private let identity: ClientIdentity
    private let ticket: SessionTicket
    private let cores: Mutex<Cores>
    private let batches: Batches
    private let budgets: RequestBudgets
    /// The connection, for `batch` lines, and a `cli` connection's one batch.
    private let link = Mutex<(connection: SocketConnection?, batch: String?)>((nil, nil))

    /// The core commands that write, and so are filed in a batch.
    static let writes = Set(
        API.Commands.all.filter { $0.mutates && $0.layer == .core }.map(\.name))

    private struct Key: Hashable {
        var name: String
        var scopes: [API.Scope]
        var boards: Bool

        init(_ identity: ClientIdentity) {
            name = identity.name
            scopes = identity.scopes
            boards = identity.boards
        }
    }

    private struct Cores {
        var open: [Key: any SocketSession]
        var opening: [Key: Task<(any SocketSession)?, Never>] = [:]
        var closed = false
    }

    init(
        service: ClientService, opener: any CoreSessionOpener, identity: ClientIdentity,
        first: any SocketSession, library: Int = 0, ticket: SessionTicket, batches: Batches,
        budgets: RequestBudgets
    ) {
        self.library = library
        self.batches = batches
        self.budgets = budgets
        self.service = service
        self.opener = opener
        self.identity = identity
        self.ticket = ticket
        // The first core session carries the events for the connection's whole life.
        events = first.events
        cores = Mutex(Cores(open: [Key(identity): first]))
    }

    /// The registry's state as each event is due, never a directive's flag: a paused client
    /// (alone, or with every agent) is written no event line.
    var eventsHeld: Bool {
        guard Grants.pausable(identity.kind),
            case .failure(let error) = service.checkAccess(identity)
        else { return false }
        return error.reason == .paused
    }

    func handle(_ request: Data) async -> Data {
        let header = RequestHeader.read(request)
        let current: ClientIdentity
        switch service.checkAccess(identity) {
        case .failure(let error): return ClientService.encode(id: header.id, error)
        case .success(let now): current = now
        }
        // An agent's or the CLI's request over its client's rate limit runs and records nothing.
        if let refused = budgets.take(for: identity) {
            return ClientService.encode(id: header.id, refused)
        }
        if let command = header.command, ClientService.commands.contains(command) {
            return await service.handle(request, caller: identity)
        }
        guard let (core, waited) = await core(for: current) else {
            return ClientService.encode(
                id: header.id,
                ServiceError(.internal, "Squurl could not open a session for this client."))
        }
        // Opening a core session takes time: a revoke or pause that landed meanwhile holds.
        if waited, case .failure(let error) = service.checkAccess(identity) {
            return ClientService.encode(id: header.id, error)
        }
        var line = request
        if let command = header.command, Self.writes.contains(command) {
            line = filed(request, header)
        }
        if let browser = identity.browser, let command = header.command,
            command == API.Commands.ItemsAdd.info.name
                || command == API.Commands.SyncUpsert.info.name
        {
            service.extensionSaved(in: browser)
        }
        let command = header.command
        let allowed: @Sendable () -> Bool = { [weak self] in self?.mayAnswer(command) ?? false }
        let answer = await Asking.$stillAllowed.withValue(allowed) { await core.handle(line) }
        // What was changed is said whatever came after; what was read is not given to someone who
        // was stopped, or lost the leave for it, while it was made ready.
        if let command, Self.writes.contains(command) { return answer }
        switch service.checkAccess(identity) {
        case .failure(let error): return ClientService.encode(id: header.id, error)
        case .success(let now):
            guard !Self.covers(now, command) else { return answer }
            // Asked again as what it is now, the core refuses it in its own words.
            if let (core, _) = await self.core(for: now) { return await core.handle(line) }
            return ClientService.encode(
                id: header.id,
                ServiceError(.internal, "Squurl could not open a session for this client."))
        }
    }

    /// Whether the client may still have the answer to a command it was allowed to send.
    private func mayAnswer(_ command: String?) -> Bool {
        guard !cores.withLock({ $0.closed }), case .success(let now) = service.checkAccess(identity)
        else { return false }
        return Self.covers(now, command)
    }

    private static func covers(_ client: ClientIdentity, _ command: String?) -> Bool {
        guard let command, let info = API.Commands.info(named: command) else { return true }
        return client.scopes.contains(info.scope)
            && (client.boards || !command.hasPrefix("boards."))
    }

    func attach(_ connection: SocketConnection) {
        link.withLock { $0.connection = connection }
    }

    /// Files an `agent` or `cli` write that names no batch in one (`docs/protocols/socket.md`,
    /// Batches): the agent's current batch or the connection's, announced with a `batch` line
    /// before the response when just minted. A named batch goes to the core unchanged, which
    /// refuses one another client wrote in first (SCOPE_DENIED `not_own_batch`).
    private func filed(_ request: Data, _ header: RequestHeader) -> Data {
        guard identity.kind == .agent || identity.kind == .cli, !header.namesBatch else {
            return request
        }
        let (batch, minted, connection) = link.withLock { l -> (String, Bool, SocketConnection?) in
            if identity.kind == .agent {
                let (id, minted) = batches.forWrite(by: identity.id)
                return (id, minted, l.connection)
            }
            if let batch = l.batch { return (batch, false, l.connection) }
            let id = batches.mint()
            l.batch = id
            return (id, true, l.connection)
        }
        if minted {
            connection?.send(control: Control.serialize(["control": "batch", "batchId": batch]))
        }
        return Self.insert(batch, into: request)
    }

    /// The line with `"batchId":"<batch>",` after its opening brace. Only for an object that
    /// names a command and no `batchId`, so the result is one valid object.
    static func insert(_ batch: String, into line: Data) -> Data {
        guard let brace = line.firstIndex(of: UInt8(ascii: "{")) else { return line }
        var out = line
        out.insert(contentsOf: Data(#""batchId":"\#(batch)","#.utf8), at: line.index(after: brace))
        return out
    }

    /// The core session for the client's name and scopes as the registry has them now.
    private func core(for current: ClientIdentity) async -> (any SocketSession, waited: Bool)? {
        let key = Key(current)
        let opener = self.opener
        let found = cores.withLock { c -> (any SocketSession)? in c.open[key] }
        if let found { return (found, false) }
        let task = cores.withLock { c -> Task<(any SocketSession)?, Never>? in
            if let open = c.open[key] { return Task { open } }
            if let opening = c.opening[key] { return opening }
            let opening = Task { try? await opener.openSession(for: current) }
            c.opening[key] = opening
            return opening
        }
        guard let session = await task?.value else { return nil }
        let late = cores.withLock { c -> Bool in
            c.opening[key] = nil
            if c.open[key] == nil, !c.closed {
                c.open[key] = session
                // Only the first session's events reach the client; drain the others.
                Task { for await _ in session.events {} }
            }
            return c.closed
        }
        if late { session.close() }
        return (session, true)
    }

    func close() {
        let all = cores.withLock { c -> [any SocketSession] in
            c.closed = true
            return Array(c.open.values)
        }
        link.withLock { $0.connection = nil }
        for session in all { session.close() }
        service.sessionClosed(ticket)
    }
}

/// The `id` and `command` of a request line, read into a fixed struct (no recursion).
private struct RequestHeader: Decodable {
    var id: String?
    var command: String?
    /// The line has a `batchId` member (any value).
    var namesBatch = false

    static func read(_ line: Data) -> RequestHeader {
        (try? JSONDecoder().decode(RequestHeader.self, from: line)) ?? RequestHeader()
    }

    init() {}

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let id = try? c.decodeIfPresent(String.self, forKey: .id)
        self.id = id.flatMap { (1...64).contains($0.unicodeScalars.count) ? $0 : nil }
        command = try? c.decodeIfPresent(String.self, forKey: .command)
        namesBatch = c.contains(.batchId)
    }

    private enum CodingKeys: String, CodingKey { case id, command, batchId }
}

/// The batches socket clients write in: each agent's current batch, kept per client for the
/// server's life so it survives reconnects. Who owns a batch is the core's to check.
final class Batches: Sendable {
    private struct Current {
        var id: String
        var lastWrite: ContinuousClock.Instant
    }

    private struct State {
        var current: [ClientID: Current] = [:]
    }

    let idle: Duration
    private let now: @Sendable () -> ContinuousClock.Instant
    private let state = Mutex(State())

    init(idle: Duration, now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }) {
        self.idle = idle
        self.now = now
    }

    /// The agent's batch while it is current, for `welcome`.
    func current(of client: ClientID) -> String? {
        state.withLock { s in
            guard let c = s.current[client], now() - c.lastWrite < idle else {
                return nil
            }
            return c.id
        }
    }

    /// The agent's batch for a write now, and whether it was minted for this one.
    func forWrite(by client: ClientID) -> (String, minted: Bool) {
        state.withLock { s in
            let now = self.now()
            if let c = s.current[client], now - c.lastWrite < idle {
                s.current[client]?.lastWrite = now
                return (c.id, false)
            }
            let id = BatchID.generate().rawValue
            s.current[client] = Current(id: id, lastWrite: now)
            return (id, true)
        }
    }

    /// A new batch for one connection (a `cli` invocation).
    func mint() -> String { BatchID.generate().rawValue }
}
