import Foundation
import SquurlModels

// The service layer's commands (`layer: service` in the contract): `clients.*`, `app.info`,
// `library.storage` and `extension.*` answered here and `inbox.*` routed to the host's Inbox importer. Every one is
// settings-scoped, so only the app may call them; the checks run in the contract's order: ACCESS_DENIED for the client itself,
// UNKNOWN_COMMAND, the host-only command list, INVALID, then SCOPE_DENIED.

extension ClientService {
    /// The commands `handle` answers.
    public static let commands: Set<String> = Set(API.Commands.all(in: .service).map(\.name))

    /// Whether a request names one of them, for a host that keeps the core's own commands and the
    /// service's apart (scanned only when its size and depth pass; `handle` checks both again).
    public static func answers(_ request: Data) -> Bool {
        struct Header: Decodable { var command: String? }
        guard JSONGuard.check(request) == nil,
            let command = try? JSONDecoder().decode(Header.self, from: request).command
        else { return false }
        return commands.contains(command)
    }

    /// Runs one service request envelope (UTF-8 JSON) for `caller` and returns the response
    /// envelope. Never throws.
    public func handle(_ request: Data, caller: ClientIdentity) async -> Data {
        guard request.count <= API.Limits.maxRequestBytes else {
            let message =
                "the request is \(request.count) bytes; the limit is \(API.Limits.maxRequestBytes)"
            return Self.encode(
                id: nil,
                ServiceError(
                    .invalid, message, details: ["reason": .string("too_large")],
                    issues: [API.ValidationIssue(path: "$", message: message)]))
        }
        // Counted before the parse below, which recurses once per level on a 512 KiB stack.
        if let refusal = JSONGuard.check(request) {
            let message = "the request \(refusal)"
            return Self.encode(
                id: JSONGuard.topLevelID(request),
                ServiceError(
                    .invalid, message, details: ["reason": .string(refusal.reason)],
                    issues: [API.ValidationIssue(path: "$", message: message)]))
        }
        guard
            let object = try? JSONSerialization.jsonObject(with: request, options: [])
                as? [String: Any]
        else {
            return Self.encode(
                id: JSONGuard.topLevelID(request),
                ServiceError(
                    .invalid, "the request cannot be read as a JSON object",
                    issues: [API.ValidationIssue(path: "$", message: "expected an object")]))
        }
        let id = (object["id"] as? String).flatMap {
            (1...64).contains($0.unicodeScalars.count) ? $0 : nil
        }
        // The client itself first: a refused client learns nothing about commands.
        var caller = caller
        switch checkAccess(caller) {
        case .failure(let error): return Self.encode(id: id, error)
        case .success(let current): caller = current
        }
        guard let name = object["command"] as? String, Self.commands.contains(name) else {
            let text = (object["command"] as? String).map { "unknown command \($0)" }
            return Self.encode(
                id: id, ServiceError(.unknownCommand, text ?? "the request names no command"))
        }
        if let allowed = caller.allowedCommands, !allowed.contains(name) {
            return Self.encode(
                id: id,
                ServiceError(
                    .scopeDenied, "this client may not use \(name)",
                    details: ["reason": .string("command_not_allowed")]))
        }
        switch name {
        case API.Commands.ClientsList.info.name:
            return await run(API.Commands.ClientsList.self, request, id, caller) { _ in
                try self.list(for: caller)
            }
        case API.Commands.ClientsCreate.info.name:
            return await run(API.Commands.ClientsCreate.self, request, id, caller) {
                try self.create($0)
            }
        case API.Commands.ClientsUpdate.info.name:
            return await run(API.Commands.ClientsUpdate.self, request, id, caller) {
                try self.update($0)
            }
        case API.Commands.ClientsRevoke.info.name:
            return await run(API.Commands.ClientsRevoke.self, request, id, caller) {
                try await self.revokeClient($0)
            }
        case API.Commands.ClientsAnswerPairing.info.name:
            return await run(API.Commands.ClientsAnswerPairing.self, request, id, caller) {
                try self.answerPairing($0)
            }
        case API.Commands.ClientsSetAccess.info.name:
            return await run(API.Commands.ClientsSetAccess.self, request, id, caller) {
                try self.setAccess($0)
            }
        case API.Commands.ClientsSetPaused.info.name:
            return await run(API.Commands.ClientsSetPaused.self, request, id, caller) {
                try self.setPaused($0)
            }
        case API.Commands.ClientsRemove.info.name:
            return await run(API.Commands.ClientsRemove.self, request, id, caller) {
                try self.remove($0)
            }
        case API.Commands.ClientsResetRegistry.info.name:
            return await run(API.Commands.ClientsResetRegistry.self, request, id, caller) { _ in
                do { try self.resetRegistry() } catch let problem as RegistryProblem {
                    self.log("clients.resetRegistry: \(problem)")
                    throw ServiceError(
                        .internal, Messages.resetFailed,
                        details: ["reason": .string("unsafe_folder")])
                }
                return API.ClientsResetRegistryResult()
            }
        case API.Commands.ClientsSetupText.info.name:
            return await run(API.Commands.ClientsSetupText.self, request, id, caller) {
                try self.setupText($0)
            }
        case API.Commands.AppInfo.info.name:
            return await run(API.Commands.AppInfo.self, request, id, caller) { _ in
                self.appInfo()
            }
        case API.Commands.LibraryStorage.info.name:
            return await run(API.Commands.LibraryStorage.self, request, id, caller) { _ in
                try self.libraryStorage()
            }
        case API.Commands.PlaceGet.info.name:
            return await run(API.Commands.PlaceGet.self, request, id, caller) { _ in
                try await self.place().get()
            }
        case API.Commands.PlaceAbout.info.name:
            return await run(API.Commands.PlaceAbout.self, request, id, caller) {
                try await self.place().about($0)
            }
        case API.Commands.PlaceOpen.info.name:
            return await run(API.Commands.PlaceOpen.self, request, id, caller) {
                try await self.place().open($0)
            }
        case API.Commands.PlaceOpenNew.info.name:
            return await run(API.Commands.PlaceOpenNew.self, request, id, caller) { _ in
                try await self.place().openNew()
            }
        case API.Commands.PlaceOpenEarlier.info.name:
            return await run(API.Commands.PlaceOpenEarlier.self, request, id, caller) {
                try await self.place().openEarlier($0)
            }
        case API.Commands.PlaceForgetEarlier.info.name:
            return await run(API.Commands.PlaceForgetEarlier.self, request, id, caller) {
                try await self.place().forgetEarlier($0)
                return API.PlaceForgetEarlierResult()
            }
        case API.Commands.ExtensionBrowsers.info.name:
            return await run(API.Commands.ExtensionBrowsers.self, request, id, caller) { _ in
                self.browsers.list()
            }
        case API.Commands.ExtensionSetBrowser.info.name:
            return await run(API.Commands.ExtensionSetBrowser.self, request, id, caller) {
                try await self.setBrowser($0)
            }
        case API.Commands.InboxFailed.info.name:
            return await run(API.Commands.InboxFailed.self, request, id, caller) { _ in
                try await self.inbox().failed()
            }
        case API.Commands.InboxRetry.info.name:
            return await run(API.Commands.InboxRetry.self, request, id, caller) {
                try await self.inbox().retry($0)
            }
        case API.Commands.InboxDiscard.info.name:
            return await run(API.Commands.InboxDiscard.self, request, id, caller) {
                try await self.inbox().discard($0)
            }
        case API.Commands.InboxFolders.info.name:
            return await run(API.Commands.InboxFolders.self, request, id, caller) { _ in
                self.folders()
            }
        case API.Commands.InboxAddFolder.info.name:
            return await run(API.Commands.InboxAddFolder.self, request, id, caller) {
                try await self.addFolder($0)
            }
        case API.Commands.InboxUpdateFolder.info.name:
            return await run(API.Commands.InboxUpdateFolder.self, request, id, caller) {
                try await self.updateFolder($0)
            }
        case API.Commands.InboxRemoveFolder.info.name:
            return await run(API.Commands.InboxRemoveFolder.self, request, id, caller) {
                try await self.removeFolder($0)
            }
        case API.Commands.InboxRestoreFolder.info.name:
            return await run(API.Commands.InboxRestoreFolder.self, request, id, caller) {
                try await self.restoreFolder($0)
            }
        default:
            // A service command added to the contract but not routed here yet.
            return Self.encode(id: id, ServiceError(.unknownCommand, "unknown command \(name)"))
        }
    }

    /// Decode and validate, check the scope (and that the caller is the app), run, encode.
    private func run<C: APICommand>(
        _: C.Type, _ data: Data, _ id: String?, _ caller: ClientIdentity,
        _ body: (C.Params) async throws -> C.Result
    ) async -> Data {
        let info = C.info
        var issues: [API.ValidationIssue] = []
        var envelope: API.RequestEnvelope<C.Params>?
        do {
            envelope = try APICoders.decoder().decode(
                API.RequestEnvelope<C.Params>.self, from: data)
        } catch let error as DecodingError {
            issues.append(Self.issue(error))
        } catch {
            issues.append(API.ValidationIssue(path: "$", message: "not valid JSON"))
        }
        envelope?.validate(at: "$", into: &issues)
        guard let envelope, issues.isEmpty, let id else {
            if issues.isEmpty {
                issues.append(API.ValidationIssue(path: "$.id", message: "required"))
            }
            return Self.encode(
                id: id, ServiceError(.invalid, "\(info.name): invalid request", issues: issues))
        }
        // Settings is the app's alone: no other kind can hold it (Grants), and the kind is
        // checked too, so a host that built a wrong identity still cannot reach these.
        guard caller.kind == .app, caller.scopes.contains(info.scope) else {
            return Self.encode(
                id: id,
                ServiceError(
                    .scopeDenied, "\(info.name) needs the \(info.scope.rawValue) scope",
                    details: ["scope": .string(info.scope.rawValue)]))
        }
        do {
            let result = try await body(envelope.params)
            return try APICoders.encoder().encode(
                API.ResponseEnvelope<C.Result>.ok(API.ResponseOk(id: id, result: result)))
        } catch let error as ServiceError {
            return Self.encode(id: id, error)
        } catch {
            log("\(info.name): internal error: \(String(reflecting: error))")
            return Self.encode(id: id, ServiceError(.internal, "\(info.name) failed in the app"))
        }
    }

    static func encode(id: String?, _ error: ServiceError) -> Data {
        let envelope = API.ResponseEnvelope<API.ClientsListParams>.error(
            API.ResponseError(id: id, error: error.error))
        return (try? APICoders.encoder().encode(envelope))
            ?? Data(
                #"{"error":{"code":"INTERNAL","message":"encoding failed"},"id":null,"status":"error"}"#
                    .utf8)
    }

    static func issue(_ error: DecodingError) -> API.ValidationIssue {
        func path(_ keys: [any CodingKey]) -> String {
            var out = "$"
            for key in keys {
                if let index = key.intValue {
                    out += "[\(index)]"
                } else {
                    out += "." + key.stringValue
                }
            }
            return String(out.unicodeScalars.prefix(500))
        }
        switch error {
        case .keyNotFound(let key, let context):
            return API.ValidationIssue(path: path(context.codingPath + [key]), message: "required")
        case .typeMismatch(_, let context), .valueNotFound(_, let context),
            .dataCorrupted(let context):
            return API.ValidationIssue(
                path: path(context.codingPath),
                message: String(context.debugDescription.unicodeScalars.prefix(500)))
        @unknown default:
            return API.ValidationIssue(path: "$", message: "invalid")
        }
    }

    private func place() throws -> any PlaceCommands {
        guard let place = host.withLock({ $0.place }) else {
            throw ServiceError(.internal, "This host does not say where its library is.")
        }
        return place
    }

    private func inbox() throws -> any InboxCommands {
        guard let inbox = host.withLock({ $0.inbox }) else {
            if let missing = host.withLock({ $0.missing }) { throw missing.refusal }
            throw ServiceError(
                .libraryLocked, "The Inbox is not available right now; try again shortly.",
                details: ["reason": .string("inbox_unavailable")], retryable: true)
        }
        return inbox
    }

    // MARK: clients.*

    /// Every `clients.*` write while the registry cannot be read.
    private static let unavailable = ServiceError.registryUnavailable

    func view(_ record: StoredClient, in s: State) -> API.ClientRecord {
        API.ClientRecord(
            id: record.id, label: record.label, name: record.name, kind: record.kind,
            scopes: record.scopes, state: record.state, setup: record.setup,
            createdAt: record.createdAt, lastSeenAt: record.lastSeenAt,
            sessions: sessionCount(record, in: s), paused: record.paused == true,
            // Another active client's name reads the same (contract 0.16.0).
            nameShared: s.registry.flatMap {
                Self.nameInUse(record.name, in: $0, except: record.id) ? true : nil
            },
            boards: Grants.hasLevel(record.kind) && record.boards ? true : nil,
            app: record.app.flatMap(API.AgentAppSetup.init(rawValue:)))
    }

    func list(for caller: ClientIdentity) throws -> API.ClientsListResult {
        try locked { s, _ in
            // Failed closed: nothing is listed, and the app offers the reset.
            guard let registry = s.registry else {
                return API.ClientsListResult(
                    clients: [], pending: [], declined: [], agentAccess: false,
                    agentsPaused: false, registryUnavailable: true)
            }
            let clients = registry.clients
                .sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
                .suffix(1000)
                .map { stored -> API.ClientRecord in
                    var client = view(stored, in: s)
                    if caller.kind != .app { client.app = nil }
                    return client
                }
            let pending = s.pending.prefix(100).map { p -> API.PairingRequest in
                var request = p.request
                // The peer's executable path and what started it are for the app's prompt only.
                if caller.kind != .app { (request.executablePath, request.app) = (nil, nil) }
                return request
            }
            return API.ClientsListResult(
                clients: clients, pending: pending, declined: registry.declined.sorted(),
                agentAccess: registry.agentAccess, agentsPaused: registry.agentsPaused)
        }
    }

    func create(_ p: API.ClientsCreateParams) throws -> API.ClientResult {
        // The app is never a registered client: nothing may mint an app-level identity.
        guard p.kind != .app else {
            throw ServiceError(
                .invalid, "clients.create cannot create the app",
                details: ["reason": .string("kind_not_allowed")],
                issues: [
                    API.ValidationIssue(
                        path: "$.params.kind", message: "the app is never a registered client")
                ])
        }
        // The label names a file, so it is checked here as well as by the generated pattern
        // (which, before 0.3.1, let "cursor\n" through: ICU's `$` matched before a final newline).
        guard Names.isLabel(p.label) else {
            throw ServiceError(
                .invalid, "clients.create: invalid request",
                issues: [API.ValidationIssue(path: "$.params.label", message: "invalid label")])
        }
        return try locked { s, e in
            guard var registry = s.registry else { throw Self.unavailable }
            let record = try add(
                kind: p.kind, label: p.label, name: p.name, scopes: p.scopes, setup: p.setup,
                to: &registry)
            s.registry = registry
            e.changed(.clients)
            return API.ClientResult(client: view(record, in: s))
        }
    }

    /// Adds an active record and, for a socket client, writes its credential file first: a
    /// crash after the file but before the registry leaves a file nobody accepts, which the
    /// next launch removes. Never changes agent access.
    func add(
        kind: API.ClientKind, label: String, name: String, scopes: [API.Scope],
        setup: API.ClientSetup, app: API.AgentAppSetup? = nil, to registry: inout Registry
    ) throws -> StoredClient {
        guard registry.active(label: label) == nil else {
            throw ServiceError(
                .conflict, Messages.labelTaken(label),
                details: ["reason": .string("label_taken"), "label": .string(label)])
        }
        let at = now()
        let needsToken =
            Grants.usesSocket(kind) && setup != .iphone && setup != .watchFolder
        let token = needsToken ? try ClientToken.generate() : nil
        let record = StoredClient(
            id: .generate(at: at), label: label, name: name, kind: kind,
            scopes: Grants.limit(scopes, to: kind), state: .active, setup: setup,
            tokenSha256: token?.sha256Hex, createdAt: at,
            consent: Grants.hasLevel(kind) ? ConsentWords.current : nil, app: app?.rawValue)
        var next = registry
        next.clients.append(record)
        if let token { try files.writeToken(token, label: label) }
        do {
            try files.save(next)
        } catch is SimulatedCrash {
            throw SimulatedCrash()
        } catch {
            if token != nil { try? files.removeToken(label: label) }
            throw error
        }
        registry = next
        return record
    }

    func update(_ p: API.ClientsUpdateParams) throws -> API.ClientResult {
        try locked { s, e in
            guard var registry = s.registry else { throw Self.unavailable }
            guard let i = registry.index(of: p.id) else {
                throw ServiceError.notFound("client \(p.id) does not exist", id: p.id.rawValue)
            }
            guard registry.clients[i].state == .active else {
                throw ServiceError(
                    .conflict, "\(registry.clients[i].name) is revoked",
                    details: ["reason": .string("revoked")])
            }
            if let name = p.name { registry.clients[i].name = name }
            if let scopes = p.scopes {
                let was = registry.clients[i]
                let now = Grants.limit(scopes, to: was.kind)
                registry.clients[i].scopes = now
                if ConsentWords.agreed(from: was.scopes, to: now, was.kind) {
                    registry.clients[i].consent = ConsentWords.current
                }
            }
            let record = registry.clients[i]
            if registry != s.registry {
                try files.save(registry)
                s.registry = registry
                e.directives.append(
                    .grantChanged(record.id, name: record.name, scopes: record.scopes))
                e.changed(.clients)
            }
            return API.ClientResult(client: view(record, in: s))
        }
    }

    func revoke(_ p: API.ClientsRevokeParams) throws -> API.ClientResult {
        try locked { s, e in
            guard var registry = s.registry else { throw Self.unavailable }
            guard var i = registry.index(of: p.id) else {
                throw ServiceError.notFound("client \(p.id) does not exist", id: p.id.rawValue)
            }
            var unsaved = false
            if registry.clients[i].state == .active {
                // The record first: once it says revoked, the token is refused even if the
                // file outlives a crash (the next launch removes it). It replaces an older
                // revoked record with its label, so one removal frees the label.
                let label = registry.clients[i].label
                registry.clients[i].state = .revoked
                registry.clients.removeAll {
                    $0.label == label && $0.state == .revoked && $0.id != p.id
                }
                guard let kept = registry.index(of: p.id) else { throw Self.unavailable }
                i = kept
                do { try files.save(registry) } catch is SimulatedCrash {
                    throw SimulatedCrash()
                } catch {
                    // A revoke holds now even when it cannot be saved (a full disk): the record
                    // is revoked in memory and the credential file goes, so the client stays
                    // locked out after a restart unless it kept a copy of its token.
                    log("revoke: saving the registry failed: \(error)")
                    unsaved = true
                }
                s.registry = registry
                let record = registry.clients[i]
                if record.tokenSha256 != nil {
                    do { try files.removeToken(label: record.label) } catch is SimulatedCrash {
                        throw SimulatedCrash()
                    } catch {
                        log("revoke: removing the credential file failed: \(error)")
                    }
                }
                e.directives.append(.closeClient(record.id, message: Messages.revoked(record.name)))
                e.changed(.clients)
            }
            if unsaved { throw ServiceError.notSaved }
            return API.ClientResult(client: view(registry.clients[i], in: s))
        }
    }

    func answerPairing(_ p: API.ClientsAnswerPairingParams) throws
        -> API.ClientsAnswerPairingResult
    {
        let origins = self.origins()
        return try locked { s, e in
            guard var registry = s.registry else { throw Self.unavailable }
            guard let i = s.pending.firstIndex(where: { $0.request.requestId == p.requestId })
            else {
                throw ServiceError.notFound(
                    "no pairing request \(p.requestId) is pending", id: p.requestId)
            }
            let pending = s.pending[i]
            let request = pending.request
            guard p.allow else {
                registry.decline(request.label)
                try files.save(registry)
                s.registry = registry
                s.pending.remove(at: i)
                e.resolutions.append(
                    (pending.ticket, .refused(Refusal(.denied, Messages.denied(request.name)))))
                e.pairing.append(Self.resolved(request.requestId, .denied, at: now()))
                e.changed(.pending)
                e.changed(.access)
                return API.ClientsAnswerPairingResult()
            }
            let record = try add(
                kind: request.kind, label: request.label, name: p.name ?? request.name,
                scopes: p.scopes ?? request.scopes, setup: .prompt, app: request.app,
                to: &registry)
            s.registry = registry
            s.pending.remove(at: i)
            let handshake = Self.admit(record, origin: nil, origins: origins, in: registry)
            e.resolutions.append((pending.ticket, .paired(label: record.label, handshake)))
            e.pairing.append(
                Self.resolved(request.requestId, .approved, at: now(), clientId: record.id))
            e.changed(.pending)
            e.changed(.clients)
            // The connection that asked gets `welcome` on the spot, so it counts already.
            var client = view(record, in: s)
            if pending.ticket.isAwaited {
                client.sessions += 1
                pending.ticket.countSession(for: record.id)
            }
            return API.ClientsAnswerPairingResult(client: client)
        }
    }

    func setAccess(_ p: API.ClientsSetAccessParams) throws -> API.ClientsSetAccessResult {
        try locked { s, e in
            guard let before = s.registry else { throw Self.unavailable }
            var after = before
            if let on = p.agentAccess { after.agentAccess = on }
            if let paused = p.agentsPaused { after.agentsPaused = paused }
            if let labels = p.clearDeclined {
                let clear = Set(labels)
                after.declined.removeAll { clear.contains($0) }
            }
            var unsaved = false
            if after != before {
                do { try files.save(after) } catch is SimulatedCrash {
                    throw SimulatedCrash()
                } catch {
                    // Turning access off or pausing must hold now even when it cannot be saved
                    // (a full disk); turning anything on must not happen unsaved.
                    var narrowed = before
                    narrowed.agentAccess = before.agentAccess && after.agentAccess
                    narrowed.agentsPaused = before.agentsPaused || after.agentsPaused
                    guard narrowed != before else { throw error }
                    log("clients.setAccess: saving the registry failed: \(error)")
                    after = narrowed
                    unsaved = true
                }
                s.registry = after
                e.changed(.access)
            }
            if before.agentAccess, !after.agentAccess {
                e.directives.append(.closeAgents(message: Messages.agentsOff))
                // Agents may not ask while access is off, so their open requests are withdrawn.
                let withdrawn = s.pending.filter { $0.request.kind == .agent }
                if !withdrawn.isEmpty {
                    s.pending.removeAll { $0.request.kind == .agent }
                    let at = now()
                    for w in withdrawn {
                        e.resolutions.append(
                            (w.ticket, .refused(Refusal(.agentsOff, Messages.agentsOff))))
                        // Not the person's answer to it: withdrawn, as by a reset.
                        e.pairing.append(Self.resolved(w.request.requestId, .cancelled, at: at))
                    }
                    e.changed(.pending)
                }
            }
            if before.agentsPaused != after.agentsPaused {
                e.directives.append(.setPaused(after.agentsPaused))
            }
            if unsaved { throw ServiceError.notSaved }
            return API.ClientsSetAccessResult(
                agentAccess: after.agentAccess, agentsPaused: after.agentsPaused)
        }
    }

    func setPaused(_ p: API.ClientsSetPausedParams) throws -> API.ClientResult {
        try locked { s, e in
            guard let before = s.registry else { throw Self.unavailable }
            guard let i = before.index(of: p.id) else {
                throw ServiceError.notFound("client \(p.id) does not exist", id: p.id.rawValue)
            }
            // Switched on and off in Settings › Browser: paused, it would look on and save nothing.
            guard before.clients[i].kind != .extension else {
                throw ServiceError(
                    .invalid, "clients.setPaused cannot pause the browser extension",
                    details: ["reason": .string("kind_not_allowed")],
                    issues: [
                        API.ValidationIssue(
                            path: "$.params.id",
                            message: "the browser extension is turned on and off, never paused")
                    ])
            }
            guard before.clients[i].state == .active else {
                throw ServiceError(
                    .conflict, "\(before.clients[i].name) is revoked",
                    details: ["reason": .string("revoked")])
            }
            var after = before
            after.clients[i].paused = p.paused ? true : nil
            var unsaved = false
            if after != before {
                do { try files.save(after) } catch is SimulatedCrash {
                    throw SimulatedCrash()
                } catch {
                    // A pause holds now even unsaved; a resume never applies unsaved.
                    guard p.paused else { throw error }
                    log("clients.setPaused: saving the registry failed: \(error)")
                    unsaved = true
                }
                s.registry = after
                e.directives.append(.clientPaused(p.id, paused: p.paused))
                e.changed(.clients)
            }
            if unsaved { throw ServiceError.notSaved }
            return API.ClientResult(client: view(after.clients[i], in: s))
        }
    }

    /// Deletes a revoked client's record. Its activity keeps the name each library stored; the
    /// label may be set up again.
    func remove(_ p: API.ClientsRemoveParams) throws -> API.ClientsRemoveResult {
        try locked { s, e in
            guard var registry = s.registry else { throw Self.unavailable }
            guard let i = registry.index(of: p.id) else {
                throw ServiceError.notFound("client \(p.id) does not exist", id: p.id.rawValue)
            }
            let record = registry.clients[i]
            guard record.state == .revoked else {
                throw ServiceError(
                    .conflict, "\(record.name) is still connected; revoke it first",
                    details: ["reason": .string("not_revoked")])
            }
            registry.clients.remove(at: i)
            try files.save(registry)
            s.registry = registry
            e.changed(.clients)
            return API.ClientsRemoveResult()
        }
    }

    func setupText(_ p: API.ClientsSetupTextParams) throws -> API.ClientsSetupTextResult {
        guard let helper = helperPath, helper.hasPrefix("/"),
            (2...4096).contains(helper.utf16.count)
        else {
            throw ServiceError(
                .internal, Messages.helperMissing, details: ["reason": .string("helper_missing")])
        }
        // The contract caps `text` at 4,096 (UTF-16 units, as Zod counts): a folder name full
        // of characters JSON escapes could pass it.
        let text = SetupText.text(for: p.setup, helper: helper)
        guard text.utf16.count <= 4096 else {
            throw ServiceError(
                .internal, Messages.helperMissing, details: ["reason": .string("helper_missing")])
        }
        return API.ClientsSetupTextResult(setup: p.setup, text: text, helperPath: helper)
    }
}

/// The text "Connect an app" shows and copies for an agent app (`docs/protocols/mcp.md`,
/// "Setting up an agent app"), as core-mock's `setupText` writes it, character for character. A
/// settings file gets its whole JSON spread over lines, two spaces a level, keys in the order the
/// app's documentation shows and a list of strings on one line; Claude Code gets one command, its
/// JSON on one line in single quotes. The helper's path is a JSON string, so a space, a quote or a
/// backslash stays valid JSON, and every `'` in the command is closed, escaped and reopened, so a
/// shell reads one argument.
// MARK: app.info, library.storage

extension ClientService {
    struct NoLibraryToDescribe: Error {}

    func appInfo() -> API.AppInfoResult {
        API.AppInfoResult(
            version: AppVersion.current, build: appBundle.flatMap(AppPlace.build(of:)),
            transientPlace: appBundle.flatMap { AppPlace.transient($0) })
    }

    /// Answers at once: the size is the newest measured, and a new measurement starts in the
    /// background when that one is older than `LibrarySize.maxAge`.
    func libraryStorage() throws -> API.LibraryStorageResult {
        guard let size else {
            throw host.withLock { $0.missing }?.refusal ?? NoLibraryToDescribe() as any Error
        }
        let result = API.LibraryStorageResult(displayPath: size.displayPath, bytes: size.bytes())
        var issues: [API.ValidationIssue] = []
        result.validate(at: "$", into: &issues)
        guard issues.isEmpty else { throw NoLibraryToDescribe() }
        return result
    }
}

enum SetupText {
    static func text(for setup: API.AgentAppSetup, helper: String) -> String {
        let client: String
        switch setup {
        case .claudeDesktop: client = "claude-desktop"
        case .claudeCode: client = "claude-code"
        case .cursor: client = "cursor"
        case .vscode: client = "vscode"
        }
        let args = ["mcp", "--client", client]
        let command = #""command": \#(quoted(helper))"#
        switch setup {
        case .claudeDesktop:
            return servers([command, #""args": \#(list(args))"#])
        case .claudeCode:
            let compact = args.map(quoted).joined(separator: ",")
            let entry = #"{"type":"stdio","command":\#(quoted(helper)),"args":[\#(compact)]}"#
            // Scalar by scalar: a `'` with a mark on it is one Character to Swift, which
            // `replacingOccurrences` passes over, leaving the quote open for the shell.
            let shell = entry.unicodeScalars.reduce(into: "") {
                if $1 == "'" { $0 += #"'\''"# } else { $0.unicodeScalars.append($1) }
            }
            return "claude mcp add-json --scope user squurl '\(shell)'"
        case .cursor:
            return servers([#""type": "stdio""#, command, #""args": \#(list(args))"#])
        case .vscode:
            return servers([
                #""type": "stdio""#, command, #""args": \#(list(args))"#,
                #""tools": \#(list(["*"]))"#,
            ])
        }
    }

    /// `{"mcpServers": {"squurl": {…}}}` over lines, the entry's members given one per line.
    static func servers(_ members: [String]) -> String {
        let entry = members.map { "      " + $0 }.joined(separator: ",\n")
        return ["{", #"  "mcpServers": {"#, #"    "squurl": {"#, entry, "    }", "  }", "}"]
            .joined(separator: "\n")
    }

    /// A list of strings on one line, as `["a", "b"]`.
    static func list(_ items: [String]) -> String {
        "[" + items.map(quoted).joined(separator: ", ") + "]"
    }

    /// A JSON string literal, slashes left as they are (as `JSON.stringify` writes them).
    static func quoted(_ s: String) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        guard let data = try? encoder.encode(s) else { return "\"\"" }
        return String(decoding: data, as: UTF8.self)
    }
}
