import Foundation
import SquurlModels

// The public vocabulary of the app-level service (docs/protocols/socket.md, packages/api 0.2):
// what a connecting client presents, what it is found to be, and why it may be refused.

/// What a connecting client presents in `hello`. Every field is a claim; the only one checked is
/// that a token belongs to this label and kind.
public struct ClientHello: Sendable, Hashable {
    /// `agent`, `cli` or `extension`; anything else is refused `kind_not_allowed`.
    public var kind: String
    public var label: String
    /// Self-declared, used only as a suggestion when pairing.
    public var name: String?
    /// The token from the credential file, if the client has one.
    public var token: String?
    /// The extension's caller origin (`chrome-extension://<id>/`), from the native host.
    public var origin: String?

    public init(
        kind: String, label: String, name: String? = nil, token: String? = nil,
        origin: String? = nil
    ) {
        self.kind = kind
        self.label = label
        self.name = name
        self.token = token
        self.origin = origin
    }
}

/// Who a session belongs to. The host opens the core session from it and passes it back with
/// every service request; the service refreshes it from the registry before acting.
public struct ClientIdentity: Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        case active
        /// Agents and the CLI are paused: every request gets ACCESS_DENIED `paused`.
        case paused
    }

    public var id: ClientID
    public var label: String
    /// The name the person confirmed.
    public var name: String
    public var kind: API.ClientKind
    public var scopes: [API.Scope]
    public var state: State
    /// The host-only `allowedCommands` session option; nil means no list.
    public var allowedCommands: Set<String>?
    /// False when the person has not agreed to boards for it: the core session answers nothing
    /// about them.
    public var boards: Bool
    /// The extension origin the session was admitted with; checked against the app's list on
    /// every request, so unticking a browser locks out its open sessions too.
    public var origin: String?
    /// The browser an extension session came from, as its native host said; nil when unknown.
    public var browser: API.BrowserId?

    public init(
        id: ClientID, label: String, name: String, kind: API.ClientKind, scopes: [API.Scope],
        state: State = .active, allowedCommands: Set<String>? = nil, boards: Bool = true,
        origin: String? = nil, browser: API.BrowserId? = nil
    ) {
        self.id = id
        self.label = label
        self.name = name
        self.kind = kind
        self.scopes = scopes
        self.state = state
        self.allowedCommands = allowedCommands
        self.boards = boards
        self.origin = origin
        self.browser = browser
    }

    /// The interface over the bridge: every scope, never refused by the service.
    public static func app(id: ClientID, name: String = "Squurl") -> ClientIdentity {
        ClientIdentity(
            id: id, label: "app", name: name, kind: .app, scopes: Grants.scopes(for: .app))
    }
}

/// The `reason` of a `refused` control line.
public enum RefusalReason: String, Sendable, Hashable, CaseIterable {
    case kindNotAllowed = "kind_not_allowed"
    case clientMismatch = "client_mismatch"
    case originNotAllowed = "origin_not_allowed"
    case revoked
    case denied
    case agentsOff = "agents_off"
    case pairingTimeout = "pairing_timeout"
    case pairingBusy = "pairing_busy"
    case labelTaken = "label_taken"
}

/// A refusal and the sentence the client shows as is.
public struct Refusal: Sendable, Hashable, Error {
    public var reason: RefusalReason
    public var message: String

    public init(_ reason: RefusalReason, _ message: String) {
        self.reason = reason
        self.message = message
    }
}

/// The answer to `hello`.
public enum ClientAuthentication: Sendable, Hashable {
    /// Paired: send `welcome` (with `state` paused or active) and open a core session.
    case welcome(ClientIdentity)
    /// No token or an unknown one: send `unpaired`. When `canRequest` is false, close.
    case unpaired(canRequest: Bool)
    /// Send `refused` and close.
    case refused(Refusal)
}

/// What a client asks for in a `pair` control line.
public struct PairingClaim: Sendable, Hashable {
    public var kind: String
    public var label: String
    public var name: String
    public var scopes: [String]

    public init(kind: String, label: String, name: String, scopes: [String]) {
        self.kind = kind
        self.label = label
        self.name = name
        self.scopes = scopes
    }
}

/// How a pairing request ended for the connection waiting on it.
public enum PairingOutcome: Sendable, Hashable {
    /// Allowed: send `paired`, then act on the handshake (normally `welcome`).
    case paired(label: String, ClientAuthentication)
    /// Declined (`denied`), expired (`pairing_timeout`) or withdrawn because agent access was
    /// turned off (`agents_off`): send `refused`.
    case refused(Refusal)
    /// The host stopped waiting (its own timeout, a dropped connection, a cancelled task). The
    /// request stays pending in the app.
    case cancelled
}

/// What the registry folder is in.
public enum RegistryStatus: Sendable, Hashable {
    case ready
    /// Nobody is trusted until the person resolves it; see `ClientService.resetRegistry()`.
    case failedClosed(RegistryProblem)
}

public enum RegistryProblem: Sendable, Hashable, Error, CustomStringConvertible {
    /// A folder is a symbolic link, not a folder, or owned by someone else.
    case unsafeFolder(String)
    /// `clients.json` is a link, not a regular file, owned by someone else, writable by others,
    /// or could not be read.
    case unreadable(String)
    /// `clients.json` is not a registry this version understands.
    case corrupt(String)
    /// Written by a newer Squurl.
    case newerFormat(Int)

    public var description: String {
        switch self {
        case .unsafeFolder(let s): "unsafe folder: \(s)"
        case .unreadable(let s): "registry unreadable: \(s)"
        case .corrupt(let s): "registry corrupt: \(s)"
        case .newerFormat(let v): "registry format \(v) is newer than this app"
        }
    }
}

/// Something the host must do to open sessions now, not at their next request. Every request is
/// checked again anyway (`ClientService.checkAccess`), so a late directive cannot widen access.
public enum SessionDirective: Sendable, Hashable {
    /// Send `bye` reason `revoked` with the message to every session of this client and close.
    case closeClient(ClientID, message: String)
    /// Send `bye` reason `agents_off` to every `agent` session and close.
    case closeAgents(message: String)
    /// Send `{"control":"state","state":"paused"|"active"}` to every `agent` and `cli` session.
    case setPaused(Bool)
    /// Send `{"control":"scopes",...}` to this client's sessions; the name changed too.
    case grantChanged(ClientID, name: String, scopes: [API.Scope])
    /// This client alone was paused or resumed (`clients.setPaused`): send `state` to its
    /// sessions, as the registry has it now.
    case clientPaused(ClientID, paused: Bool)
}

/// What changed, so the interface can refetch `clients.list`.
public enum ServiceChange: Sendable, Hashable {
    /// The set of pending pairing requests changed (a request arrived, was answered or expired).
    case pending
    /// A client record was created, renamed, rescoped or revoked.
    case clients
    /// `agentAccess`, `agentsPaused` or the declined list changed.
    case access
}

/// The host's callbacks. They run after the service's lock is released, on the caller's thread.
public struct ServiceHooks: Sendable {
    public var changed: @Sendable (ServiceChange) -> Void
    public var directive: @Sendable (SessionDirective) -> Void
    /// `client.presence`, for the interface only.
    public var presence: @Sendable (API.ClientPresenceEvent) -> Void
    /// `client.pairingRequested` and `client.pairingResolved`, for the app's sessions only:
    /// never an agent, the CLI or the extension (they are not in `SocketProtocol.clientEvents`).
    public var pairing: @Sendable (API.Event) -> Void

    public init(
        changed: @escaping @Sendable (ServiceChange) -> Void = { _ in },
        directive: @escaping @Sendable (SessionDirective) -> Void = { _ in },
        presence: @escaping @Sendable (API.ClientPresenceEvent) -> Void = { _ in },
        pairing: @escaping @Sendable (API.Event) -> Void = { _ in }
    ) {
        self.changed = changed
        self.directive = directive
        self.presence = presence
        self.pairing = pairing
    }
}

/// An open session the service counts for `sessions` and presence. Close it exactly once;
/// closing twice does nothing.
public struct SessionTicket: Sendable, Hashable {
    public let clientId: ClientID
    let serial: UInt64
}

/// An API error raised on purpose by the service or an Inbox provider.
public struct ServiceError: Error, Sendable, Hashable {
    public let error: API.ApiError

    public init(
        _ code: API.ErrorCode, _ message: String, details: [String: API.JSONValue]? = nil,
        retryable: Bool? = nil, issues: [API.ValidationIssue]? = nil
    ) {
        error = API.ApiError(
            code: code, message: String(message.unicodeScalars.prefix(2000)), retryable: retryable,
            issues: issues.map { Array($0.prefix(100)) }, details: details)
    }

    /// ACCESS_DENIED with its reason (`paused` is retryable).
    public static func accessDenied(_ reason: AccessDeniedReason, _ message: String)
        -> ServiceError
    {
        ServiceError(
            .accessDenied, message, details: ["reason": .string(reason.rawValue)],
            retryable: reason == .paused ? true : nil)
    }

    public static func notFound(_ message: String, id: String) -> ServiceError {
        ServiceError(.notFound, message, details: ["id": .string(id)])
    }

    /// A `clients.*` write while the registry cannot be read (CONFLICT).
    static let registryUnavailable = ServiceError(
        .conflict, Messages.registryUnavailable,
        details: ["reason": .string("registry_unavailable")])

    /// A restriction (off, pause, revoke) that holds now but could not be saved.
    static let notSaved = ServiceError(
        .internal,
        "This took effect now, but Squurl could not save it, so it may be undone when Squurl restarts.",
        details: ["reason": .string("not_saved")])
}

/// `details.reason` of ACCESS_DENIED.
public enum AccessDeniedReason: String, Sendable, Hashable, CaseIterable {
    case notPaired = "not_paired"
    case paused
    case revoked
    case denied
    case agentsOff = "agents_off"
    /// The registry cannot be read; nobody but the app is let in until the person resets it.
    case registryUnavailable = "registry_unavailable"
}

/// The Inbox commands (`inbox.failed`, `inbox.retry`, `inbox.discard`), answered by the Inbox
/// importer when the host supplies one. Throw `ServiceError` for NOT_FOUND and the like; any
/// other error is answered INTERNAL.
public protocol InboxCommands: Sendable {
    func failed() async throws -> API.InboxFailedResult
    func retry(_ params: API.InboxEntryParams) async throws -> API.InboxRetryResult
    func discard(_ params: API.InboxEntryParams) async throws -> API.InboxDiscardResult
    /// Imports what is waiting now, before the extension's client goes. An entry waiting to be
    /// retried is not run early. There is no default: an Inbox that left it out would lose the
    /// person's saves without a word when the extension is turned off.
    /// False when something is waiting that the library cannot take yet. The client then stays, and
    /// `libraryCame` is called again once it can.
    func importWaiting() async -> Bool
}

/// Why no library is open just now, though Squurl knows of one. What it says is for every client, so
/// it names neither the disk nor a path.
public enum LibraryMissing: String, Error, Hashable, Sendable {
    /// It is on a disk that is not connected.
    case diskAway = "disk_away"
    /// Its disk is there, and it is not where it was.
    case notThere = "not_there"
    /// It is about to open at another place, or another library is about to take its place.
    case moving

    public var message: String {
        switch self {
        case .diskAway:
            "Squurl’s library is on a disk that is not connected. Nothing can be read or saved until it is."
        case .notThere:
            "Squurl’s library is not where it was. It can be chosen again in Squurl’s window."
        case .moving: "Squurl is about to open its library at another place. Try again in a moment."
        }
    }

    /// The same for an agent, which is to tell the person.
    public var forAgent: String {
        switch self {
        case .diskAway:
            "Squurl’s library is on a disk that is not connected. Tell the user; nothing can be read or saved until it is."
        case .notThere:
            "Squurl’s library is not where it was. Tell the user; they can choose it again in Squurl’s window."
        case .moving: "Squurl is about to open its library at another place. Try again shortly."
        }
    }

    /// As the answer to a library command.
    public var refusal: ServiceError {
        ServiceError(
            .libraryLocked, message, details: ["reason": .string(rawValue)], retryable: true)
    }
}

/// The commands about where the library is (`place.get` and those that open another), answered by
/// whoever holds it. Throw `ServiceError` for a refusal.
public protocol PlaceCommands: Sendable {
    func get() async -> API.PlaceGetResult
    func about(_ params: API.PlaceAboutParams) async throws -> API.PlaceAboutResult
    func open(_ params: API.PlaceOpenParams) async throws -> API.PlaceResult
    func openNew() async throws -> API.PlaceResult
    func openEarlier(_ params: API.PlaceOpenEarlierParams) async throws -> API.PlaceResult
    func forgetEarlier(_ params: API.PlaceForgetEarlierParams) async throws
}
