import Foundation
import SquurlModels
import Synchronization

/// Bounds on what unpaired programs can make the app show.
public struct PairingLimits: Sendable, Hashable {
    /// Pending requests at once, over every label (the contract lists at most 100).
    public var maxPending: Int
    /// How long an unanswered request stays in Settings → Agents after it was made. The
    /// asking connection itself gives up after 120 seconds (the host's timer).
    public var lifetime: TimeInterval
    /// At most `maxNewPerWindow` new requests in any `window` seconds, whatever their labels,
    /// so a program cannot refill the list faster than a person answers it.
    public var window: TimeInterval
    public var maxNewPerWindow: Int

    public init(
        maxPending: Int = 5, lifetime: TimeInterval = 600, window: TimeInterval = 60,
        maxNewPerWindow: Int = 3
    ) {
        self.maxPending = maxPending
        self.lifetime = lifetime
        self.window = window
        self.maxNewPerWindow = maxNewPerWindow
    }
}

/// The app-level service: the consent store (docs/protocols/socket.md, docs/adr/0005, 0007).
///
/// It keeps the app-wide client registry and credential files, turns what a connecting client
/// presents into an identity or a refusal, runs pairing, answers `clients.*`, `app.info` and
/// `library.storage` (and routes `inbox.*`), and tells the host when sessions must change. It is independent of the socket:
/// the transport calls `authenticate`, `requestPairing`, `sessionOpened`/`sessionClosed`,
/// `checkAccess` before every core request, and `handle` for service commands.
///
/// What it can promise is limited by the honest boundary: any program running as the same user
/// can read the credential files and the registry. Tokens identify clients for scoping and
/// audit; visibility, pause, revoke and undo are the real controls. What this type guarantees is
/// that nothing a client sends turns agent access on, raises a grant, or pairs a client: only
/// the app's own commands do, and every request is checked against the registry as it is now.
public final class ClientService: Sendable {
    public struct Configuration: Sendable {
        /// The app's support folder (`~/Library/Application Support/Squurl`), holding
        /// `clients.json` and `credentials/`.
        public var folder: URL
        /// The open library's folder, which `library.storage` describes; nil when the host
        /// serves none (the command then fails).
        public var library: URL?
        public var now: @Sendable () -> Date
        public var limits: PairingLimits
        /// The extension origins the app wrote into native-messaging manifests.
        public var extensionOrigins: @Sendable () -> Set<String>
        /// Where problems go (never a token). The host sends it to the unified log.
        public var log: @Sendable (String) -> Void
        /// The absolute path of the `squurl` helper that `clients.setupText` puts in an agent
        /// app's config. By default the one inside the running app bundle
        /// (`Contents/Helpers/squurl`); nil outside a bundle unless the host gives one.
        public var helperPath: String?
        /// The running app bundle, whose build and place `app.info` reports. By default the
        /// bundle this process runs in; nil outside one (tests, the debug host).
        public var appBundle: URL? = Configuration.bundledApp()
        /// The person's home folder, which `library.storage` writes as `~`.
        public var home = FileManager.default.homeDirectoryForCurrentUser
        /// Where the browsers keep their data, which native host their manifests name, and where
        /// the app runs (`extension.*`). Nil: `<folder>/browsers`, the `SquurlNativeHost` beside
        /// `helperPath` and `appBundle`'s place, so a host that names none never reaches a real
        /// browser's folder.
        public var browsers: BrowserSwitch.Setup?
        /// Where the Mac saves screenshots (`com.apple.screencapture`'s `location`), read each
        /// time `inbox.folders` is asked for; nil is the Desktop. Tests replace it.
        public var screenshots: @Sendable () -> String? = WatchedFolders.screenshotLocation
        /// Tests only: called before each file step, to simulate a crash there.
        var fault: FaultHook?
        /// Tests only: how `library.storage` measures the folder.
        var walk: @Sendable (URL) -> Int? = LibrarySize.walk

        public init(
            folder: URL, library: URL? = nil, now: @escaping @Sendable () -> Date = { Date() },
            limits: PairingLimits = PairingLimits(),
            extensionOrigins: @escaping @Sendable () -> Set<String> = { [] },
            log: @escaping @Sendable (String) -> Void = { _ in },
            helperPath: String? = Configuration.bundledHelper()
        ) {
            self.folder = folder
            self.library = library
            self.now = now
            self.limits = limits
            self.extensionOrigins = extensionOrigins
            self.log = log
            self.helperPath = helperPath
        }

        /// The helper inside the running app bundle, or nil when this process is not in one.
        public static func bundledHelper() -> String? {
            bundledApp()?.appending(path: "Contents/Helpers/squurl").path
        }

        /// The app bundle this process runs in, or nil when it is not in one.
        public static func bundledApp() -> URL? {
            let bundle = Bundle.main.bundleURL
            return bundle.pathExtension == "app" ? bundle : nil
        }
    }

    struct Pending {
        var request: API.PairingRequest
        var expiresAt: Date
        let ticket: PairingTicket
    }

    struct State {
        /// Nil while failed closed.
        var registry: Registry?
        var problem: RegistryProblem?
        var pending: [Pending] = []
        /// When recent requests were made, for the rate limit.
        var made: [Date] = []
        var sessions: [ClientID: Int] = [:]
        var open: [UInt64: ClientID] = [:]
        var serial: UInt64 = 0
    }

    /// Callbacks collected under the lock and run after it.
    struct Effects {
        var changes: [ServiceChange] = []
        var directives: [SessionDirective] = []
        var presence: [API.ClientPresenceEvent] = []
        var resolutions: [(PairingTicket, PairingOutcome)] = []
        /// `client.pairingRequested` and `client.pairingResolved`, in the order they happened.
        var pairing: [API.Event] = []

        mutating func changed(_ change: ServiceChange) {
            if !changes.contains(change) { changes.append(change) }
        }
    }

    struct Host {
        var hooks = ServiceHooks()
        var inbox: (any InboxCommands)?
        var place: (any PlaceCommands)?
        /// The host has let its library go, or none has opened yet.
        var isClosed = false
        /// Why, when that is known.
        var missing: LibraryMissing?
    }

    let files: RegistryFiles
    let now: @Sendable () -> Date
    let limits: PairingLimits
    let origins: @Sendable () -> Set<String>
    let log: @Sendable (String) -> Void
    let helperPath: String?
    let appBundle: URL?
    /// `library.storage`'s answers; nil while no library is open.
    var size: LibrarySize? { sizes.withLock { $0 } }
    private let sizes: Mutex<LibrarySize?>
    private let measuring: @Sendable (URL) -> LibrarySize
    /// Which browsers the extension is on in (`extension.*`).
    public let browsers: BrowserSwitch
    /// The folders Squurl watches (`inbox.folders` and the commands that change the list).
    let watched: WatchedFolders
    let state: Mutex<State>
    let host = Mutex(Host())

    /// Reads the registry. A missing file means no clients and agent access off; a file that
    /// cannot be trusted leaves the service failed closed (see `status`), never reset.
    public init(_ configuration: Configuration) {
        files = RegistryFiles(path: configuration.folder.path, fault: configuration.fault)
        now = configuration.now
        limits = configuration.limits
        origins = configuration.extensionOrigins
        log = configuration.log
        helperPath = configuration.helperPath
        appBundle = configuration.appBundle
        measuring = { [configuration] in
            LibrarySize(
                folder: $0, home: configuration.home, now: configuration.now,
                walk: configuration.walk)
        }
        sizes = Mutex(configuration.library.map(measuring))
        let appBundle = configuration.appBundle
        browsers = BrowserSwitch(
            support: configuration.folder.path,
            setup: configuration.browsers
                ?? BrowserSwitch.Setup(
                    root: configuration.folder.appending(
                        path: "browsers", directoryHint: .isDirectory),
                    nativeHost: (configuration.helperPath.map {
                        URL(filePath: $0).deletingLastPathComponent()
                    } ?? configuration.folder).appending(path: "SquurlNativeHost"),
                    place: { appBundle.flatMap { AppPlace.transient($0) } }),
            origins: configuration.extensionOrigins, log: configuration.log)
        watched = WatchedFolders(
            support: configuration.folder.path, home: configuration.home,
            library: configuration.library, screenshots: configuration.screenshots,
            log: configuration.log)
        var initial = State()
        do {
            let registry = try files.load()
            initial.registry = registry
            do { try files.clean(keeping: registry) } catch {
                configuration.log("client registry: cleaning leftovers failed: \(error)")
            }
        } catch {
            initial.problem = error
            configuration.log("client registry failed closed: \(error)")
        }
        state = Mutex(initial)
    }

    /// Sets the host's callbacks. They must not call back into the service synchronously.
    public func setHooks(_ hooks: ServiceHooks) { host.withLock { $0.hooks = hooks } }

    /// Supplies (or removes) the Inbox importer that answers `inbox.*`.
    public func setInbox(_ inbox: (any InboxCommands)?) { host.withLock { $0.inbox = inbox } }

    /// Supplies what answers `place.*`.
    public func setPlace(_ place: (any PlaceCommands)?) { host.withLock { $0.place = place } }

    /// The library that is open from now on; nil while there is none, and why.
    public func setLibrary(_ folder: URL?, missing: LibraryMissing? = nil) {
        sizes.withLock { $0 = folder.map(measuring) }
        host.withLock { ($0.isClosed, $0.missing) = (folder == nil, missing) }
        // One that is away is still not to be watched when it is back.
        if let folder { watched.setLibrary(folder) }
    }

    public var status: RegistryStatus {
        state.withLock { s in s.problem.map { .failedClosed($0) } ?? .ready }
    }

    /// The person's explicit way out of a failed-closed registry, and a fresh start for one
    /// that reads fine (`clients.resetRegistry`; a button in Settings → Agents, never
    /// automatic). An unusable `clients.json` is moved aside as `clients.json.unusable-<time>`,
    /// never deleted. Every client, credential file, pending request (each resolves
    /// `cancelled`) and declined label goes; agent access is off and nothing is paused. Every
    /// client must be set up again. Returns the name the old file was kept under, or nil. A
    /// folder problem (a link, another owner) cannot be fixed from here and throws; a reset
    /// that holds but could not be saved throws `not_saved`.
    /// Browsers that were on stay on, and the `extension` client is made again at once.
    @discardableResult
    public func resetRegistry() throws -> String? {
        let kept = try locked { s, e in
            if let problem = s.problem, case .unsafeFolder = problem { throw problem }
            var kept: String?
            if s.problem != nil {
                do { kept = try files.moveAside(at: now()) } catch let error as FileFailure
                    where error.code == ENOENT
                {
                    // It vanished meanwhile: nothing to keep.
                }
            }
            let fresh = Registry()
            var unsaved = false
            do { try files.save(fresh) } catch is SimulatedCrash {
                throw SimulatedCrash()
            } catch {
                // Everything a reset does narrows access, so it holds even unsaved.
                log("clients.resetRegistry: saving the registry failed: \(error)")
                unsaved = true
            }
            try? files.clean(keeping: fresh)
            s.registry = fresh
            s.problem = nil
            let at = now()
            for p in s.pending {
                e.resolutions.append((p.ticket, .cancelled))
                e.pairing.append(Self.resolved(p.request.requestId, .cancelled, at: at))
            }
            s.pending.removeAll()
            e.changed(.pending)
            e.changed(.clients)
            e.changed(.access)
            if unsaved { throw ServiceError.notSaved }
            return kept
        }
        if browsers.anyOn {
            do { try makeExtensionClient() } catch {
                log("clients.resetRegistry: the extension client was not made again: \(error)")
            }
        }
        return kept
    }

    static func resolved(
        _ requestId: String, _ outcome: API.PairingOutcome, at: Date, clientId: ClientID? = nil
    ) -> API.Event {
        .clientPairingResolved(
            API.ClientPairingResolvedEvent(
                at: at, requestId: requestId, outcome: outcome, clientId: clientId))
    }

    // MARK: Identity

    /// Turns what a connecting client presents into a handshake answer. This is what the
    /// socket's authenticator calls for `hello`.
    public func authenticate(_ hello: ClientHello) -> ClientAuthentication {
        guard let kind = API.ClientKind(rawValue: hello.kind), Grants.usesSocket(kind) else {
            return .refused(Refusal(.kindNotAllowed, Messages.kindNotAllowed))
        }
        let origins = kind == .extension ? self.origins() : []
        let hash = hello.token.flatMap(ClientToken.init)?.sha256Hex
        return
            (try? locked { s, _ -> ClientAuthentication in
                guard let registry = s.registry, SocketProtocol.isValidLabel(hello.label) else {
                    return .unpaired(canRequest: false)
                }
                if let hash, let record = registry.record(forTokenHash: hash) {
                    guard record.label == hello.label, record.kind == kind else {
                        return .refused(Refusal(.clientMismatch, Messages.clientMismatch))
                    }
                    return Self.admit(record, origin: hello.origin, origins: origins, in: registry)
                }
                // A program with a revoked app's label, with no token or a lost one, is that app
                // asking again: refused as revoked until the person removes the record.
                if let revoked = registry.revoked(label: hello.label) {
                    return .refused(Refusal(.revoked, Messages.revoked(revoked.name)))
                }
                return .unpaired(canRequest: Self.mayRequest(kind, hello.label, in: registry))
            }) ?? .unpaired(canRequest: false)
    }

    /// Checks a session's client again before a request, as the registry is now: ACCESS_DENIED
    /// (`not_paired`, `revoked`, `agents_off`, `paused`) or the identity with its current name,
    /// scopes and command list. The app is always allowed.
    public func checkAccess(_ identity: ClientIdentity) -> Result<ClientIdentity, ServiceError> {
        if identity.kind == .app { return .success(identity) }
        let origins = identity.kind == .extension ? self.origins() : []
        let checked = try? locked { s, _ -> Result<ClientIdentity, ServiceError> in
            guard let registry = s.registry else {
                return .failure(.accessDenied(.registryUnavailable, Messages.registryUnavailable))
            }
            guard let i = registry.index(of: identity.id),
                registry.clients[i].kind == identity.kind,
                registry.clients[i].label == identity.label
            else {
                return .failure(.accessDenied(.notPaired, Messages.notPaired(identity.name)))
            }
            let record = registry.clients[i]
            if record.state == .revoked {
                return .failure(.accessDenied(.revoked, Messages.revoked(record.name)))
            }
            if record.kind == .agent, !registry.agentAccess {
                return .failure(.accessDenied(.agentsOff, Messages.agentsOff))
            }
            if record.paused == true || (Grants.pausable(record.kind) && registry.agentsPaused) {
                return .failure(.accessDenied(.paused, Messages.paused))
            }
            // The browser list can change while a session is open (a browser unticked).
            if record.kind == .extension {
                guard let origin = identity.origin, origins.contains(origin) else {
                    return .failure(.accessDenied(.notPaired, Messages.originNotAllowed))
                }
            }
            return .success(Self.identity(record, state: .active, origin: identity.origin))
        }
        return checked ?? .failure(.accessDenied(.notPaired, Messages.notPaired(identity.name)))
    }

    /// Whether the person has agreed to boards for this client.
    func mayUseBoards(_ id: ClientID) -> Bool {
        let boards = try? locked { s, _ in
            s.registry.flatMap { r in r.index(of: id).map { r.clients[$0].boards } }
        }
        return (boards ?? nil) ?? false
    }

    static func identity(_ record: StoredClient, state: ClientIdentity.State, origin: String?)
        -> ClientIdentity
    {
        ClientIdentity(
            id: record.id, label: record.label, name: record.name, kind: record.kind,
            scopes: Grants.limit(record.scopes, to: record.kind), state: state,
            allowedCommands: Grants.allowedCommands(for: record.kind), boards: record.boards,
            origin: record.kind == .extension ? origin : nil)
    }

    /// The checks after a token matched a record (or after pairing created one).
    static func admit(
        _ record: StoredClient, origin: String?, origins: Set<String>, in registry: Registry
    ) -> ClientAuthentication {
        if record.state == .revoked {
            return .refused(Refusal(.revoked, Messages.revoked(record.name)))
        }
        if record.kind == .extension {
            guard let origin, origins.contains(origin) else {
                return .refused(Refusal(.originNotAllowed, Messages.originNotAllowed))
            }
        }
        if record.kind == .agent, !registry.agentAccess {
            return .refused(Refusal(.agentsOff, Messages.agentsOff))
        }
        let paused =
            record.paused == true || (Grants.pausable(record.kind) && registry.agentsPaused)
        return .welcome(identity(record, state: paused ? .paused : .active, origin: origin))
    }

    static func mayRequest(_ kind: API.ClientKind, _ label: String, in registry: Registry) -> Bool {
        guard Grants.mayRequestPairing(kind) else { return false }
        if kind == .agent, !registry.agentAccess { return false }
        return !registry.declined.contains(label)
    }

    // MARK: Pairing

    /// Handles a `pair` control line from an unpaired connection whose `hello` was `hello`.
    /// On success the request is pending and the ticket waits for the person's answer.
    public func requestPairing(
        hello: ClientHello, claim: PairingClaim, executablePath: String?,
        app: API.AgentAppSetup? = nil
    ) -> Result<PairingTicket, Refusal> {
        guard let kind = API.ClientKind(rawValue: claim.kind), Grants.mayRequestPairing(kind) else {
            return .failure(Refusal(.kindNotAllowed, Messages.pairKindNotAllowed))
        }
        guard claim.kind == hello.kind, claim.label == hello.label,
            SocketProtocol.isValidLabel(claim.label)
        else {
            return .failure(Refusal(.clientMismatch, Messages.clientMismatch))
        }
        let name = Names.clientName(claim.name) ?? Names.clientName(hello.name) ?? claim.label
        let scopes = Grants.limit(claim.scopes.compactMap(API.Scope.init(rawValue:)), to: kind)
        guard let random = try? SecureRandom.hex(12) else {
            return .failure(Refusal(.pairingBusy, Messages.pairingBusy))
        }
        let busy = Refusal(.pairingBusy, Messages.pairingBusy)
        let result = try? locked { s, e -> Result<PairingTicket, Refusal> in
            guard let registry = s.registry else {
                return .failure(Refusal(.pairingBusy, Messages.registryUnavailable))
            }
            if let revoked = registry.revoked(label: claim.label) {
                return .failure(Refusal(.revoked, Messages.revoked(revoked.name)))
            }
            if kind == .agent, !registry.agentAccess {
                return .failure(Refusal(.agentsOff, Messages.agentsOff))
            }
            if registry.declined.contains(claim.label) {
                return .failure(Refusal(.denied, Messages.denied(name)))
            }
            if registry.active(label: claim.label) != nil {
                return .failure(Refusal(.labelTaken, Messages.labelTaken(claim.label)))
            }
            // One request per label, a cap on the list, and a rate over every label.
            if s.pending.contains(where: { $0.request.label == claim.label }) {
                return .failure(busy)
            }
            if s.pending.count >= limits.maxPending { return .failure(busy) }
            if s.made.count >= limits.maxNewPerWindow { return .failure(busy) }
            let at = now()
            let request = API.PairingRequest(
                requestId: "pair_\(random)", kind: kind, label: claim.label, name: name,
                scopes: scopes, executablePath: Names.executablePath(executablePath),
                nameInUse: Self.nameInUse(name, in: registry) ? true : nil, app: app,
                requestedAt: at)
            let ticket = PairingTicket(requestId: request.requestId)
            s.pending.append(
                Pending(request: request, expiresAt: at + limits.lifetime, ticket: ticket))
            s.made.append(at)
            e.changed(.pending)
            e.pairing.append(
                .clientPairingRequested(API.ClientPairingRequestedEvent(at: at, request: request)))
            return .success(ticket)
        }
        return result ?? .failure(busy)
    }

    /// The asking connection closed before an answer: its request is withdrawn and the app hears
    /// `cancelled`, so nobody approves a program that has gone. Once the request has left
    /// pending (answered, expired, withdrawn) this does nothing, so a close racing an answer
    /// ends with one outcome: whichever takes the lock first.
    func withdrawPairing(_ ticket: PairingTicket) {
        _ = try? locked { s, e in
            guard let i = s.pending.firstIndex(where: { $0.ticket === ticket }) else {
                // An approval won by a hair and counted this connection's session, which will
                // never open: presence says so, with the client's real count.
                if let id = ticket.takeCountedSession() { touch(id, in: &s, effects: &e) }
                return
            }
            let withdrawn = s.pending.remove(at: i)
            e.resolutions.append((withdrawn.ticket, .cancelled))
            e.pairing.append(Self.resolved(withdrawn.request.requestId, .cancelled, at: now()))
            e.changed(.pending)
        }
    }

    /// Whether an active client already has a name that reads the same (`Names.comparable`);
    /// `except` leaves one client out, for `nameShared`, which asks it of a listed client.
    static func nameInUse(_ name: String, in registry: Registry, except: ClientID? = nil) -> Bool {
        let wanted = Names.comparable(name)
        return registry.clients.contains {
            $0.id != except && $0.state == .active && Names.comparable($0.name) == wanted
        }
    }

    /// Expires pending requests whose time is up. Every other call does this too; the host
    /// calls it on a timer so the list in Settings stays current.
    public func sweep() { _ = try? locked { _, _ in () } }

    // MARK: Sessions

    /// Counts an open session (after `welcome`) for `sessions` and presence, and notes when the
    /// client was last seen.
    /// `app` is the one that started the program, where that is certain (`StartingApp`).
    public func sessionOpened(_ identity: ClientIdentity, startedBy app: API.AgentAppSetup? = nil)
        -> SessionTicket
    {
        let serial =
            (try? locked { s, e -> UInt64 in
                s.serial += 1
                guard identity.kind != .app else { return s.serial }
                s.open[s.serial] = identity.id
                s.sessions[identity.id, default: 0] += 1
                if let i = s.registry?.index(of: identity.id),
                    s.registry?.clients[i].app != app?.rawValue
                {
                    // Saved with the time it was last seen, so no more often than that.
                    s.registry?.clients[i].app = app?.rawValue
                    e.changed(.clients)
                }
                touch(identity.id, in: &s, effects: &e)
                return s.serial
            }) ?? 0
        if identity.kind == .extension, let browser = identity.browser {
            browsers.remember(browser, \.seen, at: now(), after: 60)
        }
        return SessionTicket(clientId: identity.id, serial: serial)
    }

    /// Ends a session opened with `sessionOpened`. Closing twice does nothing.
    public func sessionClosed(_ ticket: SessionTicket) {
        _ = try? locked { s, e in
            guard s.open.removeValue(forKey: ticket.serial) != nil else { return }
            let left = max(0, (s.sessions[ticket.clientId] ?? 1) - 1)
            s.sessions[ticket.clientId] = left == 0 ? nil : left
            touch(ticket.clientId, in: &s, effects: &e)
        }
    }

    /// Updates `lastSeenAt` and announces presence. The time is saved at most once a minute
    /// per client (best effort): a paired client that reconnects in a loop must not turn every
    /// connection into a synced registry write held under the lock every request waits on.
    private func touch(_ id: ClientID, in s: inout State, effects e: inout Effects) {
        guard var registry = s.registry, let i = registry.index(of: id) else { return }
        let at = now()
        if registry.clients[i].lastSeenAt.map({ at.timeIntervalSince($0) >= 60 }) ?? true {
            registry.clients[i].lastSeenAt = at
            do {
                try files.save(registry)
                s.registry = registry
            } catch {
                log("client registry: saving last seen failed: \(error)")
            }
        }
        let record = registry.clients[i]
        let count = sessionCount(record, in: s)
        e.presence.append(
            API.ClientPresenceEvent(
                at: at, clientId: id, name: record.name, kind: record.kind, connected: count > 0,
                sessions: count))
    }

    func sessionCount(_ record: StoredClient, in s: State) -> Int {
        record.state == .active ? s.sessions[record.id] ?? 0 : 0
    }

    // MARK: Locking

    /// Runs `body` under the lock after expiring old requests, then runs the collected
    /// callbacks outside it.
    func locked<T: Sendable>(_ body: (inout State, inout Effects) throws -> T) throws -> T {
        var effects = Effects()
        let at = now()
        let result: Result<T, any Error> = state.withLock { s in
            expire(&s, at: at, effects: &effects)
            do { return .success(try body(&s, &effects)) } catch { return .failure(error) }
        }
        perform(effects)
        return try result.get()
    }

    private func expire(_ s: inout State, at: Date, effects e: inout Effects) {
        s.made.removeAll { $0 <= at - limits.window }
        let expired = s.pending.filter { $0.expiresAt <= at }
        guard !expired.isEmpty else { return }
        s.pending.removeAll { $0.expiresAt <= at }
        for p in expired {
            e.resolutions.append(
                (p.ticket, .refused(Refusal(.pairingTimeout, Messages.pairingTimeout))))
            e.pairing.append(Self.resolved(p.request.requestId, .expired, at: at))
        }
        e.changed(.pending)
    }

    private func perform(_ effects: Effects) {
        for (ticket, outcome) in effects.resolutions { ticket.resolve(outcome) }
        guard
            !effects.changes.isEmpty || !effects.directives.isEmpty || !effects.presence.isEmpty
                || !effects.pairing.isEmpty
        else { return }
        let hooks = host.withLock { $0.hooks }
        for d in effects.directives { hooks.directive(d) }
        for p in effects.presence { hooks.presence(p) }
        for event in effects.pairing { hooks.pairing(event) }
        for c in effects.changes { hooks.changed(c) }
        // A folder whose client was revoked is no longer watched.
        if effects.changes.contains(.clients), watched.watcher.withLock({ $0 }) != nil {
            Task { await self.tellWatcher() }
        }
    }
}
