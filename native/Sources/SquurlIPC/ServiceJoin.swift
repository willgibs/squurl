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
}

/// Joins the app-level service (`ClientService`) to the socket transport: it is the server's
/// authenticator (pairing runs inside the handshake) and its session provider (every request is
/// checked by the service, then runs on the client's core session), and it carries the
/// service's directives to live connections (`docs/protocols/socket.md`).
///
/// Wiring: create it, start the `SocketServer` with it as both hooks and `connectionChanged` as
/// `onChange`, `attach` the server, and pass `apply` as the service's `directive` hook.
public final class ServiceJoin: SocketAuthenticator, SocketSessionProvider {
    public struct Timing: Sendable {
        /// How long an unpaired connection may take to send `pair`.
        public var pairWindow: Duration = .seconds(30)
        /// How long a connection waits for the person's answer to its pairing request.
        public var pairingWait: Duration = .seconds(120)
        /// How often a waiting connection looks at its ticket between reads.
        public var poll: Duration = .milliseconds(100)

        public init() {}
    }

    public let service: ClientService
    let opener: any CoreSessionOpener
    let timing: Timing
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
    }

    public init(service: ClientService, opener: any CoreSessionOpener, timing: Timing = Timing()) {
        self.service = service
        self.opener = opener
        self.timing = timing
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
        case .welcome(let identity): return .client(Self.socketIdentity(identity))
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
                        hello: claim, claim: pair, executablePath: peer.executablePath)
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

    /// Waits for the person, answering requests `not_paired` meanwhile. The ticket is cancelled
    /// (the request stays pending in Settings) when the connection drops or the wait times out.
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
                    case .welcome(let identity): return .client(Self.socketIdentity(identity))
                    case .refused(let refusal): return .refused(Self.socketRefusal(refusal))
                    case .unpaired: return .closed
                    }
                case .refused(let refusal): return .refused(Self.socketRefusal(refusal))
                case .cancelled: return .closed
                }
            }
            let left = deadline - .now
            guard left > .zero, !Task.isCancelled else {
                ticket.cancel()
                return Task.isCancelled ? .closed : .refused(Self.pairingTimeout)
            }
            switch await handshake.receive(within: min(left, timing.poll)) {
            case .closed:
                ticket.cancel()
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
            return .answer(
                Control.errorResponse(
                    id: nil, code: .invalid, message: "the line is not a JSON object",
                    issues: [API.ValidationIssue(path: "$", message: "expected an object")]))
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
        guard let library = await opener.library() else {
            return .refused(
                SocketRefusal(reason: "library_closed", message: Self.libraryClosed))
        }
        if let wanted = hello.library, wanted != library.id {
            return .refused(
                SocketRefusal(reason: "library_mismatch", message: Self.libraryMismatch))
        }
        let identity = Self.identity(client, hello: hello)
        let core: any SocketSession
        do { core = try await opener.openSession(for: identity) } catch {
            service.log("socket: opening a core session failed: \(error)")
            return .refused(SocketRefusal(reason: "library_closed", message: Self.libraryClosed))
        }
        let session = JoinedSession(
            service: service, opener: opener, identity: identity, first: core,
            ticket: service.sessionOpened(identity))
        return .opened(session, library: library)
    }

    // MARK: Directives

    /// Carries a service directive to live connections. Pass it as the service's `directive`
    /// hook. Every request is checked again anyway, so a late or reordered directive never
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
        case .setPaused:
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
            let identity = Self.identity(client, hello: hello)
            state.withLock {
                $0.open[ObjectIdentifier(connection)] = Live(
                    connection: connection, identity: identity, told: client.state.service)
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

    static func socketIdentity(_ i: ClientIdentity) -> SocketClientIdentity {
        SocketClientIdentity(
            id: i.id.rawValue, label: i.label, name: i.name, kind: i.kind, scopes: i.scopes,
            state: i.state == .paused ? .paused : .active)
    }

    /// The service identity behind a `welcome`, rebuilt from what the service returned: the
    /// same id, label, kind, name and scopes, the kind's command list and the `hello` origin.
    static func identity(_ c: SocketClientIdentity, hello: SocketHello) -> ClientIdentity {
        ClientIdentity(
            id: ClientID(unchecked: c.id), label: c.label, name: c.name, kind: c.kind,
            scopes: c.scopes, state: c.state.service,
            allowedCommands: Grants.allowedCommands(for: c.kind),
            origin: c.kind == .extension ? hello.origin : nil)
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
/// from `welcome`, passed unchanged; `clients.*` and `inbox.*` go to the service, everything
/// else to a core session opened with the client's current name and scopes.
final class JoinedSession: SocketSession {
    let events: AsyncStream<Data>
    private let service: ClientService
    private let opener: any CoreSessionOpener
    private let identity: ClientIdentity
    private let ticket: SessionTicket
    private let cores: Mutex<Cores>

    private struct Key: Hashable {
        var name: String
        var scopes: [API.Scope]
    }

    private struct Cores {
        var open: [Key: any SocketSession]
        var opening: [Key: Task<(any SocketSession)?, Never>] = [:]
        var closed = false
    }

    init(
        service: ClientService, opener: any CoreSessionOpener, identity: ClientIdentity,
        first: any SocketSession, ticket: SessionTicket
    ) {
        self.service = service
        self.opener = opener
        self.identity = identity
        self.ticket = ticket
        // The first core session carries the events for the connection's whole life.
        events = first.events
        cores = Mutex(Cores(open: [Key(name: identity.name, scopes: identity.scopes): first]))
    }

    func handle(_ request: Data) async -> Data {
        let header = RequestHeader.read(request)
        let current: ClientIdentity
        switch service.checkAccess(identity) {
        case .failure(let error): return ClientService.encode(id: header.id, error)
        case .success(let now): current = now
        }
        if let command = header.command, ClientService.commands.contains(command) {
            return await service.handle(request, caller: identity)
        }
        guard let core = await core(for: current) else {
            return ClientService.encode(
                id: header.id,
                ServiceError(.internal, "Squurl couldn't open a session for this client."))
        }
        return await core.handle(request)
    }

    /// The core session for the client's name and scopes as the registry has them now.
    private func core(for current: ClientIdentity) async -> (any SocketSession)? {
        let key = Key(name: current.name, scopes: current.scopes)
        let opener = self.opener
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
        return session
    }

    func close() {
        let all = cores.withLock { c -> [any SocketSession] in
            c.closed = true
            return Array(c.open.values)
        }
        for session in all { session.close() }
        service.sessionClosed(ticket)
    }
}

/// The `id` and `command` of a request line, read into a fixed struct (no recursion).
private struct RequestHeader: Decodable {
    var id: String?
    var command: String?

    static func read(_ line: Data) -> RequestHeader {
        (try? JSONDecoder().decode(RequestHeader.self, from: line)) ?? RequestHeader()
    }

    init() {}

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let id = try? c.decodeIfPresent(String.self, forKey: .id)
        self.id = id.flatMap { (1...64).contains($0.unicodeScalars.count) ? $0 : nil }
        command = try? c.decodeIfPresent(String.self, forKey: .command)
    }

    private enum CodingKeys: String, CodingKey { case id, command }
}
